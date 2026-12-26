//! Sockets and threads. One reader thread per connection (std has no readiness API); websocket
//! messages go through one dispatcher thread that takes the state lock once per batch, and
//! writes through the shared writer pool in `net`. All state is in one `Core` behind a mutex.
//!
//! Threads: `accept-<addr>` per listening address, `conn` per socket (HTTP, then the websocket
//! reader), one `dispatch`, one `timers` (every 25 ms), the `ws-write` pool. Websocket messages
//! only touch `Core` on `dispatch`; a `conn` thread takes it briefly for an HTTP request or a
//! handshake, main for retention and shutdown.
//!
//! Lock order: `Core` before the op-log writer (see `unlock`), `Core` before an `Outbox`.
//! Nothing that holds an `Outbox` or the writer pool's lock may take `Core`. Op lines reach the
//! disk after `Core` is released, so a slow disk does not stall the dispatcher.
use crate::http::{reason, split_target, Request, Response, ADMIN_BODY_BYTES, MAX_HEADER_BYTES};
use crate::json::Obj;
use crate::limits::{addr_text, client_key, now_ms, really_local, TokenBucket};
use crate::lobby::connected_count;
use crate::net::Outbox;
use crate::protocol::{MAX_FRAME_BYTES, MAX_HTTP_BODY_BYTES};
use crate::server::*;
use crate::ws::{self, Parsed};
use std::io::{Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

pub type Shared = Arc<Mutex<Core>>;

pub fn lock(s: &Shared) -> MutexGuard<'_, Core> {
    s.lock().unwrap_or_else(|e| e.into_inner())
}

/// Releases the state lock; op lines queued under it are written right after, in order.
/// The writer lock is taken BEFORE the state lock is dropped: the next batch cannot queue and
/// write its lines in between, so the log keeps revision order. Release `Core` through this,
/// not a plain drop, or the queued lines wait for the next holder.
pub fn unlock(mut core: MutexGuard<'_, Core>) {
    match core.file_log.take_pending() {
        None => drop(core),
        Some((w, lines)) => {
            let mut g = w.lock().unwrap_or_else(|e| e.into_inner());
            drop(core);
            g.write_lines(lines);
        }
    }
}

impl Core {
    /// A socket is gone: drop the peer, keep the member's record for a reconnect.
    pub fn detach_peer(&mut self, pid: u64) {
        let Some(p) = self.peers.get(&pid) else { return };
        let (sid, cid) = (p.session_id.clone(), p.client_id.clone());
        self.set_peer_session(pid, None);
        self.peers.remove(&pid);
        let (Some(sid), Some(cid)) = (sid, cid) else { return };
        let now = now_ms();
        let Some(s) = self.sess_mut(&sid) else { return };
        let owned = s.clients.get(&cid).map(|r| r.ws == Some(pid)).unwrap_or(false);
        if !owned {
            return;
        }
        if let Some(r) = s.clients.get_mut(&cid) {
            r.ws = None;
            r.connected = false;
            // The pass grace (consoleh PASS_OFFLINE_MS) counts from here, not from the last message:
            // a host quiet for ten minutes whose link drops keeps the pass for its 5 minutes.
            r.last_seen = now;
        }
        let had = s.presence.remove(&cid).is_some();
        s.locks.retain(|_, l| l.client_id != cid);
        s.last_active = now;
        if !self.shutting_down {
            self.broadcast_lobby(&sid);
            if had {
                self.broadcast_presence(&sid);
            }
        }
    }

    pub fn sweep(&mut self) {
        let now = now_ms();
        self.project_housekeeping(now);
        for sid in self.sessions.sessions.key_list() {
            let s = self.sessions.get(&sid).unwrap();
            let mut drop_keys = Vec::new();
            for (ent, l) in s.locks.iter() {
                let touched = l.since.max(*self.lock_touch.get(&format!("{}|{}", sid, l.client_id)).unwrap_or(&0.0));
                if now - touched > self.o.lock_ttl_ms || (l.soft && now - l.since > self.o.lock_idle_ms) {
                    drop_keys.push(ent.clone());
                }
            }
            if !drop_keys.is_empty() {
                let s = self.sess_mut(&sid).unwrap();
                for k in &drop_keys {
                    s.locks.remove(k);
                }
                self.broadcast_locks(&sid);
            }
        }
        for sid in self.sessions.sessions.key_list() {
            let s = self.sess(&sid).unwrap();
            if connected_count(s) > 0 {
                continue;
            }
            let last = if s.last_active > 0.0 { s.last_active } else { s.created_at };
            if now - last < self.o.idle_session_ms {
                continue;
            }
            // Unloaded with nobody in it: its console passes end here, not when someone next
            // shows one.
            self.passes_swept(&sid, true);
            let s = self.sess(&sid).unwrap();
            if s.revision == 0 && s.clients.is_empty() {
                if let Some(c) = s.code.clone() {
                    self.disk_codes.remove(&c);
                }
                self.sessions.close(&sid);
                self.file_log.remove(&sid);
                self.held_gone(&sid);
            } else {
                self.persist_meta(&sid);
                self.sessions.close(&sid);
            }
            let pre = format!("{}|", sid);
            self.lock_touch.retain(|k, _| !k.starts_with(&pre));
            self.live_at.retain(|k, _| !k.starts_with(&pre));
        }
        let ping_now = now - self.last_ping >= self.o.ping_ms;
        if ping_now {
            self.last_ping = now;
        }
        let ids: Vec<u64> = self.peers.keys().copied().collect();
        for pid in ids {
            let p = self.peers.get_mut(&pid).unwrap();
            if p.mf_up.as_ref().map(|u| now - u.at > 60000.0).unwrap_or(false) {
                p.mf_up = None;
            }
            // Imports and exports in parts hold memory and an import slot: an upload idle for a
            // minute, a staged archive nobody commits, a cut export nobody reads, all go.
            if p.imp_up.as_ref().is_some_and(|u| u.expired(now)) {
                p.imp_up = None;
            }
            if p.imp_doc.as_ref().is_some_and(|d| d.expired(now)) {
                p.imp_doc = None;
            }
            if p.exp_parts.as_ref().map(|x| now - x.at > 120000.0).unwrap_or(false) {
                p.exp_parts = None;
            }
            if !p.is_ws || !p.alive {
                continue;
            }
            if p.out.is_closed() {
                p.alive = false;
                self.detach_peer(pid);
                continue;
            }
            // Silent for two and a half ping periods: the peer is gone without saying so.
            if now - p.last_rx > self.o.ping_ms * 2.5 {
                p.close();
                self.detach_peer(pid);
                continue;
            }
            if ping_now {
                p.out.push(vec![0x89, 0x00]);
                if p.ping_sent == 0.0 {
                    p.ping_sent = now;
                }
            }
        }
    }

    pub fn autosave(&mut self) {
        for sid in self.sessions.sessions.key_list() {
            let s = self.sess(&sid).unwrap();
            let behind = s.snapshot.as_ref().map(|sn| crate::snapshots::rev_field(sn) < s.revision).unwrap_or(true);
            if s.revision > 0 && behind {
                self.take_snapshot(&sid, "auto", None);
            }
        }
    }

    /// Due timers and periodic housekeeping.
    pub fn tick(&mut self) {
        let now = now_ms();
        self.metrics_tick(now);
        let mut due = Vec::new();
        self.timers.retain(|(at, t)| {
            if *at <= now {
                due.push(t.clone());
                false
            } else {
                true
            }
        });
        for t in due {
            match t {
                Task::BroadcastLocks(sid) => {
                    self.lock_flush.remove(&sid);
                    self.broadcast_locks(&sid);
                }
                Task::PresenceFanout(sid) => {
                    self.presence_timers.remove(&sid);
                    if self.sess(&sid).is_some() {
                        self.broadcast_presence(&sid);
                    }
                }
                Task::ProjectTick(sid) => self.project_tick(&sid),
                Task::MoveDeadline(sid, epoch) => self.project_move_deadline(&sid, epoch),
            }
        }
        let period = if self.o.sweep_ms > 0.0 { self.o.sweep_ms } else { self.o.ping_ms.min(5000.0) };
        if now - self.last_sweep >= period {
            self.last_sweep = now;
            self.sweep();
        }
        if now - self.last_meta_flush >= 1000.0 {
            self.last_meta_flush = now;
            self.flush_meta();
            self.acct.flush();
        }
        if now - self.last_autosave >= 5.0 * 60000.0 {
            self.last_autosave = now;
            self.autosave();
        }
    }

