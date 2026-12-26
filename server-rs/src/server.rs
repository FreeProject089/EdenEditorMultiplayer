//! `Core`, the whole server state behind the one mutex (transport.rs owns the lock), with peers,
//! sending and fan-out, sessions in memory, snapshots, timers and the event log. The port of the
//! `Server` part of server/src/server.ts; message handlers live in handlers*.rs, projects in proj*.rs.
//! Nothing here blocks on a socket: frames go to an `Outbox` and the writer pool sends them.
use crate::json::{self, js_slice_to, Obj, Value};
use crate::limits::{now_ms, FailLimiter, TokenBucket};
use crate::lobby::{public_lobby_state, role_of};
use crate::net::{Frame, Offer, Outbox};
use crate::omap::OMap;
use crate::operations::{index_op, ops_after};
use crate::presence::{client_color, presence_list};
use crate::protocol::{self, EEM_VERSION, FRAG_THRESHOLD, PROTOCOL_VERSION};
use crate::session::{ClientRecord, Session, SessionStore, MAIN};
use crate::snapshots::{self, build_auto_snapshot, build_snapshot, fold_to_revision, new_snapshot_id, snapshot_at};
use crate::store::FileLogStore;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

/// Backlog above which droppable frames (presence, live, pings) are skipped for a socket.
pub const DEFAULT_SLOW_SOCKET_BYTES: usize = 256 * 1024;
/// A fragmented incoming message: each part is charged this many bytes on top of its payload and
/// the parts are capped in number, so a million one-byte fragments cannot pass under the size cap.
pub const FRAG_OVERHEAD: usize = 64;
pub const MAX_FRAG_PARTS: usize = 1024;

/// A socket this far behind is cut (Node: socket.writableLength over 4 MB).
const MAX_QUEUED_BYTES: usize = 4 * 1024 * 1024;
/// A message this large (a mission, an export, a diff) is not a sign that its reader is behind.
const LARGE_MESSAGE: usize = 1024 * 1024;

/// A detached member ("Stay here" in the panel) has a different map loaded: it never gets frames
/// that describe or move the mission, and everything it sends that would change it is refused
/// (docs/dev/protocol.md, "Terrain check and detached members"). The deny list is Node's plus the
/// projects messages, which Node does not have.
pub const DETACHED_NO_FRAMES: [&str; 11] = [
    "op.broadcast", "live.state", "ping.state", "branch.state", "snapshot.state", "resync.required", "lock.state", "test.started",
    "mfile.manifest", "mfile.changed", "mfile.data",
];
pub const DETACHED_DENY: [&str; 42] = [
    "mfile.mission", "mfile.put", "mfile.del", "mfile.get", "mfile.resolve", "mfile.list", "op.submit", "live.update", "ping.add",
    "lock.request", "lock.release", "sync.request", "snapshot.request", "snapshot.create", "snapshot.restore", "sync.verify",
    "sync.digests", "sync.entities", "sync.full", "branch.create", "branch.switch", "branch.delete", "branch.merge", "session.revert",
    "test.propose", "test.vote", "test.start", "test.return",
    "commit.create", "commit.get", "commit.diff", "commit.checkout", "project.hello", "object.put", "object.get", "project.push",
    "replica.pull", "replica.meta.get", "project.ready", "project.handoff", "project.took", "replica.blob.get",
];

/// A client's `reqId`, if it is safe to echo: 1 to 32 characters of `[A-Za-z0-9_-]`. Anything
/// else is dropped, not refused.
pub fn clean_req_id(v: &Value) -> Option<String> {
    let s = v.as_str()?;
    if !s.is_empty() && s.len() <= 32 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-') {
        Some(s.to_string())
    } else {
        None
    }
}

/// Frames that are not direct replies (fan-out that may loop back to the sender).
pub fn reqid_skip(kind: &str) -> bool {
    kind.starts_with("op.broadcast")
        || kind.starts_with("presence.")
        || kind.starts_with("live.")
        || kind.starts_with("lobby.")
        || kind.starts_with("activity.")
        || kind == "kicked"
        || kind == "ui.result"
        || kind.starts_with("lock.granted")
        || kind.starts_with("lock.released")
        || kind.starts_with("lock.warning")
        || kind.starts_with("op.overridden")
        || kind.starts_with("op.rejected")
}

/// Live password tickets one address may hold (issue_ticket).
pub const TICKETS_PER_ADDR: usize = 8;
/// Live password tickets in all; past that a mint is refused (`tickets-full`, 503).
pub const TICKETS_MAX: usize = 256;

pub struct MfUpload {
    pub key: String,
    #[allow(dead_code)]
    pub path: String,
    pub sha: String,
    pub size: usize,
    pub base_sha: String,
    pub n: usize,
    pub next: usize,
    pub parts: Vec<Vec<u8>>,
    pub bytes: usize,
    pub at: f64,
}

pub struct Peer {
    #[allow(dead_code)]
    pub id: u64,
    pub out: Arc<Outbox>,
    pub is_ws: bool,
    pub client_id: Option<String>,
    pub session_id: Option<String>,
    pub alive: bool,
    pub listen_id: Option<String>,
    pub frag: bool,
    pub addr: String,
    pub last_rx: f64,
    pub bucket: Option<TokenBucket>,
    /// Bytes a second this socket may send (Opts::bytes_per_sec), beside `bucket`'s messages.
    pub byte_bucket: Option<TokenBucket>,
    pub dropped: u64,
    pub http_verified: bool,
    pub slow_bytes: usize,
    pub pdelta: bool,
    pub pd_base: i64,
    pub local: bool,
    /// The address this socket was dialled at, when the socket itself shows it (seat.rs).
    pub direct_url: Option<String>,
    /// Reads code a code-off session still stores: only a peer the admin token (or the local
    /// developer API) drives. Every other peer, socket or HTTP, gets `code_view`.
    pub sees_code: bool,
    pub mfile: bool,
    /// The client announced the `projects` cap (docs/PROJECTS.md section 17).
    pub projects: bool,
    pub mf_up: Option<MfUpload>,
    /// `session.import`: the archive coming in, then the one waiting for its commit (imports.rs).
    pub imp_up: Option<crate::imports::ImportUpload>,
    pub imp_doc: Option<crate::imports::StagedImport>,
    /// `session.export` with `part`: the export being read in parts.
    pub exp_parts: Option<crate::imports::ExportParts>,
    /// HTTP peers: frames collected for the current request.
    pub inbox: Vec<Value>,
    /// Correlation id of the message being handled (echoed on direct replies).
    pub req_id: Option<String>,
    pub track_answer: bool,
    pub answered: bool,
    /// Frames this peer missed as a slow socket (droppable frames over its budget).
    pub dropped_frames: u64,
    /// When the last websocket ping went out (0: none pending), and the last ping-to-pong time.
    pub ping_sent: f64,
    pub pong_ms: f64,
}

impl Peer {
    pub fn new(id: u64, out: Arc<Outbox>, is_ws: bool) -> Peer {
        Peer {
            id,
            out,
            is_ws,
            client_id: None,
            session_id: None,
            alive: true,
            listen_id: None,
            frag: false,
            addr: String::new(),
            last_rx: now_ms(),
            bucket: None,
            byte_bucket: None,
            dropped: 0,
            http_verified: false,
            slow_bytes: DEFAULT_SLOW_SOCKET_BYTES,
            pdelta: false,
            pd_base: -1,
            local: false,
            direct_url: None,
            sees_code: false,
            mfile: false,
            projects: false,
            mf_up: None,
            imp_up: None,
            imp_doc: None,
            exp_parts: None,
            inbox: Vec::new(),
            req_id: None,
            track_answer: false,
            answered: false,
            dropped_frames: 0,
            ping_sent: 0.0,
            pong_ms: -1.0,
        }
    }

    pub fn send(&mut self, obj: &Value, stats: &mut NetStats) {
        let kind = obj.get("kind").as_str().unwrap_or("").to_string();
        if self.track_answer && (kind == "session.state" || kind == "session.created" || kind == "error") {
            self.answered = true;
        }
        if !self.alive && self.is_ws {
            return;
        }
        if kind == "error" || kind == "op.rejected" {
            let code = obj.get("code").as_str().filter(|c| !c.is_empty()).unwrap_or("unknown");
            *stats.totals.refusals.entry(code.chars().take(48).collect()).or_insert(0) += 1;
        }
        let mut obj = obj.clone();
        if let Some(r) = &self.req_id {
            if !reqid_skip(&kind) && obj.is_obj() && !obj.has("reqId") {
                obj.set("reqId", r.as_str());
            }
        }
        if !self.is_ws {
            if self.inbox.len() < 2000 {
                self.inbox.push(obj);
            }
            return;
        }
        let text = json::stringify(&obj);
        let mut cache = EncodeCache::new(text, false);
        self.send_text(&mut cache, stats);
    }

