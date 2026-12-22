//! The console's access rules and its 0.7.0 routes: who a request is (accounts.rs), what each
//! admin route needs (ROUTES, checked before any route runs), host passes over the socket, the
//! known-people record, live server settings and their reset, and a new admin key.

use crate::accounts::{self, Account, Pass, Person, Role, Who};
use crate::handlers2::{KickBy, KickRank};
use crate::http::{jerr, Request, Response};
use crate::json::{self, Obj, Value};
use crate::limits::{now_ms, really_local, safe_equal};
use crate::server::{obj, Core};

const PASS_POST_WINDOW_MS: f64 = 10_000.0;
const PASS_POSTS_PER_WINDOW: u32 = 30;
/// Join statuses kept (status_pruned past this).
const STATUS_KEPT: usize = 20_000;

/// What a console route needs.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Need {
    /// The admin key.
    Owner,
    /// The admin key or an `admin` account.
    Admin,
    /// Any account (or the key).
    Moderator,
    /// An account, or a host pass for the session the request names. Moderators and passes are
    /// held to what the game lets a host or an admin do (moderate_limits, pass_limits).
    Scoped,
    /// Any account, or a join code for that session (the handler checks the code). A pass: no.
    Read,
    /// An admin, or a join code (the handler checks it and withholds code). A session's contents:
    /// a moderator or a pass never reads them.
    DataRead,
    /// An admin; anyone else only with a member's resume token, which the handler checks.
    Member,
    /// Anyone signed in with something: key, account or pass.
    Any,
    /// No credential needed: the route checks what it is given (a join code, an invite).
    Public,
}

/// Every console API route and what it needs. A route the table does not list is answered 404
/// before any handler runs, so a new route cannot be reached until it is given a row here, and
/// tests/console_access.rs walks this table for every kind of caller against a matrix of its own.
pub const ROUTES: &[(&str, &str, Need)] = &[
    ("GET", "/admin/api/capabilities", Need::Any),
    ("GET", "/admin/api/me", Need::Any),
    ("POST", "/admin/api/me", Need::Any),
    ("GET", "/admin/api/routes", Need::Owner),
    ("GET", "/admin/api/server", Need::Moderator),
    ("GET", "/admin/api/server/settings", Need::Moderator),
    ("POST", "/admin/api/server/settings", Need::Admin),
    ("GET", "/admin/api/server/allow", Need::Moderator),
    ("POST", "/admin/api/server/allow", Need::Admin),
    ("POST", "/admin/api/server/reset", Need::Owner),
    ("POST", "/admin/api/admin-key", Need::Owner),
    ("POST", "/admin/api/address", Need::Owner),
    ("GET", "/admin/api/accounts", Need::Owner),
    ("POST", "/admin/api/accounts", Need::Owner),
    ("POST", "/admin/api/accounts/redeem", Need::Public),
    ("GET", "/admin/api/audit", Need::Admin),
    ("GET", "/admin/api/people", Need::Scoped),
    ("POST", "/admin/api/people", Need::Scoped),
    ("GET", "/admin/api/session/settings", Need::Scoped),
    ("POST", "/admin/api/session/settings", Need::Scoped),
    ("GET", "/admin/api/session/allow", Need::Scoped),
    ("POST", "/admin/api/session/allow", Need::Scoped),
    ("GET", "/admin/api/trash", Need::Admin),
    ("POST", "/admin/api/trash/restore", Need::Admin),
    ("POST", "/admin/api/project/reclaim", Need::Admin),
    ("POST", "/admin/api/role", Need::Scoped),
    ("GET", "/admin/api/mfiles", Need::Read),
    ("GET", "/admin/api/mfile", Need::DataRead),
    ("GET", "/admin/api/metrics", Need::Admin),
    ("POST", "/admin/api/metrics/capture", Need::Admin),
    ("GET", "/admin/api/commits", Need::Moderator),
    ("GET", "/admin/api/overview", Need::Moderator),
    ("GET", "/admin/api/git", Need::Read),
    ("GET", "/admin/api/activity", Need::Read),
    ("GET", "/admin/api/presence", Need::Read),
    ("GET", "/admin/api/export", Need::DataRead),
    ("POST", "/admin/api/import", Need::Admin),
    ("POST", "/admin/api/import/inspect", Need::Admin),
    ("GET", "/admin/api/clients", Need::Moderator),
    ("GET", "/admin/api/unsynced", Need::Moderator),
    ("GET", "/admin/api/session", Need::Public),
    ("GET", "/admin/api/log", Need::Admin),
    ("POST", "/admin/api/branch", Need::Member),
    ("POST", "/admin/api/snapshot", Need::Member),
    ("POST", "/admin/api/snapshot/diff", Need::Member),
    ("POST", "/admin/api/snapshot/restore", Need::Member),
    ("POST", "/admin/api/close", Need::Admin),
    ("POST", "/admin/api/kick", Need::Scoped),
    ("POST", "/admin/api/unban", Need::Scoped),
    ("GET", "/admin/api/bans", Need::Moderator),
];

/// What console_access decided, handed to the handlers as a value (never a flag on Core, which a
/// panic in a handler could leave set for the next request).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Access {
    /// The handler runs with the admin's rights. False: with none (a join code, a resume token or
    /// an invite is the handler's to check).
    pub full: bool,
    /// Reads stored code a code-off session withholds: the owner, an admin account, or the host
    /// of that session. Decided by who asks, never by `full`.
    pub sees_code: bool,
    /// The owner or an admin account: sees join codes in the session list.
    pub admin: bool,
}

/// The routes console_routes answers (the others are admin.rs's).
const CONSOLE_ROUTES: [&str; 13] = [
    "/admin/api/bans", "/admin/api/address",
    "/admin/api/server/allow", "/admin/api/session/allow", "/admin/api/me", "/admin/api/routes", "/admin/api/server/settings", "/admin/api/server/reset", "/admin/api/admin-key", "/admin/api/accounts",
    "/admin/api/accounts/redeem", "/admin/api/audit", "/admin/api/people",
];

pub fn route_need(method: &str, path: &str) -> Option<Need> {
    let m = if method == "HEAD" { "GET" } else { method };
    ROUTES.iter().find(|(rm, rp, _)| *rm == m && *rp == path).map(|r| r.2)
}

/// A route known under another method: 405, not 404.
fn known_path(path: &str) -> bool {
    ROUTES.iter().any(|r| r.1 == path)
}

fn send(code: u16, v: Obj) -> Response {
    Response::json(code, &Value::Obj(v))
}
fn failed(error: &str, message: &str) -> Response {
    send(200, Obj::new().with("ok", false).with("error", error).with("message", message))
}
/// Allowed in, refused by the session's own rules (the socket's `lobby-denied`).
fn lobby_denied(message: &str) -> Response {
    send(403, Obj::new().with("ok", false).with("error", "lobby-denied").with("message", message))
}
fn not_allowed(message: &str) -> Response {
    send(403, Obj::new().with("ok", false).with("error", "not-allowed").with("message", message))
}

/// The holder of `p` is still what they were when they asked for it (see accounts::Pass).
/// The holder must also still be there: connected, or gone less than PASS_OFFLINE_MS (a game
/// restart, a dropped link). 494 sessions each holding a pass with every socket closed once filled
/// the server's 500 and a real host was refused one.
fn pass_holds(s: &crate::session::Session, p: &Pass) -> bool {
    s.created_at == p.born
        && s.clients.get(&p.cid).map(|c| c.role == p.role && c.token_hash == p.slot && (c.connected || now_ms() - c.last_seen < PASS_OFFLINE_MS)).unwrap_or(false)
        && crate::lobby::is_privileged(s, Some(&p.cid))
}

/// How long a pass outlives its holder's last socket.
pub const PASS_OFFLINE_MS: f64 = 5.0 * 60_000.0;

/// True when every `sessionId` the request carries (query and JSON body) is `sid`, and it carries one.
/// Both are checked: a handler may read either, so `?sessionId=mine` with another session in the body
/// must not pass for "mine".
fn names_only(req: &Request, sid: &str) -> bool {
    let q = req.q("sessionId").filter(|s| !s.is_empty()).map(|s| s.to_string());
    let body = req.body_obj();
    let b = body.get("sessionId");
    let b = if matches!(b, Value::Null) { None } else { Some(json::js_string_or_empty(b)) };
    (q.is_some() || b.is_some()) && q.map_or(true, |x| x == sid) && b.map_or(true, |x| x == sid)
}

impl Core {
    /// Who the credential in `x-eem-admin` is. The admin key first (constant time), then an
    /// account token, then a host pass that is still good. With no admin key configured, a request
    /// that is really local is the owner, as before.
    pub fn who(&mut self, req: &Request) -> Who {
        let cred = req.h("x-eem-admin").unwrap_or("").to_string();
        if self.o.admin_token.is_empty() {
            if really_local(&req.remote, req) {
                return Who::Owner;
            }
        } else if !cred.is_empty() && safe_equal(&cred, &self.o.admin_token) {
            return Who::Owner;
        }
        if cred.is_empty() {
            return Who::None;
        }
        if let Some(a) = self.acct.account_by_token(&cred) {
            a.last_used = now_ms();
            return Who::Account { id: a.id.clone(), name: a.name.clone(), role: a.role };
        }
        if cred.starts_with(accounts::PASS_PREFIX) {
            let h = accounts::hash_of(&cred);
            if let Some(i) = self.acct.passes.iter().position(|p| safe_equal(&p.hash, &h)) {
                let p = self.acct.passes[i].clone();
                if self.pass_good(&p) {
                    return Who::Pass { sid: p.sid, cid: p.cid, name: p.name, expires: p.expires };
                }
                self.acct.passes.remove(i);
            }
        }
        Who::None
    }