    /// Members hear that the server stops; returns how many were told.
    pub fn announce_stop(&mut self) -> usize {
        let mut told = 0;
        if !self.shutting_down {
            for sid in self.sessions.sessions.key_list() {
                for p in self.peers_of(&sid) {
                    if !self.peer_alive(p) || self.member_id(p, &sid).is_none() {
                        continue;
                    }
                    self.reply(p, obj("session.closed").with("sessionId", sid.as_str()).with("reason", "server-stopping").with("kept", true));
                    told += 1;
                }
            }
        }
        self.shutting_down = true;
        told
    }

    pub fn close_all(&mut self) {
        self.timers.clear();
        self.presence_timers.clear();
        self.file_log.close();
        for p in self.peers.values_mut() {
            p.alive = false;
            p.out.close_after_flush();
        }
        self.peers.clear();
        self.lock_touch.clear();
    }
}

/// Binds every address in `addrs` on `port` (0 picks one, then reused for the others) and starts
/// the dispatcher. Only the first address is required: a later one that fails is left out of the
/// returned list, and main warns when that was a loopback twin.
pub fn listen(shared: &Shared, addrs: &[String], port: u16) -> Result<(u16, Vec<String>), String> {
    start_dispatcher(shared.clone())?;
    let gate = Arc::new(HttpGate::default());
    let mut bound = Vec::new();
    let mut port = port;
    let mut first_err = None;
    for (i, a) in addrs.iter().enumerate() {
        let host = if a.contains(':') && !a.starts_with('[') { format!("[{}]", a) } else { a.clone() };
        match TcpListener::bind(format!("{}:{}", host, port)) {
            Ok(l) => {
                if port == 0 {
                    port = l.local_addr().map(|x| x.port()).unwrap_or(0);
                }
                bound.push(a.clone());
                let sh = shared.clone();
                let g = gate.clone();
                std::thread::Builder::new().name(format!("accept-{}", a)).spawn(move || accept_loop(l, sh, g)).map_err(|e| e.to_string())?;
            }
            Err(e) => {
                if i == 0 {
                    first_err = Some(format!("{} {}", e.kind_code(), e));
                    break;
                }
            }
        }
    }
    match first_err {
        Some(e) => Err(e),
        None => Ok((port, bound)),
    }
}

trait KindCode {
    fn kind_code(&self) -> &'static str;
}
impl KindCode for std::io::Error {
    fn kind_code(&self) -> &'static str {
        match self.kind() {
            std::io::ErrorKind::AddrInUse => "EADDRINUSE",
            std::io::ErrorKind::PermissionDenied => "EACCES",
            std::io::ErrorKind::AddrNotAvailable => "EADDRNOTAVAIL",
            _ => "EIO",
        }
    }
}

/// Sockets that have not become websockets (HTTP requests, keep-alive, upgrades in progress).
/// Node parks such sockets on its event loop; here each holds a thread, so they are capped.
pub const MAX_HTTP_CONNS: usize = 1024;
pub const MAX_HTTP_CONNS_PER_IP: usize = 128;
/// The loopback has a cap of its own too: a tunnel (cloudflared) brings every remote player in
/// from 127.0.0.1, so without one, 1030 half-sent heads through the tunnel took every slot.
/// Large enough for local tools and a full tunnel; once the head is read, a tunnel request is
/// counted again under the player's own address (HttpSlot::rekey).
pub const MAX_HTTP_CONNS_LOOPBACK: usize = 512;
/// Keep-alive idle 5 s (as Node). The head must come quickly: its first line within
/// REQUEST_LINE_MS of the connection (or of the previous answer), the whole head within
/// HEADERS_MS. Browsers, the game and the app send the head in one write; only a slowloris
/// trickles it.
const KEEP_ALIVE_IDLE: Duration = Duration::from_secs(5);
pub static HEADERS_MS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(15000);
const REQUEST_LINE_MS: f64 = 5000.0;
const REQUEST_MS: f64 = 300000.0;

#[derive(Default)]
pub struct HttpGate {
    inner: Mutex<(usize, std::collections::HashMap<String, usize>)>,
}

pub struct HttpSlot {
    gate: Arc<HttpGate>,
    ip: String,
    held: bool,
}

impl HttpGate {
    /// A slot for one more pre-websocket socket from `ip` (bucketed: an IPv6 /64 counts as one).
    pub fn enter(self: &Arc<Self>, ip: &str, loopback: bool) -> Option<HttpSlot> {
        let key = crate::limits::addr_bucket(ip);
        let mut g = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let mine = g.1.get(&key).copied().unwrap_or(0);
        let cap = if loopback { MAX_HTTP_CONNS_LOOPBACK } else { MAX_HTTP_CONNS_PER_IP };
        if g.0 >= MAX_HTTP_CONNS || mine >= cap {
            return None;
        }
        g.0 += 1;
        g.1.insert(key.clone(), mine + 1);
        Some(HttpSlot { gate: self.clone(), ip: key, held: true })
    }
}

impl HttpSlot {
    /// Counts this socket under `key` (a tunnel player's own address, read from the head) instead
    /// of the loopback it came in on. False, slot unchanged, when that key is already full.
    pub fn rekey(&mut self, key: &str) -> bool {
        let key = crate::limits::addr_bucket(key);
        if !self.held || key == self.ip {
            return true;
        }
        let mut g = self.gate.inner.lock().unwrap_or_else(|e| e.into_inner());
        let mine = g.1.get(&key).copied().unwrap_or(0);
        // Callers whose address no header names (a local proxy without cf-ray, EEM_TRUST_PROXY
        // off) all share tun:unknown: it gets the loopback's room, not one address's.
        let cap = if key == "tun:unknown" { MAX_HTTP_CONNS_LOOPBACK } else { MAX_HTTP_CONNS_PER_IP };
        if mine >= cap {
            return false;
        }
        let n = g.1.get(&self.ip).copied().unwrap_or(1).saturating_sub(1);
        if n == 0 {
            g.1.remove(&self.ip);
        } else {
            g.1.insert(self.ip.clone(), n);
        }
        g.1.insert(key.clone(), mine + 1);
        self.ip = key;
        true
    }

    pub fn release(&mut self) {
        if !self.held {
            return;
        }
        self.held = false;
        let mut g = self.gate.inner.lock().unwrap_or_else(|e| e.into_inner());
        g.0 = g.0.saturating_sub(1);
        let n = g.1.get(&self.ip).copied().unwrap_or(1).saturating_sub(1);
        if n == 0 {
            g.1.remove(&self.ip);
        } else {
            g.1.insert(self.ip.clone(), n);
        }
    }
}

impl Drop for HttpSlot {
    fn drop(&mut self) {
        self.release();
    }
}

fn accept_loop(l: TcpListener, shared: Shared, gate: Arc<HttpGate>) {
    for s in l.incoming() {
        match s {
            Ok(stream) => {
                let Ok(peer) = stream.peer_addr() else { continue };
                let ip = addr_text(&peer.ip());
                let Some(slot) = gate.enter(&ip, peer.ip().is_loopback() || ip == "::ffff:127.0.0.1") else {
                    let _ = stream.shutdown(Shutdown::Both);
                    continue;
                };
                let sh = shared.clone();
                let _ = std::thread::Builder::new().name("conn".into()).spawn(move || serve_conn(stream, sh, slot));
            }
            Err(_) => std::thread::sleep(Duration::from_millis(20)),
        }
    }
}

fn find_head_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n").map(|i| i + 4)
}

fn write_simple(stream: &mut TcpStream, line: &str) {
    let _ = stream.write_all(format!("HTTP/1.1 {}\r\nConnection: close\r\n\r\n", line).as_bytes());
    let _ = stream.flush();
}

