//! Export and import of a whole session from the game or the app (feature `sessionImport`). The
//! admin routes (`/admin/api/import`, `/admin/api/import/inspect`) need the admin token; the two
//! roads here are for the people who own the session or the machine. The game uses the socket:
//!
//! - anyone in the session exports it (`session.export`, chunked with `part` when it is large);
//! - anyone may upload an archive (`session.import` `put`, chunked like a mission file) and read
//!   what it holds before anything changes (the answer to the last chunk, `session.import.inspect`);
//! - `commit` with `mode: "new"` makes a new session under an id of the server's choosing (only the
//!   admin token names one), with a creator token for the importer, as session.create would;
//! - `mode: "replace"` with `replace: true` replaces the content of the session the caller hosts
//!   or is an admin of (or any one, with the admin token): Core::replace_session.
//!
//! The app speaks HTTP only: `POST /v1/session/import/inspect` and `POST /v1/session/import` do the
//! same in one request each (Core::http_import), the host proving itself with its client id and
//! resume token as for the export.
//!
//! Wire rules and limits: docs/dev/protocol.md, "History archive".

use crate::archive;
use crate::http::{Request, Response};
use crate::json::{self, Obj, Value};
use crate::limits::{now_ms, really_local, token_matches};
use crate::server::{obj, Core};

/// Bytes of archive text per `put` chunk, as for mission files.
pub const IMPORT_CHUNK: usize = crate::mfiles::MFILE_CHUNK;
/// The largest archive the socket takes: what an export may weigh.
pub const IMPORT_MAX_BYTES: usize = archive::MAX_BYTES;
/// Uploads held at once on the whole server (in flight or waiting for their commit) by callers
/// with standing: this machine, the admin token, the host of a session. Each can be 24 MB of
/// text, parsed again at commit, so a handful of peers cannot fill the memory.
pub const IMPORT_SLOTS: usize = 2;
/// The same for callers with no standing (another machine, hosting nothing here). They have a
/// pool of their own, so two strangers holding uploads open never answer `import-busy` to a host.
pub const STRANGER_SLOTS: usize = 1;
/// A stranger's upload, from its first chunk to its commit, has this long in all: trickling one
/// chunk a minute, or staging again every ten, does not keep the slot for good.
pub const STRANGER_MS: f64 = 120_000.0;
/// Exports in parts held at once on the whole server (`export-busy` past that).
pub const EXPORT_COPIES: usize = 4;
/// A staged archive nobody commits is dropped after this long.
pub const IMPORT_STAGED_MS: f64 = 600_000.0;

/// An upload on its way in, one per connection: chunks in order, a new `i: 0` starts over.
pub struct ImportUpload {
    pub sha: String,
    pub size: usize,
    pub n: usize,
    pub next: usize,
    pub text: String,
    pub at: f64,
    /// When the first chunk came, and whether the caller had standing then (IMPORT_SLOTS).
    pub started: f64,
    pub standing: bool,
    /// This machine or the admin token: outside both pools (see import_put).
    pub owner: bool,
    /// The whole file is being parsed and checked off the lock (its text went with the work):
    /// the slot stays taken, and a chunk now is out of order.
    pub parsing: bool,
}

/// A complete archive that passed validation, waiting for `commit` or `cancel`. Kept as text: a
/// parsed 24 MB archive takes several times that in memory, and a commit parses it again, off
/// the lock (`committing` meanwhile, so one connection runs one parse at a time).
pub struct StagedImport {
    pub text: std::sync::Arc<String>,
    pub at: f64,
    pub started: f64,
    pub standing: bool,
    pub owner: bool,
    pub committing: bool,
}

/// The whole of an uploaded file parsed and checked, as an import reads it: the work a socket
/// import does off the lock. The densest export there is (23 MB of soldiers with loadouts) takes
/// about 2 s here (archive.rs the_densest_real_export_imports_back), every other client waiting
/// for as long when it ran under the lock, twice (at the last chunk and at the commit).
fn parse_checked(text: &str) -> Result<archive::Parsed, archive::ArchiveErr> {
    match archive::parse_import(text) {
        Ok(raw) => archive::validate_archive(&raw),
        Err(_) => Err(archive::ArchiveErr { error: "bad-json", message: "the file is not JSON".into() }),
    }
}

