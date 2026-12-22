//! Structured log (port of logging.ts): one JSON record per line with a stable `event` name, on
//! stdout (a human line unless EEM_LOG_JSON=1) and in `<data>/eem-server.log`, rotated at 8 MiB,
//! three kept. Plus crash dumps under `<data>/crash`. Keep event names stable: people grep logs
//! by them, and a renamed event silently breaks their searches.

use crate::json::{self, Obj, Value};
use std::io::Write;
use std::path::PathBuf;
use std::sync::Mutex;

const MAX_BYTES: u64 = 8 * 1024 * 1024;
const KEEP: u32 = 3;
/// Keys whose value never reaches a log line, at any depth, compared case-insensitively.
const SECRET_KEYS: [&str; 7] = ["password", "passwd", "pass", "hash", "salt", "token", "authorization"];
/// Keys that hold a session id. A session without a password is joined by its id alone, so below
/// debug level a log line carries a fingerprint instead (`#` and 8 hex of its sha256): lines of
/// one session still match each other, and a log shared in a bug report opens no session.
const ID_KEYS: [&str; 2] = ["sessionid", "session"];

/// The fingerprint a session id is logged as below debug level.
pub fn id_print(id: &str) -> String {
    if id.is_empty() {
        return String::new();
    }
    format!("#{}", &crate::crypto::sha256_hex(id.as_bytes())[..8])
}

struct State {
    min: u8,
    file: Option<PathBuf>,
    crash_dir: Option<PathBuf>,
}

static STATE: Mutex<State> = Mutex::new(State { min: 20, file: None, crash_dir: None });
static STARTED: std::sync::OnceLock<std::time::Instant> = std::sync::OnceLock::new();

fn level_num(l: &str) -> Option<u8> {
    match l {
        "debug" => Some(10),
        "info" => Some(20),
        "warn" => Some(30),
        "error" => Some(40),
        _ => None,
    }
}

pub fn init(data_dir: &std::path::Path) {
    STARTED.get_or_init(std::time::Instant::now);
    let mut s = STATE.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(n) = std::env::var("EEM_LOG_LEVEL").ok().as_deref().and_then(level_num) {
        s.min = n;
    }
    let _ = std::fs::create_dir_all(data_dir);
    let crash = data_dir.join("crash");
    let _ = std::fs::create_dir_all(&crash);
    s.crash_dir = Some(crash);
    s.file = Some(data_dir.join("eem-server.log"));
}

pub fn set_level(l: &str) {
    if let Some(n) = level_num(l) {
        STATE.lock().unwrap_or_else(|e| e.into_inner()).min = n;
    }
}

pub fn file_path() -> String {
    STATE.lock().unwrap_or_else(|e| e.into_inner()).file.as_ref().map(|p| p.to_string_lossy().to_string()).unwrap_or_default()
}

pub fn uptime_sec() -> u64 {
    STARTED.get_or_init(std::time::Instant::now).elapsed().as_secs_f64().round() as u64
}

/// A copy with secret-looking keys replaced. Bounded (depth 6, 50 items per array) so a hostile
/// payload cannot make logging cost more than the operation being logged.
pub fn redact(v: &Value, depth: usize) -> Value {
    if depth > 6 {
        return Value::Str("[deep]".into());
    }
    match v {
        Value::Arr(a) => Value::Arr(a.iter().take(50).map(|x| redact(x, depth + 1)).collect()),
        Value::Obj(o) => {
            let mut out = Obj::new();
            for (k, x) in o.iter() {
                let lk = k.to_ascii_lowercase();
                out.set(k, if SECRET_KEYS.contains(&lk.as_str()) { Value::Str("[redacted]".into()) } else { redact(x, depth + 1) });
            }
            Value::Obj(out)
        }
        other => other.clone(),
    }
}

/// UTC timestamp formatted like Date.prototype.toISOString.
pub fn iso_time(ms: f64) -> String {
    let ms = ms as i64;
    let secs = ms.div_euclid(1000);
    let milli = ms.rem_euclid(1000);
    let days = secs.div_euclid(86400);
    let sod = secs.rem_euclid(86400);
    let z = days + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    format!("{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z", y, m, d, sod / 3600, (sod / 60) % 60, sod % 60, milli)
}

fn rotate(file: &PathBuf) {
    let Ok(md) = std::fs::metadata(file) else { return };
    if md.len() < MAX_BYTES {
        return;
    }
    let base = file.to_string_lossy().to_string();
    for i in (1..KEEP).rev() {
        let from = format!("{}.{}", base, i);
        if std::path::Path::new(&from).exists() {
            let _ = std::fs::rename(&from, format!("{}.{}", base, i + 1));
        }
    }
    let _ = std::fs::rename(file, format!("{}.1", base));
}

