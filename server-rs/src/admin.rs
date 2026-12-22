//! The web console (`/admin/`) and its API (`/admin/api/*`), also used by the `eem` command line.
//!
//! Who may call what: the admin token (header `x-eem-admin` only) opens everything. A join code
//! (`x-eem-code`, or `?code=`) opens a few read-only views of its own session, never one with a
//! password. A member's resume token may run the branch and version actions as that member. Wrong
//! tokens and codes back off per caller in `admin_gate`, so the API cannot be used to guess either.
//! Several answers keep Node's keys exactly: tests/console_page.test.ts pins them, so extra data
//! goes in side maps, never into those rows.

use crate::archive;
use crate::http::{jerr, parse_int, Request, Response};
use crate::json::{self, js_slice_to, Obj, Value};
use crate::limits::{hash_token, new_token, now_ms, really_local, safe_equal, token_matches};
use crate::operations::index_op;
use crate::protocol::{self, clean_text, EEM_VERSION, PROTOCOL_VERSION};
use crate::server::*;
use crate::session::{Branch, ClientRecord, MAIN};

use crate::limits::{has_proxy_header, is_loopback_addr, BACKOFF_FREE_LOCAL, BACKOFF_FREE_REMOTE};

/// What /admin/api/capabilities announces: the console shows a feature only when it is here.
pub const FEATURES: [&str; 22] = [
    "role", "sessionSettings", "mfiles", "serverInfo", "mergeDryRun", "diffAgainst", "branchStats", "versionBranch", "activityBranch", "mergeCaps", "unsyncedDiag", "terrain", "commits", "localApi",
    // 0.7.0: the console's overview details and disk figure, the trash, the reclaim route, metrics,
    // and the bans a kick leaves (in the details, lifted with /admin/api/unban).
    "sessionDetails", "trash", "reclaim", "metrics", "bans",
    // 0.7.0: the session and server locks, and the allow-lists (access.rs).
    "lock", "allowList",
    // 0.7.1: a replace takes a file on another terrain with `changeWorld: true`.
    "importWorld",
];

/// How a member a replace leaves behind hears of it (Core::told_moved).
#[derive(Clone, Copy, PartialEq)]
enum Told {
    Nothing,
    Quietly,
    Asked,
}

/// What a replace keeps of the session it replaces (Core::replace_session).
pub struct Kept {
    pub code: Option<String>,
    pub settings: crate::session::Settings,
    pub clients: crate::omap::OMap<ClientRecord>,
    pub bans: Vec<crate::session::Ban>,
    pub allow: crate::access::AllowList,
    pub host_id: Option<String>,
    pub creator_hash: Option<String>,
    pub created_at: f64,
    pub terrain: Option<Value>,
    /// The archive is on another terrain and the caller said to move there.
    pub moves: bool,
}

/// A trash entry's folder name, `<projectId>-<ms trashed>`: Some((projectId, ms)).
fn trash_name(name: &str) -> Option<(String, f64)> {
    let (pid, ms) = name.rsplit_once('-')?;
    if !crate::project::valid_project_id(pid) || ms.is_empty() || ms.len() > 16 || !ms.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    Some((pid.to_string(), ms.parse().ok()?))
}

/// The trash keeps a project 7 days (Core::project_housekeeping purges it after).
const TRASH_KEEP_MS: f64 = 7.0 * 86_400_000.0;

fn denied() -> Response {
    jerr(403, "admin-denied")
}

fn console_page() -> Response {
    let mut r = Response::new(200);
    for (k, v) in crate::console_assets::HEADERS {
        r.set(k, v);
    }
    r.body = crate::console_assets::PAGE.as_bytes().to_vec();
    r
}

fn code_of(req: &Request) -> String {
    match req.h("x-eem-code").filter(|g| !g.is_empty()) {
        Some(g) => g.to_string(),
        None => req.q("code").unwrap_or("").to_string(),
    }
}

/// A file name for Content-Disposition: the last segment of a manifest path, already limited
/// to [A-Za-z0-9 _.-] by mfiles::validate_path.
fn attachment_name(path: &str) -> String {
    let last = path.rsplit('/').next().unwrap_or("file");
    let clean: String = last.chars().filter(|c| c.is_ascii_alphanumeric() || matches!(c, ' ' | '_' | '.' | '-')).collect();
    if clean.is_empty() { "file".into() } else { clean }
}

fn dir_usage(root: &std::path::Path) -> (u64, u64) {
    let (mut bytes, mut files) = (0u64, 0u64);
    let mut stack = vec![root.to_path_buf()];
    while let Some(d) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&d) else { continue };
        for e in rd.flatten() {
            let Ok(ft) = e.file_type() else { continue };
            if ft.is_dir() {
                stack.push(e.path());
            } else if ft.is_file() {
                files += 1;
                bytes += e.metadata().map(|m| m.len()).unwrap_or(0);
            }
            if files > 500_000 {
                return (bytes, files);
            }
        }
    }
    (bytes, files)
}

fn send(code: u16, v: Obj) -> Option<Response> {
    Some(Response::json(code, &Value::Obj(v)))
}

fn failed(error: &str, message: &str) -> Option<Response> {
    send(200, Obj::new().with("ok", false).with("error", error).with("message", message))
}

impl Core {
    /// A join code alone never opens a session that has a password. Codes compare without case,
    /// as players type them.
    fn member_ok(&self, req: &Request, sid: Option<&str>) -> bool {
        let Some(s) = sid.and_then(|x| self.sess(x)) else { return false };
        let Some(code) = s.code.as_deref().filter(|c| !c.is_empty()) else { return false };
        if s.settings.password.is_some() {
            return false;
        }
        let given = code_of(req);
        if given.is_empty() || !safe_equal(&given.to_uppercase(), &code.to_uppercase()) {
            return false;
        }
        // A code from before the lock (or the list) is not a key past it: with the gates closed,
        // the code reads only beside a seat (x-eem-client and x-eem-token of a member).
        let sid = s.session_id.as_str();
        self.content_gate(sid, req).is_none() || self.seated(sid, req.h("x-eem-client").unwrap_or(""), req.h("x-eem-token"))
    }

    fn can_read(&self, a: &crate::consoleh::Access, req: &Request, sid: &str) -> bool {
        a.full || self.member_ok(req, Some(sid))
    }

    /// Wrong credentials back off per caller (429 while waiting), keys and codes on counts of
    /// their own (`k|` and `c|`, limits::backoff_key). The credential is checked first: a valid
    /// key, account token or pass is never kept waiting by misses someone else made from the same
    /// address (behind a proxy, that is everyone). Only misses count and wait; only the owner's key
    /// clears the key count (a pass is anyone's to get, and must not wipe it); nothing clears the
    /// code count but time. A join code is held to its wait whatever else rides along with it, the
    /// owner's key aside; one that opened nothing is counted by `handle_admin` once the answer is
    /// known. Returns the caller, so it is worked out once.
    fn admin_gate(&mut self, req: &Request) -> Result<crate::accounts::Who, Response> {
        use crate::accounts::Who;
        let now = now_ms();
        let who = self.who(req);
        let token = req.h("x-eem-admin").filter(|t| !t.is_empty()).is_some();
        let code = !code_of(req).is_empty();
        let addr = self.remote_of(req);
        let waiting = |me: &mut Self, kind: &str| -> Option<Response> {
            let wait = me.admin_backoff.wait_at(&format!("{}|{}", kind, addr), now);
            (wait > 0.0).then(|| {
                let mut r = jerr(429, "rate-limited");
                r.set("Retry-After", &((wait / 1000.0).ceil() as u64).max(1).to_string());
                r
            })
        };
        if who == Who::Owner && token {
            self.admin_backoff.clear(&format!("k|{}", addr));
        }
        if code && who != Who::Owner {
            if let Some(r) = waiting(self, "c") {
                return Err(r);
            }
        }
        if token && who == Who::None && !(self.o.admin_token.is_empty() && really_local(&req.remote, req)) {
            if let Some(r) = waiting(self, "k") {
                return Err(r);
            }
            let free = self.backoff_free(req);
            self.admin_backoff.fail_at(&format!("k|{}", addr), free, now);
            self.log_event("admin-denied", &format!("wrong admin token from {}", addr), "", "");
        }
        Ok(who)
    }

    fn backoff_free(&self, req: &Request) -> u32 {
        if is_loopback_addr(&req.remote) && !has_proxy_header(req) {
            BACKOFF_FREE_LOCAL
        } else {
            BACKOFF_FREE_REMOTE
        }
    }

    pub(crate) fn session_json(&self, sid: &str) -> Value {
        let s = self.sess(sid).unwrap();
        let players: Vec<Value> = s
            .clients
            .iter()
            .map(|(id, c)| Value::Obj(Obj::new().with("clientId", id.as_str()).with("name", c.name.as_str()).with("role", c.role.as_str()).with("ready", c.ready).with("connected", c.connected)))
            .collect();
        Value::Obj(
            Obj::new()
                .with("sessionId", sid)
                .with("code", s.code.clone().unwrap_or_default())
                .with("players", Value::Arr(players))
                .with("maxPlayers", s.settings.max_players)
                .with("revision", s.revision)
                .with("hasPassword", s.settings.password.is_some())
                .with("locked", s.settings.locked)
                .with("allowList", s.settings.allow_list)
                .with("host", s.host_id.clone())
                .with("createdAt", s.created_at),
        )
    }

    /// What the console otherwise reads from /v1/sessions?all=1, private sessions included. Kept
    /// out of the session rows: tests/console_page.test.ts pins those rows to Node's keys.
    pub(crate) fn lobby_json(&self, sid: &str) -> Value {
        let s = self.sess(sid).unwrap();
        Value::Obj(
            Obj::new()
                .with("sessionId", sid)
                .with("title", s.settings.title.as_str())
                .with("map", if s.settings.map.is_empty() { s.settings.world.as_str() } else { s.settings.map.as_str() })
                .with("visibility", s.settings.visibility.as_str())
                .with("branches", s.branches.len())
                .with("hostName", crate::discover::host_name(s))
                .with("terrain", s.terrain_info(s.world_name())),
        )
    }

