//! Where a session's files live and how they are written: the op-log writer, `write_durable`, and
//! the quarantine of damaged files. A project session routes to `<data>/projects/<id>/`; anything
//! else still uses the 0.6 flat files named after the session id.

use crate::json::{self, Value};
use std::collections::HashMap;
use std::fs::File;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

/// The 0.6 file-name form of a session id, identical to the Node server's
/// `replace(/[^a-zA-Z0-9_-]/g, '_')`: one `_` per UTF-16 unit, so an emoji makes two. Both servers
/// must find the same files in the same data dir, so do not "fix" that.
pub fn safe_name(session_id: &str) -> String {
    let mut out = String::new();
    for u in session_id.encode_utf16() {
        let c = char::from_u32(u as u32).unwrap_or('_');
        out.push(if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' });
    }
    out
}

#[cfg(unix)]
pub fn set_mode(p: &Path, mode: u32) {
    use std::os::unix::fs::PermissionsExt;
    let _ = std::fs::set_permissions(p, std::fs::Permissions::from_mode(mode));
}
#[cfg(not(unix))]
pub fn set_mode(_p: &Path, _mode: u32) {}

/// Op log, snapshots, meta and mission files of every session, one set of files per session id.
/// Op lines are queued and written once per batch of handled messages (Node: once per event-loop
/// turn); load, remove, rewrite and close write the queue first. Meta and snapshots go through
/// tmp + rename. One line is exactly `json::stringify(op)` and a newline.
pub struct FileLogStore {
    pub dir: PathBuf,
    /// Sessions that are projects: session id -> `<data>/projects/<projectId>` (docs/PROJECTS.md).
    pub routes: HashMap<String, PathBuf>,
    pub last_skipped: usize,
    pub last_canonical: bool,
    queued: Vec<(String, String)>,
    writer: Arc<Mutex<LogWriter>>,
    /// The size of `<data>/projects`, for the `maxDataMb` cap.
    pub disk: Arc<DiskUse>,
}

/// The bytes under `<data>/projects`, read by the `maxDataMb` cap on every new session, so it has
/// to cost nothing there. A walk at the start sets it; between walks, writes the server knows the
/// size of (objects) are added as they happen; a walker thread walks again every few minutes and
/// as soon as something leaves (a project to the trash, collected blobs), without the state lock.
/// The trash is not counted: it empties itself after 7 days, and a project moved there by an
/// operator or by retention should make room at once, which is why it was moved.
pub struct DiskUse {
    bytes: std::sync::atomic::AtomicU64,
    dir: PathBuf,
    wake: Mutex<bool>,
    cv: std::sync::Condvar,
}

impl DiskUse {
    pub fn new(data_dir: &Path) -> Arc<DiskUse> {
        Arc::new(DiskUse { bytes: std::sync::atomic::AtomicU64::new(0), dir: data_dir.join("projects"), wake: Mutex::new(false), cv: std::sync::Condvar::new() })
    }
    pub fn bytes(&self) -> u64 {
        self.bytes.load(std::sync::atomic::Ordering::Relaxed)
    }
    pub fn add(&self, n: u64) {
        self.bytes.fetch_add(n, std::sync::atomic::Ordering::Relaxed);
    }
    /// Walks the folder now (the start, and the walker thread). Never under the state lock.
    pub fn walk_now(&self) -> u64 {
        let b = tree_bytes(&self.dir, 0);
        self.bytes.store(b, std::sync::atomic::Ordering::Relaxed);
        b
    }
    /// Asks the walker for a walk now rather than at its next period.
    pub fn poke(&self) {
        *self.wake.lock().unwrap_or_else(|e| e.into_inner()) = true;
        self.cv.notify_one();
    }
    /// The walker thread: a walk every `every`, or when poked.
    pub fn run(self: Arc<Self>, every: std::time::Duration) {
        let _ = std::thread::Builder::new().name("disk-walk".into()).spawn(move || loop {
            {
                let g = self.wake.lock().unwrap_or_else(|e| e.into_inner());
                let (mut g, _) = self.cv.wait_timeout_while(g, every, |w| !*w).unwrap_or_else(|e| e.into_inner());
                *g = false;
            }
            self.walk_now();
            // Pokes come in bursts (a file upload saves its table on every file): one walk a
            // second at most.
            std::thread::sleep(std::time::Duration::from_secs(1));
        });
    }
}

/// Bytes of the files under `d`, links not followed, 32 levels at most.
fn tree_bytes(d: &Path, depth: usize) -> u64 {
    if depth > 32 {
        return 0;
    }
    let Ok(rd) = std::fs::read_dir(d) else { return 0 };
    let mut total = 0;
    for e in rd.flatten() {
        let Ok(md) = std::fs::symlink_metadata(e.path()) else { continue };
        if md.is_dir() {
            total += tree_bytes(&e.path(), depth + 1);
        } else if md.is_file() {
            total += md.len();
        }
    }
    total
}

/// Append handles, behind their own lock so queued lines can be written after the server state
/// lock is released. It is taken while the state lock is still held, which keeps lines in order.
pub struct LogWriter {
    fds: HashMap<String, File>,
}

impl LogWriter {
    fn file_for(&self, key: &str) -> PathBuf {
        PathBuf::from(key)
    }

    pub fn write_lines(&mut self, lines: Vec<(String, String)>) {
        let mut by_id: Vec<(String, String)> = Vec::new();
        for (id, text) in lines {
            match by_id.iter_mut().find(|(k, _)| *k == id) {
                Some(e) => e.1.push_str(&text),
                None => by_id.push((id, text)),
            }
        }
        for (id, text) in by_id {
            self.append_text(&id, &text);
        }
    }

    fn append_text(&mut self, id: &str, text: &str) {
        if !self.fds.contains_key(id) {
            // A cap on open handles. Dropping them all is crude, but the next write simply reopens.
            if self.fds.len() >= 256 {
                self.fds.clear();
            }
            if let Some(d) = self.file_for(id).parent() {
                let _ = std::fs::create_dir_all(d);
            }
            match std::fs::OpenOptions::new().create(true).append(true).open(self.file_for(id)) {
                Ok(f) => {
                    self.fds.insert(id.to_string(), f);
                }
                Err(_) => return,
            }
        }
        let ok = self.fds.get_mut(id).map(|f| f.write_all(text.as_bytes()).is_ok()).unwrap_or(false);
        // A failed write usually means a stale handle (the file was moved or removed under it):
        // reopen by path and try once more. A second failure loses the lines, silently.
        if !ok {
            self.fds.remove(id);
            if let Some(d) = self.file_for(id).parent() {
                let _ = std::fs::create_dir_all(d);
            }
            if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(self.file_for(id)) {
                let _ = f.write_all(text.as_bytes());
            }
        }
    }
}

/// Atomic and durable replace: a temp file in the same folder, written, flushed and `sync_all`ed,
/// then renamed over the target. On Unix the folder is fsynced too so the rename survives a power
/// cut; Windows has no folder handle to sync (NTFS journals the rename).
pub fn write_durable(file: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let dir = file.parent().map(Path::to_path_buf).unwrap_or_else(|| PathBuf::from("."));
    std::fs::create_dir_all(&dir)?;
    let tmp = PathBuf::from(format!("{}.tmp-{}-{}", file.display(), std::process::id(), crate::sys::random_hex(3)));
    let r = (|| {
        let mut f = File::create(&tmp)?;
        f.write_all(bytes)?;
        f.flush()?;
        f.sync_all()?;
        drop(f);
        std::fs::rename(&tmp, file)
    })();
    if r.is_err() {
        let _ = std::fs::remove_file(&tmp);
        return r;
    }
    #[cfg(unix)]
    {
        if let Ok(d) = File::open(&dir) {
            let _ = d.sync_all();
        }
    }
    Ok(())
}

/// As write_durable, for a file only the server's user may read (accounts, people, the admin
/// key): on Unix the temporary file is created 0600, so the secret is never readable by others,
/// not even for the moment between its creation and a chmod.
pub fn write_private(file: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let dir = file.parent().map(Path::to_path_buf).unwrap_or_else(|| PathBuf::from("."));
    std::fs::create_dir_all(&dir)?;
    let tmp = PathBuf::from(format!("{}.tmp-{}-{}", file.display(), std::process::id(), crate::sys::random_hex(3)));
    let r = (|| {
        let mut f = private_options().write(true).create_new(true).open(&tmp)?;
        f.write_all(bytes)?;
        f.flush()?;
        f.sync_all()?;
        drop(f);
        std::fs::rename(&tmp, file)
    })();
    if r.is_err() {
        let _ = std::fs::remove_file(&tmp);
        return r;
    }
    #[cfg(unix)]
    {
        if let Ok(d) = File::open(&dir) {
            let _ = d.sync_all();
        }
    }
    set_mode(file, 0o600);
    Ok(())
}

/// Lines added at the end of a private file (created 0600 on Unix); `sync`: on disk before return.
pub fn append_private(file: &Path, bytes: &[u8], sync: bool) -> std::io::Result<()> {
    let mut f = private_options().append(true).create(true).open(file)?;
    f.write_all(bytes)?;
    if sync {
        f.sync_data()?;
    }
    Ok(())
}

fn private_options() -> std::fs::OpenOptions {
    #[allow(unused_mut)]
    let mut o = std::fs::OpenOptions::new();
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut o, 0o600);
    o
}

