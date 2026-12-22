//! Outgoing websocket bytes: one `Outbox` per connection, drained by a shared pool of writer
//! threads, plus the listen addresses for a `--bind` value.
//!
//! Lock order: never take the pool lock while holding an `Outbox` lock. Every path that hands a
//! socket to the pool (`attach`, `offer`, `drain`) drops its outbox guard first; keep it that way.
use std::collections::VecDeque;
use std::io::Write;
use std::net::{Shutdown, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::Instant;

/// One encoded websocket frame; a broadcast shares the same bytes across every member.
pub type Frame = Arc<[u8]>;

/// Largest single write a pool worker assembles from one connection's queue.
const WRITE_CHUNK: usize = 256 * 1024;
/// A write blocked this long (a peer that stopped reading) gets a replacement worker.
const STUCK_MS: u64 = 200;
/// A write blocked this long cuts the peer. On Windows neither shutdown nor dropping a handle
/// ends a blocked send; only the send timeout or the peer does.
pub const WRITE_STALL_MS: u64 = 10_000;

pub enum Offer {
    Queued,
    Dropped,
    Overflow,
}

/// Outgoing frames of one connection, written by the shared writer pool. `bytes` is what the
/// backpressure and slow-socket checks read (Node's socket.writableLength).
#[derive(Default)]
pub struct Outbox {
    inner: Mutex<OutState>,
    /// The socket and the writer pool that drains it, from `attach` on.
    sock: OnceLock<(TcpStream, Arc<Pool>)>,
}

#[derive(Default)]
struct OutState {
    q: VecDeque<Frame>,
    bytes: usize,
    /// Room past the cut for large messages this peer was sent, and the largest of them (`allow`).
    room: usize,
    largest: usize,
    closed: bool,
    close_after: bool,
    /// In the pool's ready queue or being written by a worker: one worker at a time per socket.
    scheduled: bool,
    #[cfg(test)]
    fake: usize,
}

fn st(o: &Outbox) -> std::sync::MutexGuard<'_, OutState> {
    o.inner.lock().unwrap_or_else(|e| e.into_inner())
}

impl Outbox {
    /// Gives the socket to `pool`; frames queued before this are written now.
    pub fn attach(self: &Arc<Self>, sock: TcpStream, pool: &Arc<Pool>) {
        let _ = sock.set_write_timeout(Some(std::time::Duration::from_millis(pool.stall_ms)));
        let _ = self.sock.set((sock, pool.clone()));
        let mut s = st(self);
        if !s.q.is_empty() && !s.scheduled && !s.closed {
            s.scheduled = true;
            drop(s);
            pool.ready(self.clone());
        }
    }
    fn pool(&self) -> Option<&Arc<Pool>> {
        self.sock.get().map(|(_, p)| p)
    }
    /// The writer gave up on this socket (write error or stall): the peer is gone.
    pub fn is_closed(&self) -> bool {
        st(self).closed
    }
    /// The server ended this connection, now or once the queue is written.
    pub fn is_ended(&self) -> bool {
        let s = st(self);
        s.closed || s.close_after
    }
    pub fn queued(&self) -> usize {
        let s = st(self);
        #[cfg(test)]
        return s.bytes + s.fake;
        #[cfg(not(test))]
        s.bytes
    }
    pub fn push(self: &Arc<Self>, frame: impl Into<Frame>) {
        let _ = self.offer(frame.into(), usize::MAX, usize::MAX);
    }
    /// A message of `n` bytes is about to be queued, whole or in fragments: it does not count
    /// towards the cut until the queue has been empty again. A joiner's `session.state` holds the
    /// mission; past the cut by itself, it had the next frame close the connection, and nobody
    /// could join a session of more than 4 MB. At most two of the largest, so a peer that asks
    /// for states and reads none is still cut.
    pub fn allow(&self, n: usize) {
        let mut s = st(self);
        if s.bytes == 0 {
            (s.room, s.largest) = (0, 0);
        }
        s.largest = s.largest.max(n);
        s.room = (s.room + n).min(2 * s.largest);
    }