    fn settings_json(&self, sid: &str) -> Value {
        let s = self.sess(sid).unwrap();
        let st = &s.settings;
        Value::Obj(
            Obj::new()
                .with("title", st.title.as_str())
                .with("visibility", st.visibility.as_str())
                .with("hasPassword", st.password.is_some())
                .with("maxPlayers", st.max_players)
                .with("allowInit", st.allow_init)
                .with("strictLocks", st.strict_locks)
                .with("permissions", st.permissions.clone())
                .with("compatCode", st.compat_code.as_str())
                .with("requiredMods", Value::Arr(st.required_mods.clone()))
                .with("enforceMods", st.enforce_mods)
                .with("locked", st.locked)
                .with("allowList", st.allow_list)
                .with("map", if st.map.is_empty() { st.world.as_str() } else { st.map.as_str() }),
        )
    }

    /// The wire path's validation (sanitize_settings, the player cap), applied as the host
    /// would, then the same broadcast and manifest refresh as lobby.settings.
    fn admin_settings(&mut self, sid: &str, raw: &Value) -> Result<Vec<String>, (&'static str, String)> {
        let Some(input) = raw.as_obj() else { return Err(("bad-settings", "settings must be an object".into())) };
        const KNOWN: [&str; 14] = ["permissions", "title", "visibility", "password", "maxPlayers", "allowInit", "strictLocks", "compatCode", "requiredMods", "enforceMods", "map", "world", "locked", "allowList"];
        let mut st = protocol::sanitize_settings(raw);
        for k in input.keys() {
            if !KNOWN.contains(&k.as_str()) {
                return Err(("bad-settings", format!("unknown setting {}", k)));
            }
            if !st.contains(k) {
                return Err(("bad-settings", format!("{} has a value the server does not accept", k)));
            }
        }
        // The game's path drops what it does not know in here; an admin typing one is told.
        if let Some(p) = input.get("permissions").and_then(|v| v.as_obj()) {
            let kept = st.get("permissions").and_then(|v| v.as_obj());
            if p.is_empty() || kept.map(|k| k.len()) != Some(p.len()) {
                return Err(("bad-settings", "permissions holds an unknown name, or a value that is not true or false".into()));
            }
        }
        if st.is_empty() {
            return Err(("bad-settings", "nothing to change".into()));
        }
        let cap = self.o.max_players_cap;
        if let Some(n) = st.get("maxPlayers").and_then(|v| v.as_f64()) {
            if n > cap as f64 {
                st.set("maxPlayers", cap.into());
            }
        }
        let changed: Vec<String> = st.keys().cloned().collect();
        let s = self.sess_mut(sid).unwrap();
        let code_was = s.settings.allow_init;
        s.apply_settings(&st);
        let code_now = s.settings.allow_init;
        self.persist_meta(sid);
        self.log_event("lobby-settings", &format!("by admin: {}", changed.join(", ")), sid, "");
        self.broadcast_lobby(sid);
        if code_was != code_now && self.mf_loaded(sid) {
            for b in self.sess(sid).unwrap().branches.key_list() {
                self.mf_manifest_to_branch(sid, &b);
            }
        }
        Ok(changed)
    }

    /// lobby.role as the host would send it; the host itself is only replaced, never demoted.
    fn admin_role(&mut self, sid: &str, target: &str, role: &Value) -> Result<(), (&'static str, String)> {
        if !protocol::valid_role(role) {
            return Err(("bad-role", "host, admin, editor or viewer".into()));
        }
        let role = role.as_str().unwrap_or("").to_string();
        let s = self.sess(sid).unwrap();
        if !s.clients.contains(target) {
            return Err(("unknown-client", "not a member of this session".into()));
        }
        let host = s.host_id.clone();
        if host.as_deref() == Some(target) && role != "host" {
            return Err(("role-denied", "give host to another member first".into()));
        }
        let s = self.sess_mut(sid).unwrap();
        if role == "host" {
            if let Some(h) = host.as_deref().filter(|h| *h != target) {
                if let Some(r) = s.clients.get_mut(h) {
                    r.role = "admin".into();
                }
            }
            s.host_id = Some(target.to_string());
        }
        if let Some(r) = s.clients.get_mut(target) {
            r.role = role.clone();
        }
        self.persist_meta(sid);
        self.log_event("lobby-role", &format!("{} -> {} by admin", target, role), sid, "");
        self.broadcast_lobby(sid);
        Ok(())
    }

    fn server_json(&self, port: u16) -> Value {
        let mode = if self.o.mode.is_empty() { "local" } else { self.o.mode.as_str() };
        let (bytes, files) = dir_usage(&self.o.data_dir);
        let mut lan = Vec::new();
        if !matches!(self.o.bind.as_str(), "127.0.0.1" | "localhost" | "::1") {
            if let Some(ip) = crate::sys::lan_ip() {
                let host = if ip.is_ipv6() { format!("[{}]", ip) } else { ip.to_string() };
                lan.push(Value::from(format!("ws://{}:{}/", host, port)));
            }
        }
        let rss = crate::sys::rss_bytes();
        let num = |k: &str| self.o.info.get(k).cloned().unwrap_or(Value::Null);
        Value::Obj(
            Obj::new()
                .with("storeErrors", Value::Arr(crate::store::STORE_ERRORS.lock().map(|v| v.clone()).unwrap_or_default()))
                .with("serverVersion", crate::http::SERVER_VERSION)
                .with("mode", mode)
                .with("startedAt", self.started_at)
                // `eem status` prints it; it printed "up - s" while the answer had only startedAt.
                .with("uptimeSec", ((now_ms() - self.started_at) / 1000.0).floor())
                .with("memory", Obj::new().with("rss", rss.map(|b| Value::Num(b as f64)).unwrap_or(Value::Null)))
                .with("data", Obj::new().with("bytes", bytes as f64).with("files", files as f64))
                .with("disk", self.disk_json())
                .with("addresses", Obj::new().with("lan", Value::Arr(lan)).with("public", Value::Null).with("tunnel", Value::Null))
                .with("snapshotPolicy", Obj::new().with("autoGapMs", self.o.auto_snapshot_gap_ms).with("autoKeep", crate::snapshots::AUTO_KEEP))
                .with("limits", Obj::new().with("maxSessions", num("maxSessions")).with("maxClients", num("maxClients")))
                .with("requirePassword", self.o.require_password),
        )
    }

    /// What the overview adds beside each session row (a side map: tests/console_page.test.ts pins
    /// the rows to Node's keys): bytes on disk, last activity, whether code is shared, and the
    /// project's claim, with `frozen` when another server took it.
    pub(crate) fn session_detail(&self, sid: &str, who: &crate::accounts::Who) -> Value {
        let s = self.sess(sid).unwrap();
        let mut last = crate::limits::real_ms(s.ops.last().and_then(|o| o.get("timestamp").as_f64())).unwrap_or(0.0);
        for (_, c) in s.clients.iter() {
            last = last.max(c.last_seen);
        }
        if last <= 0.0 {
            last = s.created_at;
        }
        let size = |p: &std::path::Path| std::fs::metadata(p).map(|m| m.len()).unwrap_or(0);
        let mut d = Obj::new().with("lastAt", last).with("codeShared", s.settings.allow_init);
        if let Some(p) = self.proj(sid) {
            // object_bytes is kept up to date (a walk once, then counted): the rest is a handful of
            // files at the top of the folder, read with one stat each.
            let mut bytes = p.object_bytes() + size(&p.dir.join("mfiles").join("index.json"));
            if let Ok(rd) = std::fs::read_dir(&p.dir) {
                bytes += rd.flatten().filter_map(|e| e.metadata().ok()).filter(|m| m.is_file()).map(|m| m.len()).sum::<u64>();
            }
            d.set("diskBytes", Value::Num(bytes as f64));
            d.set("project", Value::Obj(Obj::new().with("epoch", p.epoch).with("claimant", p.claimant.as_str()).with("frozen", p.moved.is_some() || p.moving.is_some())));
        } else {
            let f = &self.file_log;
            d.set("diskBytes", Value::Num((size(&f.file_for(sid)) + size(&f.snap_file_for(sid)) + size(&f.meta_file_for(sid))) as f64));
        }
        // Who is kept out after a kick (ban_json says who sees the address).
        let now = now_ms();
        let bans: Vec<Value> = s
            .bans
            .iter()
            .filter(|b| b.until > now)
            .map(|b| Value::Obj(Core::ban_json(b, &s.bans, who)))
            .collect();
        d.set("bans", Value::Arr(bans));
        Value::Obj(d)
    }

    /// The data cap's figures, read without a walk (store::DiskUse).
    fn disk_json(&self) -> Obj {
        Obj::new()
            .with("usedBytes", self.file_log.disk.bytes() as f64)
            .with("capBytes", if self.o.max_data_bytes > 0 { Value::Num(self.o.max_data_bytes as f64) } else { Value::Null })
            .with("retentionDays", self.o.retention_days)
    }

    /// `GET /admin/api/trash`: what `<data>/trash/` holds, newest first, with when each goes for good.
    fn trash_json(&self) -> Value {
        let mut items: Vec<(f64, Value)> = Vec::new();
        if let Ok(rd) = std::fs::read_dir(self.o.data_dir.join("trash")) {
            for e in rd.flatten() {
                let name = e.file_name().to_string_lossy().to_string();
                let Some((pid, at)) = trash_name(&name) else { continue };
                if !e.path().is_dir() {
                    continue;
                }
                let read = |f: &str| std::fs::read_to_string(e.path().join(f)).ok().and_then(|r| json::parse(&r).ok()).unwrap_or(Value::Null);
                let (pm, sm) = (read("project.json"), read("session.json"));
                let title = sm.get("settings").str_of("title").filter(|t| !t.is_empty()).or_else(|| pm.str_of("name")).unwrap_or("").to_string();
                let (bytes, _) = dir_usage(&e.path());
                items.push((
                    at,
                    Value::Obj(
                        Obj::new()
                            .with("name", name.as_str())
                            .with("projectId", pid.as_str())
                            .with("sessionId", pm.str_of("sessionId").unwrap_or(""))
                            .with("title", title.as_str())
                            .with("world", pm.str_of("world").unwrap_or(""))
                            .with("trashedAt", at)
                            .with("expiresAt", at + TRASH_KEEP_MS)
                            .with("bytes", bytes as f64),
                    ),
                ));
            }
        }
        items.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
        let total: f64 = items.iter().map(|(_, v)| v.get("bytes").as_f64().unwrap_or(0.0)).sum();
        Value::Obj(Obj::new().with("ok", true).with("bytes", total).with("items", Value::Arr(items.into_iter().map(|(_, v)| v).collect())))
    }

