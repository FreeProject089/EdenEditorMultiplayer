//! Server metrics (docs/dev/diagnostics.md, "Server metrics"): one `[EEM] perf server window` line
//! a minute in the log, refusals by error code, per-session and per-client figures, the same object
//! at `GET /admin/api/metrics`, and a capture of one row a second.
//!
//! The lines follow the game's grammar (`[EEM] <level> <component> <message> key=value ...`), so
//! tools/report_read.cjs reads them. They hold counts, times, session ids and client ids only: no
//! player name, no address, no join code. Error codes become keys with `-` turned into `_`
//! (`op_denied=3`), since the grammar's keys are `[A-Za-z_][\w.]*`.

use crate::json::{Obj, Value};
use crate::limits::now_ms;
use crate::server::Core;
use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::Ordering;

/// Nanoseconds spent in `crypto::sha256` since start.
pub use crate::crypto::HASH_NS;

/// Cumulative counters; a window is the difference between two copies.
#[derive(Default, Clone)]
pub struct Totals {
    pub frames_in: u64,
    pub bytes_in: u64,
    pub frames_out: u64,
    pub bytes_out: u64,
    pub ops_in: u64,
    pub ops_out: u64,
    pub hash_ns: u64,
    pub refusals: BTreeMap<String, u64>,
}

#[derive(Default, Clone)]
struct SessWin {
    ops: u64,
    slow_ms: f64,
    slow_type: String,
    snapshot_ms: f64,
    merge_ms: f64,
}

#[derive(Default)]
struct Timing {
    op_n: u64,
    op_sum: f64,
    op_max: f64,
    snapshot_ms: f64,
    merge_ms: f64,
    queue_max: usize,
}

pub struct Metrics {
    pub window_ms: f64,
    start: f64,
    base: Totals,
    t: Timing,
    sess: HashMap<String, SessWin>,
    last_sample: f64,
    /// The last whole window, as the endpoint shows it.
    last: Value,
    capture: Option<Capture>,
    rows: Vec<Value>,
}

struct Capture {
    until: f64,
    next: f64,
    t: u32,
    prev: Totals,
    op_max: f64,
    queue_max: usize,
}

impl Metrics {
    pub fn new(window_ms: f64) -> Metrics {
        Metrics { window_ms, start: now_ms(), base: Totals::default(), t: Timing::default(), sess: HashMap::new(), last_sample: 0.0, last: Value::Null, capture: None, rows: Vec::new() }
    }
}

/// A value as the grammar wants it: quoted when empty or when it holds a space or `=`, with `"`
/// turned into `'` (the grammar has no escape).
fn val(s: &str) -> String {
    if s.is_empty() || s.contains(' ') || s.contains('=') {
        format!("\"{}\"", s.replace('"', "'"))
    } else {
        s.to_string()
    }
}

fn ms(x: f64) -> String {
    let r = (x * 10.0).round() / 10.0;
    crate::json::num_to_string(r)
}

fn key_of(code: &str) -> String {
    let k: String = code.chars().map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '.' { c } else { '_' }).collect();
    if k.chars().next().map(|c| c.is_ascii_alphabetic() || c == '_').unwrap_or(false) {
        k
    } else {
        format!("_{}", k)
    }
}

fn diff(a: &Totals, b: &Totals) -> Totals {
    let mut r = BTreeMap::new();
    for (k, v) in &a.refusals {
        let d = v - b.refusals.get(k).copied().unwrap_or(0);
        if d > 0 {
            r.insert(k.clone(), d);
        }
    }
    Totals {
        frames_in: a.frames_in - b.frames_in,
        bytes_in: a.bytes_in - b.bytes_in,
        frames_out: a.frames_out - b.frames_out,
        bytes_out: a.bytes_out - b.bytes_out,
        ops_in: a.ops_in - b.ops_in,
        ops_out: a.ops_out - b.ops_out,
        hash_ns: a.hash_ns - b.hash_ns,
        refusals: r,
    }
}

impl Core {
    fn totals(&self) -> Totals {
        let mut t = self.stats.totals.clone();
        t.hash_ns = HASH_NS.load(Ordering::Relaxed);
        t
    }

    fn clients_now(&self) -> usize {
        self.peers.values().filter(|p| p.is_ws && p.alive && p.client_id.is_some()).count()
    }

    fn queue_now(&self) -> usize {
        self.peers.values().filter(|p| p.is_ws && p.alive).map(|p| p.out.queued()).max().unwrap_or(0)
    }

