//! The server's HTTP admin API as console/console.js speaks it: headers, the outcome rule, typed answers.
//! tests/fixtures/console_api.json is the reference for every shape read here.
use super::net;
use eem_common::json::{Obj, Value};
use std::time::Duration;

const TIMEOUT: Duration = Duration::from_secs(8);

/// A token on its way between threads; its Debug form never shows it.
#[derive(Clone, PartialEq)]
pub struct Secret(pub String);
impl std::fmt::Debug for Secret {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Secret(***)")
    }
}

/// Its Debug form names the kind only: the token or code must never reach a log line.
#[derive(Clone, PartialEq)]
pub enum Auth {
    Token(String),
    Code(String),
    /// The join code with the seat this app holds in that session (client id, resume token). From
    /// another machine a locked or listed session's content reads only beside a seat: the code
    /// alone is no key past the lock (docs/dev/protocol.md "Who may come in").
    Member { code: String, client: String, token: String },
}
impl std::fmt::Debug for Auth {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Auth::Token(_) => "Auth::Token(***)",
            Auth::Code(_) => "Auth::Code(***)",
            Auth::Member { .. } => "Auth::Member(***)",
        })
    }
}

/// Two spellings of one join code: case and dashes aside.
pub fn same_code(a: &str, b: &str) -> bool {
    let k = |s: &str| s.chars().filter(|c| c.is_ascii_alphanumeric()).map(|c| c.to_ascii_uppercase()).collect::<String>();
    !k(a).is_empty() && k(a) == k(b)
}

impl Auth {
    /// A code sign-in: with the seat when this app holds one for that code, else the code alone.
    pub fn code_with(code: &str, seat: Option<&super::intent::Seat>) -> Auth {
        match seat.filter(|s| !s.client_id.is_empty() && !s.resume_token.is_empty() && same_code(&s.code, code)) {
            Some(s) => Auth::Member { code: code.to_string(), client: s.client_id.clone(), token: s.resume_token.clone() },
            None => Auth::Code(code.to_string()),
        }
    }

    /// The join code, when this is a code sign-in.
    pub fn code(&self) -> Option<&str> {
        match self {
            Auth::Code(c) | Auth::Member { code: c, .. } => Some(c),
            Auth::Token(_) => None,
        }
    }
}

#[derive(Clone, PartialEq)]
pub struct Conn {
    /// http(s)://host:port, no trailing slash.
    pub base: String,
    pub auth: Auth,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ApiErr {
    pub code: String,
    pub message: String,
    pub data: Value,
}

impl ApiErr {
    fn net(e: String) -> ApiErr {
        ApiErr {
            code: "net".into(),
            message: e,
            data: Value::Null,
        }
    }
}

/// console.js outcome(): ok when 2xx, `ok` is not false and there is no `error`; the payload is `data` or the body.
pub fn outcome(status: u16, j: &Value) -> Result<Value, ApiErr> {
    let err = j.str_of("error");
    if (200..300).contains(&status) && j.get("ok").as_bool() != Some(false) && err.is_none() {
        return Ok(if j.has("data") {
            j.get("data").clone()
        } else {
            j.clone()
        });
    }
    let code = err
        .map(String::from)
        .unwrap_or_else(|| format!("http-{}", status));
    let message = j
        .str_of("message")
        .or_else(|| j.str_of("detail"))
        .unwrap_or("")
        .to_string();
    Err(ApiErr {
        code,
        message,
        data: j.get("data").clone(),
    })
}

/// The server's limits (0.7.0, docs/dev/protocol.md "Limits") in words, as an i18n key: the data
/// cap and a session's history budget both answer `storage-full` and differ only by what the detail
/// names (`maxSessionMb` for the history: server-rs server.rs `write_room`); `tickets-full` when the
/// server holds too many unused password tickets; `408` when the server stopped waiting for the
/// request; the gates of core::access (a lock, an allow-list). None: not one of them.
pub fn limit_key(e: &ApiErr) -> Option<&'static str> {
    match e.code.as_str() {
        "storage-full" | "http-507" => Some(if e.message.contains("maxSessionMb") || e.message.contains("session's history") {
            "app.limit.history"
        } else {
            "app.limit.dataCap"
        }),
        "tickets-full" => Some("app.limit.tickets"),
        "http-408" => Some("app.limit.slow"),
        // Who may come in (core::access): a gate's refusal and a list route's own codes.
        _ => super::access::err_key(e),
    }
}

// ---- the admin key of this PC's server, when someone makes a new one -----------------------------
//
// A new admin key (POST /admin/api/admin-key) is refused-old-key-at-once on the server, which also
// rewrites the key files it knows (admin.token, the file hosting.json names). Every Conn and the
// worker hold the key they started with, so the process keeps one table: old key -> new key. A Conn
// sends the newest key its own leads to. When a loopback server answers admin-denied, the files are
// read again once; a key from them that works goes in the table. A key that stays refused is marked
// stale: it is not sent again (each wrong key costs a step of the server's backoff, and the 5 s
// refreshes would soon reach the 429 that refuses even the right key), until a file gives another
// one or the user signs in again.

use std::sync::Mutex;

static KEYS: Mutex<Vec<(String, String)>> = Mutex::new(Vec::new());
static STALE: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// The newest key `t` leads to (itself when it was never replaced).
pub fn key_now(t: &str) -> String {
    let g = KEYS.lock().unwrap_or_else(|e| e.into_inner());
    let mut cur = t.to_string();
    // A chain, not a loop: at most as many steps as there are entries.
    for _ in 0..=g.len() {
        match g.iter().find(|(o, _)| *o == cur) {
            Some((_, n)) if *n != cur => cur = n.clone(),
            _ => break,
        }
    }
    cur
}

/// `old` was replaced by `new` (this app made it, or a key file gave it and the server took it).
pub fn key_replaced(old: &str, new: &str) {
    if old.is_empty() || new.is_empty() || old == new {
        return;
    }
    let mut g = KEYS.lock().unwrap_or_else(|e| e.into_inner());
    g.retain(|(o, _)| o != old);
    g.push((old.to_string(), new.to_string()));
    STALE.lock().unwrap_or_else(|e| e.into_inner()).retain(|s| s != new);
}