    pub fn send_text(&mut self, cache: &mut EncodeCache, stats: &mut NetStats) {
        if !self.alive || !self.is_ws {
            return;
        }
        stats.totals.frames_out += 1;
        stats.totals.bytes_out += cache.text.len() as u64;
        if self.frag && json::js_len(&cache.text) > FRAG_THRESHOLD {
            if cache.frag.is_none() {
                cache.frag = Some(crate::ws::fragment_text(&cache.text).iter().map(|t| Frame::from(crate::ws::encode_text(t))).collect());
            }
            let frames = cache.frag.clone().unwrap_or_default();
            if cache.text.len() > LARGE_MESSAGE {
                self.out.allow(frames.iter().map(|f| f.len()).sum());
            }
            for f in frames {
                self.send_frame(f, cache.droppable, stats);
            }
            return;
        }
        if cache.plain.is_none() {
            cache.plain = Some(crate::ws::encode_text(&cache.text).into());
        }
        let f = cache.plain.clone().unwrap_or_default();
        if f.len() > LARGE_MESSAGE {
            self.out.allow(f.len());
        }
        self.send_frame(f, cache.droppable, stats);
    }

    pub fn send_frame(&mut self, frame: Frame, droppable: bool, stats: &mut NetStats) {
        if !self.alive || !self.is_ws {
            return;
        }
        match self.out.offer(frame, if droppable { self.slow_bytes } else { usize::MAX }, MAX_QUEUED_BYTES) {
            Offer::Queued => {}
            Offer::Dropped => {
                stats.dropped_ephemeral += 1;
                self.dropped_frames += 1;
                self.pd_base = -1;
            }
            Offer::Overflow => self.close(),
        }
    }

    pub fn close(&mut self) {
        self.alive = false;
        self.out.close();
    }

    /// Ends the connection after the frames already queued (a final kicked/replaced/closed notice).
    /// Node writes those to the socket before destroying it; a backed-up peer is still cut at once.
    pub fn close_gently(&mut self) {
        if self.out.queued() > self.slow_bytes {
            return self.close();
        }
        self.alive = false;
        self.out.close_after_flush();
    }
}

#[derive(Default)]
pub struct NetStats {
    pub dropped_ephemeral: u64,
    /// Frames, bytes, ops and refusals since start (metrics.rs).
    pub totals: crate::metrics::Totals,
}

pub struct EncodeCache {
    pub text: String,
    pub plain: Option<Frame>,
    pub frag: Option<Vec<Frame>>,
    pub droppable: bool,
    pub delta: Option<Box<Delta>>,
}

pub struct Delta {
    pub cache: EncodeCache,
    pub seq: i64,
    pub base: i64,
    pub full: bool,
    pub empty: bool,
}

impl EncodeCache {
    pub fn new(text: String, droppable: bool) -> EncodeCache {
        EncodeCache { text, plain: None, frag: None, droppable, delta: None }
    }
}

#[derive(Clone)]
pub struct Opts {
    #[allow(dead_code)]
    pub port: u16,
    /// `--local-api-write`: the write routes of `/v1/local` (local.rs).
    pub local_api_write: bool,
    /// Length of the metrics window (60 s; a test knob shortens it).
    pub metrics_window_ms: f64,
    pub data_dir: std::path::PathBuf,
    pub admin_token: String,
    pub mode: String,
    pub require_password: bool,
    /// The server lock and the server's allow-list (access.rs), live settings `locked` and
    /// `allowList`: off at start, set by the console (server-settings.json).
    pub server_locked: bool,
    pub server_allow_list: bool,
    pub max_connections: usize,
    pub max_connections_per_ip: usize,
    /// The most op history one session holds, in bytes as stored (`maxSessionMb`, 0: no cap).
    /// Past it, and past archive::MAX_OPS ops, writes to the session are refused `storage-full`.
    pub session_max_bytes: u64,
    /// What one socket may send a second, in bytes, and its burst (uploads aside).
    pub bytes_per_sec: f64,
    pub bytes_burst: f64,
    pub max_sessions: usize,
    pub max_players_cap: i64,
    pub slow_socket_bytes: usize,
    pub msg_per_sec: f64,
    pub msg_burst: f64,
    pub ping_ms: f64,
    pub idle_session_ms: f64,
    pub lock_ttl_ms: f64,
    pub lock_idle_ms: f64,
    pub heal_min_ms: f64,
    pub embedded: bool,
    pub auto_snapshot_gap_ms: f64,
    pub sweep_ms: f64,
    /// Project object collection: at most every this many ms, objects older than `object_grace_ms`.
    pub object_gc_every_ms: f64,
    pub object_grace_ms: f64,
    /// An `object.put` with no chunk for this long is dropped (PROJECTS.md section 14: 60 s).
    pub upload_idle_ms: f64,
    /// The `maxDataMb` cap in bytes (0: none): new sessions are refused past it.
    pub max_data_bytes: u64,
    /// `retentionDays`, shown by the console (the pruning itself runs from main).
    pub retention_days: i64,
    #[allow(dead_code)]
    pub bind: String,
    pub allowed_hosts: Vec<String>,
    /// `EEM_PUBLIC_URL`: the addresses players reach this server at (seat.rs).
    pub public_urls: Vec<String>,
    /// docs/PROJECTS.md knobs and modes.
    pub commit_min_gap_ms: f64,
    pub checkpoint_gap_ms: f64,
    pub checkpoint_every_ops: i64,
    pub move_deadline_ms: f64,
    /// EEM_LOOPBACK=1: single player on 127.0.0.1, never advertised (section 13).
    pub loopback: bool,
    /// Static part of the /v1/info answer.
    pub info: Obj,
    /// Where the admin key is kept on disk (accounts::rewrite_token_files).
    pub token_files: Vec<std::path::PathBuf>,
    /// Where the admin key came from at start: "file" (a token file, which a new key from the
    /// console replaces), "environment" (a flag, EEM_ADMIN_TOKEN, a .env file or a config's
    /// adminToken: a restart brings that one back), "generated" (for this run only) or "none".
    pub admin_key_source: &'static str,
}

#[derive(Clone)]
pub enum Task {
    BroadcastLocks(String),
    PresenceFanout(String),
    /// replica.tick / project.roster at most once per second.
    ProjectTick(String),
    /// A planned handoff that did not land in time.
    MoveDeadline(String, i64),
}

pub struct EventEntry {
    pub seq: u64,
    pub t: f64,
    pub kind: String,
    pub level: &'static str,
    pub msg: String,
    pub session_id: String,
    pub client_id: String,
}

/// The console's own reading of a log line (console/console.js levelOf), fixed when written.
pub fn event_level(kind: &str, msg: &str) -> &'static str {
    let has = |list: &[&str], s: &str| list.iter().any(|w| s.contains(w));
    if has(&["denied", "rejected", "fail", "error", "refused"], kind) {
        return "error";
    }
    let words = msg.split(|c: char| !c.is_ascii_alphanumeric() && c != '_');
    if words.into_iter().any(|w| w == "FAILED" || w == "refused" || w == "denied") {
        return "warn";
    }
    if has(&["kick", "close", "left", "override", "restore", "revert", "rotated", "noreply", "detached", "replace", "import", "move"], kind) {
        return "warn";
    }
    "info"
}

pub struct UiEvent {
    pub seq: u64,
    pub at: f64,
    pub view: String,
    pub session_id: String,
}

pub struct LiveAt {
    pub drag: f64,
    pub end: f64,
    pub open: bool,
}

pub struct Core {
    /// The minute window, capture and per-session figures (metrics.rs).
    pub metrics: crate::metrics::Metrics,
    /// `/v1/local/events` streams (local.rs).
    pub local: crate::local::LocalState,
    /// Last project object collection (projr.rs project_housekeeping).
    pub project_gc_at: f64,
    /// The websocket writer threads (net.rs): owned here, not by the process.
    pub writers: Arc<crate::net::Pool>,
    pub o: Opts,
    pub sessions: SessionStore,
    pub file_log: FileLogStore,
    pub peers: HashMap<u64, Peer>,
    pub by_session: HashMap<String, Vec<u64>>,
    pub shutting_down: bool,
    pub stats: NetStats,
    pub heal_at: HashMap<String, f64>,
    pub fold_cache: OMap<(f64, Value)>,
    pub notice_at: HashMap<String, f64>,
    /// Per member (session|client), the folding it asked for and has not paid back: (ms, since, requests).
    pub fold_debt: HashMap<String, (f64, f64, u32)>,
    pub pw_limiter: FailLimiter,
    pub code_limiter: FailLimiter,
    pub admin_backoff: crate::limits::Backoff,
    pub create_limiter: FailLimiter,
    pub poll_buckets: HashMap<String, TokenBucket>,
    pub conns_by_ip: HashMap<String, usize>,
    /// Counted uses per key and window start (throttled_n).
    pub lanes: HashMap<String, (u32, f64)>,
    pub disk_codes: HashMap<String, String>,
    pub event_log: Vec<EventEntry>,
    pub event_seq: u64,
    pub ui_event_seq: u64,
    pub ui_events: Vec<UiEvent>,
    pub pres_seq: i64,
    pub pres_base: HashMap<String, (i64, Vec<(String, String)>)>,
    pub timers: Vec<(f64, Task)>,
    pub lock_flush: HashSet<String>,
    pub presence_timers: HashSet<String>,
    pub lock_touch: HashMap<String, f64>,
    pub live_at: HashMap<String, LiveAt>,
    pub ping_at: HashMap<String, Vec<f64>>,
    pub tickets: OMap<(String, f64)>,
    /// Who asked for each ticket (the caller's address), for the per-address cap of issue_ticket.
    pub ticket_by: HashMap<String, String>,
    pub started_at: f64,
    pub next_peer_id: u64,
    pub last_autosave: f64,
    /// When flush_meta last ran from the tick.
    pub last_meta_flush: f64,
    pub last_sweep: f64,
    pub last_ping: f64,
    /// Console accounts, host passes, known people, live settings (accounts.rs, consoleh.rs).
    pub acct: crate::accounts::State,
    /// Who every stored session's list and bans hold (access.rs HeldIndex).
    pub held: crate::access::HeldIndex,
    /// Where this server is reached, as far as it was told (seat.rs).
    pub addresses: crate::seat::Addresses,
}