impl ImportUpload {
    /// Past its time: idle a minute, or a stranger's past STRANGER_MS from the first chunk.
    pub fn expired(&self, now: f64) -> bool {
        now - self.at > 60000.0 || (!self.standing && now - self.started > STRANGER_MS)
    }
}

impl StagedImport {
    pub fn expired(&self, now: f64) -> bool {
        now - self.at > IMPORT_STAGED_MS || (!self.standing && now - self.started > STRANGER_MS)
    }
}

/// A large export cut in parts (`session.export` with `part`), kept for the parts that follow.
pub struct ExportParts {
    pub sid: String,
    pub text: String,
    pub filename: String,
    pub format: String,
    pub sha: String,
    /// Byte offsets where each part starts, on character boundaries, plus the end.
    pub cuts: Vec<usize>,
    pub at: f64,
}

/// Part boundaries of at most `max` bytes, never inside a character.
pub fn cut_points(text: &str, max: usize) -> Vec<usize> {
    let mut cuts = vec![0];
    let mut at = 0;
    while at < text.len() {
        let mut end = (at + max).min(text.len());
        while !text.is_char_boundary(end) {
            end -= 1;
        }
        if end == at {
            // `max` smaller than one character: take the whole character.
            end = at + text[at..].chars().next().map(|c| c.len_utf8()).unwrap_or(1);
        }
        cuts.push(end);
        at = end;
    }
    if cuts.len() == 1 {
        cuts.push(0); // an empty text is still one (empty) part
    }
    cuts
}

fn hex64(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// The importer's host seat (`clientId`, `name`), when it names one: Ok(None) when it does not,
/// Err when the id cannot be a seat. An `imp_` id belongs to an archive's authors.
pub fn import_seat(cid: Option<&str>, name: &Value) -> Result<Option<(String, String)>, &'static str> {
    let Some(cid) = cid.filter(|c| !c.is_empty()) else { return Ok(None) };
    if json::js_len(cid) > 64 || crate::protocol::has_ctrl(cid) || cid.starts_with("imp_") {
        return Err("bad-client-id");
    }
    let name = crate::protocol::clean_text(name, 48).filter(|n| !n.is_empty()).unwrap_or_else(|| "Host".into());
    Ok(Some((cid.to_string(), name)))
}

static NULL: Value = Value::Null;

/// `{ archive, ... }` around a file, or the file itself: (the archive, the wrapper's fields).
pub fn unwrap_doc(doc: &Value) -> (&Value, &Value) {
    let wrapped = doc.is_obj() && doc.get("kind").as_str() != Some("eem.history") && doc.get("archive").truthy();
    if wrapped {
        (doc.get("archive"), doc)
    } else {
        (doc, &NULL)
    }
}

/// The archive of an import body: as validated where the body was read (outside the lock), or
/// validated now (a request built in process). Taken once.
pub fn import_checked(req: &Request, raw: &Value) -> Result<archive::Parsed, archive::ArchiveErr> {
    let pre = req.archive.lock().unwrap_or_else(|e| e.into_inner()).take();
    pre.unwrap_or_else(|| archive::validate_archive(raw))
}

/// The import body as parsed where it was read (transport.rs, outside the lock), or parsed now
/// with the same bounds for a request built in process.
pub fn import_body(req: &Request) -> std::borrow::Cow<'_, Value> {
    match &req.parsed {
        Some(Ok(v)) => std::borrow::Cow::Borrowed(v),
        Some(Err(_)) => std::borrow::Cow::Owned(Value::Null),
        None => std::borrow::Cow::Owned(archive::parse_import(&req.text()).unwrap_or(Value::Null)),
    }
}

/// `changeWorld: true` in the wrapper or `?changeWorld=1`: the caller knows the file is on another
/// terrain than the session it replaces.
pub fn change_world(req: &Request, w: &Value) -> bool {
    w.get("changeWorld").as_bool() == Some(true) || matches!(req.q("changeWorld"), Some("1") | Some("true"))
}