fn is_stale(t: &str) -> bool {
    STALE.lock().unwrap_or_else(|e| e.into_inner()).iter().any(|s| s == t)
}

fn mark_stale(t: &str) {
    let mut g = STALE.lock().unwrap_or_else(|e| e.into_inner());
    if !g.iter().any(|s| s == t) {
        g.push(t.to_string());
    }
}

/// The user asked to sign in with this key: it gets one honest try again.
pub fn key_retry(t: &str) {
    STALE.lock().unwrap_or_else(|e| e.into_inner()).retain(|s| s != t);
}

/// The key files of this PC's server, best first: the one hosting.json names for the server on that
/// port (the game's local-server.token, or the app's admin.token), then the per-user admin.token.
/// The same places server::pick_token reads, read again now.
pub fn local_key_files(port: u16) -> Vec<String> {
    let mut out = Vec::new();
    let h = super::hosting::Store::default_store().read();
    if h.server.state == "running" && h.server.port == port && !h.server.token_file.is_empty() {
        out.push(h.server.token_file.clone());
    }
    let own = super::server::token_file().to_string_lossy().to_string();
    if !out.contains(&own) {
        out.push(own);
    }
    out
}

/// A key from this PC's files that is neither `refused` nor known stale.
pub fn reread_local_key(port: u16, refused: &str) -> Option<String> {
    local_key_files(port).iter().filter_map(|f| super::hosting::adopt_token(f)).find(|k| k != refused && !is_stale(k))
}

/// The admin-denied answer for a key the server no longer takes and no file replaced.
pub const KEY_STALE: &str = "key-stale";

fn loopback_port(base: &str) -> Option<u16> {
    let u = super::url::Url::parse(base)?;
    u.is_loopback().then(|| u.port_or_default())
}

impl Conn {
    pub fn is_admin(&self) -> bool {
        matches!(self.auth, Auth::Token(_))
    }

    /// The headers that carry this connection's key, code or seat (never logged).
    pub fn headers(&self) -> Vec<(&'static str, &str)> {
        match &self.auth {
            Auth::Token(t) => vec![("x-eem-admin", t.as_str())],
            Auth::Code(c) => vec![("x-eem-code", c.as_str())],
            Auth::Member { code, client, token } => vec![("x-eem-code", code.as_str()), ("x-eem-client", client.as_str()), ("x-eem-token", token.as_str())],
        }
    }

    /// The key this Conn sends now: the newest its own leads to.
    pub fn key(&self) -> Option<String> {
        match &self.auth {
            Auth::Token(t) => Some(key_now(t)),
            Auth::Code(_) | Auth::Member { .. } => None,
        }
    }

    pub fn call(
        &self,
        method: &str,
        path: &str,
        body: Option<&Value>,
    ) -> Result<(u16, Value), ApiErr> {
        self.call_for(method, path, body, TIMEOUT)
    }

    fn send(&self, method: &str, path: &str, text: Option<&str>, limit: Duration, key: Option<&str>) -> Result<net::Resp, ApiErr> {
        let h: Vec<(&str, &str)> = match (key, &self.auth) {
            (Some(k), _) => vec![("x-eem-admin", k)],
            _ => self.headers(),
        };
        net::request(method, &format!("{}{}", self.base, path), &h, text, limit).map_err(ApiErr::net)
    }

    /// `call` with its own time limit, for the one slow request (an import of a large file). With the
    /// admin key of a server on this PC, a refusal re-reads the key files once (see KEYS above).
    pub fn call_for(
        &self,
        method: &str,
        path: &str,
        body: Option<&Value>,
        limit: Duration,
    ) -> Result<(u16, Value), ApiErr> {
        let text = body.map(eem_common::json::stringify);
        let key = self.key();
        let local = loopback_port(&self.base);
        let denied = |st: u16, j: &Value| st == 403 && j.str_of("error") == Some("admin-denied");
        let stale_err = || ApiErr { code: "admin-denied".into(), message: KEY_STALE.into(), data: Value::Null };
        // An account key or a host pass is a person's own: never swapped for this PC's admin key.
        let personal = key.as_deref().map(|k| k.starts_with("eema_") || k.starts_with("eemp_")).unwrap_or(true);
        let (Some(k), Some(port), false) = (key.as_deref(), local, personal) else {
            let r = self.send(method, path, text.as_deref(), limit, key.as_deref())?;
            return Ok((r.status, r.json()));
        };
        if is_stale(k) {
            // Not sent again: only a key from the files that is not stale yet.
            let Some(fresh) = reread_local_key(port, k) else { return Err(stale_err()) };
            let r = self.send(method, path, text.as_deref(), limit, Some(&fresh))?;
            let j = r.json();
            if denied(r.status, &j) {
                mark_stale(&fresh);
                return Err(stale_err());
            }
            key_replaced(k, &fresh);
            return Ok((r.status, j));
        }
        let r = self.send(method, path, text.as_deref(), limit, Some(k))?;
        let j = r.json();
        if !denied(r.status, &j) {
            return Ok((r.status, j));
        }
        mark_stale(k);
        let Some(fresh) = reread_local_key(port, k) else { return Err(stale_err()) };
        let r2 = self.send(method, path, text.as_deref(), limit, Some(&fresh))?;
        let j2 = r2.json();
        if denied(r2.status, &j2) {
            mark_stale(&fresh);
            return Err(stale_err());
        }
        key_replaced(k, &fresh);
        Ok((r2.status, j2))
    }

    /// A read: the body on 200, the outcome error otherwise.
    pub fn get(&self, path: &str) -> Result<Value, ApiErr> {
        let (st, j) = self.call("GET", path, None)?;
        if st == 200 && j.str_of("error").is_none() {
            Ok(j)
        } else {
            outcome(st, &j).and(Err(ApiErr {
                code: format!("http-{}", st),
                message: String::new(),
                data: Value::Null,
            }))
        }
    }