pub const MAX_LOCKS_PER_CLIENT: usize = 64;
/// docs/PROJECTS.md section 6: at most 64 branches per project.
pub const MAX_BRANCHES: usize = 64;
pub const HOST_RECLAIM_MS: f64 = 60000.0;
pub const LOCK_COALESCE_MS: f64 = 250.0;
pub const PING_MIN_GAP_MS: f64 = 1000.0;
pub const PING_TTL_MS: f64 = 8000.0;
pub const PING_MAX_ACTIVE: usize = 5;
pub const PING_KINDS: [&str; 5] = ["attention", "here", "danger", "go", "question"];
const EPHEMERAL_KINDS: [&str; 3] = ["presence.state", "live.state", "ping.state"];
const PRESENCE_FULL_EVERY: i64 = 20;

pub fn obj(kind: &str) -> Obj {
    Obj::new().with("v", 1).with("kind", kind)
}

/// The detail of the refusal a stranger gets for a session it may not know of, the same whether
/// the id is private or does not exist (the join by id, `/v1/join`).
pub const NO_SUCH_SESSION: &str = "no session with this id here; a private session is joined with its code";

/// What this server adds to v:1, in `session.state`, `session.created` and `/health`. A client asks
/// for an addition only when it is listed: an older server ignores an unknown frame or field, and
/// a client waiting for its answer would wait forever.
/// - `linkDigests`: `sync.digests` with `part: "links"` pages the connections (heal of links).
/// - `sessionImport`: `session.import` (inspect and import an archive over the socket) and the
///   chunked `session.export`.
/// - `prefsOffer`: `prefs.offer`, relayed to the others as `prefs.state` (editor preferences).
/// - `consolePass`: `console.pass` (a host's or session admin's link to the web console).
/// - `identity`: `idToken` on `session.join`, answered by `identity.state` (consoleh.rs people_seen).
pub fn session_features(project: bool) -> Value {
    let mut f: Vec<Value> = vec!["mfile".into()];
    if project {
        f.push("projects".into());
    }
    f.push("linkDigests".into());
    f.push("sessionImport".into());
    // 0.7.1: a replace takes a file on another terrain with `changeWorld: true`.
    f.push("importWorld".into());
    f.push("prefsOffer".into());
    // The game shows only what is announced here.
    f.push("consolePass".into());
    f.push("identity".into());
    // 0.7.0: the session lock, and the allow-lists with their invites (access.rs).
    f.push("lock".into());
    f.push("allowList".into());
    // 0.7.1: `seat.prove`, for a member back through another address (seat.rs).
    f.push("seatProof".into());
    Value::Arr(f)
}

pub fn err_frame(code: &str) -> Value {
    Value::Obj(obj("error").with("code", code))
}

pub fn err_detail(code: &str, detail: &str) -> Value {
    Value::Obj(obj("error").with("code", code).with("detail", detail))
}

/// `op-denied` with the permission that is missing (a PERM_KEYS name), so a client can say what was
/// refused and who can change it. The detail is for logs and older clients.
pub fn err_denied(permission: &str, detail: &str) -> Value {
    Value::Obj(obj("error").with("code", "op-denied").with("detail", detail).with("permission", permission))
}

impl Core {
    pub fn new(o: Opts) -> Core {
        let local = crate::local::LocalState::default();
        let metrics = crate::metrics::Metrics::new(o.metrics_window_ms);
        let file_log = FileLogStore::new(o.data_dir.clone());
        let launch = crate::accounts::Launch { require_password: o.require_password, max_sessions: o.max_sessions, max_players_cap: o.max_players_cap, max_data_bytes: o.max_data_bytes };
        let acct = crate::accounts::State::load(&o.data_dir, launch, o.token_files.clone());
        let mut disk_codes = HashMap::new();
        for (sid, code) in file_log.list_metas() {
            if !code.is_empty() {
                disk_codes.insert(code, sid);
            }
        }
        Core {
            sessions: SessionStore::default(),
            file_log,
            peers: HashMap::new(),
            by_session: HashMap::new(),
            shutting_down: false,
            stats: NetStats::default(),
            heal_at: HashMap::new(),
            fold_cache: OMap::new(),
            notice_at: HashMap::new(),
            fold_debt: HashMap::new(),
            pw_limiter: FailLimiter::new(10, 60000.0),
            code_limiter: FailLimiter::new(30, 60000.0),
            admin_backoff: crate::limits::Backoff::new(),
            create_limiter: FailLimiter::new(240, 60000.0),
            poll_buckets: HashMap::new(),
            conns_by_ip: HashMap::new(),
            lanes: HashMap::new(),
            disk_codes,
            event_log: Vec::new(),
            event_seq: 0,
            ui_event_seq: 0,
            ui_events: Vec::new(),
            pres_seq: 0,
            pres_base: HashMap::new(),
            timers: Vec::new(),
            lock_flush: HashSet::new(),
            presence_timers: HashSet::new(),
            lock_touch: HashMap::new(),
            live_at: HashMap::new(),
            ping_at: HashMap::new(),
            tickets: OMap::new(),
            ticket_by: HashMap::new(),
            started_at: now_ms(),
            local,
            metrics,
            next_peer_id: 1,
            project_gc_at: 0.0,
            writers: crate::net::Pool::new(crate::net::Pool::default_size(), crate::net::WRITE_STALL_MS),
            last_autosave: now_ms(),
            last_meta_flush: 0.0,
            last_sweep: now_ms(),
            last_ping: now_ms(),
            acct,
            held: crate::access::HeldIndex::default(),
            addresses: crate::seat::Addresses::new(o.public_urls.clone()),
            o,
        }
        .with_live_settings()
    }

    fn with_live_settings(mut self) -> Core {
        self.apply_live_settings();
        self.held_build();
        self
    }

    pub fn sess(&self, sid: &str) -> Option<&Session> {
        self.sessions.get(sid)
    }
    pub fn sess_mut(&mut self, sid: &str) -> Option<&mut Session> {
        self.sessions.get_mut(sid)
    }

    pub fn schedule(&mut self, delay_ms: f64, t: Task) {
        self.timers.push((now_ms() + delay_ms, t));
    }

    /// Every frame to one peer goes through here, and every frame to many through deliver_all: the
    /// two places a code-off session's stored code is masked (`code_view`). Masking anywhere
    /// later would miss a path: the HTTP fallback (/v1/send) and member actions over the admin API
    /// do not go through the socket writer.
    pub fn send(&mut self, pid: u64, obj: Value) {
        self.log_refusal(pid, &obj);
        let mut obj = obj;
        if let Some(sid) = self.peers.get(&pid).filter(|p| !p.sees_code).and_then(|p| p.session_id.clone()) {
            self.code_view(&sid, &mut obj);
        }
        let Core { peers, stats, .. } = self;
        if let Some(p) = peers.get_mut(&pid) {
            p.send(&obj, stats);
        }
    }

    /// A member told "you may not" is a line in the console's log, whichever handler said it: the
    /// host asked "why was I refused" is to find the answer there. The same refusal of the same
    /// member once a minute, so a client that keeps asking does not push everything else out.
    fn log_refusal(&mut self, pid: u64, f: &Value) {
        let code = match f.get("code").as_str() {
            Some(c @ ("lobby-denied" | "op-denied" | "role-denied" | "push-denied" | "test-denied")) if f.get("kind").as_str() == Some("error") => c.to_string(),
            _ => return,
        };
        let Some((sid, cid)) = self.peers.get(&pid).map(|p| (p.session_id.clone().unwrap_or_default(), p.client_id.clone().unwrap_or_default())) else { return };
        let detail = js_slice_to(f.get("detail").as_str().unwrap_or(""), 160).to_string();
        if self.throttled(&format!("refused|{}|{}|{}|{}", sid, cid, code, detail), 60_000.0) {
            return;
        }
        let name = self.sess(&sid).and_then(|s| s.clients.get(&cid)).map(|c| c.name.clone()).unwrap_or_default();
        self.log_event(&code, &format!("{}: {}", if name.is_empty() { "someone" } else { &name }, if detail.is_empty() { "not allowed" } else { &detail }), &sid, &cid);
    }