struct Head {
    method: String,
    target: String,
    headers: Vec<(String, String)>,
}

fn parse_head(raw: &[u8]) -> Option<Head> {
    let text = std::str::from_utf8(raw).ok()?;
    let mut lines = text.split("\r\n");
    let first = lines.next()?;
    let mut parts = first.split(' ');
    let method = parts.next()?.to_string();
    let target = parts.next()?.to_string();
    let ver = parts.next()?;
    if parts.next().is_some() || !ver.starts_with("HTTP/1.") || method.is_empty() || !method.bytes().all(|b| b.is_ascii_uppercase()) || target.is_empty() {
        return None;
    }
    let mut headers: Vec<(String, String)> = Vec::new();
    for l in lines {
        if l.is_empty() {
            continue;
        }
        let i = l.find(':')?;
        let name = l[..i].trim().to_ascii_lowercase();
        if name.is_empty() || name.contains(' ') {
            return None;
        }
        let value = l[i + 1..].trim().to_string();
        match headers.iter_mut().find(|(k, _)| *k == name) {
            Some(e) => {
                // Two Content-Length values that differ: which one frames the body is exactly
                // what a smuggling proxy plays on. Node refuses them (400); so does this.
                if name == "content-length" && e.1.trim() != value.trim() {
                    return None;
                }
                // Node's rule for repeats: these keep the first value, the others are joined with
                // ", ". A second Host must not win; heads_parse_strictly pins it.
                if !matches!(name.as_str(), "host" | "content-length" | "content-type" | "authorization" | "user-agent" | "origin") {
                    e.1 = format!("{}, {}", e.1, value);
                }
            }
            None => headers.push((name, value)),
        }
    }
    // Both framings at once is refused, not settled in favour of one (Node answers 400 too).
    if hget(&headers, "transfer-encoding").is_some() && hget(&headers, "content-length").is_some() {
        return None;
    }
    // A Transfer-Encoding other than exactly `chunked` (gzip, "chunked, x", a typo) is refused:
    // ignored, its body was read as the next request on the connection, a smuggling vector.
    if hget(&headers, "transfer-encoding").map(|t| !t.trim().eq_ignore_ascii_case("chunked")).unwrap_or(false) {
        return None;
    }
    Some(Head { method, target, headers })
}

fn hget<'a>(h: &'a [(String, String)], k: &str) -> Option<&'a str> {
    h.iter().find(|(a, _)| a == k).map(|(_, v)| v.as_str())
}

fn body_cap(method: &str, path: &str) -> usize {
    if method == "POST" && matches!(path, "/admin/api/import" | "/admin/api/import/inspect" | "/v1/session/import" | "/v1/session/import/inspect") {
        crate::archive::MAX_IMPORT_BYTES
    } else if path.starts_with("/admin/") {
        ADMIN_BODY_BYTES
    } else {
        MAX_HTTP_BODY_BYTES
    }
}

/// Reads exactly `n` more bytes after what `buf` holds, keeping at most `cap`. Returns false on EOF.
fn read_fixed(stream: &mut TcpStream, buf: &mut Vec<u8>, n: usize, cap: usize, kept: &mut Vec<u8>, over: &mut bool, deadline: f64) -> bool {
    let mut need = n;
    let take = need.min(buf.len());
    let head: Vec<u8> = buf.drain(..take).collect();
    need -= take;
    push_capped(kept, &head, cap, over);
    let mut tmp = [0u8; 16384];
    while need > 0 {
        if now_ms() > deadline {
            return false;
        }
        match stream.read(&mut tmp[..need.min(16384)]) {
            Ok(0) | Err(_) => return false,
            Ok(k) => {
                push_capped(kept, &tmp[..k], cap, over);
                need -= k;
            }
        }
    }
    true
}

fn push_capped(kept: &mut Vec<u8>, data: &[u8], cap: usize, over: &mut bool) {
    if *over {
        return;
    }
    if kept.len() + data.len() > cap {
        *over = true;
        kept.clear();
        return;
    }
    kept.extend_from_slice(data);
}

fn fill(stream: &mut TcpStream, buf: &mut Vec<u8>) -> bool {
    let mut tmp = [0u8; 16384];
    match stream.read(&mut tmp) {
        Ok(0) | Err(_) => false,
        Ok(k) => {
            buf.extend_from_slice(&tmp[..k]);
            true
        }
    }
}

fn read_line(stream: &mut TcpStream, buf: &mut Vec<u8>, deadline: f64) -> Option<String> {
    loop {
        if let Some(i) = buf.windows(2).position(|w| w == b"\r\n") {
            let l: Vec<u8> = buf.drain(..i + 2).collect();
            return Some(String::from_utf8_lossy(&l[..i]).into_owned());
        }
        if buf.len() > 4096 || now_ms() > deadline || !fill(stream, buf) {
            return None;
        }
    }
}

/// Body bytes; (body, over cap) or None when the connection must end.
/// A body over `cap` is still read and thrown away, up to 64 MiB past the cap, so the handler can
/// answer 413 on a clean connection. Beyond that, or past the request deadline, the connection is
/// simply dropped: nobody gets to make the server read forever.
fn read_body(stream: &mut TcpStream, buf: &mut Vec<u8>, headers: &[(String, String)], cap: usize, deadline: f64) -> Option<(Vec<u8>, bool)> {
    let drain_limit = cap + 64 * 1024 * 1024;
    let mut kept = Vec::new();
    let mut over = false;
    if hget(headers, "transfer-encoding").is_some() {
        let mut total = 0usize;
        loop {
            let line = read_line(stream, buf, deadline)?;
            let size = usize::from_str_radix(line.split(';').next().unwrap_or("").trim(), 16).ok()?;
            if size == 0 {
                loop {
                    let t = read_line(stream, buf, deadline)?;
                    if t.is_empty() {
                        break;
                    }
                }
                break;
            }
            // checked_add: a chunk size of ffffffffffffffff wrapped the sum and read on for ever.
            total = match total.checked_add(size) {
                Some(t) if size <= drain_limit && t <= drain_limit => t,
                _ => return None,
            };
            if !read_fixed(stream, buf, size, cap, &mut kept, &mut over, deadline) {
                return None;
            }
            let _ = read_line(stream, buf, deadline)?;
        }
        return Some((kept, over));
    }
    let n = match hget(headers, "content-length") {
        Some(v) => v.trim().parse::<usize>().ok()?,
        None => 0,
    };
    if n > drain_limit {
        return None;
    }
    if !read_fixed(stream, buf, n, cap, &mut kept, &mut over, deadline) {
        return None;
    }
    Some((kept, over))
}

/// The `Date` header. std has no calendar, so this is the days-to-civil-date conversion
/// (Howard Hinnant's algorithm); 1970-01-01 was a Thursday, hence the weekday table's start.
fn http_date() -> String {
    let secs = (now_ms() / 1000.0).floor() as i64;
    let days = secs.div_euclid(86400);
    let rem = secs.rem_euclid(86400);
    let (h, m, s) = (rem / 3600, (rem % 3600) / 60, rem % 60);
    let wd = ["Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Wed"][(days.rem_euclid(7)) as usize];
    let z = days + 719468;
    let era = z.div_euclid(146097);
    let doe = z.rem_euclid(146097);
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let mo = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if mo <= 2 { 1 } else { 0 };
    let mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][(mo - 1) as usize];
    format!("{}, {:02} {} {} {:02}:{:02}:{:02} GMT", wd, d, mon, y, h, m, s)
}

fn write_response(stream: &mut TcpStream, r: &Response, head_only: bool, keep: bool) -> bool {
    let mut out = format!("HTTP/1.1 {} {}\r\n", r.status, reason(r.status));
    let mut has_len = false;
    for (k, v) in &r.headers {
        if k.eq_ignore_ascii_case("content-length") {
            has_len = true;
        }
        if k.eq_ignore_ascii_case("connection") {
            continue;
        }
        out.push_str(&format!("{}: {}\r\n", k, v));
    }
    out.push_str(&format!("Date: {}\r\n", http_date()));
    out.push_str(if keep { "Connection: keep-alive\r\nKeep-Alive: timeout=5\r\n" } else { "Connection: close\r\n" });
    if !has_len {
        out.push_str(&format!("Content-Length: {}\r\n", r.body.len()));
    }
    out.push_str("\r\n");
    let mut bytes = out.into_bytes();
    if !head_only {
        bytes.extend_from_slice(&r.body);
    }
    stream.write_all(&bytes).is_ok() && stream.flush().is_ok()
}