    /// `POST /admin/api/trash/restore {name}`: the folder goes back to `<data>/projects/` and the
    /// session opens again. Refused when a project or a session with that id is already there.
    fn trash_restore(&mut self, name: &str) -> Result<Value, (&'static str, String)> {
        let Some((pid, _)) = trash_name(name) else { return Err(("bad-name", "not a trash entry".into())) };
        let from = self.o.data_dir.join("trash").join(name);
        if !from.is_dir() {
            return Err(("unknown-entry", "no such entry in the trash".into()));
        }
        let to = self.o.data_dir.join("projects").join(&pid);
        if to.exists() {
            return Err(("project-exists", format!("a project {} is already in projects/", pid)));
        }
        // Back from the trash is bytes back under projects/, which the data cap counts.
        if let Some(detail) = self.storage_full("") {
            return Err(("storage-full", detail));
        }
        let meta = std::fs::read_to_string(from.join("project.json")).ok().and_then(|r| json::parse(&r).ok()).unwrap_or(Value::Null);
        let sid = meta.str_of("sessionId").unwrap_or("").to_string();
        if !crate::protocol::session_id_ok(&sid) {
            return Err(("bad-entry", "the entry's project.json names no session".into()));
        }
        if self.sess(&sid).is_some() || self.file_log.routes.contains_key(&sid) || self.file_log.file_for(&sid).exists() {
            return Err(("session-exists", format!("a session {} already exists", sid)));
        }
        let _ = std::fs::create_dir_all(self.o.data_dir.join("projects"));
        std::fs::rename(&from, &to).map_err(|e| ("internal", e.to_string()))?;
        self.file_log.routes.insert(sid.clone(), to);
        self.file_log.disk.poke();
        self.held_trash_rescan();
        self.held_from_disk(&sid);
        let opened = self.load_session(&sid);
        self.log_event("project-restored", &format!("{} from the trash", pid), &sid, "");
        Ok(Value::Obj(Obj::new().with("ok", true).with("sessionId", sid.as_str()).with("projectId", pid.as_str()).with("opened", opened)))
    }

    /// Last op time per member, newest first through the log until every member is found.
    fn last_op_at(&self, sid: &str) -> std::collections::HashMap<String, f64> {
        let s = self.sess(sid).unwrap();
        let mut out = std::collections::HashMap::new();
        let want = s.clients.len();
        for op in s.ops.iter().rev() {
            if out.len() >= want {
                break;
            }
            let Some(c) = op.get("clientId").as_str() else { continue };
            if !out.contains_key(c) && s.clients.contains(c) {
                // An old uptime stamp (limits::real_ms) says nothing: the member stays "unknown".
                if let Some(at) = crate::limits::real_ms(op.get("timestamp").as_f64()) {
                    out.insert(c.to_string(), at);
                }
            }
        }
        out
    }

    /// Run one frame as `actor` and return every frame it produced for that actor. The frame goes
    /// through the normal handler, so the actor's role decides what it may do. The temporary peer
    /// is verified; it counts as local and reads stored code only when `trusted` (the admin token
    /// or the local developer API): a member acting with its own token is a remote member like any
    /// other. Callers build fixed frame kinds (branch, snapshot, op, reads), never one chosen by
    /// the request, because some handlers trust a local peer more.
    pub fn run_as(&mut self, sid: &str, actor: &str, frame: Obj, forward: bool, trusted: bool) -> Vec<Value> {
        let pid = self.temp_peer(true);
        if let Some(p) = self.peers.get_mut(&pid) {
            p.http_verified = true;
            p.addr = "admin-http".into();
            p.local = trusted;
            p.sees_code = trusted;
            p.client_id = Some(actor.to_string());
        }
        self.set_peer_session(pid, Some(sid));
        let mut msg = Obj::new().with("v", 1);
        msg.assign(&frame);
        msg.set("sessionId", sid.into());
        msg.set("clientId", actor.into());
        self.handle_message_guarded(pid, Value::Obj(msg));
        let out = self.drop_temp_peer(pid);
        if forward {
            for f in &out {
                if f.get("kind").as_str() != Some("branch.state") {
                    continue;
                }
                for p in self.peers_of(sid) {
                    if self.peer_alive(p) && self.peer_client(p).as_deref() == Some(actor) {
                        self.send(p, f.clone());
                    }
                }
            }
        }
        out
    }

    /// Who an admin action runs as: the member asked for if there is one, else the host, else any
    /// admin. None when the session has neither (the caller answers `no-actor`).
    pub fn admin_actor(&self, sid: &str, want: &Value) -> Option<String> {
        let s = self.sess(sid)?;
        if let Some(w) = want.as_str().filter(|w| !w.is_empty() && s.clients.contains(w)) {
            return Some(w.to_string());
        }
        if let Some(h) = s.host_id.as_ref().filter(|h| s.clients.contains(h)) {
            return Some(h.clone());
        }
        s.clients.iter().find(|(_, c)| c.role == "host" || c.role == "admin").map(|(id, _)| id.clone())
    }

    /// The member whose resume token was presented, or None. A record with no token hash matches
    /// nothing.
    pub fn member_actor(&self, sid: &str, client: &Value, token: Option<&str>) -> Option<String> {
        let cid = client.as_str().filter(|c| !c.is_empty())?;
        let rec = self.sess(sid)?.clients.get(cid)?;
        if token_matches(token, if rec.token_hash.is_empty() { None } else { Some(rec.token_hash.as_str()) }) {
            Some(cid.to_string())
        } else {
            None
        }
    }

    /// The trash entries (folder names) of one project.
    fn trash_names_of(&self, pid: &str) -> Vec<String> {
        if pid.is_empty() {
            return vec![];
        }
        std::fs::read_dir(self.o.data_dir.join("trash"))
            .map(|rd| rd.flatten().map(|e| e.file_name().to_string_lossy().to_string()).filter(|n| trash_name(n).map(|(p, _)| p == pid).unwrap_or(false)).collect())
            .unwrap_or_default()
    }

    /// Builds a new session from an exported history, with code off whatever the archive says.
    /// Every author becomes an offline editor with a fresh random token nobody holds: an archive
    /// cannot bring in a member who can sign in. `want_vis` overrides the file's visibility
    /// ("public" or "private"); with neither the session is private. `seat`: see import_parsed.
    /// The archive comes validated, outside the lock (transport.rs for an HTTP body, off_lock for
    /// the socket).
    pub fn import_validated(&mut self, checked: Result<archive::Parsed, archive::ArchiveErr>, want_sid: &Value, want_title: &Value, want_vis: &Value, seat: Option<(String, String)>) -> Value {
        let fail = |e: &str, m: &str| Value::Obj(Obj::new().with("ok", false).with("error", e).with("message", m));
        let p = match checked {
            Ok(p) => p,
            Err(e) => return fail(e.error, &e.message),
        };
        let mut id = want_sid.as_str().unwrap_or("").to_string();
        if !id.is_empty() && !protocol::session_id_ok(&id) {
            return fail("bad-session-id", "session id: 1 to 64 letters, digits, - or _");
        }
        if id.is_empty() {
            // As long as a session.create id: a private import is joined with its code, and its id
            // must not be one a stranger can walk to.
            id = format!("imp_{}", crate::sys::random_hex(16));
        }
        if self.sess(&id).is_some() || self.load_session(&id) {
            return fail("session-exists", "a session with that id already exists");
        }
        let mut p = p;
        if let Some(v @ ("public" | "private")) = want_vis.as_str() {
            p.visibility = v.to_string();
        }
        self.import_parsed(p, &id, want_title, None, seat)
    }