    /// One handled message: op and merge times, per session. Snapshots come in through
    /// metrics_snapshot_ms; any other kind is ignored.
    pub fn metrics_note(&mut self, sid: Option<&str>, kind: &str, op_type: &str, took_ms: f64) {
        let m = &mut self.metrics;
        match kind {
            "op.submit" => {
                m.t.op_n += 1;
                m.t.op_sum += took_ms;
                m.t.op_max = m.t.op_max.max(took_ms);
                if let Some(c) = m.capture.as_mut() {
                    c.op_max = c.op_max.max(took_ms);
                }
            }
            "branch.merge" => m.t.merge_ms = m.t.merge_ms.max(took_ms),
            _ => return,
        }
        if let Some(sid) = sid {
            let s = m.sess.entry(sid.to_string()).or_default();
            if kind == "op.submit" {
                s.ops += 1;
                if took_ms >= s.slow_ms {
                    s.slow_ms = took_ms;
                    s.slow_type = op_type.chars().take(40).collect();
                }
            } else {
                s.merge_ms = s.merge_ms.max(took_ms);
            }
        }
    }

    pub fn metrics_snapshot_ms(&mut self, sid: &str, took_ms: f64) {
        self.metrics.t.snapshot_ms = self.metrics.t.snapshot_ms.max(took_ms);
        let s = self.metrics.sess.entry(sid.to_string()).or_default();
        s.snapshot_ms = s.snapshot_ms.max(took_ms);
    }

    /// Called by the timer thread, under the state lock: samples the queues once a second (the
    /// deepest send queue, in bytes), writes capture rows and the minute line.
    pub fn metrics_tick(&mut self, now: f64) {
        if now - self.metrics.last_sample >= 1000.0 {
            self.metrics.last_sample = now;
            let q = self.queue_now();
            self.metrics.t.queue_max = self.metrics.t.queue_max.max(q);
            if let Some(c) = self.metrics.capture.as_mut() {
                c.queue_max = c.queue_max.max(q);
            }
        }
        if let Some(c) = self.metrics.capture.as_ref() {
            if now >= c.next {
                self.capture_row(now);
            }
        }
        if now - self.metrics.start >= self.metrics.window_ms {
            self.window_line(now);
        }
    }

    fn capture_row(&mut self, now: f64) {
        let tot = self.totals();
        let clients = self.clients_now();
        let q = self.queue_now();
        let Some(c) = self.metrics.capture.as_mut() else { return };
        c.t += 1;
        let d = diff(&tot, &c.prev);
        let row = Obj::new()
            .with("t", c.t)
            .with("opsIn", d.ops_in as f64)
            .with("opsOut", d.ops_out as f64)
            .with("framesIn", d.frames_in as f64)
            .with("framesOut", d.frames_out as f64)
            .with("bytesIn", d.bytes_in as f64)
            .with("bytesOut", d.bytes_out as f64)
            .with("maxOpMs", (c.op_max * 10.0).round() / 10.0)
            .with("clients", clients)
            .with("queueMax", c.queue_max.max(q));
        let line = format!(
            "[EEM] perf server capture t={} opsIn={} opsOut={} framesIn={} framesOut={} bytesIn={} bytesOut={} maxOpMs={} clients={} queueMax={}",
            c.t, d.ops_in, d.ops_out, d.frames_in, d.frames_out, d.bytes_in, d.bytes_out, ms(c.op_max), clients, c.queue_max.max(q)
        );
        c.prev = tot;
        c.op_max = 0.0;
        c.queue_max = 0;
        c.next += 1000.0;
        let done = now >= c.until;
        self.metrics.rows.push(Value::Obj(row));
        crate::logging::perf_line(&line);
        if done {
            self.metrics.capture = None;
            crate::logging::perf_line(&format!("[EEM] perf server capture done rows={}", self.metrics.rows.len()));
        }
    }