/// HTTP status of an import answer.
pub fn import_status(r: &Value) -> u16 {
    if r.get("ok").truthy() {
        return 200;
    }
    match r.get("error").as_str() {
        Some("session-exists") | Some("world-mismatch") | Some("code-disabled") | Some("moved") | Some("moving") | Some("no-trash") => 409,
        Some("server-full") | Some("import-busy") => 503,
        Some("storage-full") => 507,
        Some("unknown-session") => 404,
        Some("forbidden") => 403,
        Some("trash-failed") => 500,
        Some("rate-limited") | Some("import-rate-limited") => 429,
        Some("too-large") => 413,
        _ => 400,
    }
}

impl Core {
    /// Who this socket is for an import: the admin token, the server's own machine, and the
    /// session it is in when it is the host or an admin there.
    fn import_rights(&self, pid: u64, msg: &Value) -> (bool, bool, Option<(String, String)>) {
        let admin = msg.get("adminToken").as_str().map(|t| self.admin_token_ok(t)).unwrap_or(false);
        let p = self.peers.get(&pid);
        let local = p.map(|p| p.local).unwrap_or(false);
        let host = p.and_then(|p| Some((p.session_id.clone()?, p.client_id.clone()?))).filter(|(sid, cid)| self.sess(sid).map(|s| crate::lobby::is_privileged(s, Some(cid))).unwrap_or(false));
        (admin, local, host)
    }

    fn import_answer(&mut self, pid: u64, kind: &str, rq: &Option<String>, o: Obj) {
        let mut f = obj(kind);
        if let Some(r) = rq {
            f.set("reqId", r.as_str().into());
        }
        f.assign(&o);
        self.reply(pid, f);
    }

    /// Slots taken in one pool (standing or not) by other connections.
    fn import_slots_used(&self, except: u64, standing: bool) -> usize {
        let now = now_ms();
        self.peers
            .iter()
            .filter(|(id, _)| **id != except)
            .filter(|(_, p)| {
                p.imp_up.as_ref().is_some_and(|u| !u.owner && u.standing == standing && !u.expired(now)) || p.imp_doc.as_ref().is_some_and(|d| !d.owner && d.standing == standing && !d.expired(now))
            })
            .count()
    }

    pub fn on_session_import(&mut self, pid: u64, msg: &Value) {
        let rq = crate::server::clean_req_id(msg.get("reqId"));
        let err = |e: &str, m: &str| Obj::new().with("ok", false).with("error", e).with("message", m);
        let (admin, local, host) = self.import_rights(pid, msg);
        match msg.get("action").as_str().unwrap_or("") {
            "put" => {
                // Anyone may bring a session in as a new one, as anyone may create one; a socket
                // with no standing here (another machine, no session it hosts, no token) starts
                // one upload per 10 s per address, since each one is parsed and checked whole.
                if !admin && !local && host.is_none() && msg.get("i").as_int() == Some(0) {
                    let addr = self.peers.get(&pid).map(|p| p.addr.clone()).unwrap_or_default();
                    if self.throttled(&format!("impaddr|{}", addr), 10000.0) {
                        return self.import_answer(pid, "session.import.ack", &rq, err("import-rate-limited", "one upload every 10 seconds from one address"));
                    }
                }
                self.import_put(pid, msg, &rq, admin || local || host.is_some(), admin || local)
            }
            "commit" => self.import_commit(pid, msg, &rq),
            "cancel" => {
                if let Some(p) = self.peers.get_mut(&pid) {
                    p.imp_up = None;
                    p.imp_doc = None;
                }
                self.import_answer(pid, "session.import.ack", &rq, Obj::new().with("ok", true).with("cancelled", true));
            }
            _ => self.import_answer(pid, "session.import.ack", &rq, err("bad-request", "action: put, commit or cancel")),
        }
    }