    pub fn post(&self, path: &str, body: &Value) -> Result<Value, ApiErr> {
        let (st, j) = self.call("POST", path, Some(body))?;
        outcome(st, &j)
    }
}

/// Percent-encodes one query value; only the RFC 3986 unreserved bytes pass through.
pub fn q(s: &str) -> String {
    let mut o = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
            o.push(b as char);
        } else {
            o.push_str(&format!("%{:02X}", b));
        }
    }
    o
}

// Strings from the server are capped at 400 chars: a broken or hostile server cannot hand the UI
// a name a megabyte long.
fn s(v: &Value, k: &str) -> String {
    v.str_of(k).unwrap_or("").chars().take(400).collect()
}
fn n(v: &Value, k: &str) -> i64 {
    v.get(k).as_f64().map(|x| x as i64).unwrap_or(0)
}
fn b(v: &Value, k: &str) -> bool {
    v.get(k).as_bool().unwrap_or(false)
}
fn arr(v: &Value, k: &str) -> Vec<Value> {
    v.get(k).as_arr().cloned().unwrap_or_default()
}

pub fn features(j: &Value) -> Vec<String> {
    arr(j, "features")
        .iter()
        .filter_map(|f| f.as_str().map(String::from))
        .collect()
}

#[derive(Clone, Debug, PartialEq, Default)]
pub struct Player {
    pub client_id: String,
    pub name: String,
    pub role: String,
    pub connected: bool,
    pub branch: String,
}

#[derive(Clone, Debug, PartialEq, Default)]
pub struct Session {
    pub id: String,
    pub code: String,
    pub title: String,
    pub world: String,
    pub max_players: i64,
    pub revision: i64,
    pub has_password: bool,
    pub created_at: i64,
    pub players: Vec<Player>,
    /// From the lobby list: who hosts, public or not, what it asks of players.
    pub host_name: String,
    pub public: bool,
    pub required: Vec<super::mods::Required>,
    pub enforce: bool,
    pub allow_init: bool,
    /// Last op or member seen (overview `details.<id>.lastAt`), 0 when the server does not say.
    pub last_at: i64,
    /// The mod that provides the terrain (lobby `terrain.mod`, `terrain.workshopId`), empty for the game's.
    pub terrain_mod: String,
    pub terrain_workshop: String,
    /// Who may come in, from the list rows (overview, else lobby); false from a server that does not say.
    pub locked: bool,
    pub allow_list: bool,
}

/// What `GET /admin/api/server` says about the server itself (tests/fixtures/console_api.json shape).
#[derive(Clone, Debug, PartialEq, Default)]
pub struct ServerInfo {
    /// The data folder: bytes and files (`data`).
    pub data_bytes: u64,
    pub data_files: u64,
    /// The projects' size against the cap (`disk`): None when there is no cap (maxDataMb 0).
    pub used_bytes: u64,
    pub cap_bytes: Option<u64>,
    pub uptime_sec: u64,
    /// Store files found damaged and set aside since start (`storeErrors`): their names, the last 5.
    pub store_errors: Vec<String>,
    pub require_password: bool,
}

/// None when the answer is not the server's (no `serverVersion`).
pub fn server_info(j: &Value) -> Option<ServerInfo> {
    j.str_of("serverVersion")?;
    let u = |v: &Value| v.as_f64().filter(|x| x.is_finite() && *x >= 0.0).map(|x| x as u64);
    Some(ServerInfo {
        data_bytes: u(j.get("data").get("bytes")).unwrap_or(0),
        data_files: u(j.get("data").get("files")).unwrap_or(0),
        used_bytes: u(j.get("disk").get("usedBytes")).unwrap_or(0),
        cap_bytes: u(j.get("disk").get("capBytes")).filter(|c| *c > 0),
        uptime_sec: u(j.get("uptimeSec")).unwrap_or(0),
        store_errors: j
            .get("storeErrors")
            .as_arr()
            .map(|a| {
                a.iter()
                    .rev()
                    .take(5)
                    .rev()
                    // A row is { file, kind, keptAs, bytes, at, salvaged }: the file's name says enough.
                    .map(|e| {
                        let f = e.str_of("file").unwrap_or("");
                        f.rsplit(['/', '\\']).next().unwrap_or(f).chars().take(120).collect()
                    })
                    .filter(|x: &String| !x.is_empty())
                    .collect()
            })
            .unwrap_or_default(),
        require_password: b(j, "requirePassword"),
    })
}

fn player(p: &Value) -> Player {
    Player {
        client_id: s(p, "clientId"),
        name: s(p, "name"),
        role: s(p, "role"),
        connected: b(p, "connected"),
        branch: s(p, "branch"),
    }
}

/// /admin/api/overview sessions, titled from /v1/sessions?all=1 lobbies when given.
pub fn sessions(overview: &Value, lobbies: &Value) -> Vec<Session> {
    let lob = arr(lobbies, "lobbies");
    arr(overview, "sessions")
        .iter()
        .map(|x| {
            let id = s(x, "sessionId");
            let l = lob
                .iter()
                .find(|l| l.str_of("sessionId") == Some(id.as_str()));
            let detail = overview.get("details").get(&id);
            Session {
                title: l.map(|l| s(l, "title")).unwrap_or_default(),
                world: l.map(|l| { let w = s(l, "world"); if w.is_empty() { s(l, "map") } else { w } }).unwrap_or_default(),
                last_at: n(detail, "lastAt"),
                terrain_mod: l.map(|l| s(l.get("terrain"), "mod")).unwrap_or_default(),
                terrain_workshop: l.map(|l| s(l.get("terrain"), "workshopId")).filter(|w| w.bytes().all(|c| c.is_ascii_digit())).unwrap_or_default(),
                code: s(x, "code"),
                max_players: n(x, "maxPlayers"),
                revision: n(x, "revision"),
                has_password: b(x, "hasPassword"),
                created_at: n(x, "createdAt"),
                players: arr(x, "players").iter().map(player).collect(),
                host_name: l.map(|l| s(l, "hostName")).unwrap_or_default(),
                public: l.map(|l| s(l, "visibility") == "public").unwrap_or(false),
                required: l.map(|l| super::mods::parse_required(l.get("requiredMods"))).unwrap_or_default(),
                enforce: l.map(|l| b(l, "enforceMods")).unwrap_or(false),
                allow_init: l.map(|l| b(l, "allowInit")).unwrap_or(false),
                locked: b(x, "locked") || l.map(|l| b(l, "locked")).unwrap_or(false),
                allow_list: b(x, "allowList") || l.map(|l| b(l, "allowList")).unwrap_or(false),
                id,
            }
        })
        .collect()
}