/// Damaged store files seen since start (shown in /admin/api/server as `storeErrors`).
pub static STORE_ERRORS: Mutex<Vec<Value>> = Mutex::new(Vec::new());

/// An unreadable store file is never silently replaced: its bytes go to `<file>.bad-<ms>`, an error
/// is logged and recorded. `salvaged`: how many entries were recovered, if any.
pub fn quarantine(file: &Path, bytes: &[u8], kind: &str, salvaged: Option<usize>) -> PathBuf {
    let bad = PathBuf::from(format!("{}.bad-{}", file.display(), now_ms_i()));
    // Moved aside, so the next load does not see it again and the next save starts clean. Copied
    // only when the rename fails.
    let kept = std::fs::rename(file, &bad).is_ok() || std::fs::write(&bad, bytes).is_ok();
    let mut row = json::Obj::new()
        .with("file", file.display().to_string())
        .with("kind", kind)
        .with("keptAs", if kept { Value::from(bad.display().to_string()) } else { Value::Null })
        .with("bytes", bytes.len())
        .with("at", now_ms_i() as f64);
    match salvaged {
        Some(n) => row.set("salvaged", n.into()),
        None => row.set("salvaged", Value::Null),
    }
    crate::logging::error(if salvaged.is_some() { "store.file_damaged_salvaged" } else { "store.file_damaged" }, row.clone());
    if let Ok(mut v) = STORE_ERRORS.lock() {
        if v.len() < 200 {
            // Capped so a disk that keeps failing cannot grow this list without end.
            v.push(Value::Obj(row));
        }
    }
    bad
}