struct HdrView<'a>(&'a [(String, String)]);
impl crate::limits::Headers for HdrView<'_> {
    fn header(&self, name: &str) -> Option<&str> {
        hget(self.0, name)
    }
}

fn serve_conn(mut stream: TcpStream, shared: Shared, mut slot: HttpSlot) {
    let remote = match stream.peer_addr() {
        Ok(a) => addr_text(&a.ip()),
        Err(_) => return,
    };
    let _ = stream.set_nodelay(true);
    let mut buf: Vec<u8> = Vec::new();
    let mut served = 0u64;
    loop {
        if served > 0 && buf.is_empty() {
            let _ = stream.set_read_timeout(Some(KEEP_ALIVE_IDLE));
            if !fill(&mut stream, &mut buf) {
                return;
            }
        }
        let started = now_ms();
        let headers_ms = HEADERS_MS.load(std::sync::atomic::Ordering::Relaxed) as f64;
        let end = loop {
            if let Some(e) = find_head_end(&buf) {
                break Some(e);
            }
            if buf.len() > MAX_HEADER_BYTES {
                write_simple(&mut stream, "431 Request Header Fields Too Large");
                return;
            }
            // The first line is due sooner than the whole head.
            let line_done = buf.windows(2).any(|w| w == b"\r\n");
            let budget = if line_done { headers_ms } else { REQUEST_LINE_MS.min(headers_ms) };
            let left = budget - (now_ms() - started);
            if left <= 0.0 {
                write_simple(&mut stream, "408 Request Timeout");
                return;
            }
            let _ = stream.set_read_timeout(Some(Duration::from_millis(left.ceil() as u64)));
            if !fill(&mut stream, &mut buf) {
                if now_ms() - started >= budget {
                    write_simple(&mut stream, "408 Request Timeout");
                }
                break None;
            }
        };
        let Some(end) = end else { return };
        if end > MAX_HEADER_BYTES {
            write_simple(&mut stream, "431 Request Header Fields Too Large");
            return;
        }
        let raw: Vec<u8> = buf.drain(..end).collect();
        let Some(head) = parse_head(&raw[..raw.len() - 4]) else {
            write_simple(&mut stream, "400 Bad Request");
            return;
        };
        // A tunnel request is counted under its player's address from here on, so one tunnel
        // user cannot hold every loopback slot with finished heads either.
        let ck = client_key(&remote, &HdrView(&head.headers));
        if ck.starts_with("tun:") && !slot.rekey(&ck) {
            write_simple(&mut stream, "503 Service Unavailable");
            return;
        }
        let upgrade = hget(&head.headers, "upgrade").map(|u| u.to_ascii_lowercase().contains("websocket")).unwrap_or(false)
            && hget(&head.headers, "connection").map(|c| c.to_ascii_lowercase().contains("upgrade")).unwrap_or(false);
        let (path, query) = split_target(&head.target);
        if upgrade && head.method == "GET" {
            slot.release();
            serve_ws(stream, shared, head, path, query, remote, buf);
            return;
        }
        let _ = stream.set_read_timeout(Some(Duration::from_secs(30)));
        // A stranger's open import slot (imports.rs), held until this request is answered.
        let mut import_slot: Option<crate::imports::HttpImportSlot> = None;
        let admin_import = matches!(path.as_str(), "/admin/api/import" | "/admin/api/import/inspect");
        let open_import = matches!(path.as_str(), "/v1/session/import" | "/v1/session/import/inspect");
        if head.method == "POST" && (admin_import || open_import) {
            // Checked before a 32 MB body is read: the route table's own rule on the admin routes
            // (the admin key or an admin account: consoleh.rs may_import), the per-address gap and
            // the data cap on the open ones.
            let probe = Request { method: head.method.clone(), path: path.clone(), query: query.clone(), headers: head.headers.clone(), body: vec![], too_large: false, remote: remote.clone(), parsed: None, archive: Default::default() };
            let denied = {
                let mut core = lock(&shared);
                if open_import {
                    match core.http_import_gate(&probe) {
                        Ok(slot) => {
                            import_slot = slot;
                            None
                        }
                        Err(r) => Some(r),
                    }
                } else if core.may_import(&probe) {
                    None
                } else {
                    Some(core.handle_http(&probe))
                }
            };
            if let Some(r) = denied {
                write_response(&mut stream, &r, false, false);
                let _ = stream.shutdown(Shutdown::Write);
                return;
            }
        }
        let cap = body_cap(&head.method, &path);
        let Some((body, too_large)) = read_body(&mut stream, &mut buf, &head.headers, cap, started + REQUEST_MS) else {
            write_simple(&mut stream, "400 Bad Request");
            return;
        };
        let keep_req = !hget(&head.headers, "connection").map(|c| c.to_ascii_lowercase().contains("close")).unwrap_or(false);
        // A JSON body is parsed here, before the state lock, for the same reason as a frame.
        // An archive (up to 32 MB) is parsed here too, once, with the import bounds: parsed under
        // the lock it stalled every session for a second and more per request.
        let mut checked = None;
        let parsed = if body.is_empty() {
            None
        } else if head.method == "POST" && (admin_import || open_import) {
            let doc = crate::archive::parse_import(&String::from_utf8_lossy(&body));
            // Validated here as well: on 200000 ops that is real work, and none of it needs the lock.
            if let Ok(d) = &doc {
                let (raw, _) = crate::imports::unwrap_doc(d);
                checked = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| crate::archive::validate_archive(raw))).ok();
            }
            Some(doc)
        } else {
            Some(crate::protocol::parse_wire(&String::from_utf8_lossy(&body)))
        };
        let req = Request { method: head.method.clone(), path, query, headers: head.headers, body, too_large, remote: remote.clone(), parsed, archive: std::sync::Mutex::new(checked) };
        let resp = {
            let mut core = lock(&shared);
            let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| core.handle_http(&req)));
            unlock(core);
            match r {
                Ok(r) => r,
                Err(_) => {
                    crate::logging::warn("http.handler_error", Obj::new().with("detail", "panic"));
                    crate::http::jerr(500, "internal")
                }
            }
        };
        // The import is done: its body and its parse are gone, the slot goes back.
        drop(import_slot);
        if let Some(rx) = resp.sse {
            slot.release();
            serve_events(stream, resp.status, &resp.headers, rx, KEEP_ALIVE_EVERY);
            return;
        }
        let keep = keep_req && !resp.close;
        served += 1;
        if !write_response(&mut stream, &resp, req.method == "HEAD", keep) || !keep {
            let _ = stream.shutdown(Shutdown::Write);
            return;
        }
    }
}

/// Silence on an event stream before it gets a keep-alive comment.
const KEEP_ALIVE_EVERY: Duration = Duration::from_secs(10);

/// An event stream: the head, then each queued event; a comment line after every 10 s of silence
/// keeps proxies and idle timers from cutting it. The silence clock belongs to the stream (it once
/// was one counter shared by every stream, so with two open one could go without). Ends when the
/// core drops the queue, the peer goes, or the server stops.
fn serve_events(mut stream: TcpStream, status: u16, headers: &[(String, String)], rx: std::sync::mpsc::Receiver<String>, every: Duration) {
    let mut head = format!("HTTP/1.1 {} {}\r\n", status, reason(status));
    for (k, v) in headers {
        head.push_str(&format!("{}: {}\r\n", k, v));
    }
    head.push_str(&format!("Date: {}\r\nConnection: close\r\n\r\n", http_date()));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(10)));
    if stream.write_all(head.as_bytes()).is_err() {
        return;
    }
    let mut last_write = Instant::now();
    loop {
        if crate::sys::stop_requested() {
            break;
        }
        // Wake at least every 500 ms to see a stop, sooner when the keep-alive falls due.
        let wait = every.saturating_sub(last_write.elapsed()).min(Duration::from_millis(500)).max(Duration::from_millis(1));
        let chunk = match rx.recv_timeout(wait) {
            Ok(t) if t.is_empty() => continue,
            Ok(t) => t,
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                if last_write.elapsed() < every {
                    continue;
                }
                ": keep-alive\n\n".to_string()
            }
            Err(_) => break,
        };
        if stream.write_all(chunk.as_bytes()).is_err() || stream.flush().is_err() {
            break;
        }
        last_write = Instant::now();
    }
    let _ = stream.shutdown(Shutdown::Both);
}