    /// The state a member of a code-off session holds, for digests compared with its own.
    pub fn state_view(&self, sid: &str, st: &mut Value) {
        if self.sess(sid).map(|s| !s.settings.allow_init).unwrap_or(false) {
            crate::protocol::strip_code(st);
        }
    }

    /// With allowInit off, members are not sent code the log still holds (from before the
    /// setting changed, or brought back by a restore, merge or revert).
    pub fn code_view(&self, sid: &str, o: &mut Value) {
        let off = self.sess(sid).map(|s| !s.settings.allow_init).unwrap_or(false);
        if off && o.get("kind").as_str().map(|k| crate::protocol::CODE_VIEW_KINDS.contains(&k)).unwrap_or(false) {
            crate::protocol::strip_code(o);
        }
    }

    pub fn close_peer(&mut self, pid: u64) {
        if let Some(p) = self.peers.get_mut(&pid) {
            p.close_gently();
        }
    }

    pub fn set_peer_session(&mut self, pid: u64, sid: Option<&str>) {
        let old = self.peers.get(&pid).and_then(|p| p.session_id.clone());
        // A connection that leaves its project (closed, or joined elsewhere) leaves its upload buffer
        // and pull history behind: both are keyed by connection and nothing else would free them.
        if let Some(o) = old.as_deref().filter(|o| Some(*o) != sid) {
            if let Some(p) = self.sessions.get_mut(o).and_then(|s| s.project.as_deref_mut()) {
                p.uploads.remove(&pid);
                p.pull_times.remove(&pid);
            }
        }
        if let Some(o) = old {
            if let Some(v) = self.by_session.get_mut(&o) {
                v.retain(|x| *x != pid);
                if v.is_empty() {
                    self.by_session.remove(&o);
                }
            }
        }
        if let Some(p) = self.peers.get_mut(&pid) {
            p.session_id = sid.map(String::from);
        }
        if let Some(s) = sid {
            let v = self.by_session.entry(s.to_string()).or_default();
            if !v.contains(&pid) {
                v.push(pid);
            }
        }
    }

    pub fn peers_of(&self, sid: &str) -> Vec<u64> {
        self.by_session.get(sid).cloned().unwrap_or_default()
    }

    pub fn peer_alive(&self, pid: u64) -> bool {
        self.peers.get(&pid).map(|p| p.alive).unwrap_or(false)
    }

    pub fn peer_client(&self, pid: u64) -> Option<String> {
        self.peers.get(&pid).and_then(|p| p.client_id.clone())
    }

    pub fn peer_session(&self, pid: u64) -> Option<String> {
        self.peers.get(&pid).and_then(|p| p.session_id.clone())
    }

    pub fn log_event(&mut self, kind: &str, msg: &str, sid: &str, cid: &str) {
        self.event_seq += 1;
        let msg = crate::limits::mask_secrets(msg, self.sess(sid).and_then(|s| s.code.as_deref()));
        self.event_log.push(EventEntry { seq: self.event_seq, t: now_ms(), kind: kind.into(), level: event_level(kind, &msg), msg: msg.clone(), session_id: sid.into(), client_id: cid.into() });
        if self.event_log.len() > 300 {
            let n = self.event_log.len() - 300;
            self.event_log.drain(..n);
        }
        if matches!(kind, "session-create" | "join" | "join-host" | "join-denied" | "join-admin-override" | "join-noreply" | "client-join") {
            crate::logging::info(
                "session.event",
                Obj::new().with("kind", kind).with("session", sid).with("client", cid).with("detail", js_slice_to(&msg, 160)),
            );
        }
    }

    pub fn save_snapshots(&self, sid: &str) {
        if let Some(s) = self.sess(sid) {
            self.file_log.save_snapshots(sid, &s.snapshots);
        }
    }

    /// The `maxDataMb` cap: Some(detail) when the projects already take the cap or more. Checked
    /// before a new session is made and before every write to session data, over the socket
    /// (handlers.rs STORAGE_WRITES, through write_room) and over HTTP (the admin routes, imports,
    /// a replace). What is refused is refused whole, with `storage-full`: an edit is never half
    /// written. Reads, exports, deletes and leaving still work, so room can be made. The figure
    /// is DiskUse's, read without a walk.
    pub fn storage_full(&mut self, who: &str) -> Option<String> {
        let cap = self.o.max_data_bytes;
        let used = self.file_log.disk.bytes();
        if cap == 0 || used < cap {
            return None;
        }
        let mb = |b: u64| b / (1024 * 1024);
        let detail = format!("this server's projects take {} MB and its cap is {} MB (maxDataMb): nothing more is written until room is made", mb(used), mb(cap));
        // Checked on every write: one line a minute, not one per refused op.
        if !self.throttled("storage-full|log", 60_000.0) {
            crate::logging::warn("disk.cap_reached", Obj::new().with("capMb", mb(cap) as f64).with("usedMb", mb(used) as f64).with("client", who));
            self.log_event("storage-full", &detail, "", who);
        }
        Some(detail)
    }

    /// Room for one more write to session `sid`: None, or why not (`storage-full`). The server's
    /// data cap, then the session's own history budget: Opts::session_max_bytes of stored op lines
    /// and archive::MAX_OPS ops (past those it could not be exported either). The history is
    /// never trimmed to make room: undo, replay, export and every replica's hash chain need all
    /// of it. A full session is exported or saved as a version and continued as a new one.
    pub fn write_room(&mut self, sid: &str, who: &str) -> Option<String> {
        if let Some(d) = self.storage_full(who) {
            return Some(d);
        }
        let cap = self.o.session_max_bytes;
        let (bytes, ops) = self.sess(sid).map(|s| (s.op_bytes, s.ops.len())).unwrap_or((0, 0));
        if (cap > 0 && bytes >= cap) || ops >= crate::archive::MAX_OPS {
            let mb = |b: u64| b / (1024 * 1024);
            let detail = format!("this session's history holds {} ops, {} MB (cap {} MB, maxSessionMb; {} ops): save a version and continue in a new session", ops, mb(bytes), mb(cap), crate::archive::MAX_OPS);
            if !self.throttled(&format!("session-full|{sid}"), 60_000.0) {
                crate::logging::warn("session.history_full", Obj::new().with("sessionId", sid).with("mb", mb(bytes) as f64).with("ops", ops as f64));
                self.log_event("storage-full", &detail, sid, who);
            }
            return Some(detail);
        }
        None
    }

    /// For changes anyone in the session can make as often as they like (a name, a colour): the
    /// meta file is written by the next flush_meta, at most once a second, not on every frame.
    /// A durable write under the Core lock on each one let a viewer stall the whole server.
    pub fn persist_meta_soon(&mut self, sid: &str) {
        if let Some(s) = self.sess_mut(sid) {
            s.dirty = true;
        }
    }

    /// Writes the meta file of every session persist_meta_soon marked (the tick, and the stop).
    pub fn flush_meta(&mut self) {
        let dirty: Vec<String> = self.sessions.sessions.iter().filter(|(_, s)| s.dirty).map(|(k, _)| k.to_string()).collect();
        for sid in dirty {
            self.persist_meta(&sid);
        }
    }

    pub fn persist_meta(&mut self, sid: &str) {
        if let Some(s) = self.sess_mut(sid) {
            s.dirty = false;
        }
        let Some(s) = self.sess(sid) else { return };
        self.file_log.save_meta(sid, &s.meta());
        if let Some(c) = s.code.clone() {
            self.disk_codes.insert(c, sid.to_string());
        }
        self.held_refresh(sid);
    }

    pub fn record_op(&mut self, sid: &str, op: &Value) {
        self.file_log.append(sid, op);
    }

    pub fn auto_snapshot(&mut self, sid: &str) -> Option<Value> {
        let gap = self.o.auto_snapshot_gap_ms;
        let snap = build_auto_snapshot(self.sess_mut(sid)?, gap, now_ms())?;
        Some(self.publish_snapshot(sid, snap))
    }

    pub fn take_snapshot(&mut self, sid: &str, label: &str, by_id: Option<&str>) -> Value {
        let t0 = std::time::Instant::now();
        let v = self.take_snapshot_timed(sid, label, by_id);
        self.metrics_snapshot_ms(sid, t0.elapsed().as_secs_f64() * 1000.0);
        v
    }