#[derive(Clone, Debug, PartialEq, Default)]
pub struct Branch {
    pub name: String,
    pub parent: String,
    pub label: String,
    pub head: i64,
    pub commits: i64,
    pub merged: bool,
    pub created_at: i64,
}

#[derive(Clone, Debug, PartialEq, Default)]
pub struct Snapshot {
    pub id: String,
    pub revision: i64,
    pub created_at: i64,
    pub label: String,
    pub by_name: String,
}

#[derive(Clone, Debug, PartialEq, Default)]
pub struct Git {
    pub revision: i64,
    pub branches: Vec<Branch>,
    pub snapshots: Vec<Snapshot>,
    pub players: Vec<Player>,
}

pub fn git(j: &Value) -> Git {
    Git {
        revision: n(j, "revision"),
        branches: arr(j, "branches")
            .iter()
            .map(|x| Branch {
                name: s(x, "name"),
                parent: s(x, "parent"),
                label: s(x, "label"),
                head: n(x, "head"),
                commits: n(x, "commits"),
                merged: b(x, "merged"),
                created_at: n(x, "createdAt"),
            })
            .collect(),
        snapshots: arr(j, "snapshots")
            .iter()
            .map(|x| Snapshot {
                id: s(x, "id"),
                revision: n(x, "revision"),
                created_at: n(x, "createdAt"),
                label: s(x, "label"),
                by_name: s(x, "byName"),
            })
            .collect(),
        players: arr(j, "players").iter().map(player).collect(),
    }
}

#[derive(Clone, Debug, PartialEq, Default)]
pub struct ActGroup {
    pub author: String,
    pub text: String,
    pub count: i64,
    pub last_at: i64,
}

pub fn activity(j: &Value) -> Vec<ActGroup> {
    arr(j, "groups")
        .iter()
        .map(|x| ActGroup {
            author: s(x, "author"),
            text: s(x, "text"),
            count: n(x, "count"),
            last_at: n(x, "lastAt"),
        })
        .collect()
}

#[derive(Clone, Debug, PartialEq, Default)]
pub struct Diff {
    pub created: i64,
    pub deleted: i64,
    pub modified: i64,
    pub connections: i64,
    pub mission: i64,
    pub identical: bool,
    pub lines: Vec<String>,
}