enum Ev {
    /// A text message and what parse_wire made of it. Parsed here, on the sender's reader thread:
    /// under the state lock a big frame held every other client back for as long as it took.
    Text(String, Result<crate::json::Value, crate::json::ParseError>),
    Ping,
    Pong,
    Close,
    Violate(u16),
}

fn serve_ws(mut stream: TcpStream, shared: Shared, head: Head, _path: String, query: Vec<(String, String)>, remote: String, mut buf: Vec<u8>) {
    let _ = query;
    let Some(key) = hget(&head.headers, "sec-websocket-key").filter(|k| !k.trim().is_empty()).map(|k| k.trim().to_string()) else {
        let _ = stream.shutdown(Shutdown::Both);
        return;
    };
    let hv = HdrView(&head.headers);
    let addr = client_key(&remote, &hv);
    // What the per-address connection cap counts: an IPv6 /64 is one address there.
    let cap_key = crate::limits::addr_bucket(&addr);
    let local = really_local(&remote, &hv);
    let direct_url = match (stream.peer_addr(), stream.local_addr()) {
        (Ok(r), Ok(l)) => crate::seat::direct_url(r.ip(), l, &hv),
        _ => None,
    };
    let out = Arc::new(Outbox::default());
    let pid;
    let pool;
    {
        let mut core = lock(&shared);
        let probe = Request { method: head.method.clone(), path: String::new(), query: vec![], headers: head.headers.clone(), body: vec![], too_large: false, remote: remote.clone(), parsed: None, archive: Default::default() };
        if !core.origin_allowed(&probe) {
            drop(core);
            write_simple(&mut stream, "403 Forbidden");
            return;
        }
        let per_ip = *core.conns_by_ip.get(&cap_key).unwrap_or(&0);
        let total = core.peers.values().filter(|p| p.is_ws).count();
        if total >= core.o.max_connections || per_ip >= core.o.max_connections_per_ip {
            drop(core);
            write_simple(&mut stream, "503 Service Unavailable");
            return;
        }
        core.conns_by_ip.insert(cap_key.clone(), per_ip + 1);
        let resp = format!("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {}\r\n\r\n", ws::accept_key(&key));
        if stream.write_all(resp.as_bytes()).is_err() {
            release(&mut core, &cap_key);
            return;
        }
        pid = core.next_peer_id;
        core.next_peer_id += 1;
        let mut p = Peer::new(pid, out.clone(), true);
        p.slow_bytes = core.o.slow_socket_bytes;
        p.addr = addr.clone();
        p.local = local;
        p.direct_url = direct_url;
        p.bucket = Some(TokenBucket::new(core.o.msg_per_sec, core.o.msg_burst));
        p.byte_bucket = Some(TokenBucket::new(core.o.bytes_per_sec, core.o.bytes_burst));
        core.peers.insert(pid, p);
        pool = core.writers.clone();
    }
    // From here on the slot in conns_by_ip is this connection's: Gone (which releases it) leaves
    // on every way out of this function, a panic included.
    let _gone = GoneGuard { pid, out: Some(out.clone()), addr: cap_key };
    // Windows does not wake a blocked recv on shutdown: the reader looks every READER_CHECK
    // whether the server ended this connection.
    let _ = stream.set_read_timeout(Some(READER_CHECK));
    if let Ok(w) = stream.try_clone() {
        out.attach(w, &pool);
    } else {
        out.close();
    }
    let mut frag: Option<Vec<u8>> = None;
    let mut frag_parts = 0usize;
    let mut frag_len = 0usize;
    let mut tmp = vec![0u8; 65536];
    let mut ended = false;
    let mut pending = !buf.is_empty();
    while !ended {
        if !pending {
            match stream.read(&mut tmp) {
                Ok(0) => break,
                Ok(k) => buf.extend_from_slice(&tmp[..k]),
                Err(e) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) => {
                    if out.is_ended() {
                        break;
                    }
                    continue;
                }
                Err(_) => break,
            }
        }
        pending = false;
        let mut evs = Vec::new();
        loop {
            match ws::parse_client_frame(&buf, MAX_FRAME_BYTES) {
                Parsed::Incomplete => break,
                Parsed::Error(e) => {
                    evs.push(Ev::Violate(if e == "frame-too-large" { 1009 } else { 1002 }));
                    break;
                }
                Parsed::Frame(fr, used) => {
                    buf.drain(..used);
                    match fr.opcode {
                        0x8 => {
                            evs.push(Ev::Close);
                            break;
                        }
                        0x9 => evs.push(Ev::Ping),
                        0xA => evs.push(Ev::Pong),
                        0x1 | 0x0 => {
                            if fr.opcode == 0x1 && frag.is_some() {
                                evs.push(Ev::Violate(1002));
                                break;
                            }
                            if fr.opcode == 0x0 && frag.is_none() {
                                evs.push(Ev::Violate(1002));
                                break;
                            }
                            if fr.opcode == 0x1 && fr.fin {
                                let t = String::from_utf8_lossy(&fr.data).into_owned();
                                let parsed = crate::protocol::parse_wire(&t);
                                evs.push(Ev::Text(t, parsed));
                                continue;
                            }
                            if fr.opcode == 0x1 {
                                frag = Some(Vec::new());
                                frag_parts = 0;
                                frag_len = 0;
                            }
                            let f = frag.as_mut().unwrap();
                            f.extend_from_slice(&fr.data);
                            frag_parts += 1;
                            frag_len += fr.data.len() + FRAG_OVERHEAD;
                            if frag_len > MAX_FRAME_BYTES || frag_parts > MAX_FRAG_PARTS {
                                evs.push(Ev::Violate(1009));
                                break;
                            }
                            if fr.fin {
                                let whole = frag.take().unwrap();
                                frag_len = 0;
                                let t = String::from_utf8_lossy(&whole).into_owned();
                                let parsed = crate::protocol::parse_wire(&t);
                                evs.push(Ev::Text(t, parsed));
                            }
                        }
                        _ => {}
                    }
                }
            }
        }
        let overflow = buf.len() > MAX_FRAME_BYTES + 16;
        if overflow || evs.iter().any(|e| matches!(e, Ev::Close | Ev::Violate(_))) {
            ended = true;
        }
        if dispatch_tx(Inbound::Events { pid, out: out.clone(), evs, overflow }).is_err() {
            break;
        }
    }
}

/// Sends Inbound::Gone when the reader ends, however it ends.
struct GoneGuard {
    pid: u64,
    out: Option<Arc<Outbox>>,
    addr: String,
}

impl Drop for GoneGuard {
    fn drop(&mut self) {
        if let Some(out) = self.out.take() {
            let _ = dispatch_tx(Inbound::Gone { pid: self.pid, out, addr: std::mem::take(&mut self.addr) });
        }
    }
}

const READER_CHECK: Duration = Duration::from_secs(2);

enum Inbound {
    Events { pid: u64, out: Arc<Outbox>, evs: Vec<Ev>, overflow: bool },
    Gone { pid: u64, out: Arc<Outbox>, addr: String },
    /// The second half of work done off the lock (Core::off_lock): run under it, in turn.
    Later(Job),
}

/// What Core::off_lock hands back to the dispatcher.
pub type Job = Box<dyn FnOnce(&mut Core) + Send>;