    /// An archive that passed validate_archive becomes session `id` (which must not exist). `kept`
    /// carries what a replace leaves in place (code, members, settings, bans); without it the
    /// session is new: the file's visibility (private when it has none), no password, code sync
    /// off, and a creator token for the importer (it also lists a private session to them and
    /// closes it while it is empty).
    ///
    /// Who hosts a new import: with `seat` (the importer's clientId and name), that client is the
    /// host already, offline, and the answer carries the `resumeToken` that seat is joined with.
    /// Without it a private import is hosted by the first one in (they had the code), and a public
    /// one waits for its creator (Session::await_creator): the first one in with the creator token,
    /// the admin token or from this machine. A public import must not go to whoever reads its code
    /// off the list first.
    pub fn import_parsed(&mut self, p: archive::Parsed, id: &str, want_title: &Value, kept: Option<Kept>, seat: Option<(String, String)>) -> Value {
        let fail = |e: &str, m: &str| Value::Obj(Obj::new().with("ok", false).with("error", e).with("message", m));
        if kept.is_none() && self.sessions_full() {
            return fail("server-full", "the server holds as many sessions as it allows");
        }
        if let Some(detail) = self.storage_full("") {
            return fail("storage-full", &detail);
        }
        let replace = kept.is_some();
        let moves = kept.as_ref().map(|k| k.moves).unwrap_or(false);
        let creator_token = if replace { String::new() } else { new_token() };
        let seat = if replace { None } else { seat };
        let seat_token = seat.as_ref().map(|_| new_token());
        let title = clean_text(want_title, 64).filter(|t| !t.is_empty()).unwrap_or_else(|| match &kept {
            Some(k) if !k.settings.title.is_empty() => k.settings.title.clone(),
            _ => {
                let base = if p.title.is_empty() { id.to_string() } else { p.title.clone() };
                js_slice_to(&format!("{} (imported)", base), 64).to_string()
            }
        });
        let now = now_ms();
        if let Some(c) = kept.as_ref().and_then(|k| k.code.clone()) {
            self.sessions.by_code.insert(c, id.to_string());
        }
        {
            let s = self.sessions.get_or_create(id);
            match kept {
                Some(k) => {
                    // A replace: the people, the code and the rules stay; the content and its
                    // terrain come from the archive.
                    s.settings = k.settings;
                    s.code = k.code.clone();
                    s.clients = k.clients;
                    s.bans = k.bans;
                    s.allow = k.allow;
                    s.host_id = k.host_id;
                    s.creator_hash = k.creator_hash;
                    s.created_at = k.created_at;
                    s.terrain = k.terrain;
                }
                None => {
                    s.settings.visibility = if p.visibility == "public" { "public".into() } else { "private".into() };
                    s.settings.enforce_mods = p.enforce_mods && !p.required_mods.is_empty();
                    s.settings.allow_init = false;
                    s.created_at = now;
                    s.creator_hash = Some(hash_token(&creator_token));
                    match (&seat, &seat_token) {
                        (Some((cid, name)), Some(tok)) => {
                            let mut c = ClientRecord::fresh();
                            c.name = name.clone();
                            c.role = "host".into();
                            c.connected = false;
                            c.last_seen = now;
                            c.token_hash = hash_token(tok);
                            c.seat_key = crate::seat::seat_key(tok);
                            s.clients.set(cid, c);
                            s.host_id = Some(cid.clone());
                        }
                        // Private, it is joined with its code: whoever has the code was given it,
                        // and is host first as in any new session (the console's imports too).
                        // Public, anyone can read the code off the list.
                        _ => s.await_creator = s.settings.visibility == "public",
                    }
                }
            }
            let s = self.sessions.get_mut(id).unwrap();
            s.settings.title = title.clone();
            s.settings.topic = p.topic.clone();
            // A file that names no terrain (a session made without one) leaves a replaced session's.
            if !replace || !p.world.is_empty() || !p.map.is_empty() {
                s.settings.map = p.map.clone();
                s.settings.world = if p.world.is_empty() { p.map.clone() } else { p.world.clone() };
            }
            // The old terrain's mods go with it: a joiner would be asked for a map nobody uses.
            if moves || !p.required_mods.is_empty() {
                s.settings.required_mods = p.required_mods.clone();
            }
            s.last_active = now;
            s.compacted_before = p.compacted_before;
            for a in &p.authors {
                let key = format!("imp_{}", a.key);
                if s.clients.contains(&key) {
                    continue;
                }
                let mut c = ClientRecord::fresh();
                c.name = a.name.clone();
                c.role = "editor".into();
                c.connected = false;
                c.last_seen = 0.0;
                c.connected_at = 0.0;
                c.color = if a.color.is_empty() { None } else { Some(a.color.clone()) };
                c.token_hash = hash_token(&new_token());
                s.clients.set(&key, c);
            }
            for b in &p.branches {
                s.branches.set(
                    &b.name,
                    Branch {
                        name: b.name.clone(),
                        base: b.base,
                        head: b.base,
                        seq: 0,
                        parent: b.parent.clone(),
                        merged: b.merged,
                        created_at: b.created_at,
                        by: if b.by.is_empty() { String::new() } else { format!("imp_{}", b.by) },
                        label: b.label.clone(),
                        ..Default::default()
                    },
                );
            }
        }
        self.project_new(id, "");
        for op in &p.ops {
            let mut op = op.clone();
            op.set("sessionId", id);
            let s = self.sess_mut(id).unwrap();
            let r = crate::session::rev_of(&op);
            s.ops.push(op.clone());
            index_op(s, &op);
            s.revision = s.revision.max(r);
            self.record_op(id, &op);
        }
        {
            let s = self.sess_mut(id).unwrap();
            s.rebuild_branch_refs();
            let mut snaps = p.snapshots.clone();
            for sn in snaps.iter_mut() {
                sn.set("sessionId", id);
            }
            s.snapshot = snaps.last().cloned();
            s.snapshots = snaps;
        }
        self.save_snapshots(id);
        if self.sess(id).unwrap().code.is_none() {
            self.sessions.assign_code(id);
        }
        self.project_sync(id);
        self.project_save_meta(id);
        self.persist_meta(id);
        let what = format!("{} ops, {} branches, {} versions", p.ops.len(), p.branches.len(), p.snapshots.len());
        self.log_event(if replace { "session-replace" } else { "session-import" }, &what, id, "");
        let s = self.sess(id).unwrap();
        Value::Obj(
            Obj::new()
                .with("ok", true)
                .with("sessionId", id)
                .with("code", s.code.clone())
                .with("title", title)
                .with("revision", s.revision)
                .with("ops", p.ops.len())
                .with("branches", p.branches.len() + 1)
                .with("snapshots", p.snapshots.len())
                .with("authors", p.authors.len())
                .with("replaced", replace)
                .with_opt("dropped", p.dropped())
                .with_opt("creatorToken", if creator_token.is_empty() { None } else { Some(Value::from(creator_token.as_str())) })
                // Who hosts it: "kept" (a replace), "reserved" (the importer's seat, joined with
                // its clientId and this resumeToken) or "firstJoin" (the first one in with the
                // creator token, the admin token or from this machine).
                .with("host", if replace { "kept" } else if seat_token.is_some() { "reserved" } else { "firstJoin" })
                .with("hostId", s.host_id.clone())
                .with_opt("resumeToken", seat_token.map(Value::from)),
        )
    }

    /// "Replace this session" with an archive. The old content goes to the trash folder the way a
    /// closed session does (`<data>/trash/<projectId>-<ms>/`, kept 7 days, the console restores
    /// it), then the archive comes in under the same id with the same code, members, host, bans
    /// and settings. Rewriting the log in place would leave every cache, op id index, replica chain
    /// and connected client on revisions that no longer mean the same thing; a fresh session and a
    /// `resync.required` to everyone in it does not. The caller checked who may do this.
    ///
    /// `change_world` lets the file be on another terrain. The session moves there; nobody in it
    /// does by itself. Whoever has another terrain open, and whoever works on a branch other than
    /// main, is detached with the mission they have on screen before a single frame goes out, and
    /// told where the session went (`told_moved`): their Eden decides when to follow.
    pub fn replace_session(&mut self, sid: &str, p: archive::Parsed, want_title: &Value, actor: &str, change_world: bool) -> Value {
        let fail = |e: &str, m: &str| Value::Obj(Obj::new().with("ok", false).with("error", e).with("message", m));
        if self.sess(sid).is_none() {
            return fail("unknown-session", "no session with this id here");
        }
        if let Some(code) = self.frozen_code(sid) {
            return fail(code, "the project moved to another server, or is moving");
        }
        // The old content must have somewhere to go: only a project folder moves to the trash
        // (store.rs), a session still in 0.6 flat files would be deleted for good.
        if !self.file_log.routes.contains_key(sid) {
            return fail("no-trash", "this session has no project folder to keep the old content in");
        }
        if let Some(detail) = self.storage_full("") {
            return fail("storage-full", &detail);
        }
        let s = self.sess(sid).unwrap();
        // The people in the session are on its terrain: content made for another one would load
        // into the wrong world. That takes saying so, or an import as a new session.
        let here = if s.settings.world.is_empty() { s.settings.map.clone() } else { s.settings.world.clone() };
        let there = if p.world.is_empty() { p.map.clone() } else { p.world.clone() };
        let moves = !here.is_empty() && !there.is_empty() && !here.eq_ignore_ascii_case(&there);
        if moves && !change_world {
            return fail("world-mismatch", &format!("the archive is on {}, this session on {}: import it as a new session, or confirm the change of terrain (changeWorld: true)", there, here));
        }
        if moves && !crate::handlers2::world_ok(&there) {
            return fail("bad-world", "the archive's terrain is not a terrain name (1-48 of [A-Za-z0-9_-])");
        }
        // A code-off session never takes code in, whoever brings it (as a replica push).
        if !s.settings.allow_init && p.holds_code {
            return fail("code-disabled", "this session does not share code (allowInit off) and the archive holds code");
        }
        // The members stay, their place in the old content does not: what they acknowledged, the
        // unsynced counts they reported, and a branch the archive does not have would all point
        // into a history that is gone.
        let mut clients = s.clients.clone();
        // Who stays behind: the branch they were on ("" for main), and whether they are asked.
        let mut behind: Vec<(String, String, Told)> = Vec::new();
        for (cid, c) in clients.iter_mut() {
            c.last_ack = 0;
            c.unsynced = None;
            c.old_content = !c.connected;
            let on = if c.branch == MAIN { String::new() } else { c.branch.clone() };
            let world = c.world.clone().unwrap_or_default();
            // Not moving, a member can still be elsewhere: a project's branch has its own terrain.
            let elsewhere = !there.is_empty() && !world.eq_ignore_ascii_case(&there) && (moves || !world.is_empty());
            if c.connected && (c.detached || elsewhere || (moves && !on.is_empty())) {
                let told = match (c.detached, moves) {
                    (true, false) => Told::Nothing, // out of the mission already, and it did not move
                    (true, true) => Told::Quietly,
                    _ if on.is_empty() => Told::Asked,
                    _ => Told::Quietly,
                };
                c.detached = true;
                behind.push((cid.clone(), on, told));
            }
            if !c.branch.is_empty() && !p.branches.iter().any(|b| b.name == c.branch) {
                c.branch = String::new();
            }
        }
        let kept = Kept {
            code: s.code.clone(),
            settings: s.settings.clone(),
            clients,
            bans: s.bans.clone(),
            allow: s.allow.clone(),
            host_id: s.host_id.clone(),
            creator_hash: s.creator_hash.clone(),
            created_at: s.created_at,
            // The name and mod recorded for the old terrain say nothing of the new one.
            terrain: if moves { None } else { s.terrain.clone() },
            moves,
        };
        let branches: Vec<String> = p.branches.iter().map(|b| b.name.clone()).collect();
        let by_name = s.clients.get(actor).map(|c| c.name.clone()).unwrap_or_default();
        let (old_rev, old_ops) = (s.revision, s.ops.len());
        let old_pid = s.project.as_ref().map(|pr| pr.id.clone()).unwrap_or_default();
        let trash_before: Vec<String> = self.trash_names_of(&old_pid);
        let old_dir = self.file_log.routes.get(sid).cloned();
        // The teardown of drop_session, minus the goodbye: the sockets stay, they are told to
        // resync once the new content is in.
        self.file_log.remove(sid);
        self.sessions.close(sid);
        // The old content's list sits in the trash now, restorable as its own session for 7 days.
        self.held_trash_rescan();
        let prefix = format!("{}|", sid);
        for k in self.fold_cache.key_list() {
            if k.starts_with(&prefix) {
                self.fold_cache.remove(&k);
            }
        }
        // The entry the old content went to, so the answer can name what Trash > Restore brings
        // back. None only if the move failed: the folder then stays in projects/, untouched.
        let trashed = self.trash_names_of(&old_pid).into_iter().find(|n| !trash_before.contains(n));
        if trashed.is_none() {
            // The move failed (a file held open, a full disk): nothing is replaced. The folder is
            // still where it was, so the session opens again from it as it was.
            crate::logging::warn("session.replace_no_trash", Obj::new().with("projectId", old_pid.as_str()));
            if let Some(d) = old_dir.filter(|d| d.is_dir()) {
                self.file_log.routes.insert(sid.to_string(), d);
            }
            self.load_session(sid);
            let f = self.resync_frame(sid);
            self.broadcast(sid, &Value::Obj(f), None);
            return fail("trash-failed", "the old content could not be moved to the trash; nothing was replaced");
        }
        let r = self.import_parsed(p, sid, want_title, Some(kept), None);
        let r = match r {
            Value::Obj(mut o) if o.get("ok").map(|v| v.truthy()).unwrap_or(false) => {
                o.set("previous", Value::Obj(Obj::new().with("projectId", old_pid.as_str()).with("revision", old_rev).with("ops", old_ops).with("trash", trashed.clone().unwrap_or_default())));
                if moves {
                    o.set("worldChanged", true.into());
                    o.set("world", there.as_str().into());
                    o.set("membersBehind", behind.len().into());
                }
                Value::Obj(o)
            }
            other => other,
        };
        if !r.get("ok").truthy() {
            // Nothing can fail past the checks above but the disk: say so, the old content is in
            // the trash.
            self.log_event("session-replace-failed", &json::js_string_or_empty(r.get("error")), sid, actor);
            for pid in self.peers_of(sid) {
                self.close_peer(pid);
                self.set_peer_session(pid, None);
            }
            return r;
        }
        self.log_event("session-replaced", &format!("by {}, was {} ops to r{}{}", if actor.is_empty() { "admin" } else { actor }, old_ops, old_rev, if moves { format!(", from {} to {}, {} member(s) left where they are", here, there, behind.len()) } else { String::new() }), sid, actor);
        // By branch: the state is folded and encoded once, not once for each member.
        let mut whole: Vec<(String, Vec<u64>)> = Vec::new();
        for pid in self.peers_of(sid) {
            let cid = self.peer_client(pid).unwrap_or_default();
            match behind.iter().find(|(c, _, _)| *c == cid) {
                Some((_, _, Told::Nothing)) => {}
                Some((_, on, told)) => self.told_moved(sid, pid, on, &there, *told, branches.contains(on), &by_name),
                None => {
                    // A game keeps its own count of revisions and takes a snapshot only when it is
                    // ahead of it: `resync.required` alone left it on the old content whenever the
                    // new history is the shorter one. A restore is taken whatever its number.
                    let on = self.branch_of_client(sid, Some(&cid));
                    match whole.iter_mut().find(|(b, _)| *b == on) {
                        Some((_, to)) => to.push(pid),
                        None => whole.push((on, vec![pid])),
                    }
                }
            }
        }
        for (on, to) in whole {
            self.send_whole_mission(sid, to, &on);
        }
        let f = self.resync_frame(sid);
        self.broadcast(sid, &Value::Obj(f), None);
        self.broadcast_lobby(sid);
        r
    }