pub fn diff(data: &Value) -> Diff {
    let c = data.get("counts");
    Diff {
        created: n(c, "created"),
        deleted: n(c, "deleted"),
        modified: n(c, "modified"),
        connections: n(c, "connections"),
        mission: n(c, "mission"),
        identical: b(data, "identical"),
        lines: arr(data, "lines")
            .iter()
            .filter_map(|l| l.as_str().map(|x| x.chars().take(300).collect()))
            .take(200)
            .collect(),
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Side {
    Ours,
    Theirs,
}
impl Side {
    pub fn as_str(self) -> &'static str {
        match self {
            Side::Ours => "ours",
            Side::Theirs => "theirs",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Default)]
pub struct Conflict {
    pub kind: String,
    pub id: String,
    pub text: String,
    pub ekind: String,
}

impl Conflict {
    /// console.js keyOf: "mission:<id>" for a mission attribute, the entity id otherwise.
    pub fn pick_key(&self) -> String {
        if self.kind == "mission" {
            format!("mission:{}", self.id)
        } else {
            self.id.clone()
        }
    }
    /// The byKind key: "mission", or the entity kind (Object when the server does not say).
    pub fn kind_key(&self) -> String {
        if self.kind == "mission" {
            "mission".into()
        } else if self.ekind.is_empty() {
            "Object".into()
        } else {
            self.ekind.clone()
        }
    }
}

pub fn conflicts(e: &ApiErr) -> Option<Vec<Conflict>> {
    if e.code != "merge-conflict" {
        return None;
    }
    Some(
        arr(&e.data, "conflicts")
            .iter()
            .map(|c| Conflict {
                kind: s(c, "kind"),
                id: s(c, "id"),
                text: s(c, "text"),
                ekind: s(c, "ekind"),
            })
            .collect(),
    )
}

/// The side a conflict takes: its own pick, else its kind's pick.
pub fn side_of(c: &Conflict, by_id: &[(String, Side)], by_kind: &[(String, Side)]) -> Option<Side> {
    let k = c.pick_key();
    by_id
        .iter()
        .find(|(x, _)| *x == k)
        .or_else(|| by_kind.iter().find(|(x, _)| *x == c.kind_key()))
        .map(|(_, s)| *s)
}

/// Strategy "fail": the server answers merge-conflict rather than choose a side itself. The
/// `resolve` maps carry the user's picks on the second try.
pub fn merge_body(
    sid: &str,
    from: &str,
    into: &str,
    by_id: &[(String, Side)],
    by_kind: &[(String, Side)],
) -> Value {
    let mut o = Obj::new()
        .with("sessionId", sid)
        .with("action", "merge")
        .with("from", from)
        .with("into", into)
        .with("strategy", "fail");
    if !by_id.is_empty() || !by_kind.is_empty() {
        let mut bi = Obj::new();
        for (k, v) in by_id {
            bi.set(k, v.as_str().into());
        }
        let mut bk = Obj::new();
        for (k, v) in by_kind {
            bk.set(k, v.as_str().into());
        }
        o.set(
            "resolve",
            Value::Obj(
                Obj::new()
                    .with("byId", Value::Obj(bi))
                    .with("byKind", Value::Obj(bk)),
            ),
        );
    }
    Value::Obj(o)
}

/// console.js branch name rule; "main" is the trunk and cannot be created.
pub fn branch_name_ok(name: &str) -> bool {
    let b = name.as_bytes();
    !b.is_empty()
        && b.len() <= 40
        && b[0].is_ascii_alphanumeric()
        && b.iter()
            .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(c))
        && !name.eq_ignore_ascii_case("main")
}

pub fn restore_body(sid: &str, snap_id: &str, confirm: bool) -> Value {
    let mut o = Obj::new().with("sessionId", sid).with("id", snap_id);
    if confirm {
        o.set("confirm", true.into());
    }
    Value::Obj(o)
}

/// A restore the server holds back because the version has fewer objects than the mission: send again with confirm.
pub fn restore_shrinks(e: &ApiErr) -> bool {
    e.code == "restore-shrinks"
}

#[derive(Clone, Debug, PartialEq)]
pub struct SessionSettings {
    pub visibility: String,
    pub max_players: i64,
    pub strict_locks: bool,
    /// Whether editors may restore a version; None from a server that does not say (before 0.7.1).
    pub editors_restore: Option<bool>,
    pub allow_init: bool,
    pub compat_code: String,
    pub has_password: bool,
}

impl Default for SessionSettings {
    fn default() -> Self {
        SessionSettings {
            visibility: "private".into(),
            max_players: 16,
            strict_locks: false,
            editors_restore: None,
            allow_init: false,
            compat_code: "reviewed".into(),
            has_password: false,
        }
    }
}

pub fn session_settings(j: &Value) -> Option<SessionSettings> {
    let x = j.get("settings");
    x.as_obj()?;
    let cc = s(x, "compatCode");
    Some(SessionSettings {
        visibility: if s(x, "visibility") == "public" {
            "public".into()
        } else {
            "private".into()
        },
        max_players: n(x, "maxPlayers").clamp(1, 256),
        strict_locks: b(x, "strictLocks"),
        editors_restore: x.get("permissions").get("restore").as_bool(),
        allow_init: b(x, "allowInit"),
        compat_code: if ["off", "reviewed", "all"].contains(&cc.as_str()) {
            cc
        } else {
            "reviewed".into()
        },
        has_password: b(x, "hasPassword"),
    })
}

/// `password`: None keeps it, Some("") clears it.
pub fn settings_body(sid: &str, st: &SessionSettings, password: Option<&str>) -> Value {
    let mut o = Obj::new()
        .with("visibility", st.visibility.as_str())
        .with("maxPlayers", st.max_players.clamp(1, 256))
        .with("strictLocks", st.strict_locks)
        .with("allowInit", st.allow_init)
        .with("compatCode", st.compat_code.as_str());
    if let Some(r) = st.editors_restore {
        o.set("permissions", Value::Obj(Obj::new().with("restore", r)));
    }
    if let Some(p) = password {
        o.set("password", p.into());
    }
    Value::Obj(
        Obj::new()
            .with("sessionId", sid)
            .with("settings", Value::Obj(o)),
    )
}

/// What the Play page asks of a hosted session beyond what the game sends when it makes it: script
/// sharing and the mods players need. The game creates the session (title, visibility, players,
/// password); the app sets these right after, with the admin key.
#[derive(Clone, Debug, PartialEq, Default)]
pub struct HostExtras {
    pub allow_init: bool,
    /// (name, Workshop id) of each mod players need.
    pub required: Vec<(String, String)>,
    /// A player without them is refused (else only told).
    pub enforce: bool,
}

impl HostExtras {
    /// Nothing to set: the session's defaults already say this.
    pub fn is_default(&self) -> bool {
        !self.allow_init && self.required.is_empty() && !self.enforce
    }

    pub fn body(&self, sid: &str) -> Value {
        let mods: Vec<Value> = self
            .required
            .iter()
            .take(128)
            .map(|(n, id)| Value::Obj(Obj::new().with("name", n.as_str()).with("workshopId", id.as_str())))
            .collect();
        Value::Obj(
            Obj::new().with("sessionId", sid).with(
                "settings",
                Value::Obj(
                    Obj::new()
                        .with("allowInit", self.allow_init)
                        .with("requiredMods", Value::Arr(mods))
                        .with("enforceMods", self.enforce && !self.required.is_empty()),
                ),
            ),
        )
    }
}

/// The invite a Join button sends: the server's ws address and the session's code, as a person
/// would paste it on the Play page.
pub fn invite(base: &str, code: &str) -> Option<String> {
    let u = super::url::Url::parse(base)?.to_ws();
    (!code.trim().is_empty()).then(|| format!("{} {}", u.server_base(), code.trim()))
}

pub const ROLES: [&str; 4] = ["host", "admin", "editor", "viewer"];

/// What POST /v1/session answers that the app keeps: the id and the join code. The creator token is dropped here.
pub fn created(j: &Value) -> Option<(String, String)> {
    let id = j.str_of("sessionId")?.to_string();
    Some((id, j.str_of("code").unwrap_or("").to_string()))
}

/// A copy of a session taken to a file. Mission: the map as Eden reads it (/admin/api/export, sqm).
/// History: who changed what, as a page to read (/v1/session/<id>/export, html). Backup: the whole
/// history with its saved states (same route, json), which the server's import takes back.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Export {
    Mission,
    History,
    Backup,
}

impl Export {
    pub const ALL: [Export; 3] = [Export::Mission, Export::History, Export::Backup];

    /// The request path. History and backup need the admin token (the server refuses a join code).
    pub fn path(self, sid: &str) -> String {
        match self {
            Export::Mission => format!("/admin/api/export?sessionId={}&format=sqm", q(sid)),
            Export::History => format!("/v1/session/{}/export?format=html", q(sid)),
            Export::Backup => format!("/v1/session/{}/export?format=json", q(sid)),
        }
    }