/// Reads a JSON object file; a damaged one is quarantined (kept aside, logged) and reads as None.
pub fn load_object(file: &Path, kind: &str) -> Option<Value> {
    let bytes = std::fs::read(file).ok()?;
    match json::parse(&String::from_utf8_lossy(&bytes)) {
        Ok(v) if v.is_object_like() => Some(v),
        _ => {
            quarantine(file, &bytes, kind, None);
            None
        }
    }
}

/// What a truncated JSON array still holds: the text is cut back to a point where it is not inside a
/// string (a `,` or the end of a value), the brackets still open are closed, and the first cut that
/// parses wins (tried from the end, at most 400 cuts). A version whose tail was lost keeps what came
/// before the cut; the caller filters entries that lost a required field.
pub fn salvage_array(raw: &str) -> Option<Vec<Value>> {
    let t = raw.trim();
    if !t.starts_with('[') {
        return None;
    }
    let b = t.as_bytes();
    let (mut in_str, mut esc) = (false, false);
    let mut stack: Vec<u8> = Vec::new();
    // (cut position, closers needed there) for the last candidates.
    let mut cuts: std::collections::VecDeque<(usize, Vec<u8>)> = std::collections::VecDeque::new();
    for (i, &c) in b.iter().enumerate() {
        if in_str {
            if esc {
                esc = false;
            } else if c == b'\\' {
                esc = true;
            } else if c == b'"' {
                in_str = false;
            }
            continue;
        }
        match c {
            b'"' => in_str = true,
            b'[' => stack.push(b']'),
            b'{' => stack.push(b'}'),
            b']' | b'}' => {
                stack.pop();
                cuts.push_back((i + 1, stack.clone()));
            }
            b',' => cuts.push_back((i, stack.clone())),
            _ => {}
        }
        if cuts.len() > 400 {
            cuts.pop_front();
        }
    }
    for (at, st) in cuts.iter().rev() {
        let mut s = t[..*at].to_string();
        for c in st.iter().rev() {
            s.push(*c as char);
        }
        if let Ok(Value::Arr(a)) = json::parse(&s) {
            return Some(a);
        }
    }
    None
}