/// True when a dispatcher runs (a real server): work can then leave the lock and come back.
pub fn dispatching() -> bool {
    DISPATCH.get().is_some()
}

/// Queues `job` to run under the lock, after what is queued already. False: no dispatcher (the
/// server is stopping), and the job is dropped.
pub fn later(job: Job) -> bool {
    dispatch_tx(Inbound::Later(job)).is_ok()
}

/// Bounded: a full queue blocks the readers, so a flooding client is held back by TCP as when
/// each reader took the lock itself.
static DISPATCH: std::sync::OnceLock<std::sync::mpsc::SyncSender<Inbound>> = std::sync::OnceLock::new();
const DISPATCH_QUEUE: usize = 4096;

fn dispatch_tx(m: Inbound) -> Result<(), ()> {
    DISPATCH.get().ok_or(())?.send(m).map_err(|_| ())
}

/// Frames corked during a long batch are released at least this often: a burst of messages
/// does not hold back the first ones' frames until the last is handled.
const CORK_MAX: Duration = Duration::from_micros(500);
/// Most messages handled under one hold of the state lock.
const DISPATCH_BATCH: usize = 256;

fn start_dispatcher(shared: Shared) -> Result<(), String> {
    if DISPATCH.get().is_some() {
        return Ok(());
    }
    let (tx, rx) = std::sync::mpsc::sync_channel::<Inbound>(DISPATCH_QUEUE);
    let _ = DISPATCH.set(tx);
    std::thread::Builder::new()
        .name("dispatch".into())
        .spawn(move || {
            let mut batch = Vec::with_capacity(DISPATCH_BATCH);
            while let Ok(first) = rx.recv() {
                batch.push(first);
                while batch.len() < DISPATCH_BATCH {
                    match rx.try_recv() {
                        Ok(m) => batch.push(m),
                        Err(_) => break,
                    }
                }
                crate::net::cork();
                let mut core = lock(&shared);
                let mut flushed = std::time::Instant::now();
                for m in batch.drain(..) {
                    let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| inbound(&mut core, m)));
                    if flushed.elapsed() >= CORK_MAX {
                        crate::net::uncork();
                        crate::net::cork();
                        flushed = std::time::Instant::now();
                    }
                }
                unlock(core);
                crate::net::uncork();
            }
        })
        .map(|_| ())
        .map_err(|e| e.to_string())
}

fn inbound(core: &mut Core, m: Inbound) {
    let (pid, out, evs, overflow) = match m {
        Inbound::Gone { pid, out, addr } => {
            if let Some(p) = core.peers.get_mut(&pid) {
                p.alive = false;
            }
            core.detach_peer(pid);
            release(core, &addr);
            out.close_after_flush();
            return;
        }
        Inbound::Events { pid, out, evs, overflow } => (pid, out, evs, overflow),
        Inbound::Later(job) => return job(core),
    };
    if !core.peers.get(&pid).map(|p| p.alive).unwrap_or(false) {
        out.close_after_flush();
        return;
    }
    if let Some(p) = core.peers.get_mut(&pid) {
        p.last_rx = now_ms();
    }
    for ev in evs {
        if !core.peers.get(&pid).map(|p| p.alive).unwrap_or(false) {
            return;
        }
        match ev {
            Ev::Close => {
                out.push(vec![0x88, 0x00]);
                out.close_after_flush();
                if let Some(p) = core.peers.get_mut(&pid) {
                    p.alive = false;
                }
                core.detach_peer(pid);
                return;
            }
            Ev::Violate(code) => {
                violate(core, pid, &out, code);
                return;
            }
            // Pings spend from the same token bucket as messages: a ping flood is still a flood.
            Ev::Ping => {
                let slow = core.o.slow_socket_bytes;
                if out.queued() > slow {
                    violate(core, pid, &out, 1008);
                    return;
                }
                let p = core.peers.get_mut(&pid).unwrap();
                if !p.bucket.as_mut().map(|b| b.take()).unwrap_or(true) {
                    p.dropped += 1;
                    if p.dropped > 2000 {
                        violate(core, pid, &out, 1008);
                        return;
                    }
                    continue;
                }
                out.push(vec![0x8a, 0x00]);
            }
            Ev::Pong => {
                if let Some(p) = core.peers.get_mut(&pid) {
                    if p.ping_sent > 0.0 {
                        p.pong_ms = now_ms() - p.ping_sent;
                        p.ping_sent = 0.0;
                    }
                }
            }
            Ev::Text(t, parsed) => {
                if dispatch(core, pid, &out, &t, parsed) {
                    return;
                }
            }
        }
    }
    if overflow {
        violate(core, pid, &out, 1009);
    }
}

fn release(core: &mut Core, addr: &str) {
    let n = core.conns_by_ip.get(addr).copied().unwrap_or(1).saturating_sub(1);
    if n == 0 {
        core.conns_by_ip.remove(addr);
    } else {
        core.conns_by_ip.insert(addr.to_string(), n);
    }
}

/// Close frame with `code` (1002 protocol error, 1008 policy: flood or slow reader, 1009 too big),
/// then cut once it is written.
fn violate(core: &mut Core, pid: u64, out: &Arc<Outbox>, code: u16) {
    out.push(vec![0x88, 0x02, (code >> 8) as u8, (code & 0xff) as u8]);
    out.close_after_flush();
    if let Some(p) = core.peers.get_mut(&pid) {
        p.alive = false;
    }
    core.detach_peer(pid);
}

/// One text message. True when the connection was cut.
/// Over the rate limit the message is dropped. The error is answered only to a join or to every
/// 100th drop, so a flood is not answered with a flood; 2000 drops in a row cut the peer with
/// 1008. Same numbers as Node's dispatch. The token is spent before the parsed text is used, so
/// a frame that is not even JSON (or a big one) is not answered for free. The parsing itself
/// was done by the sender's reader thread (`parsed`), outside the lock.
fn dispatch(core: &mut Core, pid: u64, out: &Arc<Outbox>, text: &str, parsed: Result<crate::json::Value, crate::json::ParseError>) -> bool {
    core.stats.totals.frames_in += 1;
    core.stats.totals.bytes_in += text.len() as u64;
    let p = core.peers.get_mut(&pid).unwrap();
    if !p.bucket.as_mut().map(|b| b.take()).unwrap_or(true) {
        p.dropped += 1;
        let dropped = p.dropped;
        // Not parsed yet: a join is told by its kind's text, close enough for a courtesy answer.
        let is_join = text.contains("\"session.join\"") || text.contains("\"session.create\"");
        if is_join || dropped % 100 == 1 {
            let mut e = obj("error").with("code", "rate-limited");
            if let Ok(msg) = &parsed {
                if let Some(r) = clean_req_id(msg.get("reqId")) {
                    e.set("reqId", r.into());
                }
            }
            core.reply(pid, e);
        }
        if dropped > 2000 {
            violate(core, pid, out, 1008);
            return true;
        }
        return false;
    }
    p.dropped = 0;
    let msg = match parsed {
        Ok(m) => m,
        Err(_) => {
            core.send(pid, err_frame("bad-json"));
            return false;
        }
    };
    // The byte budget, beside the message budget: one stranger wrote 13.6 MB a second of
    // acknowledged 76 KB ops, and the members slower than that were cut at their outbox cap.
    // Uploads are bounded by their own sizes and pools, and are not counted.
    let kind = msg.get("kind").as_str().unwrap_or("");
    if !UPLOAD_KINDS.contains(&kind) {
        let p = core.peers.get_mut(&pid).unwrap();
        if !p.byte_bucket.as_mut().map(|b| b.take_n(text.len() as f64)).unwrap_or(true) {
            p.dropped += 1;
            let dropped = p.dropped;
            if kind == "op.submit" {
                let o = msg.get("op");
                let f = obj("op.rejected").with_opt("sessionId", o.get_opt("sessionId").cloned()).with_opt("operationId", o.get_opt("operationId").cloned()).with_opt("entityId", o.get_opt("entityId").cloned()).with("code", "rate-limited");
                core.reply(pid, f);
            } else {
                let mut e = obj("error").with("code", "rate-limited");
                if let Some(r) = clean_req_id(msg.get("reqId")) {
                    e.set("reqId", r.into());
                }
                core.reply(pid, e);
            }
            if dropped > 2000 {
                violate(core, pid, out, 1008);
                return true;
            }
            return false;
        }
    }
    core.handle_message_guarded(pid, msg);
    false
}