    pub fn ext(self) -> &'static str {
        match self {
            Export::Mission => "sqm",
            Export::History => "html",
            Export::Backup => "json",
        }
    }

    pub fn needs_admin(self) -> bool {
        self != Export::Mission
    }

    /// "<title> mission 2026-12-15 1432.sqm": the title cut to what every file system takes.
    /// `local_ms`: now in local time (UTC milliseconds plus the PC's offset).
    pub fn file_name(self, title: &str, sid: &str, local_ms: i64) -> String {
        let src = if title.trim().is_empty() { sid } else { title };
        let mut stem: String = src
            .chars()
            .map(|c| if c.is_alphanumeric() || c == ' ' || c == '-' || c == '_' { c } else { '_' })
            .collect::<String>()
            .trim()
            .trim_matches(|c| c == '_' || c == ' ')
            .chars()
            .take(48)
            .collect();
        if stem.is_empty() {
            stem = "session".into();
        }
        let what = match self {
            Export::Mission => "mission",
            Export::History => "history",
            Export::Backup => "EEM session",
        };
        format!("{} {} {}.{}", stem.trim(), what, stamp(local_ms), self.ext())
    }
}

/// "2026-12-15 1432" from milliseconds since the epoch, already shifted to the time wanted.
fn stamp(ms: i64) -> String {
    let secs = ms.div_euclid(1000);
    let (y, m, d) = super::intent::civil(secs.div_euclid(86_400));
    let rem = secs.rem_euclid(86_400);
    format!("{:04}-{:02}-{:02} {:02}{:02}", y, m, d, rem / 3600, rem % 3600 / 60)
}

/// The body of an export, or the server's refusal. /admin/api/export answers 200 with ok:false;
/// the history route answers 4xx with an error object.
pub fn export_body(status: u16, body: Vec<u8>) -> Result<Vec<u8>, ApiErr> {
    let head = body.iter().copied().find(|b| !b.is_ascii_whitespace());
    let j = if head == Some(b'{') {
        eem_common::json::parse(&String::from_utf8_lossy(&body)).unwrap_or(Value::Null)
    } else {
        Value::Null
    };
    let refused = j.get("ok").as_bool() == Some(false) || (j.str_of("error").is_some() && !j.has("kind"));
    if status != 200 || refused {
        return Err(outcome(if status == 200 { 400 } else { status }, &j).err().unwrap_or(ApiErr {
            code: format!("http-{}", status),
            message: String::new(),
            data: Value::Null,
        }));
    }
    if body.is_empty() {
        return Err(ApiErr { code: "empty".into(), message: String::new(), data: Value::Null });
    }
    Ok(body)
}

/// Where an export goes when the user does not choose: Documents\EEM\Exports, or the app's own
/// folder (EEM_HOME) when there is no Documents folder.
pub fn exports_dir() -> std::path::PathBuf {
    let docs = super::paths::home().join("Documents");
    if docs.is_dir() {
        docs.join("EEM").join("Exports")
    } else {
        super::paths::eem_home().join("exports")
    }
}