fn now_ms_i() -> u64 {
    crate::limits::now_ms() as u64
}

impl FileLogStore {
    pub fn new(dir: PathBuf) -> FileLogStore {
        let writer = Arc::new(Mutex::new(LogWriter { fds: HashMap::new() }));
        let mut routes = HashMap::new();
        for (sid, _, d, _) in crate::project::scan(&dir) {
            routes.insert(sid, d);
        }
        let disk = DiskUse::new(&dir);
        FileLogStore { dir, routes, last_skipped: 0, last_canonical: true, queued: Vec::new(), writer, disk }
    }

    fn writer(&self) -> MutexGuard<'_, LogWriter> {
        self.writer.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Write every queued line now.
    pub fn flush(&mut self) {
        if self.queued.is_empty() {
            return;
        }
        let lines = std::mem::take(&mut self.queued);
        self.writer().write_lines(lines);
    }

    /// The queued lines with the writer handle; the caller locks the writer before it releases the
    /// state lock and writes after.
    pub fn take_pending(&mut self) -> Option<(Arc<Mutex<LogWriter>>, Vec<(String, String)>)> {
        if self.queued.is_empty() {
            return None;
        }
        Some((self.writer.clone(), std::mem::take(&mut self.queued)))
    }

    pub fn close(&mut self) {
        self.flush();
        for (_, f) in self.writer().fds.drain() {
            let _ = f.sync_data();
        }
    }

    pub fn file_for(&self, id: &str) -> PathBuf {
        match self.routes.get(id) {
            Some(d) => d.join("log.jsonl"),
            None => self.legacy_file_for(id),
        }
    }
    pub fn meta_file_for(&self, id: &str) -> PathBuf {
        match self.routes.get(id) {
            Some(d) => d.join("session.json"),
            None => self.legacy_meta_file_for(id),
        }
    }
    pub fn snap_file_for(&self, id: &str) -> PathBuf {
        match self.routes.get(id) {
            Some(d) => d.join("snapshots.json"),
            None => self.legacy_snap_file_for(id),
        }
    }
    pub fn mf_dir_for(&self, id: &str) -> PathBuf {
        match self.routes.get(id) {
            Some(d) => d.join("mfiles"),
            None => self.legacy_mf_dir_for(id),
        }
    }
    pub fn legacy_file_for(&self, id: &str) -> PathBuf {
        self.dir.join(format!("session-{}.jsonl", safe_name(id)))
    }
    pub fn legacy_meta_file_for(&self, id: &str) -> PathBuf {
        self.dir.join(format!("session-{}.meta.json", safe_name(id)))
    }
    pub fn legacy_snap_file_for(&self, id: &str) -> PathBuf {
        self.dir.join(format!("snapshots-{}.json", safe_name(id)))
    }
    pub fn legacy_mf_dir_for(&self, id: &str) -> PathBuf {
        self.dir.join(format!("mfiles-{}", safe_name(id)))
    }
    fn key(&self, id: &str) -> String {
        self.file_for(id).to_string_lossy().to_string()
    }
    /// Closes the append handle of a session's log (before a rename or a move).
    pub fn release(&mut self, id: &str) {
        self.flush();
        let k = self.key(id);
        self.writer().fds.remove(&k);
    }

    pub fn append(&mut self, id: &str, op: &Value) {
        let line = json::stringify(op);
        self.append_line(id, &line);
    }

    pub fn append_line(&mut self, id: &str, line: &str) {
        // Counted as it is queued: the walker only comes every few minutes, and a flood of ops
        // wrote 200 MB between two walks while the cap still read the old size.
        self.disk.add(line.len() as u64 + 1);
        let k = self.key(id);
        self.queued.push((k, format!("{}\n", line)));
    }


