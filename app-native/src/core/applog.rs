//! The app's own log, data\\eem-app.log: what it started, what failed and what it told the user in red.
//! Problem reports carry it as logs/app.log. One megabyte, then it becomes eem-app.log.1 and starts over.
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const MAX_BYTES: u64 = 1024 * 1024;

static FILE: Mutex<Option<PathBuf>> = Mutex::new(None);

pub fn file(data: &Path) -> PathBuf {
    data.join("eem-app.log")
}

/// Start logging into `data` (called once at start, before anything worth logging).
pub fn init(data: &Path) {
    if let Ok(mut g) = FILE.lock() {
        *g = Some(file(data));
    }
}

/// One line, with the local time and its offset. Nothing happens before init(), or when the disk says no.
pub fn line(text: &str) {
    let Some(f) = FILE.lock().ok().and_then(|g| g.clone()) else { return };
    write_line(&f, text, super::paths::now_ms(), super::sys::utc_offset_min());
}

pub fn write_line(f: &Path, text: &str, now_ms: i64, tz_min: i32) {
    if let Some(dir) = f.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if std::fs::metadata(f).map(|m| m.len() >= MAX_BYTES).unwrap_or(false) {
        let mut old = f.as_os_str().to_owned();
        old.push(".1");
        let _ = std::fs::rename(f, PathBuf::from(old));
    }
    let one: String = text.chars().map(|c| if c == '\n' || c == '\r' { ' ' } else { c }).take(2000).collect();
    let row = format!("{} {}\n", super::intent::iso_local(now_ms, tz_min), one);
    let _ = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(f)
        .and_then(|mut h| h.write_all(row.as_bytes()));
}

#[cfg(test)]
mod tests {
    #[test]
    fn lines_carry_local_time_and_roll_over() {
        let dir = std::env::temp_dir().join(format!("eem-native-applog-{}", super::super::sys::random_hex(4)));
        let f = super::file(&dir);
        // 2026-12-15 13:32:00 UTC, in UTC+1
        super::write_line(&f, "app started\nsecond", 1_797_341_520_000, 60);
        let text = std::fs::read_to_string(&f).unwrap();
        assert_eq!(text, "2026-12-15T14:32:00+01:00 app started second\n");
        std::fs::write(&f, vec![b'x'; super::MAX_BYTES as usize]).unwrap();
        super::write_line(&f, "after", 0, 0);
        assert_eq!(std::fs::read_to_string(&f).unwrap(), "1970-01-01T00:00:00+00:00 after\n");
        assert!(dir.join("eem-app.log.1").is_file(), "the full log is kept once");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