    fn take_snapshot_timed(&mut self, sid: &str, label: &str, by_id: Option<&str>) -> Value {
        if (label.is_empty() || label == "auto") && by_id.is_none() {
            if let Some(a) = self.auto_snapshot(sid) {
                return a;
            }
            let s = self.sess(sid).unwrap();
            return s.snapshot.clone().unwrap_or_else(|| {
                Value::Obj(
                    Obj::new()
                        .with("sessionId", sid)
                        .with("revision", s.revision)
                        .with("createdAt", now_ms())
                        .with("label", "auto")
                        .with("digest", "")
                        .with("state", snapshots::empty_state()),
                )
            });
        }
        let s = self.sess_mut(sid).unwrap();
        let by = by_id.map(|id| {
            let name = s.clients.get(id).map(|c| c.name.clone()).unwrap_or_else(|| id.to_string());
            (id.to_string(), name)
        });
        let snap = build_snapshot(s, label, by.as_ref().map(|(a, b)| (a.as_str(), b.as_str())));
        self.publish_snapshot(sid, snap)
    }

    pub fn publish_snapshot(&mut self, sid: &str, mut snap: Value) -> Value {
        if let Some(files) = self.mf_table_files_main(sid) {
            snap.set("files", files.clone());
            if let Some(s) = self.sess_mut(sid) {
                let id = snap.get("id").clone();
                for x in s.snapshots.iter_mut() {
                    if x.get("id") == &id {
                        x.set("files", files.clone());
                    }
                }
                if let Some(cur) = s.snapshot.as_mut() {
                    if cur.get("id") == &id {
                        cur.set("files", files.clone());
                    }
                }
            }
        }
        self.save_snapshots(sid);
        let frame = obj("snapshot.saved")
            .with("sessionId", sid)
            .with("revision", snap.get("revision").clone())
            .with("label", snap.get("label").clone())
            .with("digest", snap.get("digest").clone())
            .with("id", snap.get("id").clone())
            .with("by", snap.get("by").as_str().unwrap_or(""))
            .with("byName", snap.get("byName").as_str().unwrap_or(""))
            .with("createdAt", snap.get("createdAt").clone())
            .with("at", snapshot_at(snap.get("createdAt").as_f64().unwrap_or(f64::NAN)));
        self.broadcast(sid, &Value::Obj(frame), None);
        let msg = format!(
            "rev {} ({}) digest {}",
            json::js_string(snap.get("revision")),
            json::js_string(snap.get("label")),
            json::js_string(snap.get("digest"))
        );
        self.log_event("snapshot", &msg, sid, "");
        snap
    }

    /// One encoding per broadcast, shared by every recipient. A `presence.state` also gets its
    /// `presence.delta` against the last table sent for that session and branch: a peer with the
    /// `presence-delta` cap gets the delta only when its base is that table, else the full state
    /// (first send, every 20th, or after a dropped frame reset its base to -1). The base table is
    /// cleared past 4000 keys, which just costs everyone one full state. Same as Node's newCache.
    fn new_cache(&mut self, sid: &str, o: &Value) -> EncodeCache {
        let kind = json::js_string(o.get("kind"));
        let droppable = EPHEMERAL_KINDS.contains(&kind.as_str());
        let clients = match (kind.as_str(), o.get("clients").as_arr()) {
            ("presence.state", Some(c)) => c.clone(),
            _ => return EncodeCache::new(json::stringify(o), droppable),
        };
        if self.pres_base.len() > 4000 {
            self.pres_base.clear();
        }
        let key = format!("{}|{}", sid, json::js_string_or_empty(o.get("branch")));
        self.pres_seq += 1;
        let seq = self.pres_seq;
        let base = self.pres_base.entry(key).or_insert((0, Vec::new()));
        let mut cur: Vec<(String, String)> = Vec::new();
        let mut changed = Vec::new();
        for c in &clients {
            let j = json::stringify(c);
            let id = json::js_string(c.get("clientId"));
            if base.1.iter().find(|(k, _)| *k == id).map(|(_, v)| v.as_str()) != Some(j.as_str()) {
                changed.push(c.clone());
            }
            cur.retain(|(k, _)| *k != id);
            cur.push((id, j));
        }
        let gone: Vec<Value> = base.1.iter().filter(|(k, _)| !cur.iter().any(|(c, _)| c == k)).map(|(k, _)| Value::from(k.as_str())).collect();
        let prev = base.0;
        base.0 = seq;
        base.1 = cur;
        let mut d = obj("presence.delta").with("seq", seq).with("base", prev).with("clients", Value::Arr(changed.clone())).with("gone", Value::Arr(gone.clone()));
        if let Some(b) = o.get_opt("branch") {
            d.set("branch", b.clone());
        }
        if let Some(s) = o.get_opt("sessionId") {
            d.set("sessionId", s.clone());
        }
        let delta = Delta {
            cache: EncodeCache::new(json::stringify(&Value::Obj(d)), droppable),
            seq,
            base: prev,
            full: prev == 0 || seq % PRESENCE_FULL_EVERY == 0,
            empty: changed.is_empty() && gone.is_empty(),
        };
        let mut full = o.clone();
        full.set("seq", seq);
        let mut c = EncodeCache::new(json::stringify(&full), droppable);
        c.delta = Some(Box::new(delta));
        c
    }

    fn deliver(&mut self, pid: u64, cache: &mut EncodeCache, o: &Value) {
        let Core { peers, stats, .. } = self;
        let Some(p) = peers.get_mut(&pid) else { return };
        if !p.is_ws {
            p.send(o, stats);
            return;
        }
        match cache.delta.as_mut() {
            Some(d) => {
                if p.pdelta && !d.full && p.pd_base == d.base {
                    p.pd_base = d.seq;
                    if !d.empty {
                        p.send_text(&mut d.cache, stats);
                    }
                } else {
                    p.pd_base = d.seq;
                    p.send_text(cache, stats);
                }
            }
            None => p.send_text(cache, stats),
        }
    }

    pub fn is_detached_peer(&self, sid: &str, pid: u64) -> bool {
        let Some(s) = self.sess(sid) else { return false };
        let Some(cid) = self.peers.get(&pid).and_then(|p| p.client_id.as_deref()) else { return false };
        s.clients.get(cid).map(|r| r.detached && r.ws == Some(pid)).unwrap_or(false)
    }

    pub fn broadcast(&mut self, sid: &str, o: &Value, except: Option<u64>) {
        self.local_tap(sid, o, None);
        let kind = json::js_string(o.get("kind"));
        let no_detached = DETACHED_NO_FRAMES.contains(&kind.as_str());
        let to = self.targets(sid, except, None, no_detached);
        self.deliver_all(sid, o, to);
    }

    /// Live members of `sid` a frame goes to, in join order. With `branch`, only members on it;
    /// `no_detached` skips detached members (on the whole session: only the socket they left).
    fn targets(&self, sid: &str, except: Option<u64>, branch: Option<&str>, no_detached: bool) -> Vec<u64> {
        let Some(set) = self.by_session.get(sid) else { return Vec::new() };
        let s = self.sess(sid);
        set.iter()
            .copied()
            .filter(|&pid| {
                if Some(pid) == except {
                    return false;
                }
                let Some(p) = self.peers.get(&pid) else { return false };
                if !p.alive {
                    return false;
                }
                let rec = match (s, p.client_id.as_deref()) {
                    (Some(s), Some(c)) => s.clients.get(c),
                    _ => None,
                };
                match branch {
                    Some(b) => {
                        let pb = rec.map(|r| if r.branch.is_empty() { MAIN } else { r.branch.as_str() }).unwrap_or(MAIN);
                        pb == b && !(no_detached && rec.map(|r| r.detached).unwrap_or(false))
                    }
                    None => !(no_detached && rec.map(|r| r.detached && r.ws == Some(pid)).unwrap_or(false)),
                }
            })
            .collect()
    }

    pub(crate) fn deliver_all(&mut self, sid: &str, o: &Value, to: Vec<u64>) {
        if to.is_empty() {
            return;
        }
        if o.get("kind").as_str() == Some("op.broadcast") {
            self.stats.totals.ops_out += to.len() as u64;
        }
        let mut view = std::borrow::Cow::Borrowed(o);
        let listed = o.get("kind").as_str().map(|k| crate::protocol::CODE_VIEW_KINDS.contains(&k)).unwrap_or(false);
        if listed && self.sess(sid).map(|s| !s.settings.allow_init).unwrap_or(false) {
            let mut v = o.clone();
            self.code_view(sid, &mut v);
            view = std::borrow::Cow::Owned(v);
        }
        let o = view.as_ref();
        let mut c = self.new_cache(sid, o);
        for pid in to {
            self.deliver(pid, &mut c, o);
        }
    }

    pub fn broadcast_branch(&mut self, sid: &str, o: &Value, branch: &str, except: Option<u64>) {
        self.local_tap(sid, o, Some(branch));
        let kind = json::js_string(o.get("kind"));
        let no_detached = DETACHED_NO_FRAMES.contains(&kind.as_str());
        let to = self.targets(sid, except, Some(branch), no_detached);
        self.deliver_all(sid, o, to);
    }