    /// Replaces the op log with exactly these lines; the old file is kept as `.bad-<ms>`.
    #[allow(dead_code)]
    pub fn rewrite_lines(&mut self, id: &str, lines: &[String]) {
        self.release(id);
        let file = self.file_for(id);
        if let Ok(raw) = std::fs::read(&file) {
            let _ = std::fs::write(format!("{}.bad-{}", file.display(), now_ms_i()), raw);
        }
        let mut text = lines.join("\n");
        if !lines.is_empty() {
            text.push('\n');
        }
        let _ = self.write_atomic(&file, &text);
    }

    pub fn write_atomic(&self, file: &Path, text: &str) -> std::io::Result<()> {
        write_durable(file, text.as_bytes())
    }

    pub fn load(&mut self, id: &str) -> Vec<Value> {
        self.last_skipped = 0;
        self.last_canonical = true;
        self.release(id);
        let Ok(bytes) = std::fs::read(self.file_for(id)) else { return vec![] };
        let raw = String::from_utf8_lossy(&bytes).to_string();
        let mut good: Vec<(i64, Value)> = Vec::new();
        let mut seen = std::collections::HashSet::new();
        let mut skipped = 0;
        let mut prev_rev = 0i64;
        for line in raw.split('\n') {
            if line.is_empty() {
                continue;
            }
            let Ok(o) = json::parse(line) else {
                skipped += 1;
                continue;
            };
            let opid = o.str_of("operationId").unwrap_or("");
            let rev = o.get("revision");
            if !o.is_obj() || opid.is_empty() || !rev.is_int() || rev.as_int().unwrap_or(0) < 1 || !o.get("entityId").is_str() || !o.get("type").is_str() {
                skipped += 1;
                continue;
            }
            if !seen.insert(opid.to_string()) {
                skipped += 1;
                continue;
            }
            let r = rev.as_int().unwrap_or(0);
            // Out of order or not byte-identical to our own stringify: the hash chain is computed
            // over these exact lines, so projh rewrites the whole log once it is loaded.
            if r <= prev_rev || json::stringify(&o) != line {
                self.last_canonical = false;
            }
            prev_rev = prev_rev.max(r);
            good.push((r, o));
        }
        good.sort_by_key(|(r, _)| *r);
        self.last_skipped = skipped;
        let good: Vec<Value> = good.into_iter().map(|(_, o)| o).collect();
        if skipped > 0 || (!raw.is_empty() && !raw.ends_with('\n')) {
            let file = self.file_for(id);
            if skipped > 0 {
                // Lines were dropped: kept aside, logged and shown in storeErrors (salvaged = the
                // ops that were kept).
                quarantine(&file, &bytes, "log", Some(good.len()));
            } else {
                // Every line is good but the last has no newline: the next append would glue itself
                // onto it. Rewritten with the newline; the old bytes are kept, nothing is reported.
                let _ = std::fs::write(format!("{}.bad-{}", file.display(), now_ms_i()), &bytes);
            }
            let mut text = good.iter().map(json::stringify).collect::<Vec<_>>().join("\n");
            if !good.is_empty() {
                text.push('\n');
            }
            let _ = self.write_atomic(&file, &text);
        }
        good
    }

    pub fn save_snapshots(&self, id: &str, snaps: &[Value]) {
        let slim: Vec<Value> = snaps
            .iter()
            .map(|s| {
                let mut o = json::Obj::new();
                for k in ["revision", "createdAt", "label", "digest", "state", "id", "by", "byName", "files"] {
                    if let Some(v) = s.get_opt(k) {
                        o.set(k, v.clone());
                    }
                }
                Value::Obj(o)
            })
            .collect();
        let (file, text) = (self.snap_file_for(id), json::stringify(&Value::Arr(slim)));
        let was = std::fs::metadata(&file).map(|m| m.len()).unwrap_or(0);
        if self.write_atomic(&file, &text).is_ok() {
            // Counted now: every version holds the whole mission, and the walk that would see it
            // is minutes away (40 saves of a 3 MB mission went 70 MB past maxDataMb).
            self.disk.add((text.len() as u64).saturating_sub(was));
        }
    }