    fn import_put(&mut self, pid: u64, msg: &Value, rq: &Option<String>, standing: bool, owner: bool) {
        let err = |e: &str, m: &str| Obj::new().with("ok", false).with("error", e).with("message", m);
        let int = |k: &str| msg.get(k).as_int().filter(|_| msg.get(k).is_int());
        let max_n = IMPORT_MAX_BYTES.div_ceil(IMPORT_CHUNK) as i64;
        let (n, i, size) = (int("n").unwrap_or(0), int("i").unwrap_or(-1), int("size").unwrap_or(-1));
        let clear = |me: &mut Core| {
            if let Some(p) = me.peers.get_mut(&pid) {
                p.imp_up = None;
            }
        };
        if n < 1 || n > max_n || i < 0 || i >= n {
            clear(self);
            return self.import_answer(pid, "session.import.ack", rq, err("import-bad-chunk", &format!("i/n out of range (n <= {})", max_n)));
        }
        if size < 1 || size as usize > IMPORT_MAX_BYTES {
            clear(self);
            return self.import_answer(pid, "session.import.ack", rq, err("too-large", &format!("an archive is at most {} bytes", IMPORT_MAX_BYTES)));
        }
        let sha = msg.str_of("sha256").unwrap_or("").to_string();
        if !hex64(&sha) {
            clear(self);
            return self.import_answer(pid, "session.import.ack", rq, err("import-bad-sha", "sha256: 64 lower-case hex"));
        }
        let data = match msg.get("data").as_str() {
            Some(d) if d.len() <= IMPORT_CHUNK => d.to_string(),
            _ => {
                clear(self);
                return self.import_answer(pid, "session.import.ack", rq, err("import-bad-chunk", &format!("data: text, at most {} bytes a chunk", IMPORT_CHUNK)));
            }
        };
        let (n, i, size) = (n as usize, i as usize, size as usize);
        if i == 0 {
            // A new upload: one slot of its pool, and one start every 3 s per connection (the
            // last chunk parses and checks the whole file: off the lock, but on this server's CPU
            // and memory). This machine and the admin token are outside the pools: two hosts
            // elsewhere holding uploads open could answer `import-busy` to the server's owner,
            // which the HTTP route (http_import_gate) never did. Their uploads count in no pool.
            if !owner && self.import_slots_used(pid, standing) >= if standing { IMPORT_SLOTS } else { STRANGER_SLOTS } {
                clear(self);
                return self.import_answer(pid, "session.import.ack", rq, err("import-busy", "other imports are in progress on this server; try again in a minute"));
            }
            if !owner && self.throttled(&format!("imp|{}", pid), 3000.0) {
                clear(self);
                return self.import_answer(pid, "session.import.ack", rq, err("import-rate-limited", "one upload every 3 seconds"));
            }
            if let Some(detail) = self.storage_full("") {
                clear(self);
                return self.import_answer(pid, "session.import.ack", rq, err("storage-full", &detail));
            }
            let p = self.peers.get_mut(&pid).unwrap();
            p.imp_doc = None;
            p.imp_up = Some(ImportUpload { sha: sha.clone(), size, n, next: 0, text: String::with_capacity(size.min(IMPORT_CHUNK * 4)), at: now_ms(), started: now_ms(), standing, owner, parsing: false });
        }
        let p = self.peers.get_mut(&pid).unwrap();
        let ok = matches!(&p.imp_up, Some(up) if up.sha == sha && up.n == n && up.size == size && up.next == i && !up.parsing && !up.expired(now_ms()));
        if !ok {
            p.imp_up = None;
            return self.import_answer(pid, "session.import.ack", rq, err("import-bad-chunk", "chunks must arrive in order, one upload at a time (restart at i=0)"));
        }
        let up = p.imp_up.as_mut().unwrap();
        up.text.push_str(&data);
        up.next += 1;
        up.at = now_ms();
        if up.text.len() > up.size {
            p.imp_up = None;
            return self.import_answer(pid, "session.import.ack", rq, err("import-bad-size", "more bytes than announced"));
        }
        if i < n - 1 {
            return self.import_answer(pid, "session.import.ack", rq, Obj::new().with("ok", true).with("i", i).with("n", n));
        }
        let up = p.imp_up.as_mut().unwrap();
        if up.text.len() != up.size {
            p.imp_up = None;
            return self.import_answer(pid, "session.import.inspect", rq, err("import-bad-size", "the file is not the size announced"));
        }
        if crate::mfiles::sha256(up.text.as_bytes()) != up.sha {
            p.imp_up = None;
            return self.import_answer(pid, "session.import.inspect", rq, err("import-bad-sha", "content does not match sha256"));
        }
        // Parsed and checked off the lock; the upload keeps its slot meanwhile.
        let text = std::mem::take(&mut up.text);
        up.parsing = true;
        let started = up.started;
        let rq = rq.clone();
        self.off_lock(
            pid,
            move || {
                let r = parse_checked(&text).map(|parsed| archive::inspect(&parsed, text.len()));
                (text, r)
            },
            move |c: &mut Core, done| match done {
                Some((text, r)) => c.import_put_checked(pid, &rq, started, text, r),
                None => c.import_put_checked(pid, &rq, started, String::new(), Err(archive::ArchiveErr { error: "import-failed", message: "the server could not read this file".into() })),
            },
        );
    }