/// Write an export into `dir` under `name`, never over an existing file: "name (2).ext" and so on.
pub fn write_export(dir: &std::path::Path, name: &str, body: &[u8]) -> std::io::Result<std::path::PathBuf> {
    std::fs::create_dir_all(dir)?;
    let p = std::path::Path::new(name);
    let stem = p.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    let ext = p.extension().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    for n in 1..1000 {
        let file = if n == 1 { dir.join(name) } else { dir.join(format!("{} ({}).{}", stem, n, ext)) };
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&file) {
            Ok(mut f) => {
                use std::io::Write;
                f.write_all(body)?;
                return Ok(file);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    }
    Err(std::io::Error::new(std::io::ErrorKind::AlreadyExists, "too many copies"))
}

impl Conn {
    /// Download an export: the raw body (export_body decides what is a refusal).
    pub fn download(&self, path: &str) -> Result<Vec<u8>, ApiErr> {
        let r = self.send("GET", path, None, Duration::from_secs(60), self.key().as_deref())?;
        export_body(r.status, r.body)
    }
}

#[cfg(test)]
mod tests {
    /// Each limit of the 0.7.0 server, from its real answer, has its own words: the data cap and a
    /// session's history are both `storage-full`, told apart by the detail the server writes.
    #[test]
    fn the_servers_limits_each_have_their_words() {
        let cap = outcome(507, &eem_common::json::parse(r#"{"error":"storage-full","detail":"this server's projects take 12 MB and its cap is 10 MB (maxDataMb): nothing more is written until room is made"}"#).unwrap()).unwrap_err();
        assert_eq!(limit_key(&cap), Some("app.limit.dataCap"));
        let hist = outcome(200, &eem_common::json::parse(r#"{"ok":false,"error":"storage-full","message":"this session's history holds 9 ops, 64 MB (cap 64 MB, maxSessionMb; 200000 ops): save a version and continue in a new session"}"#).unwrap()).unwrap_err();
        assert_eq!(limit_key(&hist), Some("app.limit.history"));
        let tk = outcome(503, &eem_common::json::parse(r#"{"error":"tickets-full"}"#).unwrap()).unwrap_err();
        assert_eq!(limit_key(&tk), Some("app.limit.tickets"));
        let slow = outcome(408, &Value::Null).unwrap_err();
        assert_eq!(limit_key(&slow), Some("app.limit.slow"));
        assert_eq!(limit_key(&outcome(403, &Value::Null).unwrap_err()), None);
    }

    use super::*;
    fn fx() -> Value {
        eem_common::json::parse(include_str!("../../../tests/fixtures/console_api.json"))
            .expect("fixture")
    }

    #[test]
    fn reads_the_console_fixture() {
        let f = fx();
        let ss = sessions(f.get("overview"), &Value::Null);
        assert_eq!(ss[0].id, "sess_north");
        assert_eq!(ss[0].code, "K7Q2MX");
        assert_eq!(ss[0].max_players, 12);
        assert!(
            ss[0].players.iter().any(|p| p.name.contains("<img")),
            "names stay plain text, as sent"
        );
        let g = git(f.get("git"));
        assert_eq!(g.branches[0].name, "main");
        assert_eq!(g.branches[1].parent, "main");
        assert_eq!(g.snapshots[0].id, "snap_base0001");
        assert_eq!(g.players[1].branch, "night");
        let a = activity(f.get("activity"));
        assert_eq!((a[0].author.as_str(), a[0].count), ("Alpha", 3));
        let d = diff(&outcome(200, f.get("diff")).unwrap());
        assert_eq!(
            (d.created, d.deleted, d.modified, d.mission, d.identical),
            (2, 1, 1, 1, false)
        );
        assert!(outcome(200, f.get("restore")).is_ok());
        assert!(outcome(200, f.get("snapshot")).is_ok());
    }

    #[test]
    fn outcome_restore_and_merge_follow_the_console() {
        let f = fx();
        let e = outcome(200, f.get("restoreShrinks")).unwrap_err();
        assert!(restore_shrinks(&e) && e.message.contains("has 2 entities"));
        assert_eq!(
            eem_common::json::stringify(&restore_body("s", "snap_1", true)),
            r#"{"sessionId":"s","id":"snap_1","confirm":true}"#
        );
        let m = outcome(200, f.get("merge")).unwrap_err();
        let cs = conflicts(&m).expect("a merge conflict");
        assert_eq!(
            (cs[0].pick_key().as_str(), cs[0].kind_key().as_str()),
            ("ent_1", "Object")
        );
        assert_eq!(
            (cs[1].pick_key().as_str(), cs[1].kind_key().as_str()),
            ("mission:Intel.timeOfChanges", "mission")
        );
        let by_kind = vec![("Object".to_string(), Side::Theirs)];
        let by_id = vec![("mission:Intel.timeOfChanges".to_string(), Side::Ours)];
        assert_eq!(side_of(&cs[0], &by_id, &by_kind), Some(Side::Theirs));
        assert_eq!(side_of(&cs[1], &by_id, &by_kind), Some(Side::Ours));
        assert_eq!(
            eem_common::json::stringify(&merge_body("s", "night", "main", &by_id, &by_kind)),
            r#"{"sessionId":"s","action":"merge","from":"night","into":"main","strategy":"fail","resolve":{"byId":{"mission:Intel.timeOfChanges":"ours"},"byKind":{"Object":"theirs"}}}"#
        );
        assert_eq!(
            outcome(
                403,
                &eem_common::json::parse(r#"{"error":"admin-denied"}"#).unwrap()
            )
            .unwrap_err()
            .code,
            "admin-denied"
        );
        assert_eq!(outcome(500, &Value::Null).unwrap_err().code, "http-500");
    }

    #[test]
    fn names_settings_and_created_sessions() {
        assert!(branch_name_ok("night-2") && branch_name_ok("v1.2"));
        assert!(
            !branch_name_ok("main")
                && !branch_name_ok("-x")
                && !branch_name_ok("a b")
                && !branch_name_ok(&"a".repeat(41))
        );
        let st = session_settings(&eem_common::json::parse(r#"{"settings":{"visibility":"public","maxPlayers":900,"strictLocks":true,"compatCode":"weird"}}"#).unwrap()).unwrap();
        assert_eq!(
            (
                st.visibility.as_str(),
                st.max_players,
                st.strict_locks,
                st.compat_code.as_str()
            ),
            ("public", 256, true, "reviewed")
        );
        let sent = eem_common::json::stringify(&settings_body("s", &st, None));
        assert!(!sent.contains("password"));
        // A server that lists no permissions refuses the key: nothing is sent to it.
        assert!(!sent.contains("permissions"));
        let mut st = session_settings(&eem_common::json::parse(r#"{"settings":{"permissions":{"restore":true}}}"#).unwrap()).unwrap();
        assert_eq!(st.editors_restore, Some(true));
        st.editors_restore = Some(false);
        assert!(eem_common::json::stringify(&settings_body("s", &st, None)).contains(r#""permissions":{"restore":false}"#));
        assert!(
            eem_common::json::stringify(&settings_body("s", &st, Some("")))
                .contains(r#""password":"""#)
        );
        let c = created(
            &eem_common::json::parse(
                r#"{"sessionId":"sess_x","code":"ABC123","creatorToken":"secret"}"#,
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(c, ("sess_x".to_string(), "ABC123".to_string()));
        assert_eq!(q("a b&c"), "a%20b%26c");
        let conn = Conn {
            base: "http://127.0.0.1:1".into(),
            auth: Auth::Code("K".into()),
        };
        assert!(!conn.is_admin());
        assert_eq!(conn.headers(), vec![("x-eem-code", "K")]);
        // With the seat this app holds for that code: the seat goes beside it, never in Debug.
        let seat = super::super::intent::Seat { session_id: "s".into(), client_id: "ent_1".into(), resume_token: "rt_1".into(), creator_token: String::new(), code: "r4t-9kx".into() };
        let m = Conn { base: conn.base.clone(), auth: Auth::code_with("R4T9KX", Some(&seat)) };
        assert_eq!(m.headers(), vec![("x-eem-code", "R4T9KX"), ("x-eem-client", "ent_1"), ("x-eem-token", "rt_1")]);
        assert!(!m.is_admin() && m.key().is_none());
        assert_eq!(format!("{:?}", m.auth), "Auth::Member(***)");
        assert_eq!(Auth::code_with("OTHER1", Some(&seat)), Auth::Code("OTHER1".into()), "a seat of another session stays home");
        assert_eq!(Auth::code_with("R4T9KX", None).code(), Some("R4T9KX"));
    }

    #[test]
    fn exports_ask_the_right_route_and_land_in_a_new_file() {
        assert_eq!(Export::Mission.path("ab c"), "/admin/api/export?sessionId=ab%20c&format=sqm");
        assert_eq!(Export::History.path("s1"), "/v1/session/s1/export?format=html");
        assert_eq!(Export::Backup.path("s1"), "/v1/session/s1/export?format=json");
        assert!(!Export::Mission.needs_admin() && Export::Backup.needs_admin());
        // 2026-12-15 14:32 UTC
        let at = 1_797_345_120_000;
        assert_eq!(Export::Mission.file_name("Op: Red/Dawn", "s1", at), "Op_ Red_Dawn mission 2026-12-15 1432.sqm");
        assert_eq!(Export::Backup.file_name("  ", "s1", at), "s1 EEM session 2026-12-15 1432.json");
        assert_eq!(Export::History.file_name("..", "s1", at), "session history 2026-12-15 1432.html");

        let ok = export_body(200, b"version=54;\nclass Mission {};".to_vec()).unwrap();
        assert!(ok.starts_with(b"version"));
        let archive = br#"{"v":1,"kind":"eem.history","session":{}}"#.to_vec();
        assert!(export_body(200, archive).is_ok(), "an archive is a body, not a refusal");
        let e = export_body(200, br#"{"ok":false,"error":"code-withheld","message":"no code"}"#.to_vec()).unwrap_err();
        assert_eq!(e.code, "code-withheld");
        assert_eq!(export_body(403, br#"{"error":"forbidden"}"#.to_vec()).unwrap_err().code, "forbidden");
        assert_eq!(export_body(502, Vec::new()).unwrap_err().code, "http-502");
        assert_eq!(export_body(200, Vec::new()).unwrap_err().code, "empty");

        let dir = std::env::temp_dir().join(format!("eem-native-export-{}", super::super::sys::random_hex(4)));
        let a = write_export(&dir, "m mission.sqm", b"one").unwrap();
        let b = write_export(&dir, "m mission.sqm", b"two").unwrap();
        assert_eq!(b.file_name().unwrap().to_string_lossy(), "m mission (2).sqm");
        assert_eq!(std::fs::read(&a).unwrap(), b"one", "the first copy is never overwritten");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn host_extras_become_one_settings_request() {
        let x = HostExtras { allow_init: true, required: vec![("CBA_A3".into(), "450814997".into()), ("@unit".into(), String::new())], enforce: true };
        assert_eq!(
            eem_common::json::stringify(&x.body("s1")),
            r#"{"sessionId":"s1","settings":{"allowInit":true,"requiredMods":[{"name":"CBA_A3","workshopId":"450814997"},{"name":"@unit","workshopId":""}],"enforceMods":true}}"#
        );
        let none = HostExtras { enforce: true, ..Default::default() };
        assert!(eem_common::json::stringify(&none.body("s1")).contains(r#""enforceMods":false"#), "nothing to enforce without mods");
        assert!(HostExtras::default().is_default() && !x.is_default());
    }

    #[test]
    fn a_session_row_says_who_hosts_and_what_it_needs() {
        let ov = eem_common::json::parse(r#"{"sessions":[{"sessionId":"s1","code":"K7Q42M","maxPlayers":8,"players":[{"clientId":"c1","name":"Pat","connected":true}]}]}"#).unwrap();
        let lob = eem_common::json::parse(r#"{"lobbies":[{"sessionId":"s1","title":"Night raid","map":"Altis","hostName":"Pat","visibility":"public","requiredMods":[{"name":"CBA_A3","workshopId":"450814997"}],"enforceMods":true,"allowInit":false}]}"#).unwrap();
        let s = &sessions(&ov, &lob)[0];
        assert_eq!((s.title.as_str(), s.host_name.as_str(), s.public, s.enforce), ("Night raid", "Pat", true, true));
        assert_eq!(s.required.len(), 1);
        assert_eq!(invite("http://192.168.1.20:8090", "K7Q42M").unwrap(), "ws://192.168.1.20:8090 K7Q42M");
        assert_eq!(invite("https://eem.example.org/", "K7Q42M").unwrap(), "wss://eem.example.org K7Q42M");
        assert_eq!(invite("http://h:8090", " "), None);
        // The overview's details and the lobby's terrain: last activity, and which mod gives the map.
        let ov = eem_common::json::parse(r#"{"sessions":[{"sessionId":"s1","players":[]}],"details":{"s1":{"lastAt":1790000000000}}}"#).unwrap();
        let lob = eem_common::json::parse(r#"{"lobbies":[{"sessionId":"s1","map":"","world":"Chernarus_2035","terrain":{"world":"Chernarus_2035","mod":"CUP Terrains - Maps 2.0","workshopId":"1981964169"}}]}"#).unwrap();
        let s = &sessions(&ov, &lob)[0];
        assert_eq!((s.world.as_str(), s.last_at, s.terrain_mod.as_str(), s.terrain_workshop.as_str()), ("Chernarus_2035", 1_790_000_000_000, "CUP Terrains - Maps 2.0", "1981964169"));
    }

    // The server page's facts come from /admin/api/server as the server writes it: data folder, the cap
    // (absent when 0), uptime, and the damaged files by name; anything else is not a server answer.
    #[test]
    fn the_server_answer_is_read_for_the_server_page() {
        let j = eem_common::json::parse(r#"{"serverVersion":"0.7.0","uptimeSec":3725,"data":{"bytes":52428800,"files":120},"disk":{"usedBytes":41943040,"capBytes":1073741824,"retentionDays":30},"requirePassword":true,"storeErrors":[{"file":"C:\\data\\sessions\\s1.jsonl","kind":"ops","keptAs":null,"bytes":10,"at":1,"salvaged":3}]}"#).unwrap();
        let i = server_info(&j).unwrap();
        assert_eq!((i.data_bytes, i.data_files, i.used_bytes, i.cap_bytes, i.uptime_sec, i.require_password), (52_428_800, 120, 41_943_040, Some(1_073_741_824), 3725, true));
        assert_eq!(i.store_errors, vec!["s1.jsonl".to_string()]);
        let no_cap = eem_common::json::parse(r#"{"serverVersion":"0.7.0","disk":{"usedBytes":5,"capBytes":null}}"#).unwrap();
        assert_eq!(server_info(&no_cap).unwrap().cap_bytes, None);
        assert_eq!(server_info(&eem_common::json::parse(r#"{"error":"denied"}"#).unwrap()), None);
    }
}