    fn window_line(&mut self, now: f64) {
        let tot = self.totals();
        let d = diff(&tot, &self.metrics.base);
        let dur = ((now - self.metrics.start) / 1000.0).round().max(1.0);
        let t = std::mem::take(&mut self.metrics.t);
        let sess = std::mem::take(&mut self.metrics.sess);
        let q = t.queue_max.max(self.queue_now());
        let refusals: u64 = d.refusals.values().sum();
        let avg = if t.op_n > 0 { t.op_sum / t.op_n as f64 } else { 0.0 };
        let (sessions, clients) = (self.sessions.sessions.len(), self.clients_now());
        crate::logging::perf_line(&format!(
            "[EEM] perf server window dur={} sessions={} clients={} opsIn={} opsOut={} framesIn={} framesOut={} bytesIn={} bytesOut={} maxOpMs={} avgOpMs={} snapshotMs={} mergeMs={} hashMs={} queueMax={} refusals={}",
            dur, sessions, clients, d.ops_in, d.ops_out, d.frames_in, d.frames_out, d.bytes_in, d.bytes_out, ms(t.op_max), ms(avg), ms(t.snapshot_ms), ms(t.merge_ms), ms(d.hash_ns as f64 / 1e6), q, refusals
        ));
        if !d.refusals.is_empty() {
            let kv: Vec<String> = d.refusals.iter().map(|(k, v)| format!("{}={}", key_of(k), v)).collect();
            crate::logging::perf_line(&format!("[EEM] perf server refusals {}", kv.join(" ")));
        }
        let rows = self.session_rows(&sess, dur);
        // Busy sessions only in the log, ten at most (the endpoint lists them all).
        let busy = |r: &&Value| ["opsPerSec", "snapshotMs", "mergeMs"].iter().any(|k| r.get(k).as_f64().unwrap_or(0.0) > 0.0);
        for r in rows.iter().filter(busy).take(10) {
            crate::logging::perf_line(&format!(
                "[EEM] perf server session sid={} clients={} revision={} opsPerSec={} slowOpMs={} slowOp={} snapshotMs={} mergeMs={}",
                val(r.str_of("sessionId").unwrap_or("")),
                crate::json::js_string(r.get("clients")),
                crate::json::js_string(r.get("revision")),
                crate::json::js_string(r.get("opsPerSec")),
                crate::json::js_string(r.get("slowOpMs")),
                val(r.str_of("slowOp").unwrap_or("")),
                crate::json::js_string(r.get("snapshotMs")),
                crate::json::js_string(r.get("mergeMs")),
            ));
        }
        for c in self.client_rows().iter().filter(|c| c.get("queue").as_f64().unwrap_or(0.0) > 0.0 || c.get("dropped").as_f64().unwrap_or(0.0) > 0.0).take(10) {
            crate::logging::perf_line(&format!(
                "[EEM] perf server client cid={} sid={} queue={} dropped={} pongMs={}",
                val(c.str_of("clientId").unwrap_or("")),
                val(c.str_of("sessionId").unwrap_or("")),
                crate::json::js_string(c.get("queue")),
                crate::json::js_string(c.get("dropped")),
                crate::json::js_string(c.get("pongMs")),
            ));
        }
        let mut refo = Obj::new();
        for (k, v) in &d.refusals {
            refo.set(k, (*v as f64).into());
        }
        self.metrics.last = Value::Obj(
            Obj::new()
                .with("dur", dur)
                .with("sessions", sessions)
                .with("clients", clients)
                .with("opsIn", d.ops_in as f64)
                .with("opsOut", d.ops_out as f64)
                .with("framesIn", d.frames_in as f64)
                .with("framesOut", d.frames_out as f64)
                .with("bytesIn", d.bytes_in as f64)
                .with("bytesOut", d.bytes_out as f64)
                .with("maxOpMs", (t.op_max * 10.0).round() / 10.0)
                .with("avgOpMs", (avg * 10.0).round() / 10.0)
                .with("snapshotMs", (t.snapshot_ms * 10.0).round() / 10.0)
                .with("mergeMs", (t.merge_ms * 10.0).round() / 10.0)
                .with("hashMs", (d.hash_ns as f64 / 1e5).round() / 10.0)
                .with("queueMax", q)
                .with("refusals", refusals as f64)
                .with("refusalsByCode", Value::Obj(refo))
                .with("sessionsDetail", Value::Arr(rows)),
        );
        self.metrics.start = now;
        self.metrics.base = tot;
    }

    fn session_rows(&self, sess: &HashMap<String, SessWin>, dur: f64) -> Vec<Value> {
        let mut ids: Vec<&String> = self.sessions.sessions.key_list().iter().filter_map(|k| self.sessions.sessions.get(k).map(|s| &s.session_id)).collect();
        ids.sort_by(|a, b| sess.get(*b).map(|x| x.ops).unwrap_or(0).cmp(&sess.get(*a).map(|x| x.ops).unwrap_or(0)).then(a.cmp(b)));
        ids.iter()
            .map(|sid| {
                let s = self.sess(sid).unwrap();
                let w = sess.get(*sid).cloned().unwrap_or_default();
                Value::Obj(
                    Obj::new()
                        .with("sessionId", sid.as_str())
                        .with("clients", crate::lobby::connected_count(s))
                        .with("revision", s.revision)
                        .with("opsPerSec", ((w.ops as f64 / dur.max(1.0)) * 100.0).round() / 100.0)
                        .with("slowOpMs", (w.slow_ms * 10.0).round() / 10.0)
                        .with("slowOp", w.slow_type.as_str())
                        .with("snapshotMs", (w.snapshot_ms * 10.0).round() / 10.0)
                        .with("mergeMs", (w.merge_ms * 10.0).round() / 10.0),
                )
            })
            .collect()
    }