    /// The last chunk's parse is back: the upload is staged (or refused), if it is still the one
    /// that was sent off (not cancelled, not started over, its socket still there).
    fn import_put_checked(&mut self, pid: u64, rq: &Option<String>, started: f64, text: String, r: Result<Value, archive::ArchiveErr>) {
        let Some(p) = self.peers.get_mut(&pid).filter(|p| p.alive) else { return };
        if !matches!(&p.imp_up, Some(up) if up.parsing && up.started == started) {
            return;
        }
        let up = p.imp_up.take().unwrap();
        match r {
            Err(e) => self.import_answer(pid, "session.import.inspect", rq, Obj::new().with("ok", false).with("error", e.error).with("message", e.message)),
            Ok(v) => {
                let mut o = match v {
                    Value::Obj(o) => o,
                    _ => Obj::new(),
                };
                o.set("staged", true.into());
                if let Some(p) = self.peers.get_mut(&pid) {
                    p.imp_doc = Some(StagedImport { text: std::sync::Arc::new(text), at: now_ms(), started: up.started, standing: up.standing, owner: up.owner, committing: false });
                }
                self.import_answer(pid, "session.import.inspect", rq, o);
            }
        }
    }

    /// `work` on a thread of its own, then `then` under the lock with its result (None: the work
    /// panicked), in turn with every other message. Here and now instead without a dispatcher (a
    /// unit test's Core), for a peer that is not a socket (a /v1/send request is answered before
    /// it returns and its peer is gone after), or when no thread can be had.
    pub fn off_lock<T: Send + 'static>(&mut self, pid: u64, work: impl FnOnce() -> T + Send + 'static, then: impl FnOnce(&mut Core, Option<T>) + Send + 'static) {
        let run = move || std::panic::catch_unwind(std::panic::AssertUnwindSafe(work)).ok();
        let socket = self.peers.get(&pid).is_some_and(|p| p.is_ws);
        if !crate::transport::dispatching() || !socket {
            let r = run();
            return then(self, r);
        }
        // The job travels in a slot both sides can reach, so a thread that cannot start leaves it
        // here to run inline.
        let job = std::sync::Arc::new(std::sync::Mutex::new(Some((run, then))));
        let mine = job.clone();
        let spawned = std::thread::Builder::new().name("off-lock".into()).spawn(move || {
            let Some((run, then)) = mine.lock().unwrap_or_else(|e| e.into_inner()).take() else { return };
            let r = run();
            crate::transport::later(Box::new(move |c: &mut Core| then(c, r)));
        });
        if spawned.is_err() {
            if let Some((run, then)) = job.lock().unwrap_or_else(|e| e.into_inner()).take() {
                let r = run();
                then(self, r);
            }
        }
    }

    fn import_commit(&mut self, pid: u64, msg: &Value, rq: &Option<String>) {
        let err = |e: &str, m: &str| Obj::new().with("ok", false).with("error", e).with("message", m);
        let mode = msg.get("mode").as_str().unwrap_or("");
        if !matches!(mode, "new" | "replace") {
            return self.import_answer(pid, "session.imported", rq, err("bad-request", "mode: new or replace"));
        }
        if mode == "replace" && msg.get("replace").as_bool() != Some(true) {
            return self.import_answer(pid, "session.imported", rq, err("replace-needs-flag", "replacing a session's content takes replace: true"));
        }
        let Some(d) = self.peers.get_mut(&pid).and_then(|p| p.imp_doc.as_mut()).filter(|d| !d.expired(now_ms())) else {
            return self.import_answer(pid, "session.imported", rq, err("nothing-staged", "upload the archive first (action put)"));
        };
        if d.committing {
            return self.import_answer(pid, "session.imported", rq, err("import-busy", "this upload is being committed already"));
        }
        d.committing = true;
        let text = d.text.clone();
        let (msg, rq) = (msg.clone(), rq.clone());
        self.off_lock(pid, move || parse_checked(&text).map(|p| (p, text)), move |c: &mut Core, r| {
            let r = r.unwrap_or_else(|| Err(archive::ArchiveErr { error: "import-failed", message: "the server could not read this file".into() }));
            c.import_commit_checked(pid, &msg, &rq, r)
        });
    }

    /// The commit's parse is back. Who the caller is is read now, not when the commit was sent.
    fn import_commit_checked(&mut self, pid: u64, msg: &Value, rq: &Option<String>, r: Result<(archive::Parsed, std::sync::Arc<String>), archive::ArchiveErr>) {
        let err = |e: &str, m: &str| Obj::new().with("ok", false).with("error", e).with("message", m);
        if !self.peers.get(&pid).is_some_and(|p| p.alive) {
            return;
        }
        // Still the file that was sent off: a cancel or a new upload meanwhile wins.
        let same = match (&r, self.peers.get(&pid).and_then(|p| p.imp_doc.as_ref())) {
            (Ok((_, t)), Some(d)) => std::sync::Arc::ptr_eq(t, &d.text),
            (Err(_), Some(_)) => true,
            _ => false,
        };
        if let Some(d) = self.peers.get_mut(&pid).and_then(|p| p.imp_doc.as_mut()) {
            d.committing = false;
        }
        if !same {
            return self.import_answer(pid, "session.imported", rq, err("nothing-staged", "the upload was cancelled or replaced while it was read"));
        }
        let parsed = match r {
            Ok((p, _)) => p,
            Err(e) => return self.import_answer(pid, "session.imported", rq, err(e.error, &e.message)),
        };
        let (admin, local, host) = self.import_rights(pid, msg);
        let title = msg.get("title").clone();
        let actor = host.as_ref().map(|h| h.1.clone()).unwrap_or_default();
        let r = match msg.get("mode").as_str().unwrap_or("") {
            "new" => {
                if let Some((code, detail)) = self.server_gate_http(local, admin) {
                    return self.import_answer(pid, "session.imported", rq, err(code, detail));
                }
                // From another machine it counts as a session create (240 a minute per address).
                if !admin && !local {
                    let addr = self.peers.get(&pid).map(|p| p.addr.clone()).unwrap_or_default();
                    if !self.create_limiter.allowed(&addr) {
                        return self.import_answer(pid, "session.imported", rq, err("rate-limited", "too many new sessions from this address"));
                    }
                    self.create_limiter.fail(&addr);
                }
                // Only the admin names the id: for anyone else "session-exists" would say which
                // private ids exist, the oracle the join refuses to be.
                let want = if admin { msg.get("sessionId").clone() } else { Value::Null };
                let seat = match import_seat(msg.str_of("clientId"), msg.get("name")) {
                    Ok(s) => s,
                    Err(e) => return self.import_answer(pid, "session.imported", rq, err(e, "clientId: at most 64 characters, no control character, not imp_")),
                };
                self.import_validated(Ok(parsed), &want, &title, msg.get("visibility"), seat)
            }
            "replace" => {
                let target = match (&host, admin) {
                    (_, true) if msg.str_of("sessionId").map(|s| !s.is_empty()).unwrap_or(false) => msg.str_of("sessionId").unwrap().to_string(),
                    (Some((sid, _)), _) => sid.clone(),
                    _ => return self.import_answer(pid, "session.imported", rq, err("forbidden", "replace the session you host (join it first), or name it with the admin token")),
                };
                if self.sess(&target).is_none() && !(admin && self.load_session(&target)) {
                    return self.import_answer(pid, "session.imported", rq, err("unknown-session", crate::server::NO_SUCH_SESSION));
                }
                self.replace_session(&target, parsed, &title, &actor, msg.get("changeWorld").as_bool() == Some(true))
            }
            _ => return self.import_answer(pid, "session.imported", rq, err("bad-request", "mode: new or replace")),
        };
        // Done: the staged copy goes. A refusal keeps it, so "replace" can still become "new".
        if r.get("ok").truthy() {
            if let Some(p) = self.peers.get_mut(&pid) {
                p.imp_doc = None;
            }
        }
        let o = match r {
            Value::Obj(o) => o,
            _ => Obj::new(),
        };
        self.import_answer(pid, "session.imported", rq, o);
    }
}