    pub fn load_snapshots(&self, id: &str) -> Vec<Value> {
        let file = self.snap_file_for(id);
        let Ok(bytes) = std::fs::read(&file) else { return vec![] };
        let raw = String::from_utf8_lossy(&bytes);
        let keep = |a: Vec<Value>| -> Vec<Value> { a.into_iter().filter(|s| s.get("revision").is_int() && s.get("state").is_object_like()).collect() };
        match json::parse(&raw) {
            Ok(Value::Arr(a)) => keep(a),
            _ => {
                // Never silently empty: the damaged file is kept aside and what parses is salvaged.
                let salvaged = salvage_array(&raw).map(keep);
                let n = salvaged.as_ref().map(|v| v.len());
                quarantine(&file, &bytes, "snapshots", n);
                salvaged.unwrap_or_default()
            }
        }
    }

    pub fn save_meta(&self, id: &str, meta: &Value) {
        let _ = self.write_atomic(&self.meta_file_for(id), &json::stringify(meta));
    }

    pub fn load_meta(&self, id: &str) -> Option<Value> {
        load_object(&self.meta_file_for(id), "meta")
    }

    pub fn save_mfiles(&self, id: &str, index: &Value) -> std::io::Result<()> {
        write_durable(&self.mf_dir_for(id).join("index.json"), json::stringify(index).as_bytes())
    }

    pub fn load_mfiles(&self, id: &str) -> Option<Value> {
        load_object(&self.mf_dir_for(id).join("index.json"), "mfiles")
    }

    pub fn list_metas(&self) -> Vec<(String, String)> {
        let mut out: Vec<(String, String)> = crate::project::scan(&self.dir).into_iter().map(|(sid, _, _, code)| (sid, code)).collect();
        let Ok(rd) = std::fs::read_dir(&self.dir) else { return out };
        for e in rd.flatten() {
            let f = e.file_name().to_string_lossy().to_string();
            if !f.ends_with(".meta.json") {
                continue;
            }
            let Ok(raw) = std::fs::read_to_string(e.path()) else { continue };
            if let Ok(m) = json::parse(&raw) {
                if let Some(sid) = m.str_of("sessionId") {
                    if self.routes.contains_key(sid) {
                        continue;
                    }
                    out.push((sid.to_string(), m.str_of("code").unwrap_or("").to_string()));
                }
            }
        }
        out
    }

    pub fn remove(&mut self, id: &str) {
        self.release(id);
        if let Some(d) = self.routes.remove(id) {
            // A project is never deleted here: it goes to <data>/trash/<projectId>-<ms>/ (kept 7 days).
            // The 0.6 flat files below have no trash and are gone for good.
            let name = d.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
            let trash = self.dir.join("trash");
            let _ = std::fs::create_dir_all(&trash);
            let _ = std::fs::rename(&d, trash.join(format!("{}-{}", name, now_ms_i())));
            self.disk.poke();
            return;
        }
        for f in [self.file_for(id), self.snap_file_for(id), self.meta_file_for(id)] {
            let _ = std::fs::remove_file(f);
        }
        let _ = std::fs::remove_dir_all(self.mf_dir_for(id));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn torn_log_is_repaired() {
        let dir = std::env::temp_dir().join(format!("eem-store-{}", crate::sys::random_hex(4)));
        let mut s = FileLogStore::new(dir.clone());
        let op = |r: i64, id: &str| json::parse(&format!(r#"{{"operationId":"{}","revision":{},"entityId":"e","type":"entity.create"}}"#, id, r)).unwrap();
        s.append("a/b", &op(1, "x"));
        s.append("a/b", &op(2, "y"));
        s.append("a/b", &op(2, "y"));
        s.flush();
        s.writer().fds.clear();
        let mut f = std::fs::OpenOptions::new().append(true).open(s.file_for("a/b")).unwrap();
        f.write_all(b"{\"operationId\":\"z\",\"rev").unwrap();
        drop(f);
        let ops = s.load("a/b");
        assert_eq!(ops.len(), 2);
        assert_eq!(s.last_skipped, 2);
        let raw = std::fs::read_to_string(s.file_for("a/b")).unwrap();
        assert_eq!(raw.lines().count(), 2);
        assert!(raw.ends_with('\n'));
        assert_eq!(safe_name("a/b é"), "a_b__");
        let _ = std::fs::remove_dir_all(dir);
    }
}