    pub fn broadcast_lobby(&mut self, sid: &str) {
        let Some(f) = self.sess(sid).map(public_lobby_state) else { return };
        // Every role change, kick, leave and host handoff ends here: a console pass whose holder
        // is no longer what they were when they asked ends with it (consoleh.rs passes_swept).
        self.passes_swept(sid, false);
        // The host and the admins get who each member is to this server (known, new, verified,
        // unverified: consoleh.rs people_seen) beside the same state; the others get it as before.
        // Same targets, same local tap as broadcast(): only the frame differs per target.
        self.local_tap(sid, &f, None);
        let to = self.targets(sid, None, None, DETACHED_NO_FRAMES.contains(&"lobby.state"));
        let Some(s) = self.sess(sid) else { return };
        let (hosts, rest): (Vec<u64>, Vec<u64>) = to.into_iter().partition(|p| self.peer_client(*p).map(|c| crate::lobby::is_privileged(s, Some(&c))).unwrap_or(false));
        self.deliver_all(sid, &f, rest);
        if !hosts.is_empty() {
            let mut g = f.clone();
            if let Some(o) = g.as_obj_mut() {
                o.set("people", self.people_of_session(sid));
            }
            self.deliver_all(sid, &g, hosts);
        }
    }

    pub fn broadcast_presence(&mut self, sid: &str) {
        let Some(s) = self.sess_mut(sid) else { return };
        s.presence_fanout_at = now_ms();
        let f = Value::Obj(obj("presence.state").with("clients", Value::Arr(presence_list(s))));
        self.broadcast(sid, &f, None);
    }

    pub fn send_branch_lists(&mut self, sid: &str, except: Option<u64>) {
        let Some(s) = self.sess(sid) else { return };
        let branches = Value::Arr(crate::gitops::branch_list(s));
        for pid in self.peers_of(sid) {
            if Some(pid) == except || !self.peer_alive(pid) {
                continue;
            }
            let cid = self.peer_client(pid);
            let cur = self.branch_of_client(sid, cid.as_deref());
            self.send(pid, Value::Obj(obj("branch.list").with("sessionId", sid).with("branches", branches.clone()).with("current", cur)));
        }
    }

    pub fn branch_of_client(&self, sid: &str, cid: Option<&str>) -> String {
        let Some(c) = cid else { return MAIN.into() };
        match self.sess(sid).and_then(|s| s.clients.get(c)) {
            Some(r) if !r.branch.is_empty() => r.branch.clone(),
            _ => MAIN.into(),
        }
    }

    pub fn op_frame(&self, sid: &str, op: &Value) -> Value {
        let s = self.sess(sid).unwrap();
        let cid = op.get("clientId").as_str().unwrap_or("");
        let name = match s.clients.get(cid) {
            Some(c) => c.name.clone(),
            None => {
                if cid.is_empty() {
                    "server".into()
                } else {
                    cid.to_string()
                }
            }
        };
        Value::Obj(
            obj("op.broadcast")
                .with("op", op.clone())
                .with("by", Obj::new().with("clientId", op.get("clientId").clone()).with("name", name).with("color", client_color(s, cid))),
        )
    }

    pub fn session_state_for(&self, sid: &str, since: i64, branch: &str) -> (Vec<Value>, bool) {
        let s = self.sess(sid).unwrap();
        (ops_after(s, since, Some(branch)), since < s.compacted_before)
    }

    pub fn extended_session_state(&self, sid: &str, cid: &str, ops: Vec<Value>, missing: Vec<Value>, resume_token: Option<&str>) -> Value {
        let s = self.sess(sid).unwrap();
        let mut arma: Vec<String> = Vec::new();
        for c in s.clients.values() {
            if !c.arma_version.is_empty() && !arma.contains(&c.arma_version) {
                arma.push(c.arma_version.clone());
            }
        }
        let clients: Vec<Value> = s
            .clients
            .iter()
            .map(|(id, c)| {
                let mut o = Obj::new()
                    .with("clientId", id.as_str())
                    .with("name", c.name.as_str())
                    .with("role", c.role.as_str())
                    .with("ready", c.ready)
                    .with("connected", c.connected)
                    .with("color", client_color(s, id));
                if c.detached {
                    o.set("detached", true.into());
                }
                Value::Obj(o)
            })
            .collect();
        let st = &s.settings;
        let mut you = Obj::new().with("clientId", cid).with("role", role_of(s, Some(cid)).map(Value::from).unwrap_or(Value::Null));
        if let Some(t) = resume_token.filter(|t| !t.is_empty()) {
            you.set("resumeToken", t.into());
        }
        if s.clients.get(cid).map(|c| c.detached).unwrap_or(false) {
            you.set("detached", true.into());
        }
        Value::Obj(
            obj("session.state")
                .with("sessionId", sid)
                .with("revision", s.revision)
                .with("snapshot", s.snapshot.clone().unwrap_or(Value::Null))
                .with("ops", Value::Arr(ops))
                .with("clients", Value::Arr(clients))
                .with("hostId", s.host_id.clone())
                .with("world", if !st.world.is_empty() { st.world.as_str() } else { st.map.as_str() })
                .with("requiredMods", Value::Arr(st.required_mods.clone()))
                .with("terrain", s.terrain_info(s.world_name()))
                .with(
                    "session",
                    Obj::new()
                        .with("code", s.code.clone())
                        .with("maxPlayers", st.max_players)
                        .with("hasPassword", st.password.is_some())
                        .with("settings", s.public_settings())
                        .with("version", Obj::new().with("eem", EEM_VERSION).with("protocol", PROTOCOL_VERSION)),
                )
                .with("missingMods", Value::Arr(missing))
                .with("armaMismatch", arma.len() > 1)
                .with("armaVersions", Value::Arr(arma.into_iter().map(Value::from).collect()))
                .with("you", you)
                .with("missionFile", self.mission_file_of(sid))
                .with("serverEmbedded", self.o.embedded)
                .with("features", crate::server::session_features(s.project.is_some()))
                .with_opt("project", self.project_block(sid, cid)),
        )
    }

    /// The clientId this peer may act as inside the session: the record must be bound to this connection.
    pub fn member_id(&self, pid: u64, sid: &str) -> Option<String> {
        let p = self.peers.get(&pid)?;
        let cid = p.client_id.as_ref()?;
        if p.session_id.as_deref() != Some(sid) {
            return None;
        }
        let rec = self.sess(sid)?.clients.get(cid)?;
        if rec.ws == Some(pid) || p.http_verified {
            Some(cid.clone())
        } else {
            None
        }
    }

    pub fn lock_list(&self, sid: &str) -> Vec<Value> {
        let s = self.sess(sid).unwrap();
        s.locks
            .iter()
            .map(|(eid, l)| {
                let name = s.clients.get(&l.client_id).map(|c| c.name.clone()).unwrap_or_else(|| l.client_id.clone());
                Value::Obj(
                    Obj::new()
                        .with("entityId", eid.as_str())
                        .with("clientId", l.client_id.as_str())
                        .with("name", name)
                        .with("color", client_color(s, &l.client_id))
                        .with("soft", l.soft),
                )
            })
            .collect()
    }

    pub fn broadcast_locks(&mut self, sid: &str) {
        if self.sess(sid).is_none() {
            return;
        }
        let f = Value::Obj(obj("lock.state").with("locks", Value::Arr(self.lock_list(sid))));
        self.broadcast(sid, &f, None);
    }

    pub fn broadcast_locks_soon(&mut self, sid: &str) {
        if self.lock_flush.contains(sid) {
            return;
        }
        self.lock_flush.insert(sid.to_string());
        self.schedule(LOCK_COALESCE_MS, Task::BroadcastLocks(sid.to_string()));
    }

    pub fn send_to_client(&mut self, sid: &str, cid: &str, o: Value) {
        let w = self.sess(sid).and_then(|s| s.clients.get(cid)).and_then(|r| r.ws);
        if let Some(pid) = w {
            if self.peer_alive(pid) {
                self.send(pid, o);
            }
        }
    }

    /// True when `key` already fired less than `ms` ago (skip it); otherwise records now and
    /// returns false. The table is trimmed to the last 10 s once it passes 4000 keys.
    /// At most `n` uses of `key` per `ms`: true when this one is past them (and not counted).
    pub fn throttled_n(&mut self, key: &str, n: u32, ms: f64) -> bool {
        let now = now_ms();
        if self.lanes.len() > 4000 {
            self.lanes.retain(|_, v| now - v.1 < ms);
        }
        let e = self.lanes.entry(key.to_string()).or_insert((0, now));
        if now - e.1 >= ms {
            *e = (0, now);
        }
        if e.0 >= n {
            return true;
        }
        e.0 += 1;
        false
    }

    /// What is left to pay back of the folds a member asked for, in ms (handlers.rs FOLD_KINDS).
    pub fn fold_debt_of(&self, who: &str) -> f64 {
        self.fold_debt.get(who).map(|(ms, at, _)| (ms - (now_ms() - at).max(0.0) * crate::handlers::FOLD_REFILL).max(0.0)).unwrap_or(0.0)
    }