    /// May read an import's body: what ROUTES asks of /admin/api/import (the admin role), checked
    /// before the body is read, with the same credentials the route table takes.
    pub fn may_import(&mut self, req: &Request) -> bool {
        self.who(req).role().map(|r| r.rank() >= Role::Admin.rank()).unwrap_or(false)
    }

    /// A pass is good while it has time left and its holder is still, without a break, what they
    /// were when they asked: the same role, in the same slot, of the same session (not one made
    /// again under the same id after a close). The sweeps (passes_swept) drop a pass the moment
    /// that stops being true, so a demotion followed by a promotion does not bring it back.
    fn pass_good(&self, p: &Pass) -> bool {
        now_ms() < p.expires && self.sess(&p.sid).map(|s| pass_holds(s, p)).unwrap_or(false)
    }

    /// Passes whose holder is no longer what they were when they asked: gone. From broadcast_lobby
    /// (every role change, kick, leave and host handoff ends in one) and when a session closes or
    /// unloads (`closing`: all of its passes).
    pub fn passes_swept(&mut self, sid: &str, closing: bool) {
        if !self.acct.passes.iter().any(|p| p.sid == sid) {
            return;
        }
        let keep: Vec<bool> = self.acct.passes.iter().map(|p| p.sid != sid || (!closing && self.sess(sid).map(|s| pass_holds(s, p)).unwrap_or(false))).collect();
        let mut i = 0;
        self.acct.passes.retain(|_| {
            i += 1;
            keep[i - 1]
        });
    }

    /// Inside its own session a pass does what its holder could do from the game, no more: the
    /// handlers below it run with the admin's rights, so the socket's rules are applied here first.
    /// Settings: the name, visibility, password, required mods and permissions (allowInit, strictLocks,
    /// compatCode and the size stay with the game). Roles: check_role_change, as lobby.role. Kick:
    /// as lobby.kick (the host kicks anyone but itself, an admin only editors and viewers).
    fn pass_limits(&self, req: &Request, sid: &str, cid: &str) -> Result<(), Response> {
        let Some(s) = self.sess(sid) else { return Ok(()) };
        let body = req.body_obj();
        let target = json::js_string_or_empty(body.get("clientId"));
        match req.path.as_str() {
            "/admin/api/session/settings" => {
                if let Some(o) = body.get("settings").as_obj() {
                    if let Some(k) = o.keys().find(|k| !matches!(k.as_str(), "title" | "visibility" | "password" | "requiredMods" | "locked" | "allowList" | "permissions")) {
                        return Err(lobby_denied(&format!("a host pass changes the name, visibility, password, required mods, lock, allow-list and permissions; {} stays with the game", k)));
                    }
                }
            }
            "/admin/api/role" => {
                if let Some(d) = crate::lobby::check_role_change(s, Some(cid), &target, body.get("role")) {
                    return Err(lobby_denied(&format!("the session's own rules refuse this change ({})", d)));
                }
            }
            "/admin/api/kick" => {
                if s.clients.contains(&target) {
                    if let Some(why) = self.kick_refused(sid, &target, &KickRank::Member(cid.to_string())) {
                        return Err(lobby_denied(why));
                    }
                }
            }
            _ => {}
        }
        Ok(())
    }

    /// A moderator runs members and names on the whole server, as a session admin does in the game,
    /// and no more: the settings a pass may change (stricter only), roles up to editor (never over
    /// an admin or the host), kicks of anyone but the host and session admins, and only their own
    /// bans lifted. The rest is the admin role's.
    fn moderate_limits(&self, req: &Request, who: &Who) -> Result<(), Response> {
        let body = req.body_obj();
        let sid = json::js_string_or_empty(body.get("sessionId"));
        let target = json::js_string_or_empty(body.get("clientId"));
        let host = self.sess(&sid).and_then(|s| s.host_id.clone()).unwrap_or_default();
        match req.path.as_str() {
            "/admin/api/session/settings" => {
                if let Some(o) = body.get("settings").as_obj() {
                    if let Some(k) = o.keys().find(|k| !matches!(k.as_str(), "title" | "visibility" | "password" | "requiredMods" | "locked" | "allowList")) {
                        return Err(not_allowed(&format!("a moderator changes the name, visibility, password, required mods, lock and allow-list; {} needs the admin role", k)));
                    }
                    // The lock and the list: turned on, never off (off lets in whoever they kept out).
                    if let Some(k) = ["locked", "allowList"].into_iter().find(|k| o.get(k).map(|v| v.as_bool() != Some(true)).unwrap_or(false)) {
                        return Err(not_allowed(&format!("a moderator may turn {} on, never off", k)));
                    }
                    // Only ever stricter. A moderator who made a private session public and cleared
                    // its password then joined it by id as an editor, and the host's password was gone.
                    if o.get("visibility").map(|v| v.as_str() != Some("private")).unwrap_or(false) {
                        return Err(not_allowed("a moderator may make a session private, never public"));
                    }
                    if let Some(pw) = o.get("password") {
                        let has = self.sess(&sid).map(|s| s.settings.password.is_some()).unwrap_or(false);
                        if has || pw.as_str().map(|x| x.is_empty()).unwrap_or(true) {
                            return Err(not_allowed("a moderator may put a password on a session that has none; changing or clearing one is the host's or an admin's"));
                        }
                    }
                    // Required mods: added to, never taken from (dropping one lets in a game the
                    // host meant to keep out). Compared by name, as the join check reads them.
                    if let Some(new) = o.get("requiredMods") {
                        let name = |m: &Value| json::js_string_or_empty(m.get("name")).to_ascii_lowercase();
                        let new: Vec<String> = new.as_arr().map(|a| a.iter().map(name).collect()).unwrap_or_default();
                        let kept = self.sess(&sid).map(|s| s.settings.required_mods.iter().all(|m| new.contains(&name(m)))).unwrap_or(true);
                        if !kept {
                            return Err(not_allowed("a moderator may add required mods, never remove one"));
                        }
                    }
                }
            }
            "/admin/api/role" => {
                // Up to editor, and never over an admin's head: a session admin unlocks the
                // session and mints invites, so a moderator naming one would hand out what a
                // moderator may not do (open a door).
                let target_role = self.sess(&sid).and_then(|s| s.clients.get(&target)).map(|c| c.role.clone()).unwrap_or_default();
                if body.get("role").as_str().map(|r| r != "editor" && r != "viewer").unwrap_or(false) || (!host.is_empty() && target == host) || target_role == "admin" {
                    return Err(not_allowed("a moderator gives roles up to editor; session admins and who hosts are the host's or an admin's choice"));
                }
            }
            "/admin/api/kick" => {
                if let Some(why) = self.kick_refused(&sid, &target, &KickRank::Moderator) {
                    return Err(not_allowed(why));
                }
            }
            // Lifting a ban lets someone back in, as unlocking does: the host's or an admin's. Except
            // the moderator's own, or a wrong click could only be undone by somebody else.
            "/admin/api/unban" => {
                if let Some(why) = self.sess(&sid).and_then(|s| Core::unban_refused(&s.bans, &target, who.account_id())) {
                    return Err(not_allowed(&why));
                }
            }
            _ => {}
        }
        Ok(())
    }

    /// The access check every console API request goes through before its handler. Ok: what the
    /// handler may do (Access). Err: the answer, nothing ran.
    pub fn console_access(&mut self, req: &Request, who: &Who) -> Result<Access, Response> {
        // A session saved on disk but not loaded since the restart is still the session: every
        // check below (and the route after it) reads it, so it is loaded first, not answered
        // `unknown-session`. Only for a caller holding some credential: a stranger with a list of
        // ids does not get to page the whole data folder into memory.
        let named = req.q("sessionId").map(String::from).unwrap_or_else(|| json::js_string_or_empty(req.body_obj().get("sessionId")));
        if !matches!(who, Who::None) && crate::protocol::session_id_ok(&named) && self.sess(&named).is_none() {
            self.load_session(&named);
        }
        let path = req.path.as_str();
        let Some(need) = route_need(&req.method, path) else {
            return Err(if known_path(path) { jerr(405, "method-not-allowed") } else { jerr(404, "not-found") });
        };
        let rank = who.role().map(|r| r.rank()).unwrap_or(0);
        let scoped_ok = || match who {
            Who::Pass { sid, .. } => names_only(req, sid),
            _ => false,
        };
        let admin = rank >= Role::Admin.rank();
        // Code a code-off session withholds: the owner, an admin account, or that session's host.
        let sees_code = admin
            || match who {
                Who::Pass { sid, cid, .. } => self.sess(sid).and_then(|s| s.host_id.as_deref()) == Some(cid.as_str()),
                _ => false,
            };
        let granted = Access { full: true, sees_code, admin };
        let ok = match need {
            Need::Public => return Ok(Access::default()),
            Need::Owner => rank >= Role::Owner.rank(),
            Need::Admin => admin,
            Need::Moderator | Need::Read => rank >= Role::Moderator.rank(),
            Need::Scoped => rank >= Role::Moderator.rank() || scoped_ok(),
            Need::DataRead | Need::Member => admin,
            Need::Any => *who != Who::None,
        };
        if ok {
            if rank == Role::Moderator.rank() && req.method == "POST" {
                self.moderate_limits(req, who)?;
            }
            if let Who::Pass { sid, cid, .. } = who {
                if req.method == "POST" {
                    // 30 changes in 10 s is more than a person clicks; past that it is a script, and
                    // each change costs a write and an audit line.
                    let now = now_ms();
                    if self.acct.pass_posts.len() > 2000 {
                        self.acct.pass_posts.retain(|_, w| now - w.0 < PASS_POST_WINDOW_MS);
                    }
                    let w = self.acct.pass_posts.entry(format!("{}|{}", sid, cid)).or_insert((now, 0));
                    if now - w.0 >= PASS_POST_WINDOW_MS {
                        *w = (now, 0);
                    }
                    w.1 += 1;
                    if w.1 > PASS_POSTS_PER_WINDOW {
                        return Err(jerr(429, "rate-limited"));
                    }
                    self.pass_limits(req, sid, cid)?;
                }
            }
            return Ok(granted);
        }
        match who {
            // Nothing presented: the route's own check answers (a join code, a resume token, or 403).
            Who::None => Ok(Access::default()),
            Who::Pass { .. } => Err(not_allowed("a host pass opens its own session's members, settings and versions list, nothing else")),
            _ => Err(not_allowed(&format!("this needs the {} role", match need {
                Need::Owner => "owner",
                Need::Admin | Need::DataRead | Need::Member => "admin",
                _ => "moderator",
            }))),
        }
    }