    /// Queues `frame` unless the backlog is over `drop_above` (the frame is skipped) or over
    /// `cut_above` (the caller cuts the connection). One lock for the check and the push.
    /// On a connection already closed or closing, the frame is discarded and the answer is still
    /// `Queued`: the caller has nothing useful to do about it.
    pub fn offer(self: &Arc<Self>, frame: Frame, drop_above: usize, cut_above: usize) -> Offer {
        let mut s = st(self);
        if s.closed || s.close_after {
            return Offer::Queued;
        }
        #[cfg(test)]
        let backlog = s.bytes + s.fake;
        #[cfg(not(test))]
        let backlog = s.bytes;
        if backlog > cut_above.saturating_add(s.room) {
            return Offer::Overflow;
        }
        if backlog > drop_above {
            return Offer::Dropped;
        }
        s.bytes += frame.len();
        s.q.push_back(frame);
        let Some(pool) = self.pool().filter(|_| !s.scheduled) else { return Offer::Queued };
        s.scheduled = true;
        drop(s);
        let held = CORK.with(|c| match c.borrow_mut().as_mut() {
            Some(list) => {
                list.push(self.clone());
                true
            }
            None => false,
        });
        if !held {
            pool.ready(self.clone());
        }
        Offer::Queued
    }
    /// Drop the connection now; queued frames are discarded.
    pub fn close(&self) {
        let mut s = st(self);
        s.closed = true;
        s.q.clear();
        s.bytes = 0;
        drop(s);
        self.shut();
    }
    /// Write what is queued, then close.
    pub fn close_after_flush(&self) {
        let mut s = st(self);
        s.close_after = true;
        if s.scheduled || s.closed {
            return;
        }
        drop(s);
        self.shut();
    }
    fn shut(&self) {
        if let Some((k, _)) = self.sock.get() {
            let _ = k.shutdown(Shutdown::Both);
        }
    }
    /// One pool turn: write what is queued (up to WRITE_CHUNK) in one call.
    fn drain(self: &Arc<Self>, buf: &mut Vec<u8>) {
        let Some((sock, pool)) = self.sock.get() else { return };
        buf.clear();
        {
            let mut s = st(self);
            if s.closed {
                s.scheduled = false;
                return;
            }
            while let Some(f) = s.q.pop_front() {
                buf.extend_from_slice(&f);
                if buf.len() >= WRITE_CHUNK {
                    break;
                }
            }
            if buf.is_empty() {
                s.scheduled = false;
                let fin = s.close_after;
                drop(s);
                if fin {
                    self.shut();
                }
                return;
            }
        }
        let ok = (&*sock).write_all(buf).is_ok();
        let mut s = st(self);
        if !ok {
            s.closed = true;
            s.q.clear();
            s.bytes = 0;
            s.scheduled = false;
            drop(s);
            self.shut();
            return;
        }
        s.bytes = s.bytes.saturating_sub(buf.len());
        if s.closed {
            s.scheduled = false;
            return;
        }
        if !s.q.is_empty() {
            drop(s);
            pool.ready(self.clone());
            return;
        }
        s.scheduled = false;
        let fin = s.close_after;
        drop(s);
        if fin {
            self.shut();
        }
    }
    #[cfg(test)]
    pub fn fake_backlog(&self, n: usize) {
        st(self).fake = n;
    }
    #[cfg(test)]
    pub fn take_frames(&self) -> Vec<Frame> {
        let mut s = st(self);
        s.bytes = 0;
        s.q.drain(..).collect()
    }
}

thread_local! {
    static CORK: std::cell::RefCell<Option<Vec<Arc<Outbox>>>> = const { std::cell::RefCell::new(None) };
}

/// Until `uncork`, sockets this thread queues frames for wait instead of going to the writers:
/// every frame a socket gets during one batch of messages leaves in one write (Node corks each
/// socket for one event-loop turn).
pub fn cork() {
    CORK.with(|c| {
        let mut c = c.borrow_mut();
        if c.is_none() {
            *c = Some(Vec::new());
        }
    });
}

pub fn uncork() {
    let mut list = CORK.with(|c| c.borrow_mut().take()).unwrap_or_default();
    // One hand-over per pool (a process has one; tests build their own).
    while let Some(first) = list.first() {
        let Some(pool) = first.pool().cloned() else {
            list.remove(0);
            continue;
        };
        let (mine, rest): (Vec<_>, Vec<_>) = list.into_iter().partition(|o| o.pool().map(|p| Arc::ptr_eq(p, &pool)).unwrap_or(false));
        pool.ready_many(mine);
        list = rest;
    }
}

/// Writer threads shared by every websocket of one server (`Core::writers`). std has no readiness
/// API, so a socket write blocks its worker; a worker stuck on one peer is replaced and leaves the
/// pool once its write returns. The pool reads no clock: `watch` is handed the time.
pub struct Pool {
    st: Mutex<PoolState>,
    cv: Condvar,
    size: usize,
    /// The send timeout of every socket attached here (WRITE_STALL_MS in a server).
    stall_ms: u64,
    t0: Instant,
}

#[derive(Default)]
struct PoolState {
    ready: VecDeque<Arc<Outbox>>,
    idle: usize,
    /// Idle workers already notified but not yet awake. Without it a burst of `ready` calls
    /// notifies the same sleeper over and over while the others stay asleep.
    woken: usize,
    slots: Vec<Arc<Slot>>,
}