    /// Too much of that work, asked for too many times.
    pub fn fold_refused(&self, who: &str, budget: f64) -> bool {
        self.fold_debt_of(who) >= budget && self.fold_debt.get(who).map(|d| d.2 >= crate::handlers::FOLD_FREE).unwrap_or(false)
    }

    pub fn fold_charge(&mut self, who: String, ms: f64) {
        // Below a millisecond it is any other message.
        if ms < 1.0 {
            return;
        }
        let now = now_ms();
        let left = self.fold_debt_of(&who);
        let n = if left > 0.0 { self.fold_debt.get(&who).map(|d| d.2).unwrap_or(0) } else { 0 };
        if self.fold_debt.len() > 4000 {
            self.fold_debt.retain(|_, (ms, at, _)| *ms > (now - *at) * crate::handlers::FOLD_REFILL);
        }
        self.fold_debt.insert(who, (left + ms, now, n + 1));
    }

    pub fn throttled(&mut self, key: &str, ms: f64) -> bool {
        let now = now_ms();
        let last = *self.notice_at.get(key).unwrap_or(&0.0);
        if now - last < ms {
            return true;
        }
        self.notice_at.insert(key.to_string(), now);
        if self.notice_at.len() > 4000 {
            self.notice_at.retain(|_, t| now - *t <= 10000.0);
        }
        false
    }

    pub fn fold_cached(&mut self, sid: &str, rev: i64, branch: &str) -> Option<Value> {
        let key = format!("{}|{}|{}", sid, branch, rev);
        let now = now_ms();
        if let Some((at, st)) = self.fold_cache.get(&key) {
            if now - at < 15000.0 {
                return Some(st.clone());
            }
        }
        let st = fold_to_revision(self.sess(sid)?, rev, Some(branch))?;
        self.fold_cache.set(&key, (now, st.clone()));
        if self.fold_cache.len() > 8 {
            for k in self.fold_cache.key_list() {
                let stale = self.fold_cache.get(&k).map(|(at, _)| now - at >= 15000.0).unwrap_or(false);
                if stale || self.fold_cache.len() > 8 {
                    self.fold_cache.remove(&k);
                }
                if self.fold_cache.len() <= 8 {
                    break;
                }
            }
        }
        Some(st)
    }

    /// (session id, caller) of a session-scoped request, or the error is answered.
    pub fn scoped(&mut self, pid: u64, msg: &Value) -> Option<(String, String)> {
        let sid = if msg.get("sessionId").truthy() {
            json::js_string(msg.get("sessionId"))
        } else {
            self.peer_session(pid).unwrap_or_default()
        };
        if self.sess(&sid).is_none() {
            self.send(pid, err_frame("unknown-session"));
            return None;
        }
        match self.member_id(pid, &sid) {
            Some(me) => Some((sid, me)),
            None => {
                // A private session is no business of a stranger's: it hears what an id that does
                // not exist gets, so the answer cannot be used to find real ids.
                let public = self.sess(&sid).map(|s| s.settings.visibility == "public").unwrap_or(false);
                self.send(pid, err_frame(if public { "not-joined" } else { "unknown-session" }));
                None
            }
        }
    }

    pub fn leave_peer_session(&mut self, pid: u64) {
        if let Some(sid) = self.peer_session(pid) {
            if let Some(cid) = self.member_id(pid, &sid) {
                let had = self.sess(&sid).map(|s| s.presence.contains(&cid)).unwrap_or(false);
                let k = format!("{}|{}", sid, cid);
                self.live_at.remove(&k);
                self.ping_at.remove(&k);
                let s = self.sess_mut(&sid).unwrap();
                s.leave(&cid);
                s.last_active = now_ms();
                self.persist_meta(&sid);
                self.broadcast_lobby(&sid);
                if had {
                    self.broadcast_presence(&sid);
                }
            }
        }
        self.set_peer_session(pid, None);
    }

    /// A minimal session meta for a session whose session.json was damaged: the join code from
    /// project.json, the host slot for the author of the first op (no token: the join rules keep a
    /// host slot for its owner or the admin token), the branches from refs.json and the log (fork point
    /// = the revision before the branch's first op). Settings fall back to the defaults, so code
    /// sharing is off until the host turns it on again.
    fn rebuilt_session_meta(&self, sid: &str, logged: &[Value]) -> Value {
        let dir = self.file_log.meta_file_for(sid).parent().map(|d| d.to_path_buf());
        let pj = dir.as_ref().and_then(|d| crate::store::load_object(&d.join("project.json"), "project"));
        let refs = dir.as_ref().and_then(|d| std::fs::read_to_string(d.join("refs.json")).ok()).and_then(|r| json::parse(&r).ok());
        let code = pj.as_ref().and_then(|p| p.str_of("code").map(String::from)).unwrap_or_default();
        let created = pj.as_ref().and_then(|p| p.get("createdAt").as_f64()).or_else(|| crate::limits::real_ms(logged.first().and_then(|o| o.get("timestamp").as_f64()))).unwrap_or_else(now_ms);
        let host = logged.first().and_then(|o| o.str_of("clientId")).unwrap_or("").to_string();
        let mut names: Vec<(String, String, f64, String)> = Vec::new();
        for r in refs.as_ref().and_then(|r| r.get("branches").as_arr().cloned()).unwrap_or_default() {
            let n = r.str_of("name").unwrap_or("").to_string();
            if !n.is_empty() && n != crate::session::MAIN {
                let parent = r.str_of("parent").filter(|p| !p.is_empty()).unwrap_or(crate::session::MAIN).to_string();
                names.push((n, parent, r.get("createdAt").as_f64().unwrap_or(created), r.str_of("by").unwrap_or("").to_string()));
            }
        }
        for op in logged {
            if let Some(b) = op.str_of("branch").filter(|b| !b.is_empty() && *b != crate::session::MAIN) {
                if !names.iter().any(|x| x.0 == b) {
                    names.push((b.to_string(), crate::session::MAIN.to_string(), crate::limits::real_ms(op.get("timestamp").as_f64()).unwrap_or(created), op.str_of("clientId").unwrap_or("").to_string()));
                }
            }
        }
        let branches: Vec<Value> = names
            .iter()
            .map(|(n, parent, at, by)| {
                let first = logged.iter().find(|o| o.str_of("branch") == Some(n.as_str())).map(|o| crate::session::rev_of(o)).unwrap_or(1);
                Value::Obj(Obj::new().with("name", n.as_str()).with("base", (first - 1).max(0)).with("parent", parent.as_str()).with("merged", false).with("createdAt", *at).with("by", by.as_str()).with("label", ""))
            })
            .collect();
        let mut clients = Vec::new();
        if !host.is_empty() {
            clients.push(Value::Obj(Obj::new().with("clientId", host.as_str()).with("name", host.as_str()).with("role", "host").with("color", "").with("tokenHash", "")));
        }
        // Settings: salvaged from the damaged copy when its "settings" object is still whole;
        // otherwise private (not listed) with defaults, so a lost password never leaves it open and
        // listed.
        let settings = dir.as_ref().and_then(|d| newest_bad_copy(d, "session.json")).and_then(|b| salvage_object_field(&b, "settings")).unwrap_or_else(|| Value::Obj(Obj::new().with("visibility", "private")));
        crate::logging::error("store.session_rebuilt", Obj::new().with("sessionId", sid).with("code", !code.is_empty()).with("host", host.as_str()).with("branches", branches.len()).with("settingsSalvaged", settings.get("visibility").as_str() != Some("private") || settings.as_obj().map(|o| o.len() > 1).unwrap_or(false)));
        Value::Obj(
            Obj::new()
                .with("v", 1)
                .with("sessionId", sid)
                .with("code", code.as_str())
                .with("hostId", host.as_str())
                .with("createdAt", created)
                .with("creatorHash", "")
                .with("settings", settings)
                .with("clients", Value::Arr(clients))
                .with("branches", Value::Arr(branches))
                .with("deleted", Value::Arr(vec![])),
        )
    }

    /// No room for another session in memory. `max_sessions` 0 is no limit, as /v1/info and the
    /// console's settings report it (EEM_MAX_SESSIONS=0, or 0 set from the console).
    pub fn sessions_full(&self) -> bool {
        self.o.max_sessions > 0 && self.sessions.sessions.len() >= self.o.max_sessions
    }