    /// The 0.7.0 routes (accounts, passes, people, server settings, admin key). None: not one of them.
    pub fn console_routes(&mut self, req: &Request, who: &Who, access: &Access) -> Option<Response> {
        let path = req.path.as_str();
        let m = req.method.as_str();
        // These routes have no legacy check of their own: nobody gets past here without what
        // console_access granted, except to the invite (its own credential).
        if !access.full && path != "/admin/api/accounts/redeem" {
            return CONSOLE_ROUTES.contains(&path).then(|| jerr(403, "admin-denied"));
        }
        Some(match (m, path) {
            ("GET", "/admin/api/me") => self.me_json(who),
            // `{ action: "end" }`: a pass's holder closes it from the console (as `revoke` does from
            // the game). For any other key there is nothing to end.
            ("POST", "/admin/api/me") => {
                if let Who::Pass { sid, cid, .. } = who {
                    self.acct.passes.retain(|p| !(p.sid == *sid && p.cid == *cid));
                    self.log_event("console-pass-ended", "ended from the console", sid, cid);
                }
                send(200, Obj::new().with("ok", true).with("ended", matches!(who, Who::Pass { .. })))
            }
            // This table, for the tests that walk every route as every kind of caller.
            ("GET", "/admin/api/routes") => send(
                200,
                Obj::new().with("ok", true).with("routes", Value::Arr(ROUTES.iter().map(|(m, p, n)| Value::Obj(Obj::new().with("method", *m).with("path", *p).with("need", format!("{:?}", n).to_lowercase()))).collect())),
            ),
            ("GET", "/admin/api/server/settings") => send(200, self.live_settings_json()),
            ("POST", "/admin/api/server/settings") => self.set_live_settings(req, who),
            ("POST", "/admin/api/server/reset") => self.reset_settings(req, who),
            ("POST", "/admin/api/admin-key") => self.new_admin_key(req, who),
            ("POST", "/admin/api/address") => self.register_address(req),
            ("GET", "/admin/api/accounts") => {
                let now = now_ms();
                send(200, Obj::new().with("ok", true).with("accounts", Value::Arr(self.acct.accounts.iter().map(|a| a.public(now)).collect())))
            }
            ("POST", "/admin/api/accounts") => self.accounts_action(req, who),
            ("POST", "/admin/api/accounts/redeem") => self.redeem(req),
            ("GET", "/admin/api/audit") => {
                // Each ring on its own, newest first: merged and cut at 300, a pass posting 1440
                // times pushed every owner and account line out of the answer.
                let (own, pass) = self.acct.audit_rings(AUDIT_SHOWN);
                send(200, Obj::new().with("ok", true).with("audit", Value::Arr(own)).with("passAudit", Value::Arr(pass)))
            }
            ("GET" | "POST", "/admin/api/server/allow" | "/admin/api/session/allow") => self.allow_route(req, who),
            ("GET", "/admin/api/people") => self.people_json(req, who),
            ("GET", "/admin/api/bans") => self.bans_json(who),
            ("POST", "/admin/api/people") => self.people_action(req, who),
            _ => return None,
        })
    }

    fn me_json(&mut self, who: &Who) -> Response {
        let mut o = Obj::new().with("ok", true).with("who", who.json());
        if let Who::Pass { sid, .. } = who {
            // What a pass's console draws, and all it reads: one session's members and versions
            // list (the overview, the git view, activity and files are not a pass's to open).
            if let Some(s) = self.sess(sid) {
                let players: Vec<Value> = s
                    .clients
                    .iter()
                    .map(|(cid, c)| {
                        Value::Obj(
                            Obj::new()
                                .with("clientId", cid.as_str())
                                .with("name", if c.name.is_empty() { cid.as_str() } else { c.name.as_str() })
                                .with("role", c.role.as_str())
                                .with("ready", c.ready)
                                .with("connected", c.connected)
                                .with("branch", if c.branch.is_empty() { crate::session::MAIN } else { c.branch.as_str() }),
                        )
                    })
                    .collect();
                o.set("players", Value::Arr(players));
                o.set("snapshots", Value::Arr(crate::snapshots::snapshot_list(s)));
                o.set("revision", s.revision.into());
                o.set("session", self.session_json(sid));
                o.set("lobby", self.lobby_json(sid));
                // The bans without the addresses: a host sees who is kept out, not where they live.
                o.set("detail", self.session_detail(sid, who));
            }
        }
        send(200, o)
    }

    // ---- bans ----------------------------------------------------------------------------------

    /// Whoever asks, as the maker of a kick or an unban: a pass is the member behind it.
    pub fn console_by(&self, who: &Who) -> KickBy {
        match who {
            Who::Pass { sid, cid, .. } => self.member_by(sid, cid),
            Who::Account { id, name, role } => KickBy { by: "admin".into(), name: name.clone(), role: if *role == Role::Moderator { "moderator" } else { "server-admin" }.into(), account: id.clone() },
            _ => KickBy { by: "admin".into(), name: String::new(), role: "owner".into(), account: String::new() },
        }
    }

    /// One ban as the console and the app list it. The address is for the owner and admin accounts
    /// alone: a host or a moderator sees who is kept out, not where they live. `canLift`: whether
    /// this caller may lift it, decided here so that no client works the rule out again.
    pub fn ban_json(b: &crate::session::Ban, all: &[crate::session::Ban], who: &Who) -> Obj {
        let rank = who.role().map(|r| r.rank()).unwrap_or(0);
        let mut o = Obj::new().with("clientId", b.client_id.as_str()).with("name", b.name.as_str());
        if rank >= Role::Admin.rank() {
            o.set("addr", b.addr.as_str().into());
        }
        o.with("at", b.at)
            .with("until", b.until)
            .with("by", b.by.as_str())
            // A host learns that the server's people did it, not which account.
            .with("byName", if rank == 0 && matches!(b.by_role.as_str(), "moderator" | "server-admin") { "" } else { b.by_name.as_str() })
            .with("byRole", b.by_role.as_str())
            .with_opt("person", if b.person.is_empty() || rank == 0 { None } else { Some(b.person.as_str().into()) })
            .with("canLift", rank != Role::Moderator.rank() || Core::unban_refused(all, &b.client_id, who.account_id()).is_none())
    }

    /// `GET /admin/api/bans`: everybody kept out of a session, loaded or not, newest first. A record
    /// of a person lists who they are, not what keeps them out, and a ban on somebody who never
    /// proved an identity has no record to hang on: this is the list both are read against.
    fn bans_json(&self, who: &Who) -> Response {
        let list = self.held.live_bans(now_ms()).into_iter().map(|(sid, title, b)| Value::Obj(Core::ban_json(b, self.held.bans_in(sid), who).with("sessionId", sid).with("title", title))).collect();
        send(200, Obj::new().with("ok", true).with("bans", Value::Arr(list)))
    }

    // ---- live server settings ------------------------------------------------------------------

    /// The values in force, the launch values they reset to, and which ones the console changed.
    pub fn live_settings_json(&self) -> Obj {
        let mb = |b: u64| (b / (1024 * 1024)) as f64;
        let l = &self.acct.launch;
        let cur = Obj::new()
            .with("requirePassword", self.o.require_password)
            .with("maxSessions", self.o.max_sessions as f64)
            .with("maxPlayers", self.o.max_players_cap)
            .with("maxDataMb", mb(self.o.max_data_bytes))
            .with("locked", self.o.server_locked)
            .with("allowList", self.o.server_allow_list);
        let def = Obj::new().with("requirePassword", l.require_password).with("maxSessions", l.max_sessions as f64).with("maxPlayers", l.max_players_cap).with("maxDataMb", mb(l.max_data_bytes)).with("locked", false).with("allowList", false);
        let changed: Vec<Value> = accounts::LIVE_SETTINGS.iter().filter(|k| self.acct.overrides.contains(k)).map(|k| Value::from(*k)).collect();
        Obj::new()
            .with("ok", true)
            .with("settings", Value::Obj(cur))
            .with("defaults", Value::Obj(def))
            .with("changed", Value::Arr(changed))
            // What the projects take now, against maxDataMb.
            .with("dataBytes", self.file_log.disk.bytes() as f64)
            // Read only from the command line, the environment or the config file, at start.
            .with("restartOnly", Value::Arr(["port", "bind", "dataDir", "adminTokenFile", "maxClients", "retentionDays", "logLevel"].iter().map(|k| Value::from(*k)).collect()))
    }