    /// The head of a branch as a restore, the one frame that makes a game rebuild its mission
    /// whatever revision it is at (it keeps a safety copy first, fn_restoreSnapshot).
    pub(crate) fn send_whole_mission(&mut self, sid: &str, to: Vec<u64>, branch: &str) {
        let Some(s) = self.sess(sid) else { return };
        let rev = s.revision;
        let Some(state) = crate::snapshots::fold_to_revision(s, rev, Some(branch)) else { return };
        let snap = Obj::new().with("sessionId", sid).with("revision", rev).with("createdAt", now_ms()).with("label", "replaced").with("branch", branch).with("digest", crate::snapshots::digest_state(&state, None)).with("state", state);
        self.deliver_all(sid, &Value::Obj(obj("snapshot.state").with("sessionId", sid).with("revision", rev).with("snapshot", snap).with("restore", true)), to);
    }

    /// Tells a member a replace left behind (now detached) where the session went. `by` stays
    /// empty: a game that reads its own id there takes the frame for the answer to its own
    /// `mission.replace` and would upload the mission it has open into the new one.
    ///
    /// Someone on a branch, or who had chosen to stay out already, gets their own terrain in
    /// `world` and the session's in `movedTo`. A 0.7.0 game moves by itself 8 s after a frame whose `world` is not its own; this way it says
    /// the mission was replaced and stays where the work is.
    fn told_moved(&mut self, sid: &str, pid: u64, on: &str, there: &str, told: Told, branch_kept: bool, by_name: &str) {
        let Some(s) = self.sess(sid) else { return };
        let (_, req, _) = Core::session_facts(s);
        let mine = self.peer_client(pid).and_then(|c| s.clients.get(&c)).and_then(|c| c.world.clone()).unwrap_or_default();
        let asked = told == Told::Asked;
        let f = obj("mission.replaced")
            .with("sessionId", sid)
            .with("reason", "import")
            .with("branch", if on.is_empty() { MAIN } else { on })
            .with("head", s.revision)
            .with("world", if asked { there } else { mine.as_str() })
            .with("worldChanged", asked)
            .with("movedTo", there)
            .with_opt("branchKept", if on.is_empty() { None } else { Some(Value::Bool(branch_kept)) })
            .with("name", s.settings.title.as_str())
            .with("requiredMods", Value::Arr(req))
            .with("snapshotId", "")
            .with("snapshotRevision", 0)
            .with("deleted", 0)
            .with("by", "")
            .with("byName", if by_name.is_empty() { "admin" } else { by_name })
            .with("detached", true);
        self.send(pid, Value::Obj(f));
    }

    pub fn handle_admin(&mut self, req: &Request) -> Option<Response> {
        let path = req.path.as_str();
        if req.method == "GET" && path == "/admin/" {
            return Some(console_page());
        }
        if !path.starts_with("/admin/api/") {
            return None;
        }
        let who = match self.admin_gate(req) {
            Ok(w) => w,
            Err(r) => return Some(r),
        };
        // What the route needs, against who is asking (consoleh.rs ROUTES), before any handler.
        let access = match self.console_access(req, &who) {
            Ok(a) => a,
            Err(r) => {
                self.log_console_refusal(req, &who, &r);
                return Some(r);
            }
        };
        // Named before the change where it leaves nobody to name. Only there: an import's body is a
        // whole archive, not to be read twice.
        let gone = matches!(req.path.as_str(), "/admin/api/kick" | "/admin/api/unban" | "/admin/api/close") && access.full && req.method == "POST";
        let named = if gone { Some(self.audit_target(req)) } else { None };
        let r = match self.console_routes(req, &who, &access) {
            Some(r) => Some(r),
            None => self.admin_api(req, &access, &who),
        };
        // Every change made through the console, by whom (never a secret): the audit list.
        if access.full && req.method == "POST" && !matches!(who, crate::accounts::Who::None) {
            if let Some(resp) = r.as_ref().filter(|x| x.status < 300) {
                let ok = json::parse(&String::from_utf8_lossy(&resp.body)).map(|v| v.get("ok").as_bool() != Some(false)).unwrap_or(true);
                let tracked = !matches!(req.path.as_str(), "/admin/api/accounts" | "/admin/api/admin-key" | "/admin/api/address" | "/admin/api/people" | "/admin/api/snapshot/diff" | "/admin/api/import/inspect" | "/admin/api/metrics/capture");
                if ok && tracked {
                    let action = req.path.trim_start_matches("/admin/api/").to_string();
                    let target = named.unwrap_or_else(|| self.audit_target(req));
                    self.acct.audit_later(&who, &action, &target);
                }
            }
        }
        if let Some(resp) = r.as_ref().filter(|x| x.status == 403 && access.full) {
            self.log_console_refusal(req, &who, resp);
        }
        // A join code that opened nothing counts as a miss, on the codes' own count. A right code
        // held back by a lock or a list is no guess (its answer says which gate).
        let gate = |r: &Response| ["\"session-locked\"", "\"not-listed\"", "\"server-locked\""].iter().any(|g| r.body.windows(g.len()).any(|w| w == g.as_bytes()));
        if r.as_ref().map(|r| r.status == 403 && !gate(r)).unwrap_or(false) && !code_of(req).is_empty() && !access.full {
            let key = format!("c|{}", self.remote_of(req));
            let free = self.backoff_free(req);
            self.admin_backoff.fail_at(&key, free, now_ms());
        }
        r
    }

    /// What an audit line names: only what the server checked and holds itself, each part short.
    /// A session that exists, a member of it, a trash entry the server listed; never a field of
    /// the body as it came (a 900 KB `name` once went into every line, and every line into the
    /// accounts file). An import's body is the whole archive: not read a second time for this.
    fn audit_target(&self, req: &Request) -> String {
        let cut = |s: &str| crate::json::js_slice_to(s, 64).to_string();
        if req.path == "/admin/api/import" {
            return req.q("sessionId").filter(|s| crate::protocol::session_id_ok(s)).map(cut).unwrap_or_default();
        }
        let b = req.body_obj();
        let sid = json::js_string_or_empty(b.get("sessionId"));
        let mut parts = Vec::new();
        if let Some(s) = self.sess(&sid) {
            parts.push(cut(&sid));
            let cid = json::js_string_or_empty(b.get("clientId"));
            if s.clients.contains(&cid) || s.bans.iter().any(|x| x.client_id == cid) {
                // With the name: "who was removed" is asked about a person, not an id.
                parts.push(if matches!(req.path.as_str(), "/admin/api/kick" | "/admin/api/unban") { self.who_is(&sid, &cid) } else { cut(&cid) });
            }
        } else if req.path == "/admin/api/trash/restore" {
            let name = json::js_string_or_empty(b.get("name"));
            if trash_name(&name).is_some() {
                parts.push(cut(&name));
            }
        }
        parts.join(" ")
    }

    /// Somebody signed in to the console was told no: who, what they asked for and why. Once a
    /// minute for the same thing. (A wrong key is logged by admin_gate; a stranger with no key at
    /// all is not worth a line.)
    fn log_console_refusal(&mut self, req: &Request, who: &crate::accounts::Who, resp: &Response) {
        if resp.status != 403 || matches!(who, crate::accounts::Who::None) {
            return;
        }
        let what = req.path.trim_start_matches("/admin/api/");
        let sid = req.q("sessionId").map(String::from).unwrap_or_else(|| json::js_string_or_empty(req.body_obj().get("sessionId")));
        let sid = if self.sess(&sid).is_some() { sid } else { String::new() };
        let why = json::parse(&String::from_utf8_lossy(&resp.body)).ok().and_then(|v| v.str_of("message").or_else(|| v.str_of("error")).map(String::from)).unwrap_or_default();
        // Some refusals quote what was asked: cut, and counted per caller, or a host pass writes
        // 200 KB lines and pushes everything else out of the log.
        let why = js_slice_to(&why, 200).to_string();
        if self.throttled_n(&format!("console-denied|{}", who.label()), 20, 60_000.0) {
            return;
        }
        if !self.throttled(&format!("console-denied|{}|{}|{}|{}", who.label(), what, sid, why), 60_000.0) {
            self.log_event("console-denied", &format!("{}: {}: {}", who.label(), what, why), &sid, "");
        }
    }

