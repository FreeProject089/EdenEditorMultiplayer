//! Websocket frame dispatch, first half: envelope, join and resume, sessions, ops, branches,
//! sync, snapshots, merge and revert. Kinds it does not know go to handle_more (handlers2.rs);
//! project kinds go to projh.rs. Every handler runs with the state lock held (called from the
//! websocket dispatcher thread, or from the HTTP fallback in http.rs), so it must never block.
//!
//! Port of the frame handling in server.ts. The protocol suite runs on both servers, so refusal
//! codes, frame shapes and the order frames go out in must stay as Node has them.

use crate::archive;
use crate::gitops;
use crate::json::{self, js_slice_to, Obj, Value};
use crate::limits::{hash_token, new_token, now_ms, safe_equal, token_matches};
use crate::lobby::{can_do, check_join, connected_count, is_privileged, role_of, JoinCheck};
use crate::mfiles as mf;
use crate::operations::{first_after, submit_op, Submit};
use crate::protocol::{self, clean_text, normalize_code, op_carries_code, op_permission, sanitize_settings, validate_envelope, validate_op};
use crate::server::*;
use crate::session::{Branch, ClientRecord, Lock, MAIN};
use crate::snapshots::{self, build_snapshot, digest_state, fold_ops, fold_to_revision, lineage_ops, validate_snapshot};

const CREATE_TOP_KEYS: [&str; 14] = ["password", "maxPlayers", "title", "topic", "visibility", "world", "map", "requiredMods", "enforceMods", "strictLocks", "allowInit", "compatCode", "locked", "allowList"];