#[derive(Default)]
struct Slot {
    /// The write this worker is in (a number that changes with each one), 0 when idle.
    busy: AtomicU64,
    jobs: AtomicU64,
    retired: AtomicBool,
    /// Watcher's notes, under the pool lock: the write it saw last and when it first saw it.
    seen_job: AtomicU64,
    seen_at: AtomicU64,
}

impl Pool {
    /// A pool of `size` writers (started with the first frame) whose sockets give up a write after
    /// `stall_ms`.
    pub fn new(size: usize, stall_ms: u64) -> Arc<Pool> {
        Arc::new(Pool { st: Mutex::new(PoolState::default()), cv: Condvar::new(), size: size.max(1), stall_ms, t0: Instant::now() })
    }
    /// Half the cores, 2 to 8.
    pub fn default_size() -> usize {
        let n = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4);
        (n / 2).clamp(2, 8)
    }
    /// Milliseconds since the pool was made: the clock the server passes to `watch`.
    pub fn now_ms(&self) -> u64 {
        self.t0.elapsed().as_millis() as u64
    }
    fn lock(&self) -> std::sync::MutexGuard<'_, PoolState> {
        self.st.lock().unwrap_or_else(|e| e.into_inner())
    }
    fn start(self: &Arc<Self>, s: &mut PoolState) {
        if s.slots.is_empty() {
            for _ in 0..self.size {
                self.spawn(s);
            }
        }
    }
    fn ready(self: &Arc<Self>, o: Arc<Outbox>) {
        let mut s = self.lock();
        self.start(&mut s);
        s.ready.push_back(o);
        if s.idle > s.woken {
            s.woken += 1;
            drop(s);
            self.cv.notify_one();
        }
    }
    fn ready_many(self: &Arc<Self>, list: Vec<Arc<Outbox>>) {
        let mut s = self.lock();
        self.start(&mut s);
        let n = list.len();
        s.ready.extend(list);
        let wake = (s.idle - s.woken.min(s.idle)).min(n);
        s.woken += wake;
        drop(s);
        for _ in 0..wake {
            self.cv.notify_one();
        }
    }
    fn spawn(self: &Arc<Self>, s: &mut PoolState) {
        let slot = Arc::new(Slot::default());
        s.slots.push(slot.clone());
        let me = self.clone();
        let r = std::thread::Builder::new().name("ws-write".into()).stack_size(256 * 1024).spawn(move || me.work(slot));
        if r.is_err() {
            s.slots.pop();
        }
    }
    fn work(&self, slot: Arc<Slot>) {
        let mut buf = Vec::with_capacity(64 * 1024);
        loop {
            let o = {
                let mut s = self.lock();
                loop {
                    if let Some(o) = s.ready.pop_front() {
                        break o;
                    }
                    s.idle += 1;
                    s = self.cv.wait(s).unwrap_or_else(|e| e.into_inner());
                    s.idle -= 1;
                    s.woken = s.woken.saturating_sub(1);
                }
            };
            slot.busy.store(slot.jobs.fetch_add(1, Ordering::Relaxed) + 1, Ordering::Relaxed);
            o.drain(&mut buf);
            drop(o);
            slot.busy.store(0, Ordering::Relaxed);
            if buf.capacity() > 1024 * 1024 {
                buf = Vec::with_capacity(64 * 1024);
            }
            if slot.retired.load(Ordering::Relaxed) {
                let mut s = self.lock();
                s.slots.retain(|x| !Arc::ptr_eq(x, &slot));
                return;
            }
        }
    }

    /// Called by the timer thread with `now_ms()`: a worker seen in the same write for more than
    /// STUCK_MS is replaced. Returns how many workers were added.
    pub fn watch(self: &Arc<Self>, now: u64) -> usize {
        let mut s = self.lock();
        let mut add = 0;
        for slot in &s.slots {
            let job = slot.busy.load(Ordering::Relaxed);
            if job == 0 || slot.retired.load(Ordering::Relaxed) {
                slot.seen_job.store(0, Ordering::Relaxed);
                continue;
            }
            if slot.seen_job.load(Ordering::Relaxed) != job {
                slot.seen_job.store(job, Ordering::Relaxed);
                slot.seen_at.store(now, Ordering::Relaxed);
                continue;
            }
            if now.saturating_sub(slot.seen_at.load(Ordering::Relaxed)) > STUCK_MS {
                slot.retired.store(true, Ordering::Relaxed);
                add += 1;
            }
        }
        for _ in 0..add {
            self.spawn(&mut s);
        }
        add
    }

    /// Writer threads alive, retired ones still in a write included.
    #[cfg(test)]
    pub fn threads(&self) -> usize {
        self.lock().slots.len()
    }
}