    /// Applies the launch values, then the console's changes (server-settings.json), to the running
    /// options. Called at start and after every change.
    pub fn apply_live_settings(&mut self) {
        let l = self.acct.launch.clone();
        let ov = self.acct.overrides.clone();
        self.o.require_password = ov.get("requirePassword").and_then(|v| v.as_bool()).unwrap_or(l.require_password);
        self.o.max_sessions = ov.get("maxSessions").and_then(|v| v.as_int()).map(|n| n as usize).unwrap_or(l.max_sessions);
        self.o.max_players_cap = ov.get("maxPlayers").and_then(|v| v.as_int()).unwrap_or(l.max_players_cap);
        self.o.max_data_bytes = ov.get("maxDataMb").and_then(|v| v.as_int()).map(|n| (n.max(0) as u64) * 1024 * 1024).unwrap_or(l.max_data_bytes);
        self.o.server_locked = ov.get("locked").and_then(|v| v.as_bool()).unwrap_or(false);
        self.o.server_allow_list = ov.get("allowList").and_then(|v| v.as_bool()).unwrap_or(false);
        self.o.info.set("requirePassword", self.o.require_password.into());
        self.o.info.set("locked", self.o.server_locked.into());
        self.o.info.set("allowList", self.o.server_allow_list.into());
        // As main.rs writes it at start: no limit (0) is null.
        self.o.info.set("maxSessions", if self.o.max_sessions > 0 { Value::from(self.o.max_sessions as f64) } else { Value::Null });
    }

    fn set_live_settings(&mut self, req: &Request, who: &Who) -> Response {
        let body = req.body_obj();
        let Some(input) = body.get("settings").as_obj().cloned() else { return failed("bad-settings", "settings must be an object") };
        let mut next = self.acct.overrides.clone();
        for (k, v) in input.iter() {
            let good = match k.as_str() {
                "requirePassword" | "locked" | "allowList" => v.as_bool().is_some(),
                // 0: no limit, as GET and /v1/info report it.
                "maxSessions" => v.is_int() && (0..=100_000).contains(&v.as_int().unwrap_or(-1)),
                "maxPlayers" => v.is_int() && (1..=256).contains(&v.as_int().unwrap_or(0)),
                "maxDataMb" => v.is_int() && (0..=crate::config::MAX_DATA_MB).contains(&v.as_int().unwrap_or(-1)),
                _ => return failed("bad-settings", &format!("{} is not a setting the console changes (it is read at start: see restartOnly)", k)),
            };
            if !good {
                return failed("bad-settings", &format!("{} has a value the server does not accept", k));
            }
            next.set(k, v.clone());
        }
        if input.is_empty() {
            return failed("bad-settings", "nothing to change");
        }
        if let Err(e) = self.acct_write_overrides(&next) {
            return failed("write-failed", &e);
        }
        self.acct.overrides = next;
        self.apply_live_settings();
        let keys: Vec<String> = input.keys().cloned().collect();
        self.log_event("server-settings", &format!("{} by {}", keys.join(", "), who.label()), "", "");
        let mut o = self.live_settings_json();
        o.set("restartNeeded", false.into());
        send(200, o)
    }

    fn acct_write_overrides(&self, ov: &Obj) -> Result<(), String> {
        let f = self.acct.dir.join("server-settings.json");
        std::fs::create_dir_all(&self.acct.dir).map_err(|e| e.to_string())?;
        crate::store::write_durable(&f, json::stringify(&Value::Obj(ov.clone())).as_bytes()).map_err(|e| e.to_string())
    }

    /// Back to the launch values: server-settings.json is kept beside itself as
    /// server-settings.json.bak, then removed. Sessions, their data, accounts and the admin key are
    /// not touched, and no restart is needed (the launch values are already this process's).
    fn reset_settings(&mut self, req: &Request, who: &Who) -> Response {
        if req.body_obj().get("confirm").as_bool() != Some(true) {
            return failed("confirm-needed", "a reset takes confirm: true");
        }
        let before = self.live_settings_json();
        let changed: Vec<String> = accounts::LIVE_SETTINGS.iter().filter(|k| self.acct.overrides.contains(k)).map(|k| k.to_string()).collect();
        let f = self.acct.dir.join("server-settings.json");
        let mut backup = Value::Null;
        // One backup is kept: a second reset replaces the first, and says so.
        let mut replaced = false;
        if f.is_file() {
            let b = self.acct.dir.join("server-settings.json.bak");
            replaced = b.is_file();
            if let Err(e) = std::fs::copy(&f, &b) {
                return failed("write-failed", &format!("the backup could not be written: {}", e));
            }
            if let Err(e) = std::fs::remove_file(&f) {
                return failed("write-failed", &e.to_string());
            }
            backup = Value::from(b.display().to_string());
        }
        self.acct.overrides = Obj::new();
        self.apply_live_settings();
        self.log_event("server-settings-reset", &format!("by {}: {}", who.label(), if changed.is_empty() { "nothing was changed".into() } else { changed.join(", ") }), "", "");
        let mut o = self.live_settings_json();
        o.set("reset", Value::Arr(changed.iter().map(|k| Value::from(k.as_str())).collect()));
        o.set("before", before.get("settings").cloned().unwrap_or(Value::Null));
        o.set("backup", backup);
        o.set("backupReplaced", replaced.into());
        o.set("restartNeeded", false.into());
        o.set("kept", Value::Arr(["sessions", "data", "accounts", "adminKey"].iter().map(|k| Value::from(*k)).collect()));
        send(200, o)
    }

    // ---- a new admin key -----------------------------------------------------------------------

    /// The owner makes a new admin key. The old one is refused from this answer on; every file that
    /// held it (the per-user admin.token the app and the game read, the file hosting.json names, a
    /// config's adminTokenFile) gets the new one, so this PC's app and game keep working after they
    /// read it again. Shown once, in this answer; logged without it.
    fn new_admin_key(&mut self, req: &Request, who: &Who) -> Response {
        if *who != Who::Owner {
            return not_allowed("only the admin key itself makes a new one");
        }
        if req.body_obj().get("confirm").as_bool() != Some(true) {
            return failed("confirm-needed", "a new admin key takes confirm: true");
        }
        if self.o.admin_token.is_empty() {
            return failed("no-admin-key", "this server runs without an admin key (this machine only): there is none to replace");
        }
        if self.throttled("admin-key", 60_000.0) {
            return failed("rate-limited", "one new admin key a minute");
        }
        let old = self.o.admin_token.clone();
        let new = crate::sys::random_hex(24);
        let written = accounts::rewrite_token_files(&self.acct.token_files, &old, &new);
        self.o.admin_token = new.clone();
        self.log_event("admin-key-rotated", &format!("by the owner; {} file(s) updated", written.len()), "", "");
        self.acct.audit(who, "admin-key", "");
        send(
            200,
            Obj::new()
                .with("ok", true)
                .with("adminKey", new)
                .with("files", Value::Arr(written.iter().map(|f| Value::from(f.as_str())).collect()))
                // The same files by name alone (`admin.token`, ...): a starter that reads its key from
                // one of them (the app writes EEM_ADMIN_TOKEN from admin.token) can tell it got the new
                // one, while survivesRestart stays about the server's own source.
                .with("filesRewritten", Value::Arr(written.iter().map(|f| Value::from(std::path::Path::new(f).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default())).collect()))
                // Where the server reads its key at start. Only a token file survives: a key from
                // the environment, a .env file or a config's adminToken comes back on a restart
                // (even when a file also held the same value and was rewritten), and a generated
                // one is new every run. The operator changes it there.
                .with("keySource", self.o.admin_key_source)
                .with("survivesRestart", self.o.admin_key_source == "file" && !written.is_empty()),
        )
    }

    // ---- accounts ------------------------------------------------------------------------------

    fn accounts_action(&mut self, req: &Request, who: &Who) -> Response {
        let body = req.body_obj();
        let action = body.str_of("action").unwrap_or("").to_string();
        let id = body.str_of("id").unwrap_or("").to_string();
        let now = now_ms();
        let answer = |a: &Account, invite: Option<String>| {
            let mut o = Obj::new().with("ok", true).with("account", a.public(now));
            if let Some(i) = invite {
                o.set("invite", i.into());
                o.set("inviteExpiresAt", a.invite_expires.into());
            }
            send(200, o)
        };
        match action.as_str() {
            "create" => {
                let name = crate::protocol::clean_text(body.get("name"), 48).filter(|n| !n.is_empty());
                let Some(name) = name else { return failed("bad-name", "a name of 1 to 48 characters") };
                let Some(role) = Role::account_role(body.str_of("role").unwrap_or("")) else { return failed("bad-role", "admin or moderator") };
                if self.acct.accounts.len() >= accounts::MAX_ACCOUNTS {
                    return failed("too-many", "at most 200 accounts");
                }
                if self.acct.accounts.iter().any(|a| a.name.eq_ignore_ascii_case(&name)) {
                    return failed("name-taken", "another account has that name");
                }
                let invite = accounts::mint(accounts::INVITE_PREFIX);
                let a = Account {
                    id: format!("acc_{}", crate::sys::random_hex(8)),
                    name: name.clone(),
                    role,
                    token_hash: String::new(),
                    invite_hash: accounts::hash_of(&invite),
                    invite_expires: now + accounts::INVITE_MS,
                    created_at: now,
                    created_by: who.label(),
                    disabled: false,
                    last_used: 0.0,
                };
                self.acct.accounts.push(a.clone());
                self.acct.audit(who, "account-create", &format!("{} ({})", name, role.as_str()));
                self.log_event("account-created", &format!("{} ({}) by {}", name, role.as_str(), who.label()), "", "");
                answer(&a, Some(invite))
            }
            "disable" | "enable" | "delete" | "reissue" | "role" => {
                let Some(i) = self.acct.accounts.iter().position(|a| a.id == id) else { return failed("unknown-account", "no account with that id") };
                let name = self.acct.accounts[i].name.clone();
                let mut invite = None;
                match action.as_str() {
                    "disable" => self.acct.accounts[i].disabled = true,
                    "enable" => self.acct.accounts[i].disabled = false,
                    "role" => {
                        let Some(role) = Role::account_role(body.str_of("role").unwrap_or("")) else { return failed("bad-role", "admin or moderator") };
                        self.acct.accounts[i].role = role;
                    }
                    "reissue" => {
                        // The token in use stops at once; the person redeems the new invite.
                        let inv = accounts::mint(accounts::INVITE_PREFIX);
                        let a = &mut self.acct.accounts[i];
                        a.token_hash.clear();
                        a.invite_hash = accounts::hash_of(&inv);
                        a.invite_expires = now + accounts::INVITE_MS;
                        invite = Some(inv);
                    }
                    _ => {
                        self.acct.accounts.remove(i);
                        self.acct.audit(who, "account-delete", &name);
                        return send(200, Obj::new().with("ok", true).with("deleted", id.as_str()));
                    }
                }
                self.acct.audit(who, &format!("account-{}", action), &name);
                let a = self.acct.accounts[i].clone();
                answer(&a, invite)
            }
            _ => failed("bad-request", "action: create, disable, enable, role, reissue or delete"),
        }
    }