/// One HTTP import (or inspect) start per this long per address, for callers with no standing.
pub const HTTP_IMPORT_GAP_MS: f64 = 10_000.0;
/// HTTP imports and inspects read at once for callers with no standing, server-wide: each body can
/// be 32 MB, read before the lock and parsed under it. Like STRANGER_SLOTS on the socket.
pub const HTTP_STRANGER_SLOTS: usize = 2;
static HTTP_STRANGERS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

/// A stranger's HTTP import slot, given back when the request is done (or its body read failed).
pub struct HttpImportSlot(());
impl Drop for HttpImportSlot {
    fn drop(&mut self) {
        HTTP_STRANGERS.fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
    }
}

impl Core {
    /// Before the body of `POST /v1/session/import[/inspect]` is read (it can be 32 MB): a caller
    /// that is neither this machine nor the admin token gets one of each per 10 s per address and
    /// one of HTTP_STRANGER_SLOTS (held until the request is done), and an import nothing once the
    /// data cap is reached. Err(answer) refuses without reading.
    pub fn http_import_gate(&mut self, req: &Request) -> Result<Option<HttpImportSlot>, Response> {
        let inspect = req.path.ends_with("/inspect");
        let no = |st: u16, e: &str, m: &str| Response::json(st, &Value::Obj(Obj::new().with("ok", false).with("error", e).with("message", m)));
        if !inspect {
            if let Some(detail) = self.storage_full("") {
                return Err(no(507, "storage-full", &detail));
            }
        }
        if self.is_admin_req(req) || really_local(&req.remote, req) {
            return Ok(None);
        }
        use std::sync::atomic::Ordering;
        if HTTP_STRANGERS.fetch_add(1, Ordering::SeqCst) >= HTTP_STRANGER_SLOTS {
            HTTP_STRANGERS.fetch_sub(1, Ordering::SeqCst);
            return Err(no(503, "import-busy", "other imports are in progress on this server; try again in a minute"));
        }
        let slot = HttpImportSlot(());
        let key = format!("{}|{}", if inspect { "himpi" } else { "himp" }, self.remote_of(req));
        if self.throttled(&key, HTTP_IMPORT_GAP_MS) {
            return Err(no(429, "import-rate-limited", "one upload every 10 seconds from one address"));
        }
        Ok(Some(slot))
    }