/// Addresses to listen on for a `--bind` value. A loopback bind also takes the other family's
/// loopback, so ws://localhost:PORT works whether localhost resolves to 127.0.0.1 or ::1. `0.0.0.0`
/// adds `::1` for the same reason; `::` adds 0.0.0.0 where the IPv6 socket is not dual-stack
/// (Windows). Only the first address must bind; main warns when a loopback twin does not.
pub fn listen_addrs(bind: &str) -> Vec<String> {
    let v: &[&str] = match bind {
        "127.0.0.1" | "localhost" => &["127.0.0.1", "::1"],
        "::1" => &["::1", "127.0.0.1"],
        "0.0.0.0" => &["0.0.0.0", "::1"],
        "::" => &["::", "0.0.0.0"],
        _ => return vec![bind.to_string()],
    };
    v.iter().map(|s| s.to_string()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    fn pair(l: &std::net::TcpListener) -> (TcpStream, TcpStream) {
        let c = TcpStream::connect(l.local_addr().unwrap()).unwrap();
        let (s, _) = l.accept().unwrap();
        (s, c)
    }

    /// Polls `ok` until it holds; panics with `what` after 15 s (a deadline, not a schedule).
    fn wait_for(what: &str, ok: impl Fn() -> bool) {
        let t0 = std::time::Instant::now();
        while !ok() {
            assert!(t0.elapsed() < std::time::Duration::from_secs(15), "timed out waiting for {what}");
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
    }

    /// Two writers, two peers that stopped reading, a third that reads. The pool is this test's own
    /// and its time is the test's: a stuck write is replaced only once the watcher's clock passes
    /// STUCK_MS, the reading peer is then served, and the replaced workers leave when their peers go.
    #[test]
    fn stuck_peers_do_not_stall_the_writers() {
        let pool = Pool::new(2, 60_000);
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let big: Frame = vec![0u8; 1024 * 1024].into();
        let mut stuck = Vec::new();
        for _ in 0..2 {
            let (s, c) = pair(&l);
            let o = Arc::new(Outbox::default());
            o.attach(s, &pool);
            for _ in 0..64 {
                o.push(big.clone());
            }
            stuck.push((o, c));
        }
        let busy = || pool.lock().slots.iter().filter(|x| x.busy.load(Ordering::Relaxed) != 0).count();
        wait_for("both writers inside a write", || busy() == 2);
        let (s, mut c) = pair(&l);
        let fresh = Arc::new(Outbox::default());
        fresh.attach(s, &pool);
        fresh.push(vec![0x81, 0x02, b'o', b'k']);

        // The clock does not move: nobody is replaced, however long the writes really take.
        let mut t = 1_000;
        assert_eq!(pool.watch(t) + pool.watch(t) + pool.watch(t + STUCK_MS), 0, "no writer is stuck before STUCK_MS");
        assert_eq!(pool.threads(), 2);
        // Past STUCK_MS in the same write: replaced. A writer that moved on to another write in
        // between is not stuck, so the watcher may need a few looks; each one advances its clock.
        let mut added = 0;
        while added < 2 {
            t += STUCK_MS + 1;
            added += pool.watch(t);
            if added < 2 {
                wait_for("both writers inside a write", || busy() >= 2 - added);
            }
        }
        assert_eq!(added, 2);
        c.set_read_timeout(Some(std::time::Duration::from_secs(15))).unwrap();
        let mut got = [0u8; 4];
        c.read_exact(&mut got).unwrap();
        assert_eq!(&got, &[0x81, 0x02, b'o', b'k'], "a reading peer is served while others are stuck");

        // The stuck peers leave: their writes fail, the replaced workers retire, the pool is 2 again.
        for (_, c) in stuck.iter_mut() {
            let _ = c.shutdown(std::net::Shutdown::Both);
        }
        let peers: Vec<_> = stuck.into_iter().map(|(o, c)| {
            drop(c);
            o
        }).collect();
        // A replaced writer whose write did finish may have handed its peer to a new writer: done is
        // when every gone peer is cut and the pool is back to its size.
        wait_for("the gone peers cut and the replaced writers retired", || pool.threads() == 2 && peers.iter().all(|o| o.is_closed()));
        for o in &peers {
            assert_eq!(o.queued(), 0, "a cut peer holds nothing");
        }
        assert_eq!(pool.watch(t + 10 * STUCK_MS), 0, "an idle pool replaces nobody");
        fresh.close();
    }

    #[test]
    fn loopback_binds_take_both_families() {
        assert_eq!(listen_addrs("127.0.0.1"), ["127.0.0.1", "::1"]);
        assert_eq!(listen_addrs("localhost"), ["127.0.0.1", "::1"]);
        assert_eq!(listen_addrs("::1"), ["::1", "127.0.0.1"]);
        assert_eq!(listen_addrs("127.0.0.2"), ["127.0.0.2"]);
        assert_eq!(listen_addrs("192.168.1.10"), ["192.168.1.10"]);
    }
}