    /// An invite becomes that person's console token: the invite is used up, the token is shown
    /// once. A wrong invite counts as a wrong credential (the caller's backoff).
    fn redeem(&mut self, req: &Request) -> Response {
        // An invite is a credential: its misses count with the wrong keys (admin.rs admin_gate).
        let key = format!("k|{}", self.remote_of(req));
        let now = now_ms();
        let wait = self.admin_backoff.wait_at(&key, now);
        if wait > 0.0 {
            return jerr(429, "rate-limited");
        }
        let inv = json::js_string_or_empty(req.body_obj().get("invite"));
        let h = accounts::hash_of(inv.trim());
        let found = inv.trim().starts_with(accounts::INVITE_PREFIX)
            && self.acct.accounts.iter().position(|a| !a.invite_hash.is_empty() && a.invite_expires > now && safe_equal(&a.invite_hash, &h)).map(|i| i + 1).unwrap_or(0) > 0;
        if !found {
            let free = if crate::limits::is_loopback_addr(&req.remote) && !crate::limits::has_proxy_header(req) { crate::limits::BACKOFF_FREE_LOCAL } else { crate::limits::BACKOFF_FREE_REMOTE };
            self.admin_backoff.fail_at(&key, free, now);
            self.log_event("account-invite-denied", &format!("from {}", key), "", "");
            return send(403, Obj::new().with("ok", false).with("error", "bad-invite").with("message", "this invite is not valid (used, expired or mistyped)"));
        }
        let i = self.acct.accounts.iter().position(|a| !a.invite_hash.is_empty() && safe_equal(&a.invite_hash, &h)).unwrap();
        let token = accounts::mint(accounts::ACCOUNT_PREFIX);
        let a = &mut self.acct.accounts[i];
        a.token_hash = accounts::hash_of(&token);
        a.invite_hash.clear();
        a.invite_expires = 0.0;
        let (name, role) = (a.name.clone(), a.role);
        let w = Who::Account { id: a.id.clone(), name: name.clone(), role };
        self.acct.audit(&w, "account-redeem", &name);
        self.log_event("account-redeemed", &format!("{} ({})", name, role.as_str()), "", "");
        send(200, Obj::new().with("ok", true).with("token", token).with("account", Obj::new().with("name", name).with("role", role.as_str())))
    }

    // ---- host passes ---------------------------------------------------------------------------

    /// `console.pass` over the socket: the host or an admin of the session this socket is in gets a
    /// pass for the console, for that session only. `revoke: true` ends theirs. One live pass per
    /// person and session: a new one ends the old one.
    pub fn on_console_pass(&mut self, pid: u64, msg: &Value) {
        let rq = crate::server::clean_req_id(msg.get("reqId"));
        let reply = |me: &mut Core, o: Obj| {
            let mut f = obj("console.pass.state");
            if let Some(r) = &rq {
                f.set("reqId", r.as_str().into());
            }
            f.assign(&o);
            me.reply(pid, f);
        };
        let err = |e: &str, m: &str| Obj::new().with("ok", false).with("error", e).with("message", m);
        let p = self.peers.get(&pid);
        let (Some(sid), Some(cid)) = (p.and_then(|p| p.session_id.clone()), p.and_then(|p| p.client_id.clone())) else {
            return reply(self, err("not-in-session", "join the session first"));
        };
        let Some(s) = self.sess(&sid) else { return reply(self, err("not-in-session", "join the session first")) };
        if !crate::lobby::is_privileged(s, Some(&cid)) {
            return reply(self, err("not-host", "only the host or an admin of the session gets a console pass"));
        }
        let (name, role, slot) = s.clients.get(&cid).map(|c| (c.name.clone(), c.role.clone(), c.token_hash.clone())).unwrap_or_default();
        let born = s.created_at;
        let addr = p.map(|p| p.addr.clone()).unwrap_or_default();
        let now = now_ms();
        // Expired ones first, those whose holder is gone, and this holder's old one (one live pass
        // per person and session).
        let keep: Vec<bool> = self.acct.passes.iter().map(|x| x.expires > now && !(x.sid == sid && x.cid == cid) && self.pass_good(x)).collect();
        let mut k = 0;
        self.acct.passes.retain(|_| {
            k += 1;
            keep[k - 1]
        });
        if msg.get("revoke").as_bool() == Some(true) {
            self.log_event("console-pass-ended", &format!("{} ended their pass", name), &sid, &cid);
            return reply(self, Obj::new().with("ok", true).with("sessionId", sid.as_str()).with("revoked", true));
        }
        if self.throttled(&format!("pass|{}|{}", sid, cid), 5000.0) {
            return reply(self, err("rate-limited", "one pass every 5 seconds"));
        }
        // A live pass is never pushed out by a new one: anyone can host sessions, and 500 of them
        // would end every pass on the server. Past the caps, the new one waits instead.
        if self.acct.passes.iter().filter(|x| x.addr == addr).count() >= accounts::PASSES_PER_ADDR {
            return reply(self, err("rate-limited", "too many live console passes from this address; end one first"));
        }
        if self.acct.passes.len() >= accounts::MAX_PASSES {
            return reply(self, err("rate-limited", "the server holds as many console passes as it keeps; try again later"));
        }
        let token = accounts::mint(accounts::PASS_PREFIX);
        let expires = now + accounts::PASS_MS;
        self.acct.passes.push(Pass { hash: accounts::hash_of(&token), sid: sid.clone(), cid: cid.clone(), name: name.clone(), expires, role, slot, born, addr });
        self.log_event("console-pass", &format!("for {}", name), &sid, &cid);
        // The token travels after `#`: a browser never sends that part, so no server or proxy log
        // ever holds it.
        reply(
            self,
            Obj::new()
                .with("ok", true)
                .with("sessionId", sid.as_str())
                .with("token", token.as_str())
                .with("path", format!("/admin/#pass={}", token))
                .with("expiresAt", expires)
                .with("lifetimeMs", accounts::PASS_MS),
        );
    }

    // ---- known people --------------------------------------------------------------------------

    /// After a join: who this is to the server. `id_token`: what the client presented (Some(""):
    /// it asks for a secret; None: an older client that knows nothing of this). Returns the secret
    /// to hand the client, only ever for a person record this very join created.
    ///
    /// The secret is the identity (the game makes a new client id for each run):
    /// - a valid secret is that person, whatever client id it comes with: `verified`, and the join
    ///   is added to their record;
    /// - a client id a protected person used, without that person's secret: `unverified`, and
    ///   nothing from it reaches the record (a client id is public in every lobby);
    /// - asking (or a secret this server does not know) otherwise: a new person, with a new secret;
    /// - an older client: found by client id among records without a secret, `known`; added to
    ///   that record only when it proved its slot (resume token) in a session the record already
    ///   had (a slot a borrower made in a room of their own proves nothing). Never verified.
    pub fn people_seen(&mut self, sid: &str, cid: &str, name: &str, proved: bool, id_token: Option<&str>, addr: &str) -> Option<String> {
        if cid.starts_with("imp_") {
            return None;
        }
        let now = now_ms();
        let presented = id_token.filter(|t| t.starts_with(accounts::ID_PREFIX)).map(accounts::hash_of);
        let by_secret = presented.and_then(|h| self.acct.people.iter().position(|p| crate::limits::hash_hit(&p.secret_hash, &h)));
        let mut give = None;
        // An older client back in its own slot of a session its record already had: that record.
        let older = id_token.is_none().then(|| self.acct.people.iter().position(|p| p.secret_hash.is_empty() && p.client_ids.iter().any(|c| c == cid) && p.sessions.iter().any(|s| s == sid))).flatten().filter(|_| proved);
        // A client id held both by an older client's record and by a protected person: the record
        // that had it first is its owner. A client id is random per install and only shows after its
        // owner's first join, so a borrower always comes second: the real older client stays `known`
        // and is never flagged by someone who took its id and asked for a secret.
        let protected_at = self.acct.people.iter().position(|p| !p.secret_hash.is_empty() && p.client_ids.iter().any(|c| c == cid));
        let plain_at = self.acct.people.iter().position(|p| p.secret_hash.is_empty() && p.client_ids.iter().any(|c| c == cid));
        let plain_first = match (protected_at, plain_at) {
            (Some(a), Some(b)) => self.acct.people[b].first_seen <= self.acct.people[a].first_seen,
            _ => false,
        };
        let (status, pid): (&'static str, String) = if let Some(i) = by_secret {
            let p = &mut self.acct.people[i];
            p.seen(sid, cid, name, now);
            p.verified_at = now;
            if accounts::day_of(now) > accounts::day_of(p.first_seen) {
                p.returned_at = now;
            }
            ("verified", p.id.clone())
        } else if let Some(i) = older {
            let p = &mut self.acct.people[i];
            p.seen(sid, cid, name, now);
            ("known", p.id.clone())
        } else if let (true, Some(i), None) = (plain_first, plain_at, id_token) {
            ("known", self.acct.people[i].id.clone())
        } else if let Some(i) = protected_at.filter(|_| !plain_first) {
            self.log_event("identity-unverified", &format!("{} joined with a known id and no proof", name), sid, cid);
            ("unverified", self.acct.people[i].id.clone())
        } else if id_token.is_some() {
            // A new protected record takes this client id only when nobody else holds a slot with
            // it: someone joining their own room with a member's client id (whose own join got no
            // record, the address brake had stopped it) once made a protected record of it, and the
            // real member was `unverified` under the borrower's names from then on.
            let bind = !self.sessions.sessions.key_list().iter().any(|s| s.as_str() != sid && self.sess(s).map(|x| x.clients.contains(cid)).unwrap_or(false));
            match self.new_person(sid, if bind { cid } else { "" }, name, addr, true, false) {
                Ok((pid, secret)) => {
                    give = secret;
                    ("new", pid)
                }
                Err(_) => ("new", String::new()),
            }
        } else if let Some(i) = self.acct.people.iter().position(|p| p.secret_hash.is_empty() && p.client_ids.iter().any(|c| c == cid)) {
            // Known by a client id anyone may use: nothing from this join is added to the record.
            ("known", self.acct.people[i].id.clone())
        } else {
            match self.new_person(sid, cid, name, addr, false, false) {
                Ok((pid, _)) => ("new", pid),
                Err(_) => ("new", String::new()),
            }
        };
        self.acct.people_dirty = true;
        self.acct.status.insert(format!("{}|{}", sid, cid), (status, pid));
        if self.acct.status.len() > STATUS_KEPT {
            self.status_pruned();
        }
        give
    }