/// A one-shot password ticket: `tkt_` and 24 hex digits. The launcher trades a session password
/// for one, so it never writes the password in clear into the launch order file.
pub fn ticket_shape(s: &str) -> bool {
    s.len() == 28 && s.starts_with("tkt_") && s[4..].bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn str_or<'a>(v: &'a Value, d: &'a str) -> &'a str {
    match v.as_str() {
        Some(s) if !s.is_empty() => s,
        _ => d,
    }
}

fn int_of(v: &Value) -> Option<i64> {
    if v.is_int() {
        v.as_int()
    } else {
        None
    }
}

impl Core {
    pub fn reply(&mut self, pid: u64, o: Obj) {
        self.send(pid, Value::Obj(o));
    }

    pub(crate) fn fail(&mut self, pid: u64, code: &str, detail: &str) {
        self.send(pid, err_detail(code, detail));
    }

    /// Entry point for one decoded client frame. A join or create is always answered: when handling
    /// produced nothing for the asker (a path that returned early), the client gets join-no-answer
    /// instead of timing out with no evidence.
    pub fn handle_message(&mut self, pid: u64, msg: Value) {
        let rid = clean_req_id(msg.get("reqId"));
        let kind = msg.get("kind").as_str().unwrap_or("").to_string();
        let track = kind == "session.join" || kind == "session.create";
        let log_sid = json::js_string_or_empty(msg.get("sessionId"));
        let log_cid = json::js_string_or_empty(msg.get("clientId"));
        if let Some(p) = self.peers.get_mut(&pid) {
            p.req_id = rid.clone();
            p.track_answer = track;
            p.answered = false;
        }
        let spender = self.peers.get(&pid).filter(|_| FOLD_KINDS.contains(&kind.as_str())).and_then(|p| Some(format!("{}|{}", p.session_id.as_ref()?, p.client_id.as_ref()?)));
        // A game told to reload asks for the state right after the work that made it reload.
        let budget = if kind == "snapshot.request" { FOLD_BUDGET_MS * 2.0 } else { FOLD_BUDGET_MS };
        if spender.as_ref().map(|k| self.fold_refused(k, budget)).unwrap_or(false) {
            self.fail(pid, "rate-limited", &format!("{}: this session is large and you asked for it many times; wait a few seconds", kind));
        } else {
            let t0 = std::time::Instant::now();
            self.handle_inner(pid, msg);
            if let Some(k) = spender {
                self.fold_charge(k, t0.elapsed().as_secs_f64() * 1000.0);
            }
        }
        let answered = match self.peers.get_mut(&pid) {
            Some(p) => {
                p.req_id = None;
                p.track_answer = false;
                p.answered
            }
            None => true,
        };
        if track && !answered {
            let mut e = obj("error").with("code", "join-no-answer").with("detail", "the server produced no answer");
            if let Some(r) = rid {
                e.set("reqId", r.into());
            }
            self.reply(pid, e);
            self.log_event("join-noreply", "no answer was produced", &log_sid, &log_cid);
        }
    }

    /// Answer to a frame whose handling panicked.
    pub fn internal_error(&mut self, pid: u64, rid: Option<String>, detail: &str) {
        if let Some(p) = self.peers.get_mut(&pid) {
            p.req_id = None;
            p.track_answer = false;
        }
        let mut e = obj("error").with("code", "internal").with("detail", detail);
        if let Some(r) = rid {
            e.set("reqId", r.into());
        }
        self.reply(pid, e);
    }

    fn handle_inner(&mut self, pid: u64, mut msg: Value) {
        if let Some(bad) = validate_envelope(&msg) {
            self.send(pid, err_frame(bad));
            return;
        }
        if let Some(caps) = msg.get("caps").as_arr() {
            let has = |c: &str| caps.iter().any(|x| x.as_str() == Some(c));
            let (f, d, m, pj) = (has("frag"), has("presence-delta"), has("mfile"), has("projects"));
            if let Some(p) = self.peers.get_mut(&pid) {
                p.frag = f;
                p.pdelta = d;
                p.mfile = m;
                p.projects = pj;
            }
        }
        let kind = json::js_string(msg.get("kind"));
        let (pcid, psid, plisten) = match self.peers.get(&pid) {
            Some(p) => (p.client_id.clone(), p.session_id.clone(), p.listen_id.is_some()),
            None => return,
        };
        // A listening client (connected, not in a session yet) becomes addressable by its clientId so
        // client.join can place it. That identity carries no authority (member_id ignores it), and it
        // never displaces an id another live peer holds.
        if pcid.is_none() && !plisten && kind != "session.join" && kind != "session.create" && kind != "seat.prove" {
            if let Some(c) = msg.get("clientId").as_str().filter(|c| !c.is_empty()) {
                let want = js_slice_to(c, 64).to_string();
                let taken = self
                    .peers
                    .iter()
                    .any(|(id, p)| *id != pid && p.alive && (p.client_id.as_deref() == Some(want.as_str()) || p.listen_id.as_deref() == Some(want.as_str())));
                if !taken {
                    if let Some(p) = self.peers.get_mut(&pid) {
                        p.listen_id = Some(want);
                    }
                }
            }
        }
        // Liveness for the lobby: only the connection that owns the record keeps it alive.
        if let (Some(cid), Some(sid)) = (&pcid, &psid) {
            let now = now_ms();
            if let Some(s) = self.sessions.get_mut(sid) {
                let mut hit = false;
                if let Some(rec) = s.clients.get_mut(cid) {
                    if rec.ws == Some(pid) {
                        rec.last_seen = now;
                        rec.connected = true;
                        hit = true;
                    }
                }
                if hit {
                    s.last_active = now;
                }
            }
        }
        if DETACHED_DENY.contains(&kind.as_str()) && pcid.is_some() {
            if let Some(sid) = psid.clone() {
                if self.sess(&sid).is_some() && self.is_detached_peer(&sid, pid) {
                    if kind == "op.submit" {
                        let o = msg.get("op");
                        let o = if o.is_obj() { o.clone() } else { Value::obj() };
                        let f = obj("op.rejected")
                            .with("sessionId", sid.as_str())
                            .with_opt("operationId", o.get_opt("operationId").cloned())
                            .with_opt("entityId", o.get_opt("entityId").cloned())
                            .with("code", "detached");
                        self.reply(pid, f);
                    } else {
                        self.fail(pid, "detached", "you joined on a different terrain: re-join without detached to edit");
                    }
                    self.log_event("op-rejected", &format!("detached member: {}", kind), &sid, pcid.as_deref().unwrap_or(""));
                    return;
                }
            }
        }
        if let Some(sid) = psid.as_deref().filter(|_| pcid.is_some() && crate::projh::FROZEN_WRITES.contains(&kind.as_str())) {
            if let Some(code) = self.frozen_code(sid) {
                if kind == "op.submit" {
                    let o = msg.get("op");
                    let f = obj("op.rejected").with("sessionId", sid).with_opt("operationId", o.get_opt("operationId").cloned()).with_opt("entityId", o.get_opt("entityId").cloned()).with("code", code);
                    self.reply(pid, f);
                } else {
                    let d = if code == "moving" { "the project is moving to another server" } else { "the project moved to another server" };
                    self.fail(pid, code, d);
                }
                return;
            }
        }
        // Room to write: the server's data cap (maxDataMb) and this session's history budget,
        // checked on every write, not only when a session is made: a member of a session that
        // already exists can write 200 MB in 15 s, and a check at create time never sees it.
        if let Some(sid) = psid.as_deref().filter(|_| pcid.is_some() && STORAGE_WRITES.contains(&kind.as_str())) {
            if let Some(detail) = self.write_room(sid, pcid.as_deref().unwrap_or("")) {
                if kind == "op.submit" {
                    let o = msg.get("op");
                    let f = obj("op.rejected").with("sessionId", sid).with_opt("operationId", o.get_opt("operationId").cloned()).with_opt("entityId", o.get_opt("entityId").cloned()).with("code", "storage-full").with("message", detail.as_str());
                    self.reply(pid, f);
                } else {
                    self.fail(pid, "storage-full", &detail);
                }
                return;
            }
        }
        // A personal branch is written by its owner, the host and admins only, whatever the path
        // (docs/PROJECTS.md 6): ops are checked in on_op_submit, the other writes here.
        if let (Some(sid), Some(me)) = (psid.as_deref(), pcid.as_deref()) {
            let target = match kind.as_str() {
                "mission.replace" | "snapshot.restore" | "session.revert" | "mfile.mission" | "mfile.put" | "mfile.del" | "mfile.resolve" => Some(self.branch_of_client(sid, Some(me))),
                "branch.merge" if msg.get("dryRun").as_bool() != Some(true) => Some(msg.get("into").as_str().filter(|b| !b.is_empty()).unwrap_or(crate::session::MAIN).to_string()),
                _ => None,
            };
            if let Some(b) = target {
                if self.proj(sid).is_some() && !self.may_write_branch(sid, me, &b) {
                    return self.fail(pid, "branch-readonly", &b);
                }
            }
        }
        if crate::projh::PROJECT_KINDS.contains(&kind.as_str()) {
            return self.handle_project(pid, &msg, &kind);
        }
        match kind.as_str() {
            "ping" => self.reply(pid, obj("pong")),
            "session.create" | "session.join" => self.on_join(pid, &mut msg, kind == "session.create"),
            "session.list" => self.on_session_list(pid, &msg),
            "session.export" => self.on_session_export(pid, &msg),
            "session.import" => self.on_session_import(pid, &msg),
            "session.close" => self.on_session_close(pid),
            "session.leave" => self.on_session_leave(pid),
            "op.submit" => self.on_op_submit(pid, &msg),
            "branch.list" => {
                let Some((sid, me)) = self.scoped(pid, &msg) else { return };
                let s = self.sess(&sid).unwrap();
                let f = obj("branch.list").with("sessionId", sid.as_str()).with("branches", Value::Arr(gitops::branch_list(s))).with("current", self.branch_of_client(&sid, Some(&me)));
                self.reply(pid, f);
            }
            "branch.create" => self.on_branch_create(pid, &msg),
            "branch.switch" => self.on_branch_switch(pid, &msg),
            "branch.delete" => self.on_branch_delete(pid, &msg),
            "branch.merge" => self.on_branch_merge(pid, &msg),
            "diff.get" => self.on_diff_get(pid, &msg),
            "session.revert" => self.on_session_revert(pid, &msg),
            "sync.request" => {
                let Some((sid, me)) = self.scoped(pid, &msg) else { return };
                let since = int_of(msg.get("since")).unwrap_or(0);
                let b = self.branch_of_client(&sid, Some(&me));
                let (ops, resync) = self.session_state_for(&sid, since, &b);
                let head = self.sess(&sid).unwrap().revision;
                // Past 200 ops a catch-up is cheaper as a resync than as one frame per op (as in Node).
                if resync || ops.len() > 200 {
                    self.reply(pid, obj("resync.required").with("sessionId", sid.as_str()).with("head", head));
                    return;
                }
                for op in ops {
                    self.reply(pid, obj("op.broadcast").with("op", op));
                }
            }
            "snapshot.request" => self.on_snapshot_request(pid, &msg),
            "snapshot.create" => {
                let Some((sid, me)) = self.scoped(pid, &msg) else { return };
                if !can_do(self.sess(&sid).unwrap(), Some(&me), "save") {
                    self.send(pid, err_denied("save", "save"));
                    return;
                }
                let label = match msg.get("label").as_str() {
                    Some(l) if !protocol::js_trim(l).is_empty() && protocol::js_trim(l) != "auto" => js_slice_to(l, 80).to_string(),
                    _ => "manual".to_string(),
                };
                self.take_snapshot(&sid, &label, Some(&me));
                self.commit_from_snapshot_create(&sid, &me, msg.get("label"));
            }
            _ => self.handle_more(pid, &mut msg, &kind),
        }
    }

    fn apply_create_settings(&mut self, sid: &str, msg: &Value) {
        let mut top = Obj::new();
        for k in CREATE_TOP_KEYS {
            if let Some(v) = msg.get_opt(k) {
                top.set(k, v.clone());
            }
        }
        if let Some(o) = msg.get("settings").as_obj() {
            top.assign(o);
        }
        let mut s = sanitize_settings(&Value::Obj(top));
        // Unless the creator says otherwise, code is shared in a private session and withheld in a
        // public one (Node's default too).
        if !s.contains("allowInit") {
            let private = s.get("visibility").and_then(|v| v.as_str()) == Some("private");
            s.set("allowInit", private.into());
        }
        let cap = self.o.max_players_cap;
        if let Some(n) = s.get("maxPlayers").and_then(|v| v.as_f64()) {
            if n > cap as f64 {
                s.set("maxPlayers", cap.into());
            }
        }
        if let Some(sess) = self.sess_mut(sid) {
            sess.apply_settings(&s);
        }
    }

    fn on_join(&mut self, pid: u64, msg: &mut Value, is_create: bool) {
        let ticket_in = msg.get("password").as_str().unwrap_or("").to_string();
        self.resolve_tickets(msg);
        let client_id = json::js_string_or_empty(msg.get("clientId"));
        let by_code = msg.get("code").truthy();
        crate::logging::info(
            "session.request",
            Obj::new()
                .with("kind", if is_create { "session.create" } else { "session.join" })
                .with("by", if by_code { "code" } else { "id" })
                .with("session", if by_code { String::new() } else { js_slice_to(&json::js_string_or_empty(msg.get("sessionId")), 64).to_string() })
                .with("client", js_slice_to(&client_id, 64))
                .with("world", msg.get("world").as_str().map(|w| js_slice_to(w, 48).to_string()).unwrap_or_default()),
        );
        if client_id.is_empty() {
            self.send(pid, err_frame("join-missing-ids"));
            return;
        }
        if json::js_len(&client_id) > 64 || protocol::has_ctrl(&client_id) {
            self.send(pid, err_frame("bad-client-id"));
            return;
        }
        if is_create && !msg.get("sessionId").truthy() && !msg.get("code").truthy() {
            msg.set("sessionId", format!("sess_{}", crate::sys::random_hex(16)));
        }
        let code_in = if msg.get("code").truthy() { normalize_code(msg.get("code")) } else { String::new() };
        let mut sid_in = json::js_string_or_empty(msg.get("sessionId"));
        if code_in.is_empty() && !protocol::session_id_ok(&sid_in) {
            self.send(pid, err_frame(if sid_in.is_empty() { "join-missing-ids" } else { "bad-session-id" }));
            return;
        }
        let reference = if code_in.is_empty() { sid_in.clone() } else { code_in.clone() };
        let (addr, local) = self.peers.get(&pid).map(|p| (p.addr.clone(), p.local)).unwrap_or_default();
        // Wrong passwords back off per (session, address), unknown codes per address: guessing a
        // password or walking the code space from one address soon hits the wall.
        let pw_key = format!("{}|{}", reference, addr);
        // A member back in its own slot (client id plus that slot's resume token, a secret nobody
        // guesses) is not held by the guessing brake: behind a proxy that does not name its
        // callers, everyone shares one address, and 30 wrong codes from anyone kept the host out
        // of its own session.
        let slot_sid = if code_in.is_empty() { Some(sid_in.clone()) } else { self.sessions.id_by_code(&code_in) };
        let rejoin = slot_sid.as_deref().and_then(|s| self.sess(s)).and_then(|s| s.clients.get(&client_id)).map(|r| !r.token_hash.is_empty() && token_matches(msg.get("resumeToken").as_str(), Some(r.token_hash.as_str()))).unwrap_or(false);
        let pw_ok = self.pw_limiter.allowed(&pw_key);
        if !rejoin && (!pw_ok || !self.code_limiter.allowed(&addr)) {
            // A braked address keeps a slow lane for join codes: JOIN_LANE_PER_MIN checks a minute,
            // in which a right code still opens its session. Guessing stays bounded (a few codes a
            // minute against a space of 2^30), and a player sharing the address with a guesser
            // still gets in, after a wait at worst.
            let lane = !code_in.is_empty() && pw_ok && !self.throttled_n(&format!("lane|{addr}"), JOIN_LANE_PER_MIN, 60_000.0);
            if !lane || slot_sid.is_none() {
                if lane {
                    self.code_limiter.fail(&addr);
                }
                self.fail(pid, "rate-limited", "too many failed joins, wait a minute");
                return;
            }
        }
        if is_create && self.o.require_password {
            let st = msg.get("settings");
            let pw = match st.as_obj().and_then(|o| o.get("password")) {
                Some(p) => p.clone(),
                None => msg.get("password").clone(),
            };
            if pw.as_str().map(|s| s.is_empty()).unwrap_or(true) {
                self.fail(pid, "password-required", "this server requires a session password");
                return;
            }
        }
        self.ensure_loaded(msg);
        // A new session's id is what a stranger needs to join it when it has no password, so one
        // made from another machine is the server's own (sess_ and 16 random hex digits), and a
        // join from there never makes a session. The addon never picks an id (it creates without
        // one and rejoins with the id it was given); this machine's own tools, the admin token
        // and the test suites name sessions as they like.
        let admin_ok = !self.o.admin_token.is_empty() && msg.get("adminToken").as_str().map(|t| safe_equal(t, &self.o.admin_token)).unwrap_or(false);
        // From another machine a create gets an id of the server's own, whatever it asked for
        // (the addon and the app never ask). A weak id would be guessable, and keeping a strong
        // one would answer "session-exists" for a private session and make the session for an
        // unknown id: an answer that tells which ids are real.
        if is_create && code_in.is_empty() && !local && !admin_ok {
            sid_in = format!("sess_{}", crate::sys::random_hex(16));
            msg.set("sessionId", sid_in.as_str());
        }
        // From another machine, a join by id reaches only a session that exists and that this
        // caller may know of. Any other answer for a private session than for an unknown id
        // ("code required", or a fresh session made on the spot) would tell which ids are real,
        // and ids leak: logs, the console, a pasted invite. Both get the one refusal below, and
        // both count as a wrong code. Who gets through by id: a member presenting its resume token (a rejoin, a
        // preview, a dropped socket) and the admin token; everyone else joins a private session
        // with its code, which is what the panel and the app send, and makes a new session with
        // session.create. This machine's own tools (loopback, no proxy) are not held to any of it.
        if code_in.is_empty() && !local && !is_create && !admin_ok {
            let hidden = match self.sess(&sid_in) {
                None => true,
                Some(s) => {
                    let resumed = s
                        .clients
                        .get(&client_id)
                        .map(|r| !r.token_hash.is_empty() && token_matches(msg.get("resumeToken").as_str(), Some(r.token_hash.as_str())))
                        .unwrap_or(false);
                    s.settings.visibility != "public" && !resumed
                }
            };
            if hidden {
                // Somebody kicked out of it knows it exists: told why, when a person's secret or
                // their address says it is them (a client id is public, it would tell anyone).
                let person = self.person_by_secret(msg.get("idToken").as_str());
                if let Some(b) = self.sess(&sid_in).and_then(|s| s.ban_on_join("", &addr, &person, false, false, now_ms())).cloned() {
                    return self.refuse_banned(pid, &sid_in, &client_id, &addr, &b);
                }
                self.code_limiter.fail(&addr);
                self.fail(pid, "unknown-session", crate::server::NO_SUCH_SESSION);
                return;
            }
        }
        let chk = check_join(&self.sessions, msg, Some(self.o.max_players_cap as f64));
        let (is_new, sid, mods, missing, detached) = match chk {
            JoinCheck::Fail { code, detail, missing, world, required_mods, terrain } => {
                // The code their own kick retired: not a guess, and the answer says what happened.
                if code == "bad-code" && !admin_ok {
                    let person = self.person_by_secret(msg.get("idToken").as_str());
                    if let Some((bsid, b)) = self.ban_by_old_code(&code_in, &client_id, if local { "" } else { &addr }, &person) {
                        return self.refuse_banned(pid, &bsid, &client_id, &addr, &b);
                    }
                }
                // A terrain refusal is followed by a detached re-join with the same credentials, so the
                // one-shot ticket spent on it is given back: same password, a fresh 15 minutes.
                if code == "world-mismatch" && ticket_shape(&ticket_in) {
                    if let Some(pw) = msg.get("password").as_str() {
                        self.tickets.set(&ticket_in, (pw.to_string(), now_ms() + 15.0 * 60000.0));
                    }
                }
                if code == "wrong-password" {
                    self.pw_limiter.fail(&pw_key);
                } else if code == "bad-code" {
                    self.code_limiter.fail(&addr);
                }
                let mut e = obj("error").with("code", code).with("detail", detail.as_str());
                if let Some(m) = missing {
                    e.set("missing", Value::Arr(m));
                }
                if let Some(w) = world {
                    e.set("world", w.into());
                }
                if let Some(r) = required_mods {
                    e.set("requiredMods", Value::Arr(r));
                }
                if let Some(t) = terrain {
                    e.set("terrain", t);
                }
                self.reply(pid, e);
                // An unknown code is not written down: it may be one letter off a real one.
                let target = if !code_in.is_empty() { self.sessions.id_by_code(&code_in).unwrap_or_default() } else { sid_in.clone() };
                self.log_event("join-denied", &format!("{} ({})", code, detail), &target, &client_id);
                return;
            }
            JoinCheck::Ok { is_new, session_id, mods, missing, detached } => (is_new, session_id, mods, missing, detached),
        };
        // The locks and the allow-lists (access.rs): before a session is made or a slot touched.
        let makes = is_new && self.sess(&sid).map(|s| s.clients.is_empty()).unwrap_or(true);
        let jname = clean_text(msg.get("name"), 48).unwrap_or_default();
        let mut admitted = match self.access_gate(&sid, &client_id, makes, admin_ok, local, msg) {
            Ok(a) => a,
            Err((code, detail)) => {
                // A wrong invite is a guess like a wrong code, and counts as one.
                if code == "not-listed" && msg.get("invite").as_str().map(|i| !i.is_empty()).unwrap_or(false) {
                    self.code_limiter.fail(&addr);
                }
                self.fail(pid, code, &detail);
                self.log_event("join-denied", code, if makes { "" } else { sid.as_str() }, &client_id);
                return;
            }
        };
        let mut creator_token = String::new();
        if is_new && self.sess(&sid).is_none() {
            if self.sessions_full() {
                self.fail(pid, "server-full", "session limit reached");
                return;
            }
            if let Some(detail) = self.storage_full(&client_id) {
                self.fail(pid, "storage-full", &detail);
                return;
            }
            self.sessions.get_or_create(&sid);
            self.apply_create_settings(&sid, msg);
            self.sessions.assign_code(&sid);
            // The creator token lets the creator find its own private session in session.list.
            if is_create {
                creator_token = new_token();
                let h = hash_token(&creator_token);
                self.sess_mut(&sid).unwrap().creator_hash = Some(h);
            }
            if let Some(tv) = crate::session::Session::clean_terrain(msg.get("terrain")) {
                self.sess_mut(&sid).unwrap().terrain = Some(tv);
            }
            let code = self.sess(&sid).unwrap().code.clone().unwrap_or_default();
            self.log_event("session-create", &format!("code {}", code), &sid, &client_id);
            self.project_new(&sid, &client_id);
        }
        let Some(sess) = self.sess(&sid) else {
            self.send(pid, err_frame("unknown-session"));
            return;
        };
        // Kicked: kept out by client id, and by address when the kick saw another machine's.
        // The admin token still gets in (it can lift the ban from the console anyway).
        if !is_new && !admin_ok {
            let ban_addr = if local { "" } else { addr.as_str() };
            // And by the person a secret proves: the game makes a new client id every run, and an
            // address changes, but the secret stays with the player.
            let person = self.person_by_secret(msg.get("idToken").as_str());
            // And by the person this slot proved before, secret or not this time.
            if let Some(b) = sess.ban_on_join(&client_id, ban_addr, &person, self.owns_client_id(&person, &client_id), rejoin, now_ms()).cloned() {
                return self.refuse_banned(pid, &sid, &client_id, &addr, &b);
            }
        }
        if is_create && !sess.clients.is_empty() && !sess.clients.contains(&client_id) {
            self.fail(pid, "session-exists", "use session.join");
            return;
        }
        // Projects (section 10): a server that moved or was superseded sends joiners on.
        if let Some(f) = self.stale_epoch_frame(&sid) {
            self.reply(pid, f.as_obj().cloned().unwrap_or_default());
            self.log_event("join-denied", "stale-epoch", &sid, &client_id);
            return;
        }
        if let Some(have) = self.proj(&sid).map(|p| p.id.clone()) {
            let want = json::js_string_or_empty(msg.get("projectId"));
            if !want.is_empty() && want != have {
                self.fail(pid, "project-mismatch", &have);
                return;
            }
        }
        let sess = self.sess(&sid).unwrap();
        let prev = sess.clients.get(&client_id).cloned();

        let presented = msg.get("resumeToken").as_str().unwrap_or("").to_string();
        let mut resume_token: String;
        let mut token_hash = prev.as_ref().map(|p| p.token_hash.clone()).unwrap_or_default();
        let mut replaced: Option<u64> = None;
        let admin_token = self.o.admin_token.clone();
        // True only when this join proved it owns the record (its resume token, or the admin token).
        let mut proved = false;
        if let Some(prev) = &prev {
            let owner = prev.ws;
            let mine = owner == Some(pid);
            let live = matches!(owner, Some(o) if o != pid && self.peer_alive(o)) && prev.connected;
            let ph = if prev.token_hash.is_empty() { None } else { Some(prev.token_hash.as_str()) };
            let ok = mine || token_matches(Some(&presented), ph);
            let admin_override = !ok && !admin_token.is_empty() && msg.get("adminToken").as_str().map(|t| safe_equal(t, &admin_token)).unwrap_or(false);
            if admin_override {
                proved = true;
                resume_token = new_token();
                token_hash = hash_token(&resume_token);
                if live {
                    replaced = owner;
                }
                self.log_event("join-admin-override", "slot re-adopted with the admin token", &sid, &client_id);
            } else if !ok {
                let deny = |me: &mut Core, code: &str, detail: Option<&str>| {
                    match detail {
                        Some(d) => me.fail(pid, code, d),
                        None => me.send(pid, err_frame(code)),
                    }
                    me.log_event("join-denied", code, &sid, &client_id);
                };
                // Client ids are broadcast in lobby.state, so a bare id must never be enough to
                // become another member: a slot that was issued a token is re-taken only with it
                // (EEM-S16).
                if !presented.is_empty() && !prev.token_hash.is_empty() {
                    return deny(self, "bad-resume-token", None);
                }
                if live {
                    return deny(self, "clientid-in-use", Some("that clientId is connected; present its resumeToken"));
                }
                let privileged = prev.role == "host" || prev.role == "admin";
                if !prev.token_hash.is_empty() && !privileged {
                    return deny(self, "resume-token-required", Some("that clientId needs its resumeToken"));
                }
                // A host or admin slot is never taken by a bare id. With an admin token configured,
                // that token is the only way in. On an open server, a local caller may reclaim a
                // slot nobody touched for HOST_RECLAIM_MS, so a crashed host is not locked out for good.
                let stale_slot = admin_token.is_empty() && local && (now_ms() - prev.last_seen) > HOST_RECLAIM_MS;
                if privileged && !stale_slot {
                    return deny(self, "resume-token-required", Some("a host/admin slot needs its resumeToken"));
                }
                // The authors of an imported archive are history, not seats.
                if client_id.starts_with("imp_") && prev.connected_at == 0.0 {
                    return deny(self, "clientid-reserved", Some("that id belongs to an imported author"));
                }
                resume_token = new_token();
                token_hash = hash_token(&resume_token);
            } else {
                proved = !prev.token_hash.is_empty() && token_matches(Some(&presented), ph);
                resume_token = presented.clone();
                if prev.token_hash.is_empty() {
                    resume_token = new_token();
                    token_hash = hash_token(&resume_token);
                }
                if live {
                    replaced = owner;
                }
            }
        } else {
            resume_token = new_token();
            token_hash = hash_token(&resume_token);
        }

        // Projects: a better claim supersedes this server; a new epoch rotates the resume token.
        let proj_claim = self.proj(&sid).map(|p| (p.epoch, p.claim_rank));
        // Only a member this server already knows (its record authenticated above by its resume token),
        // naming a claimant that a roster of this server (or of the one it took over from) listed as
        // a successor (section 10), one
        // epoch on from this server's (or the same epoch with a better rank), can supersede it. Any
        // editor could once name itself with any epoch and freeze the server for good (the epoch is
        // saved); a claim that fails these checks is logged and ignored, never obeyed.
        let claimant = js_slice_to(&json::js_string_or_empty(msg.get("claimant")), 64).to_string();
        let claim_ok = proved
            && prev.as_ref().map(|p| p.role != "viewer").unwrap_or(false)
            && self.sess(&sid).unwrap().clients.get(&claimant).map(|c| matches!(c.role.as_str(), "admin" | "editor")).unwrap_or(false)
            // A server that took over starts with its predecessor's list (project.json
            // `successors`); a copy older than the last roster can refuse a rightful claimant, and
            // the host's reclaim route is the way out of that split (section 10).
            && self.proj(&sid).map(|p| p.successors_seen.contains(&claimant)).unwrap_or(false);
        if let (Some(mine), Some(e)) = (proj_claim, msg.get("epoch").as_int()) {
            let theirs = (e, msg.get("claimRank").as_int().unwrap_or(0));
            if crate::projr::claim_better(theirs, mine) && !(claim_ok && (e == mine.0 + 1 || e == mine.0)) {
                self.log_event("project-claim-ignored", &format!("epoch {} claimant {} (this server: epoch {})", e, claimant, mine.0), &sid, &client_id);
            } else if crate::projr::claim_better(theirs, mine) {
                let f = self.project_superseded(&sid, theirs.0, &claimant, theirs.1);
                self.reply(pid, f.as_obj().cloned().unwrap_or_default());
                return;
            }
        }
        if let (Some((epoch, _)), Some(p)) = (proj_claim, &prev) {
            if resume_token == presented && epoch > p.token_epoch.unwrap_or(1) {
                resume_token = new_token();
                token_hash = hash_token(&resume_token);
            }
        }
        // Past every refusal: an invite join that asked for a secret gets its person now.
        if let Err((code, detail)) = self.access_mint(&sid, &jname, &addr, msg, &mut admitted) {
            self.fail(pid, code, &detail);
            self.log_event("join-denied", code, &sid, &client_id);
            return;
        }
        if let Some(cur) = self.peer_session(pid) {
            if cur != sid || self.peer_client(pid).as_deref() != Some(client_id.as_str()) {
                self.leave_peer_session(pid);
            }
        }
        if let Some(r) = replaced {
            self.fail(r, "replaced", "the same clientId joined from another connection");
            self.set_peer_session(r, None);
            self.close_peer(r);
        }

        let sess = self.sess(&sid).unwrap();
        // An imported session waits for its importer (Session::await_creator).
        let may_host = !sess.await_creator || admin_ok || local || token_matches(msg.get("creatorToken").as_str(), sess.creator_hash.as_deref());
        let first_join = (sess.clients.is_empty() || sess.host_id.is_none()) && may_host;
        if first_join && sess.await_creator {
            self.sess_mut(&sid).unwrap().await_creator = false;
        }
        let role = if first_join {
            "host".to_string()
        } else if let Some(p) = &prev {
            p.role.clone()
        } else if msg.get("role").as_str() == Some("viewer") {
            "viewer".to_string()
        } else {
            "editor".to_string()
        };
        let name = clean_text(msg.get("name"), 48).unwrap_or_else(|| prev.as_ref().map(|p| p.name.clone()).unwrap_or_else(|| "anon".into()));
        let mut rec = ClientRecord::fresh();
        rec.ws = Some(pid);
        rec.name = name.clone();
        rec.role = role.clone();
        rec.ready = prev.as_ref().map(|p| p.ready).unwrap_or(false);
        rec.connected = true;
        rec.last_seen = now_ms();
        rec.last_ack = prev.as_ref().map(|p| p.last_ack).unwrap_or(0);
        rec.eem_version = match msg.get("eemVersion").as_str() {
            Some(v) => js_slice_to(v, 16).to_string(),
            None => prev.as_ref().map(|p| p.eem_version.clone()).unwrap_or_default(),
        };
        rec.arma_version = match msg.get("armaVersion").as_str() {
            Some(v) => js_slice_to(v, 32).to_string(),
            None => prev.as_ref().map(|p| p.arma_version.clone()).unwrap_or_default(),
        };
        rec.mods = mods;
        rec.world = Some(match msg.get("world").as_str() {
            Some(w) => js_slice_to(protocol::js_trim(w), 48).to_string(),
            None => prev.as_ref().and_then(|p| p.world.clone()).unwrap_or_default(),
        });
        rec.detached = !is_create && !is_new && detached == Some(true);
        rec.old_content = rec.detached && prev.as_ref().map(|p| p.old_content).unwrap_or(false);
        rec.join_seq = prev.as_ref().and_then(|p| p.join_seq);
        let same_hash = prev.as_ref().map(|p| p.token_hash == token_hash).unwrap_or(false);
        rec.token_epoch = if same_hash { Some(prev.as_ref().and_then(|p| p.token_epoch).unwrap_or(1)) } else { None };
        if let Some((epoch, _)) = proj_claim {
            rec.token_epoch = Some(epoch);
        }
        if rec.join_seq.is_none() {
            let top = self.sess(&sid).unwrap().clients.values().filter_map(|c| c.join_seq).max().unwrap_or(0);
            rec.join_seq = Some(top + 1);
        }
        // Taken whenever the token itself went by: a seat from before 0.7.1 gets its key at its next
        // join. (No token on a second join from the seat's own socket: it keeps the one it has.)
        rec.seat_key = if !resume_token.is_empty() { crate::seat::seat_key(&resume_token) } else { prev.as_ref().map(|p| p.seat_key.clone()).unwrap_or_default() };
        rec.token_hash = token_hash;
        rec.person = prev.as_ref().map(|p| p.person.clone()).unwrap_or_default();
        self.sess_mut(&sid).unwrap().join(&client_id, rec);
        self.sess_mut(&sid).unwrap().creator_spent = true;
        if !admitted.invites.is_empty() {
            self.access_admitted(&sid, &client_id, &name, &admitted);
        }
        if let Some(p) = self.peers.get_mut(&pid) {
            p.client_id = Some(client_id.clone());
        }
        self.set_peer_session(pid, Some(&sid));
        self.sess_mut(&sid).unwrap().last_active = now_ms();
        self.persist_meta(&sid);
        if is_create {
            let s = self.sess(&sid).unwrap();
            let (world, req, _) = Core::session_facts(s);
            let f = obj("session.created")
                .with("ok", true)
                .with("sessionId", sid.as_str())
                .with("code", s.code.clone())
                .with("resumeToken", resume_token.as_str())
                .with_opt("creatorToken", if creator_token.is_empty() { None } else { Some(creator_token.clone().into()) })
                .with("world", world)
                .with("requiredMods", Value::Arr(req))
                .with("settings", s.public_settings())
                .with("features", crate::server::session_features(s.project.is_some()));
            self.reply(pid, f);
        }
        self.log_event(if first_join { "join-host" } else { "join" }, &format!("{} as {}", name, role), &sid, &client_id);
        // Who this is to the server (consoleh.rs people_seen). The secret is the person: a client
        // sends the one it holds for this server (or "" to ask) on every join, whatever its client
        // id; `identity.state` hands a secret out once, when this join made a new person. An older
        // client sends nothing and gets nothing new.
        let id_token = msg.get("idToken").as_str().map(|t| js_slice_to(t, 128).to_string());
        let addr = self.peers.get(&pid).map(|p| p.addr.clone()).unwrap_or_default();
        if let Some(t) = self.people_seen(&sid, &client_id, &name, proved, id_token.as_deref(), &addr).or(admitted.secret.clone()) {
            self.reply(pid, obj("identity.state").with("sessionId", sid.as_str()).with("clientId", client_id.as_str()).with("idToken", t));
        }
        // The slot remembers the person it proved, for a ban that has to find every slot of theirs.
        let proven = self.proven_person(&sid, &client_id);
        if !proven.is_empty() {
            if let Some(r) = self.sess_mut(&sid).unwrap().clients.get_mut(&client_id) {
                if r.person != proven {
                    r.person = proven;
                    self.persist_meta(&sid);
                }
            }
        }
        let mut since = int_of(msg.get("since")).unwrap_or(0);
        // Away while the content was replaced: their revision means nothing in the new history. No
        // tail then, the whole mission as a restore (after the state, below).
        let reload = since > 0 && prev.as_ref().map(|p| p.old_content).unwrap_or(false) && !self.sess(&sid).unwrap().clients.get(&client_id).map(|c| c.detached).unwrap_or(false);
        if reload {
            since = self.sess(&sid).unwrap().revision;
        }
        {
            let s = self.sess_mut(&sid).unwrap();
            if s.snapshot.is_none() && !s.ops.is_empty() {
                build_snapshot(s, "auto", None);
            }
        }
        let snap_rev = self.sess(&sid).unwrap().snapshot.as_ref().map(|sn| snapshots::rev_field(sn));
        let floor = match snap_rev {
            Some(r) => since.max(r),
            None => since,
        };
        let joined_detached = self.sess(&sid).unwrap().clients.get(&client_id).map(|c| c.detached).unwrap_or(false);
        if joined_detached {
            let mut st = self.extended_session_state(&sid, &client_id, vec![], vec![], Some(&resume_token));
            st.set("snapshot", Value::Null);
            st.set("detached", true);
            self.send(pid, st);
            let w = json::js_string_or_empty(msg.get("world"));
            self.log_event("join-detached", &format!("{} stays out of the mission (terrain \"{}\")", name, w), &sid, &client_id);
            self.broadcast_lobby(&sid);
            if !self.sess(&sid).unwrap().presence.is_empty() {
                self.broadcast_presence(&sid);
            }
            return;
        }
        let (ops, needs_resync) = self.session_state_for(&sid, floor, MAIN);
        if needs_resync {
            let s = self.sess(&sid).unwrap();
            let head = s.revision;
            let rs = s.snapshot.clone().unwrap_or(Value::Null);
            let rrev = snapshots::rev_field(&rs);
            self.reply(pid, obj("resync.required").with("sessionId", sid.as_str()).with("head", head));
            self.reply(pid, obj("snapshot.state").with("sessionId", sid.as_str()).with("revision", rrev).with("snapshot", rs));
            let (tail, _) = self.session_state_for(&sid, rrev, MAIN);
            for op in tail {
                self.reply(pid, obj("op.broadcast").with("op", op));
            }
            let st = self.extended_session_state(&sid, &client_id, vec![], missing, Some(&resume_token));
            self.send(pid, st);
        } else {
            let st = self.extended_session_state(&sid, &client_id, ops, missing, Some(&resume_token));
            self.send(pid, st);
        }
        if reload {
            self.send_whole_mission(&sid, vec![pid], MAIN);
        }
        self.mf_send_manifest(&sid, pid);
        self.broadcast_lobby(&sid);
        if !self.sess(&sid).unwrap().presence.is_empty() {
            self.broadcast_presence(&sid);
        }
    }

    fn refuse_banned(&mut self, pid: u64, sid: &str, cid: &str, addr: &str, b: &crate::session::Ban) {
        self.log_banned(sid, cid, addr, b);
        let mut f = obj("error").with("code", "banned");
        f.assign(&b.refusal(now_ms()));
        self.reply(pid, f);
    }

    fn on_session_list(&mut self, pid: u64, msg: &Value) {
        let creator = msg.get("creatorToken").as_str().map(String::from);
        // The server's admin sees every session, as on /v1/sessions?all=1.
        let admin = msg.get("adminToken").as_str().map(|t| self.admin_token_ok(t)).unwrap_or(false);
        let mut rows = Vec::new();
        for s in self.sessions.sessions.values() {
            let visible = admin
                || (s.settings.visibility != "private" && !self.o.loopback)
                || self.member_id(pid, &s.session_id).is_some()
                || token_matches(creator.as_deref(), s.creator_hash.as_deref());
            if !visible {
                continue;
            }
            let (world, req, _) = Core::session_facts(s);
            rows.push(Value::Obj(
                Obj::new()
                    .with("sessionId", s.session_id.as_str())
                    .with("players", connected_count(s))
                    .with("maxPlayers", s.settings.max_players)
                    .with("hasPassword", s.settings.password.is_some())
                    .with("locked", s.settings.locked)
                    .with("allowList", s.settings.allow_list)
                    .with("revision", s.revision)
                    .with("createdAt", s.created_at)
                    .with("title", s.settings.title.as_str())
                    .with("visibility", s.settings.visibility.as_str())
                    .with("terrain", s.terrain_info(&world))
                    .with("world", world)
                    .with("requiredMods", Value::Arr(req)),
            ));
        }
        self.reply(pid, obj("session.list").with("sessions", Value::Arr(rows)));
    }

    fn on_session_export(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.scoped(pid, msg) else { return };
        let rq = clean_req_id(msg.get("reqId"));
        let head = |o: Obj| -> Obj {
            let mut f = obj("session.exported").with("sessionId", sid.as_str());
            if let Some(r) = &rq {
                f.set("reqId", r.as_str().into());
            }
            f.assign(&o);
            f
        };
        // In parts (feature `sessionImport`): `part: 0` builds the export and answers its first
        // part with `parts`; the next parts come from the copy kept on the connection, so only the
        // first one counts for the rate limit and they all read the same export.
        let part = msg.get("part").as_int().filter(|i| *i >= 0 && msg.get("part").is_int());
        if let Some(i) = part.filter(|i| *i > 0) {
            let i = i as usize;
            // Each part read keeps the copy two more minutes: a slow reader still gets it all.
            if let Some(x) = self.peers.get_mut(&pid).and_then(|p| p.exp_parts.as_mut()) {
                x.at = crate::limits::now_ms();
            }
            let got = self.peers.get(&pid).and_then(|p| p.exp_parts.as_ref()).filter(|x| x.sid == sid && i + 1 < x.cuts.len()).map(|x| {
                Obj::new()
                    .with("ok", true)
                    .with("format", x.format.as_str())
                    .with("filename", x.filename.as_str())
                    .with("bytes", x.text.len())
                    .with("sha256", x.sha.as_str())
                    .with("parts", x.cuts.len() - 1)
                    .with("part", i)
                    .with("data", &x.text[x.cuts[i]..x.cuts[i + 1]])
            });
            let f = head(got.unwrap_or_else(|| Obj::new().with("ok", false).with("error", "export-expired").with("message", "ask for part 0 again: the export in parts is gone or never started")));
            self.reply(pid, f);
            return;
        }
        if self.throttled(&format!("x|{}|{}", sid, me), 3000.0) {
            let f = head(Obj::new().with("ok", false).with("error", "export-rate-limited").with("message", "one export every 3 seconds"));
            self.reply(pid, f);
            return;
        }
        // A code-off session never delivers stored code, an export included (export_withheld).
        if self.export_withheld(&sid, false) {
            let f = head(Obj::new().with("ok", false).with("error", "code-withheld").with("message", "this session does not share code (allowInit off) and its data holds code"));
            self.reply(pid, f);
            return;
        }
        let md = msg.get("format").as_str() == Some("md");
        let states = msg.get("states").as_bool() != Some(false);
        let built = {
            let s = self.sess(&sid).unwrap();
            let name_of = Core::archive_name_of(s);
            archive::build_archive(s, &name_of, states, None)
        };
        let a = match built {
            Ok(a) => a,
            Err(e) => {
                let f = head(Obj::new().with("ok", false).with("error", e.error.to_string()).with("message", e.message.to_string()));
                self.reply(pid, f);
                return;
            }
        };
        let stem = archive::archive_stem(&sid, None);
        let text = if md { archive::archive_to_markdown(&a) } else { json::stringify(&a) };
        let bytes = text.len();
        if part == Some(0) {
            // Copies kept for parts weigh up to 24 MB each: a few connections at a time, the rest
            // wait for one to finish (or to time out, two minutes after its last part).
            let held = self.peers.iter().filter(|(id, p)| **id != pid && p.exp_parts.is_some()).count();
            if held >= crate::imports::EXPORT_COPIES {
                let f = head(Obj::new().with("ok", false).with("error", "export-busy").with("message", "other exports in parts are being read; try again in a minute"));
                self.reply(pid, f);
                return;
            }
            self.log_event("session-export", &format!("{} {} bytes in parts", if md { "md" } else { "json" }, bytes), &sid, &me);
            let x = crate::imports::ExportParts {
                sid: sid.clone(),
                sha: crate::mfiles::sha256(text.as_bytes()),
                cuts: crate::imports::cut_points(&text, crate::imports::IMPORT_CHUNK),
                filename: format!("{}.{}", stem, if md { "md" } else { "json" }),
                format: if md { "md" } else { "json" }.to_string(),
                text,
                at: crate::limits::now_ms(),
            };
            let f = head(
                Obj::new()
                    .with("ok", true)
                    .with("format", x.format.as_str())
                    .with("filename", x.filename.as_str())
                    .with("bytes", bytes)
                    .with("sha256", x.sha.as_str())
                    .with("parts", x.cuts.len() - 1)
                    .with("part", 0)
                    .with("stats", a.get("stats").clone())
                    .with("data", &x.text[x.cuts[0]..x.cuts[1]]),
            );
            if let Some(p) = self.peers.get_mut(&pid) {
                p.exp_parts = Some(x);
            }
            self.reply(pid, f);
            return;
        }
        if bytes > archive::MAX_WS_BYTES {
            let f = head(
                Obj::new()
                    .with("ok", false)
                    .with("error", "too-large-for-ws")
                    .with("message", "fetch it over HTTP")
                    .with("bytes", bytes)
                    .with("httpPath", format!("/v1/session/{}/export", sid))
                    .with("parts", true),
            );
            self.reply(pid, f);
            return;
        }
        self.log_event("session-export", &format!("{} {} bytes", if md { "md" } else { "json" }, bytes), &sid, &me);
        let f = if md {
            head(Obj::new().with("ok", true).with("format", "md").with("filename", format!("{}.md", stem)).with("bytes", bytes).with("text", text))
        } else {
            head(
                Obj::new()
                    .with("ok", true)
                    .with("format", "json")
                    .with("filename", format!("{}.json", stem))
                    .with("bytes", bytes)
                    .with("stats", a.get("stats").clone())
                    .with("archive", a),
            )
        };
        self.reply(pid, f);
    }

    fn on_session_close(&mut self, pid: u64) {
        let sid = self.peer_session(pid).unwrap_or_default();
        let me = if self.sess(&sid).is_some() { self.member_id(pid, &sid) } else { None };
        let Some(me) = me else {
            self.send(pid, err_frame("unknown-session"));
            return;
        };
        if role_of(self.sess(&sid).unwrap(), Some(&me)) != Some("host") {
            self.fail(pid, "role-denied", "host only");
            return;
        }
        self.log_event("session-close", &format!("by {}", me), &sid, &me);
        self.drop_session(&sid, "");
    }

    fn on_session_leave(&mut self, pid: u64) {
        let left = self.peer_session(pid).unwrap_or_default();
        let lme = if self.sess(&left).is_some() { self.member_id(pid, &left) } else { None };
        let local = self.peers.get(&pid).map(|p| p.local).unwrap_or(false);
        let host_gone = match &lme {
            Some(me) => self.o.embedded && local && role_of(self.sess(&left).unwrap(), Some(me)) == Some("host"),
            None => false,
        };
        self.leave_peer_session(pid);
        if host_gone {
            let me = lme.unwrap_or_default();
            self.log_event("session-host-left", &format!("by {}", me), &left, &me);
            let f = Value::Obj(obj("session.closed").with("sessionId", left.as_str()).with("reason", "host-left").with("kept", true));
            self.broadcast(&left, &f, Some(pid));
            for p in self.peers_of(&left) {
                if p != pid {
                    self.leave_peer_session(p);
                }
            }
        }
        self.reply(pid, obj("session.left").with("sessionId", left));
    }

    pub(crate) fn submit_logged(&mut self, sid: &str, op: &Value, synthesised: bool) -> Submit {
        let Core { sessions, file_log, .. } = self;
        let s = sessions.get_mut(sid).unwrap();
        let r = submit_op(s, op, synthesised, &mut |id, o| file_log.append(id, o));
        self.project_after_ops(sid);
        r
    }

    fn on_op_submit(&mut self, pid: u64, msg: &Value) {
        let sid = json::js_string_or_empty(msg.get("op").get("sessionId"));
        if self.sess(&sid).is_none() {
            self.send(pid, err_frame("unknown-session"));
            return;
        }
        let Some(me) = self.member_id(pid, &sid) else {
            // A private session answers a stranger as if it did not exist (Core::scoped).
            self.send(pid, err_frame(if self.sess(&sid).unwrap().settings.visibility == "public" { "not-joined" } else { "unknown-session" }));
            return;
        };
        if !msg.get("op").is_obj() {
            self.send(pid, err_frame("op-not-an-object"));
            return;
        }
        let mut op = msg.get("op").clone();
        // The author is the authenticated member, whatever the frame claims.
        op.set("clientId", me.as_str());
        let s = self.sess(&sid).unwrap();
        let rec_branch = s.clients.get(&me).map(|r| r.branch.clone()).filter(|b| !b.is_empty());
        let want = match op.get("branch").as_str() {
            Some(b) if !b.is_empty() => b.to_string(),
            _ => rec_branch.unwrap_or_else(|| MAIN.to_string()),
        };
        if !s.branches.contains(&want) {
            self.fail(pid, "unknown-branch", &want);
            return;
        }
        // A personal branch takes ops from its owner, the host and admins only (docs/PROJECTS.md 6).
        if !self.may_write_branch(&sid, &me, &want) {
            let f = obj("op.rejected")
                .with("sessionId", sid.as_str())
                .with_opt("operationId", op.get_opt("operationId").cloned())
                .with_opt("entityId", op.get_opt("entityId").cloned())
                .with("code", "branch-readonly");
            self.reply(pid, f);
            return;
        }
        let s = self.sess(&sid).unwrap();
        op.set("branch", want.as_str());
        let t = op.get("type").as_str().unwrap_or("").to_string();
        let need = op_permission(&t);
        if !can_do(s, Some(&me), need) || (t == "undo.inverse" && !can_do(s, Some(&me), "edit")) {
            let role = role_of(s, Some(&me)).unwrap_or("undefined").to_string();
            let mut f = err_denied(need, &format!("role {} lacks {}", role, need));
            for k in ["operationId", "entityId"] {
                if let Some(v) = op.get_opt(k).filter(|v| v.is_str()) {
                    f.set(k, v.clone());
                }
            }
            self.send(pid, f);
            return;
        }
        if let Some(e) = validate_op(&op) {
            self.send(pid, err_frame(&e));
            return;
        }
        let s = self.sess(&sid).unwrap();
        // Only the caller's own earlier op, on the same entity, may be undone.
        if t == "undo.inverse" {
            let undoes = op.get("payload").get("undoes").as_str().unwrap_or("");
            let rev = if undoes.is_empty() { None } else { s.op_id_to_rev.get(undoes).copied() };
            let target = rev.and_then(|r| {
                let i = first_after(&s.ops, r - 1);
                s.ops.get(i).filter(|o| crate::session::rev_of(o) == r)
            });
            let ok = match target {
                Some(tg) => tg.get("clientId").as_str() == Some(me.as_str()) && tg.get_opt("entityId") == op.get_opt("entityId"),
                None => false,
            };
            if !ok {
                self.fail(pid, "op-denied", "undo may only invert your own op");
                return;
            }
        }
        let rejected = |code: &str| -> Obj {
            obj("op.rejected")
                .with("sessionId", sid.as_str())
                .with_opt("operationId", op.get_opt("operationId").cloned())
                .with_opt("entityId", op.get_opt("entityId").cloned())
                .with("code", code)
        };
        if !s.settings.allow_init && op_carries_code(&op) {
            let f = rejected("code-disabled");
            self.reply(pid, f);
            self.log_event("op-rejected", "code attribute while allowInit is off", &sid, &me);
            return;
        }
        // Locks are advisory unless the session sets strictLocks: the edit goes through and the
        // editor gets a lock.warning (at most one every 2 s per editor and entity). They concern people on the
        // same line of work only: a holder on another branch edits another copy of the object.
        let eid = op.get("entityId").as_str().map(String::from);
        let lockable = eid.is_some() && (t.starts_with("entity.") || t == "undo.inverse");
        if let Some(eid) = eid.as_ref().filter(|_| lockable) {
            if let Some(l) = s.locks.get(eid).cloned() {
                if l.client_id != me && self.branch_of_client(&sid, Some(&l.client_id)) == want {
                    let hname = s.clients.get(&l.client_id).map(|c| c.name.clone()).unwrap_or_else(|| l.client_id.clone());
                    if s.settings.strict_locks {
                        let f = rejected("entity-locked").with("holder", l.client_id.as_str()).with("holderName", hname);
                        self.reply(pid, f);
                        self.log_event("op-rejected", &format!("locked by {}", l.client_id), &sid, &me);
                        return;
                    }
                    let color = crate::presence::client_color(s, &l.client_id);
                    if !self.throttled(&format!("w|{}|{}|{}", sid, me, eid), 2000.0) {
                        let f = obj("lock.warning").with("sessionId", sid.as_str()).with("entityId", eid.as_str()).with("holder", l.client_id.as_str()).with("holderName", hname).with("color", color);
                        self.reply(pid, f);
                    }
                }
            }
        }
        let stamped = match self.submit_logged(&sid, &op, false) {
            Submit::Invalid(r) => {
                self.send(pid, err_frame(&r));
                return;
            }
            Submit::Duplicate(rev) => {
                let f = obj("op.ack").with_opt("operationId", op.get_opt("operationId").cloned()).with("revision", rev).with("duplicate", true);
                self.reply(pid, f);
                return;
            }
            Submit::Applied(o) => o,
        };
        let srev = crate::session::rev_of(&stamped);
        let now = now_ms();
        {
            let s = self.sess_mut(&sid).unwrap();
            if let Some(r) = s.clients.get_mut(&me) {
                r.last_ack = srev;
            }
            s.last_active = now;
        }
        let conflict_rev = stamped.get("conflict").get("withRevision").as_int().filter(|_| stamped.get("conflict").truthy());
        let mut ack = obj("op.ack")
            .with_opt("operationId", stamped.get_opt("operationId").cloned())
            .with("revision", srev)
            .with_opt("seq", stamped.get_opt("seq").cloned())
            .with("branch", want.as_str());
        if stamped.get("conflict").truthy() {
            ack = ack.with_opt("conflict", stamped.get("conflict").get_opt("withRevision").cloned());
        }
        self.reply(pid, ack);
        let st = stamped.get("type").as_str().unwrap_or("");
        // The first accepted edit of a free entity on main takes a soft lock; later edits by the
        // holder refresh it. It lapses on idle, deselect or disconnect, and never evicts another holder.
        if let Some(eid) = stamped.get("entityId").as_str() {
            if st.starts_with("entity.") && st != "entity.create" && st != "entity.delete" && want == MAIN {
                let s = self.sess_mut(&sid).unwrap();
                let mut added = false;
                match s.locks.get_mut(eid) {
                    Some(cur) if cur.client_id == me => cur.since = now,
                    Some(_) => {}
                    None => {
                        let mine = s.locks.values().filter(|l| l.client_id == me).count();
                        if mine < MAX_LOCKS_PER_CLIENT {
                            s.locks.set(eid, Lock { client_id: me.clone(), since: now, soft: true });
                            added = true;
                        }
                    }
                }
                if added {
                    self.broadcast_locks_soon(&sid);
                }
            }
        }
        // This op landed after a concurrent one on the same thing: tell the overridden author, throttled.
        if let Some(wr) = conflict_rev {
            let s = self.sess(&sid).unwrap();
            let wi = first_after(&s.ops, wr - 1);
            let lost = s.ops.get(wi).filter(|o| crate::session::rev_of(o) == wr).cloned();
            if let Some(lost) = lost {
                let lc = lost.get("clientId").as_str().unwrap_or("").to_string();
                let seid = json::js_string(stamped.get("entityId"));
                if !lc.is_empty() && lc != me && !self.throttled(&format!("o|{}|{}|{}", sid, lc, seid), 1500.0) {
                    let s = self.sess(&sid).unwrap();
                    let by_name = s.clients.get(&me).map(|c| c.name.clone()).unwrap_or_else(|| me.clone());
                    let f = obj("op.overridden")
                        .with("sessionId", sid.as_str())
                        .with_opt("entityId", stamped.get_opt("entityId").cloned())
                        .with_opt("type", lost.get_opt("type").cloned())
                        .with_opt("yourOperationId", lost.get_opt("operationId").cloned())
                        .with_opt("yourRevision", lost.get_opt("revision").cloned())
                        .with("by", me.as_str())
                        .with("byName", by_name)
                        .with("byColor", crate::presence::client_color(s, &me))
                        .with("revision", srev)
                        .with_opt("newType", stamped.get_opt("type").cloned());
                    self.send_to_client(&sid, &lc, Value::Obj(f));
                }
            }
        }
        let frame = self.op_frame(&sid, &stamped);
        self.broadcast_branch(&sid, &frame, &want, None);
        if self.sess(&sid).unwrap().ops.len() % 100 == 0 {
            self.auto_snapshot(&sid);
        }
    }

    fn on_branch_create(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.scoped(pid, msg) else { return };
        if self.proj(&sid).is_some() && msg.get("at").is_str() {
            return self.on_branch_create_at(pid, &sid, &me, msg);
        }
        let s = self.sess(&sid).unwrap();
        if !can_do(s, Some(&me), "edit") {
            return self.send(pid, err_denied("edit", "branching needs edit"));
        }
        if !gitops::valid_branch_name(msg.get("name")) {
            return self.fail(pid, "bad-branch-name", &json::js_string_or_empty(msg.get("name")));
        }
        let name = msg.get("name").as_str().unwrap_or("").to_string();
        if s.branches.contains(&name) {
            return self.fail(pid, "branch-exists", &name);
        }
        // A deleted name stays reserved: its ops are still in the append-only log, and a new branch
        // with that name would inherit them.
        if s.deleted_branches.contains(&name) {
            return self.fail(pid, "branch-exists", &format!("{} (deleted names stay reserved)", name));
        }
        if s.branches.len() >= MAX_BRANCHES {
            return self.fail(pid, "too-many-branches", &format!("max {}", MAX_BRANCHES));
        }
        let parent_name = str_or(msg.get("from"), str_or(msg.get("fromBranch"), MAIN)).to_string();
        if !s.branches.contains(&parent_name) {
            return self.fail(pid, "unknown-branch", &parent_name);
        }
        let personal = msg.get("personal").as_bool() == Some(true);
        let at_head = int_of(msg.get("fromRevision")).or_else(|| int_of(msg.get("from"))).is_none();
        if self.proj(&sid).is_some() {
            if let Err(code) = self.branch_limits(&sid, &me, personal) {
                return self.fail(pid, code, "");
            }
            if at_head {
                self.commit_pending(&sid, &parent_name, &format!("before branch {}", name), &me);
            }
        }
        let s = self.sess(&sid).unwrap();
        let parent = s.branches.get(&parent_name).unwrap();
        let mut from = parent.head;
        let rev_in = int_of(msg.get("fromRevision")).or_else(|| int_of(msg.get("from")));
        if let Some(r) = rev_in {
            from = r;
            if from < 0 || from > s.revision {
                return self.fail(pid, "bad-revision", &r.to_string());
            }
        }
        let sync_seq = Some(s.seq_at(&parent_name, from));
        let b = Branch {
            name: name.clone(),
            sync_seq,
            base: from,
            parent: parent_name.clone(),
            head: from,
            seq: 0,
            merged: false,
            created_at: now_ms(),
            by: me.clone(),
            label: msg.get("label").as_str().map(|l| js_slice_to(l, 80).to_string()).unwrap_or_default(),
            ..Default::default()
        };
        self.sess_mut(&sid).unwrap().branches.set(&name, b);
        self.persist_meta(&sid);
        if self.mf_loaded(&sid) {
            mf::fork_table(self.mf_of(&sid), &parent_name, &name);
            self.mf_save(&sid);
        }
        self.log_event("branch-create", &format!("{} from {}@{}", name, parent_name, from), &sid, &me);
        let world = self.branch_world(&sid, &parent_name);
        let head = match self.proj_mut(&sid) {
            Some(p) => {
                let ph = p.refs.get(&parent_name).map(|r| r.head.clone()).unwrap_or_default();
                // At the parent's head the new ref starts on its head commit; at an older revision it has
                // none until its first commit.
                let h = if at_head { ph } else { String::new() };
                p.refs.set(
                    &name,
                    crate::project::Ref { head: h.clone(), base: h.clone(), parent: parent_name.clone(), owner: if personal { me.clone() } else { String::new() }, personal, created_at: now_ms(), by: me.clone(), world, ..Default::default() },
                );
                p.save_refs();
                Some(h)
            }
            None => None,
        };
        let st = gitops::branch_state(self.sess(&sid).unwrap(), &name);
        let f = obj("branch.state")
            .with("sessionId", sid.as_str())
            .with("branch", name.as_str())
            .with("state", st)
            .with("base", from)
            .with("parent", parent_name.as_str())
            .with("revision", from)
            .with("seq", 0)
            .with("created", true)
            .with_opt("head", head.map(|h| if h.is_empty() { Value::Null } else { Value::from(h) }));
        self.reply(pid, f);
        self.send_branch_lists(&sid, Some(pid));
    }

    fn on_branch_switch(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.scoped(pid, msg) else { return };
        let name = msg.get("name").as_str().unwrap_or("").to_string();
        let s = self.sess(&sid).unwrap();
        if !s.branches.contains(&name) {
            return self.fail(pid, "unknown-branch", &name);
        }
        let Some(rec) = s.clients.get(&me) else {
            return self.send(pid, err_frame("not-joined"));
        };
        let leaving = if rec.branch.is_empty() { MAIN.to_string() } else { rec.branch.clone() };
        let rec_name = rec.name.clone();
        let color = crate::presence::client_color(s, &me);
        let lk = format!("{}|{}", sid, me);
        let open = self.live_at.get(&lk).map(|l| l.open).unwrap_or(false);
        if leaving != name && open {
            if let Some(l) = self.live_at.get_mut(&lk) {
                l.open = false;
            }
            let f = Value::Obj(
                obj("live.state")
                    .with("sessionId", sid.as_str())
                    .with("clientId", me.as_str())
                    .with("name", rec_name)
                    .with("color", color)
                    .with("items", Value::Arr(vec![]))
                    .with("phase", "end")
                    .with("branch", leaving.as_str()),
            );
            self.broadcast_branch(&sid, &f, &leaving, Some(pid));
        }
        let s = self.sess_mut(&sid).unwrap();
        if let Some(r) = s.clients.get_mut(&me) {
            r.branch = name.clone();
        }
        let s = self.sess(&sid).unwrap();
        let br = s.branches.get(&name).unwrap().clone();
        let st = gitops::branch_state(s, &name);
        let f = obj("branch.state")
            .with("sessionId", sid.as_str())
            .with("branch", name.as_str())
            .with("state", st)
            .with("base", br.base)
            .with("revision", br.head)
            .with("seq", br.seq)
            .with("switched", true);
        self.reply(pid, f);
        self.log_event("branch-switch", &format!("{} -> {}", me, name), &sid, &me);
        self.mf_send_manifest(&sid, pid);
        self.send_branch_lists(&sid, None);
        if leaving != name && !self.sess(&sid).unwrap().presence.is_empty() {
            self.broadcast_presence(&sid);
        }
    }

    fn main_state_frame(&self, sid: &str) -> Value {
        let s = self.sess(sid).unwrap();
        let mb = s.branches.get(MAIN).cloned().unwrap_or_default();
        Value::Obj(
            obj("branch.state")
                .with("sessionId", sid)
                .with("branch", MAIN)
                .with("state", gitops::branch_state(s, MAIN))
                .with("base", mb.base)
                .with("revision", mb.head)
                .with("seq", mb.seq)
                .with("switched", true),
        )
    }

    fn on_branch_delete(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.scoped(pid, msg) else { return };
        let name = msg.get("name").as_str().unwrap_or("").to_string();
        if name == MAIN {
            return self.send(pid, err_frame("cannot-delete-main"));
        }
        let s = self.sess(&sid).unwrap();
        let Some(br) = s.branches.get(&name) else {
            return self.fail(pid, "unknown-branch", &name);
        };
        if !is_privileged(s, Some(&me)) && !(!br.by.is_empty() && br.by == me && can_do(s, Some(&me), "edit")) {
            return self.fail(pid, "role-denied", "only the author or host/admin can delete");
        }
        let kids = gitops::children_of(s, &name);
        if !kids.is_empty() {
            return self.fail(pid, "branch-has-children", &kids.join(","));
        }
        let s = self.sess_mut(&sid).unwrap();
        let mut moved = Vec::new();
        for (cid, c) in s.clients.iter_mut() {
            if c.branch == name {
                c.branch = MAIN.into();
                moved.push(cid.clone());
            }
        }
        s.branches.remove(&name);
        if !s.deleted_branches.contains(&name) {
            s.deleted_branches.push(name.clone());
        }
        self.persist_meta(&sid);
        if self.mf_loaded(&sid) && self.mf_of(&sid).tables.remove(&name).is_some() {
            self.mf_save(&sid);
        }
        self.log_event("branch-delete", &name, &sid, &me);
        for p in self.peers_of(&sid) {
            if self.peer_client(p).map(|c| moved.contains(&c)).unwrap_or(false) {
                self.mf_send_manifest(&sid, p);
            }
        }
        for cid in &moved {
            for p in self.peers_of(&sid) {
                if self.peer_client(p).as_deref() == Some(cid.as_str()) && self.peer_alive(p) {
                    let f = self.main_state_frame(&sid);
                    self.send(p, f);
                }
            }
        }
        let by_name = self.sess(&sid).unwrap().clients.get(&me).map(|c| c.name.clone()).unwrap_or_else(|| me.clone());
        if !moved.is_empty() && !self.sess(&sid).unwrap().presence.is_empty() {
            self.broadcast_presence(&sid);
        }
        let f = Value::Obj(obj("branch.deleted").with("sessionId", sid.as_str()).with("branch", name.as_str()).with("by", me.as_str()).with("byName", by_name));
        self.broadcast(&sid, &f, None);
        self.send_branch_lists(&sid, None);
    }

    fn on_branch_merge(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.scoped(pid, msg) else { return };
        // Clients with the `projects` cap get the commit-graph merge (docs/PROJECTS.md section 7).
        if self.proj(&sid).is_some() && self.peers.get(&pid).map(|p| p.projects).unwrap_or(false) {
            return self.project_merge(pid, &sid, &me, msg);
        }
        let from_name = match msg.get("from").as_str() {
            Some(f) if !f.is_empty() => f.to_string(),
            _ => msg.get("name").as_str().unwrap_or("").to_string(),
        };
        let into_name = str_or(msg.get("into"), MAIN).to_string();
        let s = self.sess(&sid).unwrap();
        let Some(br) = s.branches.get(&from_name).cloned() else {
            return self.fail(pid, "unknown-branch", &from_name);
        };
        let Some(tgt) = s.branches.get(&into_name).cloned() else {
            return self.fail(pid, "unknown-branch", &into_name);
        };
        if from_name == into_name {
            return self.fail(pid, "bad-merge", "cannot merge a branch into itself");
        }
        if !is_privileged(s, Some(&me)) && !(into_name != MAIN && !tgt.by.is_empty() && tgt.by == me && can_do(s, Some(&me), "edit")) {
            let d = if into_name == MAIN { "merging into main is host/admin only" } else { "merging is for the target branch author or host/admin" };
            return self.fail(pid, "role-denied", d);
        }
        if br.merged && from_name != MAIN {
            return self.fail(pid, "already-merged", &from_name);
        }
        let strategy = match msg.get("strategy").as_str() {
            Some("theirs") => "theirs",
            Some("fail") => "fail",
            _ => "ours",
        };
        // A dry run's revisions: the merge applies only if neither branch moved since.
        let (src_rev, tgt_rev) = (br.head, tgt.head);
        if let Some(ex) = msg.get("expect").as_obj() {
            let moved = |k: &str, now: i64| ex.get(k).and_then(|v| v.as_int()).map(|v| v != now).unwrap_or(false);
            if moved("baseRevision", src_rev) || moved("targetRevision", tgt_rev) {
                return self.fail(pid, "merge-stale", &format!("{} is at {}, {} at {}: preview again", from_name, src_rev, into_name, tgt_rev));
            }
        }
        let dry = msg.get("dryRun").as_bool() == Some(true);
        if !dry && self.proj(&sid).is_some() {
            self.commit_pending(&sid, &into_name, "before merge", &me);
            self.commit_pending(&sid, &from_name, "before merge", &me);
        }
        let s = self.sess(&sid).unwrap();
        let started = now_ms();
        let (anc, mrev) = gitops::merge_base(s, &from_name, &into_name);
        let base_state = fold_ops(lineage_ops(s, &anc, mrev).iter(), 0);
        let ours = gitops::branch_state(s, &into_name);
        let theirs = gitops::branch_state(s, &from_name);
        let size = gitops::merge_size(&base_state, &ours, &theirs);
        if size > gitops::MERGE_MAX_ENTITIES {
            return self.fail(pid, "merge-too-large", &format!("{} entities, at most {} in one merge", size, gitops::MERGE_MAX_ENTITIES));
        }
        let resolve = gitops::clean_resolve(msg.get("resolve"));
        let mut mr = gitops::merge_states(&base_state, &ours, &theirs, strategy, resolve.as_ref());
        gitops::keep_unresolved(&mut mr.state, &ours, &mr.conflicts);
        if now_ms() - started > gitops::MERGE_BUDGET_MS {
            return self.fail(pid, "merge-too-slow", &format!("over {} ms; nothing was applied", gitops::MERGE_BUDGET_MS));
        }
        let unresolved = mr.conflicts.iter().filter(|c| c.get("resolution").as_str() == Some("unresolved")).count();
        let conflicts_total = mr.conflicts.len();
        let report: Vec<Value> = mr
            .conflicts
            .iter()
            .map(|c| if c.get("text").truthy() { c.get("text").clone() } else { Value::from(format!("{} {}", json::js_string(c.get("kind")), json::js_string(c.get("id")))) })
            .collect();
        let n_ent = mr.conflicts.iter().filter(|c| c.get("kind").as_str() == Some("entity")).count();
        let n_mis = mr.conflicts.iter().filter(|c| c.get("kind").as_str() == Some("mission")).count();
        let summary = if mr.conflicts.is_empty() { "no conflicts".to_string() } else { format!("{} conflict(s): {} entity, {} mission", mr.conflicts.len(), n_ent, n_mis) };
        let ce: Vec<Value> = mr.conflicted_entities.iter().map(|e| Value::from(e.as_str())).collect();
        // Additive: a dry run reports what the merge would do and applies nothing.
        if msg.get("dryRun").as_bool() == Some(true) {
            let mut d = gitops::diff_states(&ours, &mr.state);
            let lines: Vec<Value> = gitops::describe_diff(&d, 0).into_iter().map(Value::from).collect();
            gitops::enrich_diff(&mut d);
            let side = |st: &Value, c: &Value| -> Value {
                let id = c.get("id").as_str().unwrap_or("");
                if c.get("kind").as_str() == Some("mission") { st.get("mission").get(id).clone() } else { st.get("entities").get(id).clone() }
            };
            let conflicts: Vec<Value> = mr
                .conflicts
                .iter()
                .take(gitops::MERGE_CONFLICTS_SHOWN)
                .map(|c| {
                    let (o, t) = (side(&ours, c), side(&theirs, c));
                    let name = if c.get("kind").as_str() == Some("mission") { json::js_string_or_empty(c.get("id")) } else { gitops::entity_name(if o.truthy() { &o } else { &t }) };
                    let mut row = c.as_obj().cloned().unwrap_or_default();
                    row.set("name", name.into());
                    row.set("ours", o);
                    row.set("theirs", t);
                    Value::Obj(row)
                })
                .collect();
            let mut conflicts = conflicts;
            if !self.sess(&sid).unwrap().settings.allow_init {
                crate::projh::strip_legacy_conflicts(&mut conflicts);
            }
            let f = obj("branch.mergePreview")
                .with("ok", true)
                .with("sessionId", sid.as_str())
                .with("from", from_name.as_str())
                .with("into", into_name.as_str())
                .with("baseRevision", src_rev)
                .with("targetRevision", tgt_rev)
                .with("strategy", strategy)
                .with("conflicts", Value::Arr(conflicts))
                .with("conflictsTotal", conflicts_total)
                .with("conflictsTruncated", conflicts_total > gitops::MERGE_CONFLICTS_SHOWN)
                .with("conflictedEntities", Value::Arr(ce))
                .with("unresolved", unresolved)
                .with("counts", d.get("counts").clone())
                .with("lines", Value::Arr(lines))
                .with("diff", d)
                .with("summary", summary);
            return self.reply(pid, f);
        }
        if strategy == "fail" && unresolved > 0 {
            let f = obj("branch.mergeFailed")
                .with("sessionId", sid.as_str())
                .with("branch", from_name.as_str())
                .with("from", from_name.as_str())
                .with("into", into_name.as_str())
                .with("conflicts", Value::Arr(mr.conflicts.iter().take(gitops::MERGE_CONFLICTS_SHOWN).cloned().collect()))
                .with("conflictsTotal", conflicts_total)
                .with("conflictedEntities", Value::Arr(ce))
                .with("report", Value::Arr(report.into_iter().take(gitops::MERGE_CONFLICTS_SHOWN).collect()))
                .with("summary", summary);
            self.reply(pid, f);
            self.log_event("branch-merge", &format!("{} -> {} FAILED: {} conflicts", from_name, into_name, mr.conflicts.len()), &sid, &me);
            return;
        }
        let replay = gitops::revert_ops(&ours, &mr.state);
        let applied = self.submit_synth(&sid, &me, &into_name, replay);
        self.project_after_ops(&sid);
        let mut file_conflicts: Vec<Value> = Vec::new();
        let mut file_skipped: Vec<Value> = Vec::new();
        if self.mf_loaded(&sid) && self.mf_of(&sid).tables.contains(&from_name) {
            let blobs = self.mf_blobs(&sid);
            let actor = self.mf_actor(&sid, &me);
            let allow = self.sess(&sid).unwrap().settings.allow_init;
            match mf::merge_tables(self.mf_of(&sid), &blobs, &from_name, &into_name, &actor, allow) {
                Ok(m) => {
                    file_conflicts = m.conflicts.iter().map(|x| Value::from(x.as_str())).collect();
                    file_skipped = m.skipped.iter().map(|x| Value::from(x.as_str())).collect();
                    if !m.changed.is_empty() {
                        self.mf_save(&sid);
                        self.mf_manifest_to_branch(&sid, &into_name);
                    }
                }
                Err(e) => crate::logging::warn("mfile.merge_failed", Obj::new().with("sessionId", sid.as_str()).with("detail", e.to_string())),
            }
        }
        if from_name != MAIN {
            if let Some(b) = self.sess_mut(&sid).unwrap().branches.get_mut(&from_name) {
                b.merged = true;
            }
        }
        // The parent merged into its child: the child is level with the parent again.
        {
            let s = self.sess_mut(&sid).unwrap();
            let (pseq, rev) = (s.branches.get(&from_name).map(|b| b.seq).unwrap_or(0), s.revision);
            if let Some(b) = s.branches.get_mut(&into_name) {
                let parent = if b.parent.is_empty() { MAIN } else { b.parent.as_str() };
                if parent == from_name && into_name != MAIN {
                    b.sync_seq = Some(pseq);
                    b.sync_rev = rev;
                }
            }
        }
        self.persist_meta(&sid);
        let mut merge_commit = Value::Null;
        if self.proj(&sid).is_some() {
            let p = self.proj(&sid).unwrap();
            let a = p.refs.get(&into_name).map(|r| r.head.clone()).unwrap_or_default();
            let b = p.refs.get(&from_name).map(|r| r.head.clone()).unwrap_or_default();
            let parents: Vec<String> = [a, b].into_iter().filter(|x| !x.is_empty()).collect();
            if let Ok((c, _)) = self.project_commit(&sid, &into_name, "merge", &format!("merge {} into {}", from_name, into_name), &me, Some(parents)) {
                merge_commit = c.get("id").clone();
            }
        }
        self.log_event("branch-merge", &format!("{} -> {}: {} op(s), {} conflict(s)", from_name, into_name, applied.len(), mr.conflicts.len()), &sid, &me);
        // One frame per op would overflow members' queues on a large merge: they reload instead.
        self.send_applied(&sid, &applied, &into_name, "merge", None);
        let rev = self.sess(&sid).unwrap().revision;
        let f = Value::Obj(
            obj("branch.merged")
                .with("sessionId", sid.as_str())
                .with_opt("codeWithheld", self.code_withheld_note(&sid))
                .with("branch", from_name.as_str())
                .with("from", from_name.as_str())
                .with("into", into_name.as_str())
                .with("strategy", strategy)
                .with("applied", applied.len())
                .with("conflicts", Value::Arr(mr.conflicts.into_iter().take(gitops::MERGE_CONFLICTS_SHOWN).collect()))
                .with("conflictsTotal", conflicts_total)
                .with("conflictedEntities", Value::Arr(ce))
                .with("report", Value::Arr(report.into_iter().take(gitops::MERGE_CONFLICTS_SHOWN).collect()))
                .with("summary", summary)
                .with("revision", rev)
                .with("fileConflicts", Value::Arr(file_conflicts))
                .with("fileSkipped", Value::Arr(file_skipped))
                .with("commit", merge_commit),
        );
        self.broadcast(&sid, &f, None);
        self.send_branch_lists(&sid, None);
    }

    fn on_diff_get(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.scoped(pid, msg) else { return };
        let s = self.sess(&sid).unwrap();
        let branch = match msg.get("branch").as_str() {
            Some(b) if s.branches.contains(b) => b.to_string(),
            _ => self.branch_of_client(&sid, Some(&me)),
        };
        let to = int_of(msg.get("to")).unwrap_or(s.revision);
        let from = int_of(msg.get("from")).unwrap_or(0);
        if from < 0 || to < 0 || to > s.revision {
            return self.fail(pid, "bad-revision", &format!("{}..{}", from, to));
        }
        let (Some(a), Some(b)) = (fold_to_revision(s, from, Some(&branch)), fold_to_revision(s, to, Some(&branch))) else {
            return self.fail(pid, "resync-required", "revision predates retained history");
        };
        let d = gitops::diff_states(&a, &b);
        let lines: Vec<Value> = gitops::describe_diff(&d, 0).into_iter().map(Value::from).collect();
        let f = obj("diff.state").with("sessionId", sid.as_str()).with("from", from).with("to", to).with("diff", d).with("lines", Value::Arr(lines));
        self.reply(pid, f);
    }

    fn on_session_revert(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.scoped(pid, msg) else { return };
        let s = self.sess(&sid).unwrap();
        if !can_do(s, Some(&me), "restore") {
            return self.send(pid, err_denied("restore", "revert needs the restore permission"));
        }
        let to = int_of(msg.get("to")).unwrap_or(0);
        if to < 0 || to > s.revision {
            return self.fail(pid, "bad-revision", &to.to_string());
        }
        let on = self.branch_of_client(&sid, Some(&me));
        let (Some(head), Some(target)) = (fold_to_revision(s, s.revision, Some(&on)), fold_to_revision(s, to, Some(&on))) else {
            return self.fail(pid, "resync-required", "revision predates retained history");
        };
        let ops = gitops::revert_ops(&head, &target);
        let applied = self.submit_synth(&sid, &me, &on, ops);
        self.project_after_ops(&sid);
        let (mut fr, mut fs) = (0usize, 0usize);
        if self.mf_loaded(&sid) {
            let blobs = self.mf_blobs(&sid);
            let actor = self.mf_actor(&sid, &me);
            let allow = self.sess(&sid).unwrap().settings.allow_init;
            let rv = mf::revert_table(self.mf_of(&sid), &blobs, &on, to, &actor, allow);
            fr = rv.changed.len();
            fs = rv.skipped.len();
            if fr > 0 {
                self.mf_save(&sid);
                self.mf_manifest_to_branch(&sid, &on);
            }
        }
        self.log_event("revert", &format!("to rev {}: {} op(s), {} file(s)", to, applied.len(), fr), &sid, &me);
        if self.proj(&sid).is_some() && (!applied.is_empty() || fr > 0) {
            let _ = self.project_commit(&sid, &on, "revert", &format!("revert to revision {}", to), &me, None);
        }
        let f = obj("revert.done")
            .with("sessionId", sid.as_str())
            .with_opt("codeWithheld", self.code_withheld_note(&sid))
            .with("to", to)
            .with("applied", applied.len())
            .with("branch", on.as_str())
            .with("filesReverted", fr)
            .with("filesSkipped", fs);
        self.reply(pid, f);
        self.send_applied(&sid, &applied, &on, "revert", None);
    }

    fn on_snapshot_request(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.scoped(pid, msg) else { return };
        let on = self.branch_of_client(&sid, Some(&me));
        // The last saved version and the ops since, unless those are too many frames for the
        // asker's queue (it was told to reload after a large restore): then the head, whole.
        let s = self.sess(&sid).unwrap();
        let behind = s.snapshot.as_ref().map(|sn| gitops::too_many_frames(&crate::operations::ops_after(s, snapshots::rev_field(sn), Some(MAIN)))).unwrap_or(false);
        let snap = if on == MAIN && !behind {
            let s = self.sess_mut(&sid).unwrap();
            match s.snapshot.clone() {
                Some(sn) => sn,
                None => build_snapshot(s, "auto", None),
            }
        } else {
            let s = self.sess(&sid).unwrap();
            let st = gitops::branch_state(s, &on);
            Value::Obj(
                Obj::new()
                    .with("sessionId", sid.as_str())
                    .with("revision", s.revision)
                    .with("createdAt", now_ms())
                    .with("label", if on == MAIN { "head".to_string() } else { format!("branch:{}", on) })
                    .with("digest", digest_state(&st, None))
                    .with("state", st),
            )
        };
        let head = self.sess(&sid).unwrap().revision;
        if let Some(e) = validate_snapshot(&snap, head) {
            return self.send(pid, err_frame(e));
        }
        let rev = snapshots::rev_field(&snap);
        self.reply(pid, obj("snapshot.state").with("sessionId", sid.as_str()).with("revision", snap.get("revision").clone()).with("snapshot", snap));
        let (ops, _) = self.session_state_for(&sid, rev, &on);
        for op in ops {
            self.reply(pid, obj("op.broadcast").with("op", op));
        }
    }
}

/// Requests answered by folding whole states: a few dozen bytes in, up to a second of work under
/// the state lock on a large mission. Each member has FOLD_BUDGET_MS of that work, given back at
/// FOLD_REFILL of real time. A small mission costs microseconds and never meets it; without it, one
/// viewer asking for `diff.get` in a loop took all of the server's time.
pub const FOLD_KINDS: [&str; 11] = [
    "diff.get", "snapshot.diff", "sync.verify", "snapshot.request", "snapshot.create", "snapshot.restore", "session.revert", "branch.create", "branch.switch",
    "branch.merge", "commit.diff",
];
pub const FOLD_BUDGET_MS: f64 = 2000.0;
pub const FOLD_REFILL: f64 = 0.2;
/// Requests answered whatever they cost: one merge can take the whole budget on a slow PC, and
/// the branch its author makes next is not a loop. Counted anew once the debt is paid back.
pub const FOLD_FREE: u32 = 8;

/// Messages that add to a session's stored data. Checked against the server's data cap and the
/// session's history budget (Core::write_room); deletions are not in the list, so room can be
/// made.
pub const STORAGE_WRITES: [&str; 14] = [
    "op.submit", "commit.create", "commit.checkout", "snapshot.create", "snapshot.restore", "branch.create", "branch.merge", "mission.replace",
    "session.revert", "project.push", "object.put", "mfile.put", "mfile.resolve", "mfile.mission",
];

/// Join-code checks a minute an address keeps while its guessing brake is on (on_join).
pub const JOIN_LANE_PER_MIN: u32 = 6;