    fn admin_api(&mut self, req: &Request, a: &crate::consoleh::Access, who: &crate::accounts::Who) -> Option<Response> {
        let path = req.path.as_str();
        let m = req.method.as_str();
        // A join code past the locks and lists gets the join's own refusal, so a client can say
        // why (member_ok refuses it on every route as well; this only names the reason).
        if !a.full {
            let given = code_of(req).to_uppercase();
            let named = req.q("sessionId").map(String::from).unwrap_or_default();
            let sid = if !named.is_empty() { Some(named) } else if !given.is_empty() { self.sessions.id_by_code(&given) } else { None };
            if let Some(sid) = sid.filter(|_| !given.is_empty()) {
                let right = self.sess(&sid).and_then(|s| s.code.clone()).map(|c| safe_equal(&c.to_uppercase(), &given)).unwrap_or(false);
                if right && !self.seated(&sid, req.h("x-eem-client").unwrap_or(""), req.h("x-eem-token")) {
                    if let Some((code, detail)) = self.content_gate(&sid, req) {
                        return Some(crate::http::gate_refusal(code, detail));
                    }
                }
            }
        }
        if m == "GET" && path == "/admin/api/capabilities" {
            if !a.full {
                return Some(denied());
            }
            return send(200, Obj::new().with("features", Value::Arr(FEATURES.iter().map(|f| Value::from(*f)).collect())));
        }
        if m == "GET" && path == "/admin/api/server" {
            if !a.full {
                return Some(denied());
            }
            let port = req.h("host").and_then(|h| h.rsplit(':').next()).and_then(|p| p.parse::<u16>().ok()).unwrap_or(self.o.port);
            return Some(Response::json(200, &self.server_json(port)));
        }
        if path == "/admin/api/session/settings" && (m == "GET" || m == "POST") {
            let body = if m == "POST" { req.body_obj() } else { Value::Null };
            let sid = if m == "POST" { json::js_string_or_empty(body.get("sessionId")) } else { req.q("sessionId").unwrap_or("").to_string() };
            if !a.full {
                return Some(denied());
            }
            if self.sess(&sid).is_none() {
                return Some(jerr(200, "unknown-session"));
            }
            if m == "GET" {
                return send(200, Obj::new().with("sessionId", sid.as_str()).with("settings", self.settings_json(&sid)));
            }
            return match self.admin_settings(&sid, body.get("settings")) {
                Ok(changed) => send(
                    200,
                    Obj::new().with("ok", true).with("sessionId", sid.as_str()).with("changed", Value::Arr(changed.into_iter().map(Value::from).collect())).with("settings", self.settings_json(&sid)),
                ),
                Err((e, msg)) => failed(e, &msg),
            };
        }
        // The way back from a claim (docs/PROJECTS.md section 10): a server frozen as `moved` by a
        // handoff or a better claim takes the project back, claiming one epoch past the claim that
        // froze it (a running server: one epoch past its own). Members still holding that claim are
        // then accepted; work written meanwhile on the other server comes back as recovered
        // branches (section 8).
        if path == "/admin/api/trash" && m == "GET" {
            if !a.full {
                return Some(denied());
            }
            return Some(Response::json(200, &self.trash_json()));
        }
        if path == "/admin/api/trash/restore" && m == "POST" {
            let body = req.body_obj();
            if !a.full {
                return Some(denied());
            }
            return match self.trash_restore(&json::js_string_or_empty(body.get("name"))) {
                Ok(v) => Some(Response::json(200, &v)),
                Err((e, msg)) => failed(e, &msg),
            };
        }
        if m == "POST" && path == "/admin/api/project/reclaim" {
            let body = req.body_obj();
            if !a.full {
                return Some(denied());
            }
            let sid = json::js_string_or_empty(body.get("sessionId"));
            if self.sess(&sid).is_none() {
                return Some(jerr(200, "unknown-session"));
            }
            let me = self.sess(&sid).unwrap().host_id.clone().unwrap_or_default();
            let Some(p) = self.proj_mut(&sid) else { return Some(jerr(200, "not-a-project")) };
            // A frozen server is unfrozen; a running one lifts its claim past a split it cannot
            // settle (two takeovers, one on a copy older than the last roster, which refuses the
            // other's rightful claim): every server whose list names this host then follows.
            p.epoch += 1;
            p.claimant = if me.is_empty() { p.owner.clone() } else { me };
            p.claim_rank = 0;
            p.moved = None;
            p.moving = None;
            let (epoch, claimant) = (p.epoch, p.claimant.clone());
            self.project_save_meta(&sid);
            self.log_event("project-reclaimed", &format!("epoch {} claimant {}", epoch, claimant), &sid, "");
            return send(200, Obj::new().with("ok", true).with("sessionId", sid.as_str()).with("epoch", epoch).with("claimant", claimant.as_str()));
        }
        if m == "POST" && path == "/admin/api/role" {
            let body = req.body_obj();
            if !a.full {
                return Some(denied());
            }
            let sid = json::js_string_or_empty(body.get("sessionId"));
            if self.sess(&sid).is_none() {
                return Some(jerr(200, "unknown-session"));
            }
            let target = json::js_string_or_empty(body.get("clientId"));
            return match self.admin_role(&sid, &target, body.get("role")) {
                Ok(()) => send(200, Obj::new().with("ok", true).with("clientId", target.as_str()).with("role", body.get("role").clone())),
                Err((e, msg)) => failed(e, &msg),
            };
        }
        if m == "GET" && (path == "/admin/api/mfiles" || path == "/admin/api/mfile") {
            let id = req.q("sessionId").unwrap_or("").to_string();
            if !self.can_read(a, req, &id) {
                return Some(denied());
            }
            if self.sess(&id).is_none() {
                return Some(jerr(200, "unknown-session"));
            }
            let branch = req.q("branch").filter(|b| !b.is_empty()).unwrap_or(MAIN).to_string();
            if !self.sess(&id).unwrap().branches.contains(&branch) {
                return Some(jerr(200, "unknown-branch"));
            }
            // A join-code reader of a code-off session sees the list, never a code file's bytes.
            if path == "/admin/api/mfile" && !a.sees_code && self.code_off(&id) && crate::mfiles::validate_path(req.q("path").unwrap_or("")).map(|x| x.code).unwrap_or(false) {
                return Some(jerr(403, "code-withheld"));
            }
            return Some(if path == "/admin/api/mfiles" { self.mfiles_list(&id, &branch) } else { self.mfile_get(&id, &branch, req.q("path").unwrap_or("")) });
        }
        if path == "/admin/api/metrics" || path == "/admin/api/metrics/capture" {
            // Admin token only: a join code never opens the server's figures.
            if !a.full {
                return Some(denied());
            }
            if m == "GET" && path == "/admin/api/metrics" {
                return Some(Response::json(200, &self.metrics_json()).with("Cache-Control", "no-store"));
            }
            if m == "POST" && path == "/admin/api/metrics/capture" {
                let b = req.body_obj();
                return Some(Response::json(200, &self.metrics_capture(b.get("seconds").as_f64(), b.get("stop").as_bool() == Some(true))));
            }
            return Some(jerr(405, "method-not-allowed"));
        }
        if m == "GET" && path == "/admin/api/commits" {
            // The commit log (the `commit.list.state` a member gets), for the `eem` command line.
            if !a.full {
                return Some(denied());
            }
            let sid = req.q("sessionId").unwrap_or("").to_string();
            self.ensure_loaded(&Value::Obj(Obj::new().with("sessionId", sid.as_str())));
            if self.sess(&sid).is_none() {
                return Some(jerr(404, "unknown-session"));
            }
            return Some(self.local_commits(&sid, req));
        }
        if m == "GET" && path == "/admin/api/overview" {
            if !a.full {
                return Some(denied());
            }
            let ids = self.sessions.sessions.key_list();
            // A join code reads a session's contents (export, files): below the admin role, the list
            // comes without them, as the contents do.
            let list: Vec<Value> = ids
                .iter()
                .map(|id| {
                    let mut v = self.session_json(id);
                    if !a.admin {
                        if let Some(o) = v.as_obj_mut() {
                            o.set("code", "".into());
                        }
                    }
                    v
                })
                .collect();
            let lobbies: Vec<Value> = ids.iter().map(|id| self.lobby_json(id)).collect();
            let mut details = Obj::new();
            for id in &ids {
                details.set(id, self.session_detail(id, who));
            }
            return send(
                200,
                Obj::new()
                    .with("eem", EEM_VERSION)
                    .with("protocol", PROTOCOL_VERSION)
                    .with("uptime", (now_ms() - self.started_at) / 1000.0)
                    .with("sessions", Value::Arr(list))
                    .with("lobbies", Value::Arr(lobbies))
                    .with("details", Value::Obj(details))
                    .with("disk", self.disk_json()),
            );
        }
        if m == "GET" && path == "/admin/api/git" {
            let id = req.q("sessionId").unwrap_or("").to_string();
            if !self.can_read(a, req, &id) {
                return Some(denied());
            }
            if self.sess(&id).is_none() {
                return Some(jerr(200, "unknown-session"));
            }
            let mut v = self.git_view(&id);
            let last = self.last_op_at(&id);
            let s = self.sess(&id).unwrap();
            // A side map, not fields on players: tests/console_page.test.ts pins those rows to Node's keys.
            let mut active = Obj::new();
            for (cid, c) in s.clients.iter() {
                let at = last.get(cid).map(|t| Value::Num(*t)).unwrap_or(Value::Null);
                let seen = if c.last_seen > 0.0 { Value::Num(c.last_seen) } else { Value::Null };
                active.set(cid, Value::Obj(Obj::new().with("lastAt", at).with("lastSeen", seen)));
            }
            if let Some(o) = v.as_obj_mut() {
                o.set("lastActive", Value::Obj(active));
                // Moved beside the rows, as above: branch name -> {ahead, behind, lastAt, forkedFrom},
                // version id -> branch.
                let mut stats = Obj::new();
                if let Some(Value::Arr(rows)) = o.get_mut("branches") {
                    for row in rows.iter_mut() {
                        let Some(r) = row.as_obj_mut() else { continue };
                        let mut st = Obj::new();
                        for k in ["ahead", "behind", "lastAt", "forkedFrom", "headCommit", "commitsAhead", "commitsBehind"] {
                            if let Some(x) = r.remove(k) {
                                st.set(k, x);
                            }
                        }
                        let name = r.get("name").and_then(|n| n.as_str()).unwrap_or("").to_string();
                        stats.set(&name, Value::Obj(st));
                    }
                }
                o.set("branchStats", Value::Obj(stats));
                let mut vb = Obj::new();
                for sn in &s.snapshots {
                    if let Some(id) = sn.get("id").as_str() {
                        vb.set(id, Value::from(sn.get("branch").as_str().filter(|b| !b.is_empty()).unwrap_or(MAIN)));
                    }
                }
                o.set("versionBranch", Value::Obj(vb));
            }
            return Some(Response::json(200, &v));
        }
        if m == "GET" && (path == "/admin/api/activity" || path == "/admin/api/presence") {
            let id = req.q("sessionId").unwrap_or("").to_string();
            if !self.can_read(a, req, &id) {
                return Some(denied());
            }
            if self.sess(&id).is_none() {
                return Some(jerr(200, "unknown-session"));
            }
            let mut limit = parse_int(req.q("limit").unwrap_or("80"));
            if limit == 0.0 {
                limit = 80.0;
            }
            let limit = limit.clamp(1.0, 500.0);
            if path == "/admin/api/presence" {
                let s = self.sess(&id).unwrap();
                return send(200, Obj::new().with("sessionId", id.as_str()).with("revision", s.revision).with("presence", Value::Arr(crate::presence::presence_list(s))));
            }
            let mut v = self.activity_view(&id, limit);
            // Each group names the branch of its newest entry.
            let by_rev: std::collections::HashMap<i64, String> = v
                .get("entries")
                .as_arr()
                .map(|a| a.iter().filter_map(|e| Some((e.get("revision").as_int()?, e.get("branch").as_str().unwrap_or(MAIN).to_string()))).collect())
                .unwrap_or_default();
            if let Some(Value::Arr(groups)) = v.as_obj_mut().and_then(|o| o.get_mut("groups")) {
                for g in groups.iter_mut() {
                    let b = g.get("lastRevision").as_int().and_then(|r| by_rev.get(&r).cloned()).unwrap_or_else(|| MAIN.to_string());
                    if let Some(o) = g.as_obj_mut() {
                        o.set("branch", b.into());
                    }
                }
            }
            return Some(Response::json(200, &v));
        }
        if m == "GET" && path == "/admin/api/export" {
            let id = req.q("sessionId").unwrap_or("").to_string();
            if !self.can_read(a, req, &id) {
                return Some(denied());
            }
            if self.sess(&id).is_none() {
                return Some(jerr(200, "unknown-session"));
            }
            // The admin token reads stored data as it is; a join-code reader is refused (export_withheld).
            if self.export_withheld(&id, a.sees_code) {
                return Some(Response::json(200, &Value::Obj(Obj::new().with("ok", false).with("error", "code-withheld").with("message", "this session does not share code (allowInit off) and its data holds code"))));
            }
            let s = self.sess(&id).unwrap();
            let fmt = req.q("format").filter(|f| !f.is_empty()).unwrap_or("json");
            let br = req.q("branch").filter(|b| !b.is_empty());
            return Some(match crate::export::export_session(s, fmt, br) {
                Err(e) => Response::json(200, &Value::Obj(Obj::new().with("ok", false).with("error", e.error).with("message", e.message))),
                Ok(o) => {
                    let mut r = Response::new(200);
                    r.set("Content-Type", &o.content_type);
                    r.set("Cache-Control", "no-store");
                    r.set("X-Content-Type-Options", "nosniff");
                    r.set("Content-Disposition", &format!("attachment; filename=\"{}\"", o.filename));
                    r.body = o.body.into_bytes();
                    r
                }
            });
        }
        if m == "POST" && (path == "/admin/api/import" || path == "/admin/api/import/inspect") {
            if !a.full {
                return Some(denied());
            }
            if req.too_large {
                return send(413, Obj::new().with("ok", false).with("error", "too-large").with("message", "the archive is larger than the server accepts"));
            }
            // Parsed once, where the body was read, outside the lock (archive::parse_import).
            let doc = crate::imports::import_body(req);
            if matches!(*doc, Value::Null) {
                return send(400, Obj::new().with("ok", false).with("error", "bad-json").with("message", "the file is not JSON (or holds more values than an archive can)"));
            }
            // The file itself, or `{archive, sessionId?, title?, replace?}` around it.
            let (raw, w) = crate::imports::unwrap_doc(&doc);
            let (ws, wt, replace, wv) = (w.get("sessionId").clone(), w.get("title").clone(), w.get("replace").as_bool() == Some(true), w.get("visibility").clone());
            let replace = replace || matches!(req.q("replace"), Some("1") | Some("true"));
            let change_world = crate::imports::change_world(req, w);
            let status = |r: &Value| -> u16 {
                if r.get("ok").truthy() {
                    return 200;
                }
                match r.get("error").as_str() {
                    Some("session-exists") => 409,
                    Some("server-full") => 503,
                    Some("storage-full") => 507,
                    Some("unknown-session") => 404,
                    Some("world-mismatch") | Some("code-disabled") | Some("moved") | Some("moving") | Some("no-trash") => 409,
                    Some("trash-failed") => 500,
                    _ => 400,
                }
            };
            if path == "/admin/api/import/inspect" {
                // Read without importing: what the file holds, for "import this?".
                let r = match crate::imports::import_checked(req, raw) {
                    Ok(p) => archive::inspect(&p, req.body.len()),
                    Err(e) => Value::Obj(Obj::new().with("ok", false).with("error", e.error).with("message", e.message)),
                };
                return Some(Response::json(status(&r), &r));
            }
            let target = ws.as_str().unwrap_or("").to_string();
            let exists = !target.is_empty() && protocol::session_id_ok(&target) && (self.sess(&target).is_some() || self.load_session(&target));
            let r = if exists && replace {
                match crate::imports::import_checked(req, raw) {
                    Ok(p) => self.replace_session(&target, p, &wt, "", change_world),
                    Err(e) => Value::Obj(Obj::new().with("ok", false).with("error", e.error).with("message", e.message)),
                }
            } else if exists {
                // Never over a session by accident: replacing takes `replace: true`.
                Value::Obj(Obj::new().with("ok", false).with("error", "session-exists").with("message", "a session with that id already exists (send replace: true to replace its content)"))
            } else {
                let checked = crate::imports::import_checked(req, raw);
                self.import_validated(checked, &ws, &wt, &wv, None)
            };
            return Some(Response::json(status(&r), &r));
        }
        if m == "GET" && path == "/admin/api/clients" {
            if !a.full {
                return Some(denied());
            }
            let mut ids: Vec<u64> = self.peers.keys().copied().collect();
            ids.sort_unstable();
            let mut out = Vec::new();
            for id in ids {
                let p = &self.peers[&id];
                if !p.is_ws {
                    continue;
                }
                let Some(cid) = p.client_id.clone().or_else(|| p.listen_id.clone()) else { continue };
                let sid = p.session_id.clone().unwrap_or_default();
                out.push(Value::Obj(Obj::new().with("clientId", cid).with("sessionId", sid.as_str()).with("listening", sid.is_empty()).with("connected", true)));
            }
            return send(200, Obj::new().with("clients", Value::Arr(out)));
        }
        if m == "GET" && path == "/admin/api/unsynced" {
            if !a.full {
                return Some(denied());
            }
            let sid = req.q("sessionId").unwrap_or("").to_string();
            if self.sess(&sid).is_none() {
                return failed("unknown-session", "unknown session");
            }
            return send(200, Obj::new().with("sessionId", sid.as_str()).with("members", self.unsynced_map(&sid)));
        }
        if m == "GET" && path == "/admin/api/session" {
            let given = code_of(req).to_uppercase();
            let sid = if given.is_empty() { None } else { self.sessions.id_by_code(&given) };
            if sid.is_none() || !self.member_ok(req, sid.as_deref()) {
                return Some(denied());
            }
            let s = self.sess(sid.as_deref().unwrap()).unwrap();
            return send(200, Obj::new().with("session", Obj::new().with("sessionId", s.session_id.as_str()).with("revision", s.revision).with("players", s.clients.len())));
        }
        if m == "GET" && path == "/admin/api/log" {
            if !a.full {
                return Some(denied());
            }
            let since = parse_int(req.q("since").unwrap_or("0"));
            let list: Vec<Value> = self
                .event_log
                .iter()
                .filter(|e| e.seq as f64 > since)
                .map(|e| {
                    Value::Obj(
                        Obj::new()
                            .with("seq", e.seq)
                            .with("t", e.t)
                            .with("kind", e.kind.as_str())
                            .with("msg", e.msg.as_str())
                            .with("sessionId", e.session_id.as_str())
                            .with("clientId", e.client_id.as_str()),
                    )
                })
                .collect();
            let n = list.len();
            let list: Vec<Value> = list.into_iter().skip(n.saturating_sub(300)).collect();
            // seq -> level beside the rows: tests/console_page.test.ts pins the rows to Node's keys.
            let mut levels = Obj::new();
            for e in self.event_log.iter().filter(|e| e.seq as f64 > since).skip(n.saturating_sub(300)) {
                levels.set(&e.seq.to_string(), e.level.into());
            }
            return send(200, Obj::new().with("log", Value::Arr(list)).with("levels", Value::Obj(levels)));
        }
        if m == "POST" && matches!(path, "/admin/api/branch" | "/admin/api/snapshot/diff" | "/admin/api/snapshot/restore" | "/admin/api/snapshot") {
            return self.admin_action(req, path, a);
        }
        if m == "POST" && matches!(path, "/admin/api/close" | "/admin/api/kick") {
            let body = req.body_obj();
            if !a.full {
                return Some(denied());
            }
            let sid = json::js_string_or_empty(body.get("sessionId"));
            if self.sess(&sid).is_none() {
                return Some(jerr(200, "unknown-session"));
            }
            if path == "/admin/api/close" {
                self.drop_session(&sid, "closed by admin");
                return send(200, Obj::new().with("ok", true));
            }
            let target = json::js_string_or_empty(body.get("clientId"));
            if !self.sess(&sid).unwrap().clients.contains(&target) {
                return Some(jerr(200, "unknown-client"));
            }
            // The same kick as the host's: the code changes and the kicked one is kept out. Who may
            // remove whom was settled in console_access (kick_refused).
            let by = self.console_by(who);
            self.kick_member(&sid, &target, &by, "kicked by admin");
            return send(200, Obj::new().with("ok", true));
        }
        if m == "POST" && path == "/admin/api/unban" {
            let body = req.body_obj();
            if !a.full {
                return Some(denied());
            }
            let sid = json::js_string_or_empty(body.get("sessionId"));
            if self.sess(&sid).is_none() {
                return Some(jerr(200, "unknown-session"));
            }
            let target = json::js_string_or_empty(body.get("clientId"));
            let by = self.console_by(who);
            let lifted = self.lift_ban(&sid, &target, &by);
            if lifted.is_empty() {
                return Some(jerr(200, "unknown-ban"));
            }
            // The code they join with now (the kick retired the one they have), for whoever may
            // read a join code: a moderator may not.
            let code = self.sess(&sid).and_then(|s| s.code.clone()).filter(|_| who.role() != Some(crate::accounts::Role::Moderator));
            return send(200, Obj::new().with("ok", true).with("lifted", Value::Arr(lifted.iter().map(|b| Value::from(b.client_id.as_str())).collect())).with_opt("code", code.map(Value::from)));
        }
        None
    }