    /// `POST /v1/session/import/inspect` and `POST /v1/session/import`: the app's way in, with no
    /// admin token (the app speaks HTTP only). The body is the file, or `{ archive, title?,
    /// visibility?, clientId?, name?, sessionId?, replace?, token? }`.
    ///
    /// - inspect: what the file holds, nothing kept.
    /// - new (the default): as POST /v1/session. The id is the server's own unless the caller is
    ///   this machine or holds the admin token; from another machine it counts as a create. With
    ///   `clientId` the caller's seat is the host's already (answer `resumeToken`, `hostId`),
    ///   without it the creator token makes its holder host at the first join.
    /// - `replace: true` with `sessionId`: the caller proves it is that session's host or admin
    ///   with its `clientId` and resume `token` (body, or `x-eem-client` / `x-eem-token` as for the
    ///   export), or holds the admin token. Anyone else hears the answer for a session that does
    ///   not exist: this route must not tell which ids are real.
    pub fn http_import(&mut self, req: &Request, inspect: bool) -> Response {
        let fail = |st: u16, e: &str, m: &str| Response::json(st, &Value::Obj(Obj::new().with("ok", false).with("error", e).with("message", m)));
        if req.too_large {
            return fail(413, "too-large", "the archive is larger than the server accepts");
        }
        let doc = import_body(req);
        if matches!(*doc, Value::Null) {
            return fail(400, "bad-json", "the file is not JSON (or holds more values than an archive can)");
        }
        let (raw, w) = unwrap_doc(&doc);
        if inspect {
            let r = match import_checked(req, raw) {
                Ok(p) => archive::inspect(&p, req.body.len()),
                Err(e) => Value::Obj(Obj::new().with("ok", false).with("error", e.error).with("message", e.message)),
            };
            return Response::json(import_status(&r), &r);
        }
        let admin = self.is_admin_req(req);
        let local = really_local(&req.remote, req);
        let cid = w.str_of("clientId").filter(|c| !c.is_empty()).map(String::from).or_else(|| req.h("x-eem-client").map(String::from)).unwrap_or_default();
        let tok = w.str_of("token").filter(|c| !c.is_empty()).map(String::from).or_else(|| req.h("x-eem-token").map(String::from)).unwrap_or_default();
        let target = w.str_of("sessionId").map(String::from).or_else(|| req.q("sessionId").map(String::from)).unwrap_or_default();
        let replace = w.get("replace").as_bool() == Some(true) || matches!(req.q("replace"), Some("1") | Some("true"));
        let title = w.get("title").clone();
        let r = if replace {
            if target.is_empty() {
                return fail(400, "bad-request", "a replace names its session: sessionId");
            }
            let exists = crate::protocol::session_id_ok(&target) && (self.sess(&target).is_some() || self.load_session(&target));
            let member = exists
                && !cid.is_empty()
                && self.sess(&target).and_then(|s| s.clients.get(&cid)).map(|c| !c.token_hash.is_empty() && token_matches(Some(&tok), Some(c.token_hash.as_str()))).unwrap_or(false);
            let privileged = member && self.sess(&target).map(|s| crate::lobby::is_privileged(s, Some(&cid))).unwrap_or(false);
            if !(exists && (admin || privileged)) {
                return if member { fail(403, "forbidden", "only the host or an admin of the session replaces its content") } else { fail(404, "unknown-session", crate::server::NO_SUCH_SESSION) };
            }
            match import_checked(req, raw) {
                Ok(p) => self.replace_session(&target, p, &title, if admin { "" } else { &cid }, change_world(req, w)),
                Err(e) => Value::Obj(Obj::new().with("ok", false).with("error", e.error).with("message", e.message)),
            }
        } else {
            if let Some((code, detail)) = self.server_gate_http(local, admin) {
                return fail(403, code, detail);
            }
            if !admin && !local {
                let addr = self.remote_of(req);
                if !self.create_limiter.allowed(&addr) {
                    return fail(429, "rate-limited", "too many new sessions from this address");
                }
                self.create_limiter.fail(&addr);
            }
            // Only this machine and the admin name the id (as POST /v1/session): for anyone else
            // "session-exists" would say which ids are real.
            let want = if (admin || local) && !target.is_empty() { Value::from(target.as_str()) } else { Value::Null };
            if (admin || local) && !target.is_empty() && crate::protocol::session_id_ok(&target) && (self.sess(&target).is_some() || self.load_session(&target)) {
                return fail(409, "session-exists", "a session with that id already exists (send replace: true to replace its content)");
            }
            let seat = match import_seat(Some(cid.as_str()), w.get("name")) {
                Ok(s) => s,
                Err(e) => return fail(400, e, "clientId: at most 64 characters, no control character, not imp_"),
            };
            let checked = import_checked(req, raw);
            self.import_validated(checked, &want, &title, w.get("visibility"), seat)
        };
        Response::json(import_status(&r), &r)
    }
}

#[cfg(test)]
mod tests {
    use super::cut_points;

    #[test]
    fn parts_never_cut_a_character() {
        assert_eq!(cut_points("", 4), vec![0, 0]);
        assert_eq!(cut_points("abcdefghij", 4), vec![0, 4, 8, 10]);
        // "é" is two bytes: a cut at 3 would fall inside it, so the part ends before it.
        let t = "abé€xyz";
        let c = cut_points(t, 3);
        assert!(c.windows(2).all(|w| t.is_char_boundary(w[1]) && w[1] > w[0]), "{c:?}");
        assert_eq!(c.windows(2).map(|w| &t[w[0]..w[1]]).collect::<String>(), t);
        // A part smaller than one character still moves on.
        let c = cut_points("€€", 1);
        assert_eq!(c, vec![0, 3, 6]);
    }
}