    /// A new person record, or None: the address made too many this minute, or the record is full
    /// of people it keeps (proven at least once, or noted by the server). Room is made by the one
    /// seen longest ago among the others. `protected`: with a secret, returned once here.
    /// `must`: an invite join, which the list has to be able to name. It takes the place of a
    /// record nobody keeps if there is one (not in a seat either), and otherwise is made anyway:
    /// listed people do not count against MAX_PEOPLE. Only MAX_PEOPLE_TOTAL refuses it.
    pub(crate) fn new_person(&mut self, sid: &str, cid: &str, name: &str, addr: &str, protected: bool, must: bool) -> Result<(String, Option<String>), &'static str> {
        let now = now_ms();
        if self.acct.new_people.len() > 2000 {
            self.acct.new_people.retain(|_, w| now - w.0 < 60_000.0);
        }
        let w = self.acct.new_people.entry(addr.to_string()).or_insert((now, 0));
        if now - w.0 >= 60_000.0 {
            *w = (now, 0);
        }
        if w.1 >= accounts::NEW_PEOPLE_PER_MIN {
            return Err("rate-limited");
        }
        w.1 += 1;
        // People on a list do not count against MAX_PEOPLE: the lists bound them (500 a list), and
        // a returning player must never be erased so that someone else can be listed. The file as
        // a whole still stops at MAX_PEOPLE_TOTAL.
        let total = self.acct.people.len();
        // The server's list as a set: up to 500 entries, read once per row below otherwise.
        let server_list: std::collections::HashSet<&str> = if total < accounts::MAX_PEOPLE { Default::default() } else { self.acct.allow.people.iter().map(|p| p.person.as_str()).collect() };
        let listed = |id: &str| server_list.contains(id) || self.held.listed(id);
        let ordinary = if total < accounts::MAX_PEOPLE { total } else { self.acct.people.iter().filter(|p| !listed(&p.id)).count() };
        if ordinary >= accounts::MAX_PEOPLE || total >= accounts::MAX_PEOPLE_TOTAL {
            // Room is only ever a record nobody keeps: not returning, not noted, not on a list,
            // not under a ban (a banned person evicted would come back as a stranger), and for an
            // invite not in a seat right now either. The seats are only gathered when the oldest
            // such record turns out to be in one (rare: a seat keeps last_seen fresh).
            let pick = |skip: &std::collections::HashSet<String>| {
                self.acct
                    .people
                    .iter()
                    .enumerate()
                    .filter(|(_, p)| !p.pinned(now) && !server_list.contains(p.id.as_str()) && !self.held.held(&p.id, now) && !skip.contains(&p.id))
                    .min_by(|a, b| a.1.last_seen.total_cmp(&b.1.last_seen))
                    .map(|x| x.0)
            };
            let mut free = pick(&Default::default());
            if must && free.is_some() {
                let seated = self.seated_people();
                if free.map(|i| seated.contains(&self.acct.people[i].id)).unwrap_or(false) {
                    free = pick(&seated);
                }
            }
            match free {
                Some(i) => {
                    let gone = self.acct.people.remove(i).id;
                    for v in self.acct.status.values_mut() {
                        if v.1 == gone {
                            v.1.clear();
                        }
                    }
                }
                // An invited person is listed the moment this join is in, so the record is made
                // past MAX_PEOPLE: it counts against the lists, not against the strangers.
                None if must && total < accounts::MAX_PEOPLE_TOTAL => {}
                None => return Err("people-full"),
            }
        }
        let mut p = accounts::Person { id: format!("per_{}", crate::sys::random_hex(8)), first_seen: now, last_seen: now, visits: 0, ..Default::default() };
        p.seen(sid, cid, name, now);
        // "": a record that does not take the client id it joined with (people_seen).
        p.client_ids.retain(|c| !c.is_empty());
        let secret = protected.then(|| accounts::mint(accounts::ID_PREFIX));
        if let Some(t) = &secret {
            p.secret_hash = accounts::hash_of(t);
        }
        let id = p.id.clone();
        self.acct.people.push(p);
        Ok((id, secret))
    }

    /// The people in a seat right now: a connected member's proven person, by the join's status or
    /// the slot's stored person.
    fn seated_people(&self) -> std::collections::HashSet<String> {
        let mut out = std::collections::HashSet::new();
        for sid in self.sessions.sessions.key_list() {
            let Some(s) = self.sess(&sid) else { continue };
            for (cid, c) in s.clients.iter() {
                if !c.connected {
                    continue;
                }
                if !c.person.is_empty() {
                    out.insert(c.person.clone());
                }
                if let Some((_, pid)) = self.acct.status.get(&format!("{}|{}", sid, cid)) {
                    if !pid.is_empty() {
                        out.insert(pid.clone());
                    }
                }
            }
        }
        out
    }

    /// The status map past its size: what the current members' panels show is kept, and so is
    /// every `unverified` (a full map once turned them all back into `known`).
    fn status_pruned(&mut self) {
        let members: std::collections::HashSet<String> = self.sessions.sessions.key_list().iter().filter_map(|sid| self.sess(sid).map(|s| s.clients.key_list().into_iter().map(move |c| format!("{}|{}", sid, c)))).flatten().collect();
        self.acct.status.retain(|k, v| v.0 == "unverified" || members.contains(k));
        if self.acct.status.len() > STATUS_KEPT {
            self.acct.status.retain(|k, _| members.contains(k));
        }
    }

    /// The person behind a member, and their status, as the join found them.
    fn person_of(&self, sid: &str, cid: &str) -> (Option<&'static str>, Option<&Person>) {
        match self.acct.status.get(&format!("{}|{}", sid, cid)) {
            // An unverified member is not the record's person: none of its names are shown for them.
            Some((st, pid)) => (Some(*st), if pid.is_empty() || *st == "unverified" { None } else { self.acct.person(pid) }),
            // A member who joined before a restart: an older record by client id, at best.
            None => {
                let p = self.acct.people.iter().find(|p| p.secret_hash.is_empty() && p.client_ids.iter().any(|c| c == cid));
                (p.map(|_| "known"), p)
            }
        }
    }

    /// `people` for the privileged members' lobby.state: each member's status and what the server
    /// remembers of them. No note (the server's notes are the server's, a host's are the console's).
    pub fn people_of_session(&self, sid: &str) -> Value {
        let mut o = Obj::new();
        if let Some(s) = self.sess(sid) {
            for (cid, _) in s.clients.iter() {
                let (st, p) = self.person_of(sid, cid);
                let Some(st) = st else { continue };
                let mut e = Obj::new().with("status", st);
                if let Some(p) = p {
                    e.set("firstSeen", p.first_seen.into());
                    e.set("visits", (p.visits as f64).into());
                    e.set("names", Value::Arr(p.names.iter().map(|n| Value::from(n.as_str())).collect()));
                }
                o.set(cid, Value::Obj(e));
            }
        }
        Value::Obj(o)
    }

    /// The key of the note a pass's holder writes on people of its session.
    fn host_note_key(&self, sid: &str, cid: &str) -> String {
        format!("{}|{}|{}", sid, self.sess(sid).map(|s| s.created_at).unwrap_or(0.0), cid)
    }

    fn people_json(&mut self, req: &Request, who: &Who) -> Response {
        let sid = req.q("sessionId").unwrap_or("").to_string();
        if sid.is_empty() {
            if matches!(who, Who::Pass { .. }) {
                return not_allowed("a host pass reads its own session's people");
            }
            let mut ps: Vec<&Person> = self.acct.people.iter().collect();
            ps.sort_by(|a, b| b.last_seen.total_cmp(&a.last_seen));
            let list: Vec<Value> = ps.into_iter().take(500).map(|p| p.public()).collect();
            return send(200, Obj::new().with("ok", true).with("people", Value::Arr(list)).with("total", self.acct.people.len() as f64));
        }
        let Some(s) = self.sess(&sid) else { return failed("unknown-session", "unknown session") };
        let members = s.clients.key_list();
        let note_key = match who {
            Who::Pass { sid: ps, cid, .. } => Some(self.host_note_key(ps, cid)),
            _ => None,
        };
        let mut list: Vec<Value> = Vec::new();
        for cid in members {
            let (st, p) = self.person_of(&sid, &cid);
            let Some(st) = st else { continue };
            let mut row = match (p, &note_key) {
                (Some(p), Some(k)) => p.for_pass(k),
                (Some(p), None) => p.public(),
                (None, _) => Value::Obj(Obj::new().with("id", "")),
            };
            if let Some(r) = row.as_obj_mut() {
                r.set("clientId", cid.as_str().into());
                r.set("status", st.into());
            }
            list.push(row);
        }
        send(200, Obj::new().with("ok", true).with("people", Value::Arr(list)))
    }

    fn people_action(&mut self, req: &Request, who: &Who) -> Response {
        let body = req.body_obj();
        let id = body.str_of("id").unwrap_or("").to_string();
        let action = body.str_of("action").unwrap_or("");
        let Some(i) = self.acct.people.iter().position(|p| p.id == id && !id.is_empty()) else { return failed("unknown-person", "nobody with that id is known here") };
        if let Who::Pass { sid, cid, .. } = who {
            // A host's pass writes its own note on the people of its own session, nothing else.
            let in_session = self.sess(sid).map(|s| s.clients.key_list().iter().any(|m| self.acct.status.get(&format!("{}|{}", sid, m)).map(|v| v.1 == id).unwrap_or(false))).unwrap_or(false);
            if action != "note" || !in_session {
                return not_allowed("a host pass writes its own notes on its own session's members, nothing else");
            }
            let key = self.host_note_key(sid, cid);
            let note = crate::protocol::clean_text(body.get("note"), accounts::NOTE_MAX).unwrap_or_default();
            let p = &mut self.acct.people[i];
            p.host_notes.retain(|(k, _)| *k != key);
            if !note.is_empty() {
                p.host_notes.insert(0, (key.clone(), note));
                p.host_notes.truncate(accounts::HOST_NOTES_KEPT);
            }
            self.acct.people_dirty = true;
            self.acct.audit_later(who, "person-note", &id);
            return send(200, Obj::new().with("ok", true).with("person", self.acct.people[i].for_pass(&key)));
        }
        match action {
            "note" => {
                let note = crate::protocol::clean_text(body.get("note"), accounts::NOTE_MAX).unwrap_or_default();
                self.acct.people[i].note = note;
                self.acct.people_dirty = true;
                self.acct.audit_later(who, "person-note", &id);
                send(200, Obj::new().with("ok", true).with("person", self.acct.people[i].public()))
            }
            "forget" => {
                if who.role().map(|r| r.rank()).unwrap_or(0) < Role::Admin.rank() {
                    return not_allowed("forgetting a person needs the admin role");
                }
                self.acct.people.remove(i);
                self.acct.status.retain(|_, v| v.1 != id);
                // Off every list too: a forgotten person is a stranger again.
                if self.acct.allow.remove(&id) {
                    let _ = self.acct.save_allow();
                }
                // Every list, loaded or on disk (access.rs HeldIndex): a session nobody is in still
                // lists them, and would let a stranger with an old secret in.
                let mut listed: Vec<String> = self.sessions.sessions.key_list().into_iter().filter(|s| self.sess(s).map(|x| x.allow.contains(&id)).unwrap_or(false)).collect();
                for s in self.held.lists_of(&id) {
                    if !listed.contains(&s) {
                        listed.push(s);
                    }
                }
                for s in listed {
                    if self.sess(&s).is_none() {
                        self.load_session(&s);
                    }
                    if let Some(x) = self.sess_mut(&s) {
                        x.allow.remove(&id);
                        self.persist_meta(&s);
                    }
                }
                self.acct.people_dirty = true;
                self.acct.audit(who, "person-forget", &id);
                send(200, Obj::new().with("ok", true).with("forgotten", id.as_str()))
            }
            _ => failed("bad-request", "action: note or forget"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn req(method: &str, path: &str, cred: &str, body: &str) -> Request {
        Request {
            method: method.into(),
            path: path.into(),
            query: vec![],
            headers: vec![("x-eem-admin".into(), cred.into())],
            body: body.as_bytes().to_vec(),
            too_large: false,
            remote: "127.0.0.1:5000".into(),
            parsed: None,
            archive: Default::default(),
        }
    }

    #[test]
    fn a_pass_past_its_time_opens_nothing_and_is_dropped() {
        let mut c = crate::transport::tests::test_core("pass-expiry");
        c.o.admin_token = "k".repeat(32);
        let token = accounts::mint(accounts::PASS_PREFIX);
        // The holder's session does not matter here: time alone ends it.
        c.acct.passes.push(Pass { hash: accounts::hash_of(&token), sid: "sess_x".into(), cid: "cli_x".into(), name: "x".into(), expires: now_ms() - 1.0, role: "host".into(), slot: String::new(), born: 0.0, addr: String::new() });
        assert_eq!(c.who(&req("GET", "/admin/api/me", &token, "")), Who::None);
        assert!(c.acct.passes.is_empty(), "an expired pass is removed when it is shown");
    }

    #[test]
    fn a_full_record_keeps_people_with_a_note() {
        let mut c = crate::transport::tests::test_core("people-full");
        for i in 0..accounts::MAX_PEOPLE {
            c.acct.people.push(Person { id: format!("cli_{i}"), first_seen: 1.0, last_seen: (i + 1) as f64, ..Default::default() });
        }
        // The one seen longest ago carries the owner's note, the next came back with its secret on
        // a later day (recently), the next holds a secret it never showed again (a flood can make
        // those at will: not kept).
        c.acct.people[0].note = "owner: keep this one".into();
        c.acct.people[1].verified_at = now_ms();
        c.acct.people[1].returned_at = now_ms();
        c.acct.people[2].secret_hash = accounts::hash_of("eemid_x");
        c.people_seen("sess_n", "cli_new", "New", false, None, "10.0.0.1");
        assert!(c.acct.person("cli_0").is_some(), "a person with a note was evicted to make room");
        assert!(c.acct.person("cli_1").is_some(), "a person who came back was evicted to make room");
        assert!(c.acct.person("cli_2").is_none(), "the oldest of the others makes room");
        assert_eq!(c.acct.people.len(), accounts::MAX_PEOPLE);
        // A record full of people it keeps takes no one new (the join itself goes on).
        for p in c.acct.people.iter_mut() {
            p.returned_at = now_ms();
        }
        assert_eq!(c.people_seen("sess_n", "cli_new2", "New2", false, Some(""), "10.0.0.2"), None, "no secret without a record");
        assert!(c.acct.people.iter().all(|p| !p.client_ids.contains(&"cli_new2".to_string())));
    }

    /// A flood of new people from rotating addresses must not evict a record with a recent secret
    /// or one with only a host's note: the oldest plain record makes room.
    #[test]
    fn a_flood_never_evicts_a_returning_secret_or_a_host_note_but_takes_a_one_off() {
        let mut c = crate::transport::tests::test_core("people-flood");
        let now = now_ms();
        for i in 0..accounts::MAX_PEOPLE {
            c.acct.people.push(Person { id: format!("per_{i}"), first_seen: now - 1e6, last_seen: now - 1e6 + i as f64, ..Default::default() });
        }
        c.acct.people[0].secret_hash = accounts::hash_of("eemid_recent");
        c.acct.people[0].returned_at = now - 86_400_000.0; // came back with it on a later day: kept
        c.acct.people[1].host_notes.push(("sess_a|1|cli_h".into(), "good builder".into()));
        c.acct.people[2].secret_hash = accounts::hash_of("eemid_once"); // one join, never again
        c.acct.people[2].visits = 1;
        for i in 0..50 {
            c.people_seen("sess_f", &format!("cli_f{i}"), "F", false, None, &format!("198.51.100.{i}"));
        }
        assert!(c.acct.person("per_0").is_some(), "a returning secret was evicted");
        assert!(c.acct.person("per_1").is_some(), "a host's note was evicted");
        assert!(c.acct.person("per_2").is_none(), "a secret seen once is room like any plain record");
        assert!(c.acct.person("per_3").is_none(), "the oldest plain record makes room");
    }

    /// 2000 joins asking for a secret from 100 addresses fill the record with people nobody will
    /// see again. The next person still gets a record: a secret seen once is room. When every
    /// record is kept (each came back), a plain newcomer finds none (`people-full`), and an invited
    /// player still gets in without erasing anyone: listed people are counted apart. Only the
    /// whole file's ceiling refuses an invite.
    #[test]
    fn a_record_full_of_one_off_secrets_still_takes_the_next_person() {
        let mut c = crate::transport::tests::test_core("people-oneoff");
        for i in 0..accounts::MAX_PEOPLE {
            let ip = format!("198.51.{}.{}", i / 20 / 250, (i / 20) % 250);
            assert!(c.new_person("sess_f", "", "F", &ip, true, false).is_ok(), "flood join {i}");
        }
        assert_eq!(c.acct.people.len(), accounts::MAX_PEOPLE);
        let (id, secret) = c.new_person("sess_i", "", "Next", "203.0.113.7", true, false).expect("room for the next person");
        assert!(secret.is_some() && c.acct.person(&id).is_some());
        let now = now_ms();
        for p in c.acct.people.iter_mut() {
            p.returned_at = now;
        }
        let kept: Vec<String> = c.acct.people.iter().map(|p| p.id.clone()).collect();
        assert_eq!(c.new_person("sess_i", "", "Plain", "203.0.113.8", true, false).err(), Some("people-full"));
        let (id, _) = c.new_person("sess_i", "", "Invited", "203.0.113.9", true, true).expect("an invite always gets in");
        assert!(c.acct.person(&id).is_some());
        assert!(kept.iter().all(|k| c.acct.person(k).is_some()), "an invite erased a kept record");
        // The whole file at its ceiling: nobody new, invited or not.
        while c.acct.people.len() < accounts::MAX_PEOPLE_TOTAL {
            let n = c.acct.people.len();
            c.acct.people.push(Person { id: format!("per_{n:016x}"), note: "keep".into(), ..Default::default() });
        }
        for p in c.acct.people.iter_mut() {
            p.returned_at = now;
        }
        assert_eq!(c.new_person("sess_i", "", "Late", "203.0.113.10", true, true).err(), Some("people-full"));
    }

    /// Room is never made with a listed or banned person, wherever the list or the ban is: a
    /// session that is not loaded (nobody in it, or a restart) still holds its people.
    #[test]
    fn a_full_record_never_takes_the_place_of_a_person_listed_or_banned_in_an_unloaded_session() {
        let mut c = crate::transport::tests::test_core("people-held");
        let now = now_ms();
        // One over: the listed one is counted apart, so 2000 ordinary records are left.
        for i in 0..=accounts::MAX_PEOPLE {
            c.acct.people.push(Person { id: format!("per_{i:016x}"), first_seen: now - 1e6, last_seen: now - 1e6 + i as f64, ..Default::default() });
        }
        // The two oldest: one on the list of a session on disk, one banned from another.
        c.held.set("sess_disk_a", vec![(format!("per_{:016x}", 0), f64::INFINITY)]);
        c.held.set("sess_disk_b", vec![(format!("per_{:016x}", 1), now + 60_000.0)]);
        c.people_seen("sess_n", "cli_n1", "N", false, None, "10.0.0.1");
        assert!(c.acct.person(&format!("per_{:016x}", 0)).is_some(), "a listed person was erased");
        assert!(c.acct.person(&format!("per_{:016x}", 1)).is_some(), "a banned person was erased");
        assert!(c.acct.person(&format!("per_{:016x}", 2)).is_none(), "the oldest of the others makes room");
        // The ban over: an ordinary record again.
        c.held.set("sess_disk_b", vec![(format!("per_{:016x}", 1), now - 1.0)]);
        c.people_seen("sess_n", "cli_n2", "N", false, None, "10.0.0.2");
        assert!(c.acct.person(&format!("per_{:016x}", 1)).is_none(), "an ended ban keeps nothing");
        // Off every list (the session's list emptied, or the session gone): ordinary again.
        c.held.set("sess_disk_a", vec![]);
        c.people_seen("sess_n", "cli_n3", "N", false, None, "10.0.0.3");
        assert!(c.acct.person(&format!("per_{:016x}", 0)).is_none(), "a person off every list is room again");
    }

    /// A return keeps a record only when it comes on a later day than the first visit, and only for
    /// 90 days after it: a secret shown twice in one sitting keeps nothing, and neither does any
    /// proof forever.
    #[test]
    fn a_return_keeps_a_record_only_a_day_later_and_only_for_ninety_days() {
        let mut c = crate::transport::tests::test_core("people-return");
        let now = now_ms();
        for (id, first) in [("per_00000000000000aa", now), ("per_00000000000000bb", now - 2.0 * 86_400_000.0)] {
            c.acct.people.push(Person { id: id.into(), first_seen: first, last_seen: first, secret_hash: accounts::hash_of(&format!("eemid_{id}")), ..Default::default() });
        }
        c.people_seen("sess_r", "cli_a", "A", false, Some("eemid_per_00000000000000aa"), "198.51.100.1");
        c.people_seen("sess_r", "cli_b", "B", false, Some("eemid_per_00000000000000bb"), "198.51.100.2");
        let a = c.acct.person("per_00000000000000aa").unwrap();
        let b = c.acct.person("per_00000000000000bb").unwrap();
        assert!(a.verified_at > 0.0 && !a.pinned(now), "the same day: proven, not kept");
        assert!(b.pinned(now), "a later day: kept");
        assert!(!b.pinned(now + accounts::SECRET_GRACE_MS + 1.0), "90 days after the return: no longer kept");
    }

    /// A pass that outlived its holder's socket would let 494 sessions with a pass each, every
    /// socket closed, fill the server's 500. A pass ends PASS_OFFLINE_MS after its holder left.
    #[test]
    fn a_pass_ends_when_its_holder_is_long_gone() {
        let mut c = crate::transport::tests::test_core("pass-gone");
        c.o.admin_token = "k".repeat(32);
        let mut s = crate::session::Session::new("sess_g");
        let rec = crate::session::ClientRecord { role: "host".into(), token_hash: "slot".into(), connected: false, last_seen: now_ms() - 60_000.0, ..Default::default() };
        s.clients.set("cli_g", rec);
        s.host_id = Some("cli_g".into());
        let born = s.created_at;
        c.sessions.sessions.set("sess_g", s);
        let token = accounts::mint(accounts::PASS_PREFIX);
        c.acct.passes.push(Pass { hash: accounts::hash_of(&token), sid: "sess_g".into(), cid: "cli_g".into(), name: "g".into(), expires: now_ms() + 3_600_000.0, role: "host".into(), slot: "slot".into(), born, addr: String::new() });
        assert!(matches!(c.who(&req("GET", "/admin/api/me", &token, "")), Who::Pass { .. }), "gone a minute: still good");
        c.sess_mut("sess_g").unwrap().clients.get_mut("cli_g").unwrap().last_seen = now_ms() - PASS_OFFLINE_MS - 1.0;
        assert_eq!(c.who(&req("GET", "/admin/api/me", &token, "")), Who::None, "gone past the grace: ended");
    }

    #[test]
    fn an_unverified_member_stays_unverified_when_the_status_map_fills() {
        let mut c = crate::transport::tests::test_core("status-full");
        c.acct.status.insert("sess_a|cli_x".into(), ("unverified", String::new()));
        for i in 0..20_001 {
            c.acct.status.insert(format!("sess_j|cli_{i}"), ("known", String::new()));
        }
        c.people_seen("sess_b", "cli_y", "Y", false, None, "10.0.0.1");
        assert_eq!(c.acct.status.get("sess_a|cli_x").map(|v| v.0), Some("unverified"), "a full map turned unverified into known");
        assert!(c.acct.status.len() < 100, "the rest went");
    }

    #[test]
    fn the_secret_is_the_person_whatever_client_id_it_comes_with() {
        let mut c = crate::transport::tests::test_core("person-secret");
        let secret = c.people_seen("sess_a", "cli_run1", "Ann", false, Some(""), "10.0.0.1").expect("a new person gets a secret");
        let pid = c.acct.status.get("sess_a|cli_run1").unwrap().1.clone();
        // The next run of the game: another client id, the same secret.
        assert_eq!(c.people_seen("sess_b", "cli_run2", "Ann", false, Some(&secret), "10.0.0.1"), None, "no second secret");
        assert_eq!(c.acct.status.get("sess_b|cli_run2").cloned(), Some(("verified", pid.clone())));
        let p = c.acct.person(&pid).unwrap();
        assert_eq!(p.client_ids, vec!["cli_run2".to_string(), "cli_run1".to_string()]);
        assert_eq!(c.acct.people.len(), 1);
        // Someone with the first run's client id and no secret: not her, and nothing merged.
        assert_eq!(c.people_seen("sess_c", "cli_run1", "Mal", true, Some(""), "10.0.0.9"), None);
        assert_eq!(c.acct.status.get("sess_c|cli_run1").map(|v| v.0), Some("unverified"));
        assert!(!c.acct.person(&pid).unwrap().names.contains(&"Mal".to_string()));
        // An older client with that id: unverified too, never merged into her.
        c.people_seen("sess_d", "cli_run1", "Old", true, None, "10.0.0.9");
        assert_eq!(c.acct.status.get("sess_d|cli_run1").map(|v| v.0), Some("unverified"));
        // A record made for an older client never gets a secret bound to it: asking makes a new person.
        c.people_seen("sess_e", "cli_v1", "Vee", false, None, "10.0.0.3");
        let old = c.acct.status.get("sess_e|cli_v1").unwrap().1.clone();
        let s2 = c.people_seen("sess_f", "cli_v1", "Vee", true, Some(""), "10.0.0.3").expect("a new person");
        let new = c.acct.status.get("sess_f|cli_v1").unwrap().1.clone();
        assert_ne!(old, new);
        assert!(c.acct.person(&old).unwrap().secret_hash.is_empty(), "the old record stays without a secret");
        assert!(!s2.is_empty());
    }

    #[test]
    fn an_invite_past_its_time_is_refused_and_a_fresh_one_works() {
        let mut c = crate::transport::tests::test_core("invite-expiry");
        c.o.admin_token = "k".repeat(32);
        let now = now_ms();
        let old = accounts::mint(accounts::INVITE_PREFIX);
        let new = accounts::mint(accounts::INVITE_PREFIX);
        for (name, inv, exp) in [("Old", &old, now - 1.0), ("New", &new, now + 60_000.0)] {
            c.acct.accounts.push(Account {
                id: format!("acc_{}", name),
                name: name.into(),
                role: Role::Moderator,
                token_hash: String::new(),
                invite_hash: accounts::hash_of(inv),
                invite_expires: exp,
                created_at: now,
                created_by: "owner".into(),
                disabled: false,
                last_used: 0.0,
            });
        }
        let r = c.redeem(&req("POST", "/admin/api/accounts/redeem", "", &format!(r#"{{"invite":"{}"}}"#, old)));
        assert_eq!(r.status, 403, "an expired invite");
        let r = c.redeem(&req("POST", "/admin/api/accounts/redeem", "", &format!(r#"{{"invite":"{}"}}"#, new)));
        assert_eq!(r.status, 200);
        let body = json::parse(&String::from_utf8_lossy(&r.body)).unwrap();
        let token = body.str_of("token").unwrap().to_string();
        assert!(matches!(c.who(&req("GET", "/admin/api/me", &token, "")), Who::Account { role: Role::Moderator, .. }));
        // On disk: the fingerprint, not the token.
        let disk = std::fs::read_to_string(c.acct.dir.join("accounts.json")).unwrap();
        assert!(!disk.contains(&token[5..]) && disk.contains(&accounts::hash_of(&token)));
    }
}

/// Lines of each audit ring GET /admin/api/audit answers with.
pub const AUDIT_SHOWN: usize = 300;