    fn mfiles_list(&mut self, sid: &str, branch: &str) -> Response {
        let mut files = Vec::new();
        let mut total = 0.0;
        if self.mf_loaded(sid) {
            let ms = self.mf_of(sid);
            for f in crate::mfiles::manifest_files(ms, branch) {
                if f.get("deleted").truthy() {
                    continue;
                }
                total += f.get("size").as_f64().unwrap_or(0.0);
                files.push(f);
            }
        }
        Response::json(200, &Value::Obj(Obj::new().with("sessionId", sid).with("branch", branch).with("files", Value::Arr(files)).with("totalBytes", total)))
    }

    /// One file as an attachment. The path only selects a manifest entry; the bytes come from
    /// the blob store by that entry's hash, so nothing from the request reaches a file path.
    fn mfile_get(&mut self, sid: &str, branch: &str, want: &str) -> Response {
        if want.is_empty() || !self.mf_loaded(sid) {
            return jerr(404, "unknown-file");
        }
        let blobs = self.mf_blobs(sid);
        let ms = self.mf_of(sid);
        let t = crate::mfiles::table_of(ms, branch);
        let Some(e) = t.files.values().find(|e| !e.deleted && e.path == want) else { return jerr(404, "unknown-file") };
        let (path, sha) = (e.path.clone(), e.sha256.clone());
        let Some(bytes) = blobs.get(&sha) else { return jerr(404, "missing-blob") };
        let mut r = Response::new(200);
        r.set("Content-Type", "application/octet-stream");
        r.set("Content-Disposition", &format!("attachment; filename=\"{}\"", attachment_name(&path)));
        r.set("X-Content-Type-Options", "nosniff");
        r.body = bytes;
        r
    }