    fn client_rows(&self) -> Vec<Value> {
        let mut ids: Vec<u64> = self.peers.keys().copied().collect();
        ids.sort_unstable();
        ids.iter()
            .filter_map(|id| {
                let p = &self.peers[id];
                if !p.is_ws || !p.alive {
                    return None;
                }
                let cid = p.client_id.clone()?;
                Some(Value::Obj(
                    Obj::new()
                        .with("clientId", cid)
                        .with("sessionId", p.session_id.clone().unwrap_or_default())
                        .with("queue", p.out.queued())
                        .with("dropped", p.dropped as f64 + p.dropped_frames as f64)
                        .with("pongMs", if p.pong_ms >= 0.0 { Value::from((p.pong_ms * 10.0).round() / 10.0) } else { Value::Null }),
                ))
            })
            .collect()
    }

    /// `GET /admin/api/metrics`: the window so far, the last whole one, sessions, clients, capture.
    /// The route sits behind the admin token; a join code is refused there.
    pub fn metrics_json(&mut self) -> Value {
        let now = now_ms();
        let tot = self.totals();
        let d = diff(&tot, &self.metrics.base);
        let mut refo = Obj::new();
        for (k, v) in &d.refusals {
            refo.set(k, (*v as f64).into());
        }
        let mut all = Obj::new();
        for (k, v) in &tot.refusals {
            all.set(k, (*v as f64).into());
        }
        let dur = ((now - self.metrics.start) / 1000.0).max(0.001);
        let t = &self.metrics.t;
        let current = Obj::new()
            .with("dur", (dur * 10.0).round() / 10.0)
            .with("opsIn", d.ops_in as f64)
            .with("opsOut", d.ops_out as f64)
            .with("framesIn", d.frames_in as f64)
            .with("framesOut", d.frames_out as f64)
            .with("bytesIn", d.bytes_in as f64)
            .with("bytesOut", d.bytes_out as f64)
            .with("maxOpMs", (t.op_max * 10.0).round() / 10.0)
            .with("avgOpMs", if t.op_n > 0 { ((t.op_sum / t.op_n as f64) * 10.0).round() / 10.0 } else { 0.0 })
            .with("snapshotMs", (t.snapshot_ms * 10.0).round() / 10.0)
            .with("mergeMs", (t.merge_ms * 10.0).round() / 10.0)
            .with("hashMs", (d.hash_ns as f64 / 1e5).round() / 10.0)
            .with("queueMax", t.queue_max.max(self.queue_now()))
            .with("refusals", Value::Obj(refo));
        let sess = self.metrics.sess.clone();
        let cap = match &self.metrics.capture {
            Some(c) => Obj::new().with("running", true).with("leftMs", (c.until - now).max(0.0).round()),
            None => Obj::new().with("running", false),
        };
        Value::Obj(
            Obj::new()
                .with("ok", true)
                .with("windowMs", self.metrics.window_ms)
                .with("sessions", self.sessions.sessions.len())
                .with("clients", self.clients_now())
                .with("current", current)
                .with("last", self.metrics.last.clone())
                .with("refusalsTotal", Value::Obj(all))
                .with("sessionsDetail", Value::Arr(self.session_rows(&sess, dur)))
                .with("clientsDetail", Value::Arr(self.client_rows()))
                .with("capture", cap.with("rows", Value::Arr(self.metrics.rows.clone()))),
        )
    }

    /// Starts (5 to 60 s, default 30) or stops a capture; a new one clears the old rows.
    pub fn metrics_capture(&mut self, seconds: Option<f64>, stop: bool) -> Value {
        if stop {
            let was = self.metrics.capture.take().is_some();
            return Value::Obj(Obj::new().with("ok", true).with("stopped", was).with("rows", self.metrics.rows.len()));
        }
        let s = seconds.unwrap_or(30.0).round().clamp(5.0, 60.0);
        let now = now_ms();
        let prev = self.totals();
        self.metrics.rows.clear();
        self.metrics.capture = Some(Capture { until: now + s * 1000.0, next: now + 1000.0, t: 0, prev, op_max: 0.0, queue_max: 0 });
        crate::logging::perf_line(&format!("[EEM] perf server capture start seconds={}", s));
        Value::Obj(Obj::new().with("ok", true).with("seconds", s))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_and_values_fit_the_grammar() {
        assert_eq!(key_of("op-denied"), "op_denied");
        assert_eq!(key_of("1bad"), "_1bad");
        assert_eq!(val("a b\"c"), "\"a b'c\"");
        assert_eq!(val("sess_1"), "sess_1");
        assert_eq!(ms(1.26), "1.3");
    }
}