pub fn log(level: &str, event: &str, fields: Obj) {
    let Some(n) = level_num(level) else { return };
    let (file, debug) = {
        let s = STATE.lock().unwrap_or_else(|e| e.into_inner());
        if n < s.min {
            return;
        }
        (s.file.clone(), s.min <= 10)
    };
    let mut rec = Obj::new().with("ts", iso_time(crate::limits::now_ms())).with("level", level).with("event", event);
    if let Value::Obj(mut r) = redact(&Value::Obj(fields), 0) {
        if !debug {
            let ids: Vec<(String, String)> = r.iter().filter(|(k, _)| ID_KEYS.contains(&k.to_ascii_lowercase().as_str())).filter_map(|(k, v)| v.as_str().map(|s| (k.to_string(), id_print(s)))).collect();
            for (k, v) in ids {
                r.set(&k, Value::Str(v));
            }
        }
        rec.assign(&r);
    }
    let line = json::stringify(&Value::Obj(rec.clone()));
    let out = if std::env::var("EEM_LOG_JSON").ok().as_deref() == Some("1") {
        format!("{}\n", line)
    } else {
        let rest: Vec<String> = rec
            .iter()
            .filter(|(k, _)| *k != "ts" && *k != "level" && *k != "event")
            .map(|(k, v)| format!("{}={}", k, json::stringify(v)))
            .collect();
        format!(
            "{} {:<5} {}{}\n",
            rec.get("ts").and_then(|v| v.as_str()).unwrap_or(""),
            level.to_ascii_uppercase(),
            event,
            if rest.is_empty() { String::new() } else { format!(" {}", rest.join(" ")) }
        )
    };
    // JSON escapes the C0 controls; the C1 ones (0x9b is ESC [ in one character) reach a terminal
    // as they are, in a name anybody can pick.
    let out = out.replace(|c: char| c.is_control() && c != '\n', " ");
    let _ = std::io::stdout().write_all(out.as_bytes());
    if let Some(f) = file {
        // The lock is held across rotate and append: two threads rotating at once would rename
        // each other's files and lose lines.
        let _guard = STATE.lock().unwrap_or_else(|e| e.into_inner());
        rotate(&f);
        if let Ok(mut h) = std::fs::OpenOptions::new().create(true).append(true).open(&f) {
            let _ = h.write_all(format!("{}\n", line).as_bytes());
        }
    }
}

/// A `[EEM] perf ...` line (metrics.rs) as it is, on stdout and in the log file, at info level:
/// the game's grammar, so tools/report_read.cjs reads it.
pub fn perf_line(line: &str) {
    let file = {
        let s = STATE.lock().unwrap_or_else(|e| e.into_inner());
        if s.min > 20 {
            return;
        }
        s.file.clone()
    };
    let _ = std::io::stdout().write_all(format!("{}\n", line).as_bytes());
    if let Some(f) = file {
        let _guard = STATE.lock().unwrap_or_else(|e| e.into_inner());
        rotate(&f);
        if let Ok(mut h) = std::fs::OpenOptions::new().create(true).append(true).open(&f) {
            let _ = h.write_all(format!("{}\n", line).as_bytes());
        }
    }
}

pub fn info(e: &str, f: Obj) {
    log("info", e, f)
}
pub fn warn(e: &str, f: Obj) {
    log("warn", e, f)
}
pub fn error(e: &str, f: Obj) {
    log("error", e, f)
}
/// Writes a crash dump (always echoed on stderr, so a crash shows even with no data dir) and
/// returns its path, or '' when there is no data dir or the write failed.
pub fn dump_crash(message: &str, context: Obj) -> String {
    let now = crate::limits::now_ms();
    let ts = iso_time(now);
    let body = Obj::new()
        .with("kind", "eem-crash-dump")
        .with("v", 1)
        .with("ts", ts.clone())
        .with("uptimeSec", uptime_sec())
        .with("pid", std::process::id())
        .with("node", format!("v{}-rust", env!("CARGO_PKG_VERSION")))
        .with("platform", format!("{} {}", std::env::consts::OS, std::env::consts::ARCH))
        .with("host", "")
        .with("error", Obj::new().with("name", "panic").with("message", message).with("stack", message))
        .with("context", redact(&Value::Obj(context), 0));
    let text = json::stringify_pretty(&Value::Obj(body));
    let _ = std::io::stderr().write_all(format!("{}\n", text).as_bytes());
    let dir = STATE.lock().unwrap_or_else(|e| e.into_inner()).crash_dir.clone();
    let Some(dir) = dir else { return String::new() };
    let file = dir.join(format!("crash-{}.json", ts.replace([':', '.'], "-")));
    if std::fs::write(&file, text).is_err() {
        return String::new();
    }
    let p = file.to_string_lossy().to_string();
    error("crash.dump_written", Obj::new().with("file", p.clone()));
    p
}

/// Every panic leaves a crash dump (Node: uncaughtException). Handler panics are caught and the
/// server goes on, so a repeated one writes at most one dump a minute.
pub fn install_panic_hook() {
    static LAST: Mutex<f64> = Mutex::new(f64::NEG_INFINITY);
    std::panic::set_hook(Box::new(|info| {
        let msg = if let Some(s) = info.payload().downcast_ref::<&str>() {
            s.to_string()
        } else if let Some(s) = info.payload().downcast_ref::<String>() {
            s.clone()
        } else {
            "panic".to_string()
        };
        let at = info.location().map(|l| format!("{}:{}", l.file(), l.line())).unwrap_or_default();
        let thread = std::thread::current().name().unwrap_or("unnamed").to_string();
        error("crash.panic", Obj::new().with("message", msg.as_str()).with("at", at.as_str()).with("thread", thread.as_str()));
        let now = crate::limits::now_ms();
        {
            let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
            if now - *last < 60000.0 {
                return;
            }
            *last = now;
        }
        dump_crash(&format!("{msg} at {at}"), Obj::new().with("phase", "panic").with("thread", thread.as_str()));
    }));
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn iso_and_redact() {
        assert_eq!(iso_time(0.0), "1970-01-01T00:00:00.000Z");
        assert_eq!(iso_time(1700000000123.0), "2023-11-14T22:13:20.123Z");
        assert_eq!(iso_time(951782400000.0), "2000-02-29T00:00:00.000Z");
        let v = json::parse(r#"{"a":{"Password":"x","b":[{"token":"t"}]}}"#).unwrap();
        assert_eq!(json::stringify(&redact(&v, 0)), r#"{"a":{"Password":"[redacted]","b":[{"token":"[redacted]"}]}}"#);
    }
}