    fn admin_action(&mut self, req: &Request, path: &str, a: &crate::consoleh::Access) -> Option<Response> {
        let body = req.body_obj();
        let sid = json::js_string_or_empty(body.get("sessionId"));
        let exists = self.sess(&sid).is_some();
        let presented = match body.get("resumeToken").as_str() {
            Some(t) => Some(t.to_string()),
            None => req.h("x-eem-token").map(String::from),
        };
        let mut actor = None;
        let mut is_admin = false;
        if exists && presented.as_deref().map(|t| !t.is_empty()).unwrap_or(false) {
            actor = self.member_actor(&sid, body.get("clientId"), presented.as_deref());
        }
        if actor.is_none() && a.full {
            if !exists {
                return failed("unknown-session", "unknown session");
            }
            is_admin = true;
        } else if actor.is_none() {
            return Some(denied());
        }
        if !exists {
            return Some(denied());
        }
        let label_in = body.get("label").as_str().filter(|l| !l.is_empty()).map(|l| js_slice_to(l, 80).to_string());
        // The admin's own version is written here, not through a socket kind: the data cap and the
        // session's budget are checked as handlers.rs checks STORAGE_WRITES. (The other paths
        // below go through run_as, and so through that check.)
        if path == "/admin/api/snapshot" && is_admin {
            if let Some(detail) = self.write_room(&sid, "admin") {
                return failed("storage-full", &detail);
            }
            let snap = self.take_snapshot(&sid, &label_in.unwrap_or_else(|| "admin".into()), None);
            return send(200, Obj::new().with("ok", true).with("revision", snap.get("revision").clone()).with("digest", snap.get("digest").clone()));
        }
        if is_admin {
            actor = self.admin_actor(&sid, body.get("clientId"));
        }
        let Some(actor) = actor else { return failed("no-actor", "the session has no host to act as") };
        let s = |k: &str, max: usize| -> String { body.get(k).as_str().map(|v| js_slice_to(v, max).to_string()).unwrap_or_default() };
        let frame;
        let ok_kinds: Vec<&str>;
        if path == "/admin/api/branch" {
            let action = s("action", 16);
            match action.as_str() {
                "create" => {
                    let mut f = Obj::new().with("kind", "branch.create").with("name", s("name", 64)).with("label", s("label", 80));
                    if !s("from", 64).is_empty() {
                        f.set("from", s("from", 64).into());
                    }
                    frame = f;
                    ok_kinds = vec!["branch.state"];
                }
                "switch" => {
                    frame = Obj::new().with("kind", "branch.switch").with("name", s("name", 64));
                    ok_kinds = vec!["branch.state"];
                }
                "delete" => {
                    frame = Obj::new().with("kind", "branch.delete").with("name", s("name", 64));
                    ok_kinds = vec!["branch.deleted"];
                }
                "merge" => {
                    let from = if s("from", 64).is_empty() { s("name", 64) } else { s("from", 64) };
                    let into = if s("into", 64).is_empty() { MAIN.to_string() } else { s("into", 64) };
                    let strategy = if s("strategy", 8).is_empty() { "fail".to_string() } else { s("strategy", 8) };
                    if !matches!(strategy.as_str(), "fail" | "ours" | "theirs") {
                        return failed("bad-strategy", "fail, ours or theirs");
                    }
                    let mut f = Obj::new().with("kind", "branch.merge").with("from", from).with("into", into).with("strategy", strategy);
                    if body.get("resolve").truthy() && (body.get("resolve").is_obj() || body.get("resolve").is_arr()) {
                        f.set("resolve", body.get("resolve").clone());
                    }
                    if body.get("expect").is_obj() {
                        f.set("expect", body.get("expect").clone());
                    }
                    if body.get("dryRun").as_bool() == Some(true) {
                        f.set("dryRun", true.into());
                        frame = f;
                        ok_kinds = vec!["branch.mergePreview"];
                    } else {
                        frame = f;
                        ok_kinds = vec!["branch.merged", "branch.mergeFailed"];
                    }
                }
                _ => return failed("unknown-action", "create, switch, delete or merge"),
            }
        } else if path == "/admin/api/snapshot" {
            let l = s("label", 80);
            frame = Obj::new().with("kind", "snapshot.create").with("label", if l.is_empty() { "manual".to_string() } else { l });
            ok_kinds = vec!["snapshot.saved"];
        } else {
            let diff = path == "/admin/api/snapshot/diff";
            let mut f = Obj::new().with("kind", if diff { "snapshot.diff" } else { "snapshot.restore" });
            if !s("id", 64).is_empty() {
                f.set("id", s("id", 64).into());
            } else {
                let rv = if body.get("revision").is_int() { body.get("revision").as_int() } else if body.get("rev").is_int() { body.get("rev").as_int() } else { None };
                match rv {
                    Some(r) if r >= 0 => f.set("revision", r.into()),
                    _ => return failed("bad-revision", "a snapshot id or revision is required"),
                }
            }
            if diff {
                match body.get("against") {
                    Value::Str(a) => f.set("against", js_slice_to(a, 64).into()),
                    Value::Obj(o) => {
                        if let Some(b) = o.get("branch").and_then(|b| b.as_str()) {
                            f.set("against", Value::Obj(Obj::new().with("branch", js_slice_to(b, 64))));
                        }
                    }
                    _ => {}
                }
            }
            if !diff && body.get("confirm").as_bool() == Some(true) {
                f.set("confirm", true.into());
            }
            frame = f;
            ok_kinds = vec![if diff { "snapshot.diffState" } else { "snapshot.restored" }];
        }
        let kind = json::js_string(frame.get("kind").unwrap_or(&Value::Null));
        let frames = self.run_as(&sid, &actor, frame, is_admin && path == "/admin/api/branch", is_admin);
        if let Some(e) = frames.iter().find(|f| f.get("kind").as_str() == Some("error")) {
            let code = if e.get("code").truthy() { json::js_string(e.get("code")) } else { "refused".into() };
            let msg = if e.get("detail").truthy() { json::js_string(e.get("detail")) } else { code.clone() };
            if code == "restore-shrinks" {
                let mut data = Obj::new();
                for k in ["current", "target", "snapshotId", "revision"] {
                    data.set(k, e.get(k).clone());
                }
                return send(200, Obj::new().with("ok", false).with("error", code.as_str()).with("message", msg).with("data", data));
            }
            return failed(&code, &msg);
        }
        let Some(got) = frames.iter().find(|f| f.get("kind").as_str().map(|k| ok_kinds.contains(&k)).unwrap_or(false)) else {
            return failed("no-result", &format!("the server did not answer the {} request", kind));
        };
        let mut data = got.as_obj().cloned().unwrap_or_default();
        data.remove("v");
        data.remove("kind");
        match got.get("kind").as_str() {
            Some("branch.mergeFailed") => {
                let msg = if got.get("summary").truthy() { json::js_string(got.get("summary")) } else { "conflicts".into() };
                send(200, Obj::new().with("ok", false).with("error", "merge-conflict").with("message", msg).with("data", data))
            }
            Some("snapshot.saved") => send(200, Obj::new().with("ok", true).with("revision", got.get("revision").clone()).with("digest", got.get("digest").clone()).with("data", data)),
            _ => send(200, Obj::new().with("ok", true).with("data", data)),
        }
    }
}