/// Kinds whose bytes the per-socket byte budget does not count: each has its own size bound and
/// pool (imports, project objects, mission files, a replica's push).
const UPLOAD_KINDS: [&str; 4] = ["session.import", "object.put", "mfile.put", "project.push"];

/// Timer thread: due tasks, sweep, autosave.
pub fn run_timers(shared: Shared) {
    loop {
        std::thread::sleep(Duration::from_millis(25));
        let mut core = lock(&shared);
        if core.shutting_down {
            return;
        }
        crate::net::cork();
        let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| core.tick()));
        let writers = core.writers.clone();
        unlock(core);
        crate::net::uncork();
        writers.watch(writers.now_ms());
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// Opens an event stream on a loopback socket pair: the server half runs serve_events in a
    /// thread, the test reads the client half. Dropping the sender ends the stream.
    fn event_stream(every: Duration) -> (TcpStream, std::sync::mpsc::Sender<String>, std::thread::JoinHandle<()>) {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let client = TcpStream::connect(l.local_addr().unwrap()).unwrap();
        let (server, _) = l.accept().unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        let h = std::thread::spawn(move || serve_events(server, 200, &[], rx, every));
        client.set_read_timeout(Some(Duration::from_millis(50))).unwrap();
        (client, tx, h)
    }

    /// Reads what arrived on `s` for `ms`, appended to `into`, with the time of each chunk.
    fn read_for(s: &mut TcpStream, ms: u64, into: &mut Vec<(Instant, String)>) {
        let t0 = Instant::now();
        let mut buf = [0u8; 4096];
        while t0.elapsed() < Duration::from_millis(ms) {
            match s.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => into.push((Instant::now(), String::from_utf8_lossy(&buf[..n]).into_owned())),
                Err(_) => {}
            }
        }
    }

    /// Each stream keeps its own silence clock. With one shared tick counter, several open streams
    /// would send keep-alives from whichever thread drew the 20th tick, and an idle stream could
    /// wait far past the period (or forever) for its own.
    #[test]
    fn every_event_stream_gets_its_own_keep_alive() {
        let every = Duration::from_millis(300);
        let mut streams: Vec<_> = (0..4).map(|_| event_stream(every)).collect();
        let t0 = Instant::now();
        let mut got: Vec<Vec<(Instant, String)>> = vec![Vec::new(); streams.len()];
        // Round-robin reads, 4 periods long.
        while t0.elapsed() < every * 4 {
            for (i, (c, _, _)) in streams.iter_mut().enumerate() {
                read_for(c, 10, &mut got[i]);
            }
        }
        for (i, g) in got.iter().enumerate() {
            let alive: Vec<&Instant> = g.iter().filter(|(_, t)| t.contains(": keep-alive")).map(|(at, _)| at).collect();
            assert!(alive.len() >= 2, "stream {i} got {} keep-alives in 4 periods: {g:?}", alive.len());
            assert!(alive.len() <= 5, "stream {i} got {} keep-alives in 4 periods", alive.len());
        }
        for (c, tx, h) in streams.drain(..) {
            drop(tx);
            h.join().unwrap();
            drop(c);
        }
    }

    /// An event is traffic: the next keep-alive waits a whole period of silence after it.
    #[test]
    fn an_event_restarts_the_silence_clock() {
        let every = Duration::from_millis(400);
        let (mut c, tx, h) = event_stream(every);
        let mut got = Vec::new();
        read_for(&mut c, 50, &mut got); // the head
        for _ in 0..5 {
            std::thread::sleep(every / 2);
            tx.send("data: x\n\n".into()).unwrap();
        }
        let sent_last = Instant::now();
        read_for(&mut c, (every.as_millis() * 2) as u64, &mut got);
        let alive: Vec<Instant> = got.iter().filter(|(_, t)| t.contains(": keep-alive")).map(|(at, _)| *at).collect();
        assert_eq!(alive.iter().filter(|at| **at < sent_last).count(), 0, "no keep-alive while events flow every half period: {got:?}");
        let first = alive.first().unwrap_or_else(|| panic!("a keep-alive after a quiet period: {got:?}"));
        assert!(first.duration_since(sent_last) + Duration::from_millis(60) >= every, "a whole period after the last event: {:?}", first.duration_since(sent_last));
        drop(tx);
        h.join().unwrap();
    }

    #[test]
    fn http_gate_caps_per_ip_and_total() {
        let g = Arc::new(HttpGate::default());
        let mut held: Vec<HttpSlot> = (0..MAX_HTTP_CONNS_PER_IP).map(|_| g.enter("203.0.113.9", false).unwrap()).collect();
        assert!(g.enter("203.0.113.9", false).is_none(), "per-IP cap");
        assert!(g.enter("203.0.113.10", false).is_some(), "another address still enters");
        held.pop();
        assert!(g.enter("203.0.113.9", false).is_some(), "a released slot is reusable");
        drop(held);
        // The loopback has its own cap (a tunnel brings everyone in from there).
        let lo: Vec<HttpSlot> = (0..MAX_HTTP_CONNS_LOOPBACK).map(|_| g.enter("127.0.0.1", true).unwrap()).collect();
        assert!(g.enter("127.0.0.1", true).is_none(), "loopback cap");
        let others: Vec<HttpSlot> = (0..MAX_HTTP_CONNS - MAX_HTTP_CONNS_LOOPBACK).map(|i| g.enter(&format!("198.51.{}.{}", i / 100, i % 100), false).unwrap()).collect();
        assert!(g.enter("198.51.100.1", false).is_none(), "total cap");
        drop(lo);
        drop(others);
        assert_eq!(g.inner.lock().unwrap().0, 0);
        // An IPv6 /64 is one address: walking the low 64 bits gains nothing.
        let v6: Vec<HttpSlot> = (0..MAX_HTTP_CONNS_PER_IP).map(|i| g.enter(&format!("2001:db8:1:2::{:x}", i + 1), false).unwrap()).collect();
        assert!(g.enter("2001:db8:1:2:ffff::9", false).is_none(), "the /64 is full");
        assert!(g.enter("2001:db8:1:3::1", false).is_some(), "the next /64 is another line");
        drop(v6);
        // A tunnel request moves to its player's own bucket once the head is read.
        let mut t = g.enter("127.0.0.1", true).unwrap();
        assert!(t.rekey("tun:203.0.113.7"));
        assert_eq!(g.inner.lock().unwrap().1.get("tun:203.0.113.7").copied(), Some(1));
        assert_eq!(g.inner.lock().unwrap().1.get("127.0.0.1").copied(), None);
        drop(t);
        assert_eq!(g.inner.lock().unwrap().0, 0);
    }

    pub(crate) fn test_core(tag: &str) -> Core {
        let dir = std::env::temp_dir().join(format!("eem-rs-{}-{}-{}", tag, std::process::id(), now_ms() as u64));
        Core::new(Opts {
            local_api_write: false,
            metrics_window_ms: 60000.0,
            port: 0,
            data_dir: dir,
            admin_token: String::new(),
            mode: "local".into(),
            require_password: false,
            server_locked: false,
            server_allow_list: false,
            max_connections: 100,
            max_connections_per_ip: 100,
            max_sessions: 100,
            max_players_cap: 16,
            slow_socket_bytes: 1000,
            session_max_bytes: 64 * 1024 * 1024,
            bytes_per_sec: 1024.0 * 1024.0,
            bytes_burst: 16.0 * 1024.0 * 1024.0,
            msg_per_sec: 1000.0,
            msg_burst: 1000.0,
            ping_ms: 30000.0,
            idle_session_ms: 600000.0,
            lock_ttl_ms: 30000.0,
            lock_idle_ms: 15000.0,
            heal_min_ms: 0.0,
            embedded: false,
            auto_snapshot_gap_ms: 120000.0,
            sweep_ms: 0.0,
            object_gc_every_ms: 600_000.0,
            object_grace_ms: 3_600_000.0,
            upload_idle_ms: crate::project::UPLOAD_IDLE_MS,
            max_data_bytes: 0,
            retention_days: 0,
            bind: "127.0.0.1".into(),
            token_files: vec![],
            admin_key_source: "none",
            allowed_hosts: vec![],
            public_urls: vec![],
            commit_min_gap_ms: 2000.0,
            checkpoint_gap_ms: 120000.0,
            checkpoint_every_ops: 100,
            move_deadline_ms: 30000.0,
            loopback: false,
            info: Obj::new(),
        })
    }

    /// A websocket peer whose frames stay queued (no socket attached).
    pub fn test_peer(core: &mut Core) -> (u64, Arc<Outbox>) {
        let out = Arc::new(Outbox::default());
        let pid = core.next_peer_id;
        core.next_peer_id += 1;
        let mut p = Peer::new(pid, out.clone(), true);
        p.slow_bytes = core.o.slow_socket_bytes;
        p.local = true;
        core.peers.insert(pid, p);
        (pid, out)
    }

    pub fn frames(out: &Outbox) -> Vec<crate::json::Value> {
        out.take_frames()
            .iter()
            .filter_map(|f| {
                let (len, off) = match f[1] & 0x7f {
                    126 => (u16::from_be_bytes([f[2], f[3]]) as usize, 4),
                    127 => (u64::from_be_bytes(f[2..10].try_into().unwrap()) as usize, 10),
                    n => (n as usize, 2),
                };
                crate::json::parse(std::str::from_utf8(&f[off..off + len]).ok()?).ok()
            })
            .collect()
    }

    fn kinds(out: &Outbox) -> Vec<String> {
        frames(out).iter().filter_map(|v| v.str_of("kind").map(String::from)).collect()
    }

    pub fn msg(core: &mut Core, pid: u64, text: &str) {
        core.handle_message_guarded(pid, crate::json::parse(text).unwrap());
    }

    #[test]
    fn slow_sockets_skip_presence_and_live_but_get_ops() {
        let mut core = test_core("slow");
        let (a, out_a) = test_peer(&mut core);
        let (b, out_b) = test_peer(&mut core);
        msg(&mut core, a, r#"{"v":1,"kind":"session.join","sessionId":"sess_slow","clientId":"cli_slowA","name":"A","since":0}"#);
        msg(&mut core, b, r#"{"v":1,"kind":"session.join","sessionId":"sess_slow","clientId":"cli_slowB","name":"B","since":0}"#);
        assert!(kinds(&out_b).iter().any(|k| k == "session.state"), "B joined");
        kinds(&out_a);
        let presence = |k: &String| k == "presence.state" || k == "presence.delta";

        out_b.fake_backlog(5000);
        msg(&mut core, a, r#"{"v":1,"kind":"presence.update","sessionId":"sess_slow","camera":[[7,7,7],[0,1,0]]}"#);
        core.broadcast_presence("sess_slow");
        msg(&mut core, a, r#"{"v":1,"kind":"live.update","sessionId":"sess_slow","phase":"drag","items":[{"entityId":"ent_x","pos":[1,2,3],"rot":[0,0,0]}]}"#);
        for i in 0..5 {
            msg(&mut core, a, &format!(r#"{{"v":1,"kind":"op.submit","op":{{"operationId":"op_slow_{i}","clientId":"cli_slowA","sessionId":"sess_slow","revision":0,"baseRevision":0,"entityId":"ent_slow_{i}","type":"entity.create","payload":{{"kind":"Object","class":"B_Soldier_F","position":[{i},0,0],"rotation":[0,0,0]}},"timestamp":1}}}}"#));
        }
        let got = kinds(&out_b);
        assert!(!got.iter().any(presence), "presence is not sent to a slow socket: {got:?}");
        assert!(!got.iter().any(|k| k == "live.state"), "live is not sent to a slow socket: {got:?}");
        assert_eq!(got.iter().filter(|k| *k == "op.broadcast").count(), 5, "ops always reach it: {got:?}");
        assert!(core.stats.dropped_ephemeral >= 2);

        out_b.fake_backlog(0);
        msg(&mut core, a, r#"{"v":1,"kind":"presence.update","sessionId":"sess_slow","camera":[[8,8,8],[0,1,0]]}"#);
        core.broadcast_presence("sess_slow");
        assert!(kinds(&out_b).iter().any(presence), "presence resumes once the queue drains");
        core.close_all();
        let _ = std::fs::remove_dir_all(&core.o.data_dir);
    }

    #[test]
    fn a_peer_whose_writer_gave_up_is_detached() {
        let mut core = test_core("gone");
        let (a, _out_a) = test_peer(&mut core);
        let (b, out_b) = test_peer(&mut core);
        msg(&mut core, a, r#"{"v":1,"kind":"session.join","sessionId":"sess_gone","clientId":"cli_a","name":"A","since":0}"#);
        msg(&mut core, b, r#"{"v":1,"kind":"session.join","sessionId":"sess_gone","clientId":"cli_b","name":"B","since":0}"#);
        out_b.close();
        core.sweep();
        assert!(!core.peers.contains_key(&b));
        assert!(!core.sess("sess_gone").unwrap().clients.get("cli_b").map(|c| c.connected).unwrap_or(true), "B shows as disconnected");
        assert!(core.peers.contains_key(&a));
        core.close_all();
        let _ = std::fs::remove_dir_all(&core.o.data_dir);
    }

    #[test]
    fn heads_parse_strictly() {
        let h = parse_head(b"GET /a?b=1 HTTP/1.1\r\nHost: x\r\nX-A: 1\r\nx-a: 2\r\nHost: y").unwrap();
        assert_eq!((h.method.as_str(), h.target.as_str()), ("GET", "/a?b=1"));
        assert_eq!(hget(&h.headers, "x-a"), Some("1, 2"));
        assert_eq!(hget(&h.headers, "host"), Some("x"), "a repeated Host keeps the first, as Node");
        for bad in [&b"GET /\r\n"[..], b"GET  / HTTP/1.1", b"G3T / HTTP/1.1", b"GET / FTP/1.0", b"GET / HTTP/1.1\r\n: x", b"GET / HTTP/1.1\r\nA B: c", b"GET / HTTP/1.1\r\nHost: \xc3"] {
            assert!(parse_head(bad).is_none(), "{:?}", String::from_utf8_lossy(bad));
        }
    }

    /// Request smuggling shapes: Transfer-Encoding with Content-Length, or two Content-Lengths
    /// that disagree. Picking one reading (Transfer-Encoding, or the first length) lets a proxy
    /// that picked the other see a second request; both are refused (400), as Node refuses them. A repeated identical length is harmless and passes.
    #[test]
    fn conflicting_framing_400() {
        for bad in [&b"POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 5\r\nTransfer-Encoding: chunked"[..], b"POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 5\r\nContent-Length: 50"] {
            assert!(parse_head(bad).is_none(), "{:?}", String::from_utf8_lossy(bad));
        }
        let h = parse_head(b"POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 5\r\nContent-Length: 5").unwrap();
        assert_eq!(hget(&h.headers, "content-length"), Some("5"));
    }

    /// One merge that takes the whole folding budget (a slow PC) must not have its author's next
    /// request refused; the same cost asked for in a loop is.
    #[test]
    fn one_costly_request_does_not_refuse_the_next() {
        use crate::handlers::{FOLD_BUDGET_MS, FOLD_FREE};
        let mut c = test_core("fold");
        c.fold_charge("s|a".into(), FOLD_BUDGET_MS * 10.0);
        assert!(!c.fold_refused("s|a", FOLD_BUDGET_MS));
        for _ in 1..FOLD_FREE {
            c.fold_charge("s|a".into(), 2.0);
        }
        assert!(c.fold_refused("s|a", FOLD_BUDGET_MS), "a loop is bounded");
        assert!(!c.fold_refused("s|b", FOLD_BUDGET_MS), "nobody else pays for it");
    }
}