    /// Brings a persisted session back into memory; every op is re-validated, and an op that fails
    /// (wrong session, invalid, duplicate id) is dropped and counted in `session.restore_dropped_ops`.
    /// Keeps the last 10 snapshots. False for a bad id, a meta that names another session, nothing on
    /// disk, or `max_sessions` already loaded.
    pub fn load_session(&mut self, sid: &str) -> bool {
        if self.sessions.get(sid).is_some() {
            return true;
        }
        if !protocol::session_id_ok(sid) {
            return false;
        }
        let migrated = self.project_migrate_legacy(sid);
        let had_meta = self.file_log.meta_file_for(sid).exists();
        let mut meta = self.file_log.load_meta(sid);
        if let Some(m) = &meta {
            if m.str_of("sessionId") != Some(sid) {
                return false;
            }
        }
        let logged = self.file_log.load(sid);
        if meta.is_none() && had_meta {
            // session.json was unreadable (kept aside as .bad-<ms> by load_object): rebuild what the
            // project folder and the log still say instead of reopening as a session with no code
            // and no host.
            meta = Some(self.rebuilt_session_meta(sid, &logged));
        }
        if meta.is_none() && logged.is_empty() {
            return false;
        }
        if self.sessions_full() {
            return false;
        }
        let mut by_code = std::mem::take(&mut self.sessions.by_code);
        let s = self.sessions.get_or_create(sid);
        if let Some(m) = &meta {
            s.apply_meta(m, Some(&mut by_code));
        }
        self.held.take_in(sid, s);
        let mut dropped = 0u64;
        for op in logged {
            let mut probe = op.clone();
            probe.set("revision", 0);
            let opid = op.get("operationId").as_str().unwrap_or("").to_string();
            if op.get("sessionId").as_str() != Some(sid) || protocol::validate_op(&probe).is_some() || s.op_ids.contains(&opid) {
                dropped += 1;
                continue;
            }
            let r = crate::session::rev_of(&op);
            index_op(s, &op);
            s.ops.push(op);
            s.revision = s.revision.max(r);
        }
        s.rebuild_branch_refs();
        let snaps = self.file_log.load_snapshots(sid);
        if !snaps.is_empty() {
            let n = snaps.len();
            s.snapshots = snaps.into_iter().skip(n.saturating_sub(10)).collect();
            for sn in s.snapshots.iter_mut() {
                if !sn.get("id").truthy() {
                    sn.set("id", new_snapshot_id());
                }
            }
            s.snapshot = s.snapshots.last().cloned();
        }
        s.last_active = now_ms();
        self.sessions.by_code = by_code;
        if dropped > 0 {
            crate::logging::warn("session.restore_dropped_ops", Obj::new().with("sessionId", sid).with("dropped", dropped));
        }
        self.project_open(sid, migrated);
        true
    }

    /// Loads a session named by code or id before the admission check.
    pub fn ensure_loaded(&mut self, msg: &Value) {
        let code = if msg.get("code").truthy() { protocol::normalize_code(msg.get("code")) } else { String::new() };
        if !code.is_empty() {
            if self.sessions.id_by_code(&code).is_none() {
                if let Some(sid) = self.disk_codes.get(&code).cloned() {
                    self.load_session(&sid);
                }
            }
            return;
        }
        let sid = json::js_string_or_empty(msg.get("sessionId"));
        if !sid.is_empty() && self.sess(&sid).is_none() {
            self.load_session(&sid);
        }
    }

    pub fn drop_session(&mut self, sid: &str, reason: &str) {
        let f = Value::Obj(obj("session.closed").with("sessionId", sid).with("reason", if reason.is_empty() { "host closed the session" } else { reason }));
        self.broadcast(sid, &f, None);
        for pid in self.peers_of(sid) {
            self.close_peer(pid);
            self.set_peer_session(pid, None);
        }
        if let Some(c) = self.sess(sid).and_then(|s| s.code.clone()) {
            self.disk_codes.remove(&c);
        }
        self.passes_swept(sid, true);
        self.sessions.close(sid);
        self.file_log.remove(sid);
        self.held_gone(sid);
    }

    pub fn lobby_peer_row(&self, sid: &str, id: &str) -> Value {
        let s = self.sess(sid).unwrap();
        let c = s.clients.get(id).cloned().unwrap_or_else(ClientRecord::fresh);
        Value::Obj(
            Obj::new()
                .with("clientId", id)
                .with("name", c.name)
                .with("role", c.role)
                .with("connected", c.connected)
                .with("branch", if c.branch.is_empty() { MAIN.to_string() } else { c.branch })
                .with("sessionId", sid),
        )
    }

    pub fn archive_name_of(s: &Session) -> impl Fn(&str) -> crate::archive::NameInfo + '_ {
        move |cid: &str| {
            let c = if cid.is_empty() { None } else { s.clients.get(cid) };
            crate::archive::NameInfo {
                name: c.map(|c| c.name.clone()).unwrap_or_default(),
                role: Some(c.map(|c| if c.role.is_empty() { "editor".to_string() } else { c.role.clone() }).unwrap_or_else(|| "editor".into())),
                color: Some(client_color(s, cid)),
            }
        }
    }

    /// One-shot password ticket (`tkt_` and 24 hex), so the launcher never writes a session
    /// password in clear into the launch order file. Accepted in place of the password by
    /// session.create / session.join, once, within 15 minutes; an unknown or expired ticket is just
    /// a wrong password.
    /// Live tickets minted from this address.
    pub fn tickets_held_by(&self, addr: &str) -> usize {
        let now = now_ms();
        self.ticket_by.iter().filter(|(t, a)| a.as_str() == addr && self.tickets.get(t.as_str()).map(|v| v.1 >= now).unwrap_or(false)).count()
    }

    /// The table holds TICKETS_MAX; one address holds TICKETS_PER_ADDR and past that loses its own
    /// oldest. A full table refuses (None) rather than drop anyone's: dropping the table's oldest
    /// would let callers from many addresses push out every other player's ticket before use.
    pub fn issue_ticket(&mut self, pw: &str, addr: &str) -> Option<String> {
        let now = now_ms();
        self.tickets.retain(|_, v| v.1 >= now);
        let Core { tickets, ticket_by, .. } = self;
        ticket_by.retain(|t, _| tickets.get(t).is_some());
        let mine: Vec<String> = tickets.keys().filter(|t| ticket_by.get(*t).map(|a| a == addr).unwrap_or(false)).cloned().collect();
        if mine.len() >= TICKETS_PER_ADDR {
            if let Some(k) = mine.first() {
                tickets.remove(k);
                ticket_by.remove(k);
            }
        } else if tickets.len() >= TICKETS_MAX {
            return None;
        }
        let t = format!("tkt_{}", crate::sys::random_hex(12));
        self.tickets.set(&t, (pw.to_string(), now + 15.0 * 60000.0));
        self.ticket_by.insert(t.clone(), addr.to_string());
        Some(t)
    }

    fn take_ticket(&mut self, v: &Value) -> Option<String> {
        let s = v.as_str()?;
        let ok = s.len() == 28 && s.starts_with("tkt_") && s[4..].bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
        if !ok {
            return None;
        }
        let e = self.tickets.remove(s)?;
        if e.1 >= now_ms() {
            Some(e.0)
        } else {
            None
        }
    }

    pub fn resolve_tickets(&mut self, msg: &mut Value) {
        if !msg.is_obj() {
            return;
        }
        if let Some(a) = self.take_ticket(msg.get("password")) {
            msg.set("password", a);
        }
        if msg.get("settings").is_obj() {
            if let Some(b) = self.take_ticket(msg.get("settings").get("password")) {
                if let Some(st) = msg.as_obj_mut().and_then(|o| o.get_mut("settings")) {
                    st.set("password", b);
                }
            }
        }
    }

    pub fn session_facts(s: &Session) -> (String, Vec<Value>, bool) {
        let host_present = s.clients.values().any(|c| c.connected && (c.role == "host" || c.role == "admin"));
        let st = &s.settings;
        (if !st.world.is_empty() { st.world.clone() } else { st.map.clone() }, st.required_mods.clone(), host_present)
    }
}

/// The newest `<name>.bad-<ms>` copy in a folder, read.
fn newest_bad_copy(dir: &std::path::Path, name: &str) -> Option<String> {
    let pre = format!("{}.bad-", name);
    let mut best: Option<(u64, std::path::PathBuf)> = None;
    for e in std::fs::read_dir(dir).ok()?.flatten() {
        let n = e.file_name().to_string_lossy().to_string();
        if let Some(ms) = n.strip_prefix(&pre).and_then(|t| t.parse::<u64>().ok()) {
            if best.as_ref().map(|b| ms > b.0).unwrap_or(true) {
                best = Some((ms, e.path()));
            }
        }
    }
    std::fs::read_to_string(best?.1).ok()
}

/// The object value of `"field":{...}` in damaged JSON text, when its braces close and it parses.
fn salvage_object_field(text: &str, field: &str) -> Option<Value> {
    let start = text.find(&format!("\"{}\":", field))? + field.len() + 3;
    let rest = &text[start..];
    let open = rest.find('{')?;
    if !rest[..open].trim().is_empty() {
        return None;
    }
    let (mut depth, mut in_str, mut esc) = (0i32, false, false);
    for (i, c) in rest[open..].char_indices() {
        if in_str {
            match (esc, c) {
                (true, _) => esc = false,
                (false, '\\') => esc = true,
                (false, '"') => in_str = false,
                _ => {}
            }
            continue;
        }
        match c {
            '"' => in_str = true,
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return json::parse(&rest[open..open + i + 1]).ok().filter(|v| v.is_obj());
                }
            }
            _ => {}
        }
    }
    None
}
