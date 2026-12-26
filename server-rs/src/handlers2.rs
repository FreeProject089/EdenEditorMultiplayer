//! Websocket frame dispatch, second half (handle_more): the panel views (ui.open, ui.query), test
//! sessions, snapshots and restore, mission.replace, desync heal, lobby settings and roles,
//! presence, live edits, locks, mission files. Same rules as handlers.rs: the state lock is held,
//! nothing blocks, and frames keep the shapes and refusal codes the Node server uses.

use crate::activity;
use crate::discover::{list_lobbies, LobbyQuery};
use crate::gitops;
use crate::json::{self, js_slice_to, Obj, Value};
use crate::limits::{now_ms, safe_equal, token_matches};
use crate::lobby::{can_do, check_join, check_role_change, is_privileged, role_of, JoinCheck};
use crate::mfiles as mf;
use crate::operations::Submit;
use crate::presence::{self, client_color, presence_name, sanitize_hex_color, sanitize_live_items, update_presence, FANOUT_INTERVAL_MS};
use crate::protocol::{self, clean_text, sanitize_settings, EEM_VERSION, PROTOCOL_VERSION};
use crate::server::*;
use crate::session::{Lock, TestProposal, MAIN};
/// diag.unsynced: at most 20 reason counters, one report per member every 30 s.
const DIAG_MAX_REASONS: usize = 20;
const DIAG_MIN_MS: f64 = 30000.0;

use crate::snapshots::{as_state, digest_state, eff_class, entity_digests, fold_to_revision, live_count, snapshot_list};

fn int_of(v: &Value) -> Option<i64> {
    if v.is_int() {
        v.as_int()
    } else {
        None
    }
}

fn attr_filter(v: &Value) -> Option<Vec<String>> {
    v.as_arr().map(|a| a.iter().filter_map(|x| x.as_str()).filter(|s| json::js_len(s) <= 64).take(16).map(String::from).collect())
}

pub(crate) fn world_ok(w: &str) -> bool {
    !w.is_empty() && w.len() <= 48 && w.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn view_ok(v: &str) -> bool {
    !v.is_empty() && v.len() <= 24 && v.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-')
}

fn entity_ref_ok(v: &str) -> bool {
    !v.is_empty() && v.len() <= 64 && v.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b':' | b'-'))
}

/// Who asks for a kick, as far as the rules go (kick_refused). The owner and admin accounts are not
/// here: they may remove anyone, the host included.
pub enum KickRank {
    /// A member of the session, from the game or through their host pass.
    Member(String),
    Moderator,
}

/// Who made a ban or lifted one, as kept with it and written in the logs.
#[derive(Clone, Debug, Default)]
pub struct KickBy {
    /// A member's client id, or "admin" for the console.
    pub by: String,
    pub name: String,
    pub role: String,
    pub account: String,
}

impl KickBy {
    fn said(&self) -> String {
        said_by(&self.name, &self.role)
    }
}

/// The bans that keep the person behind `target` out: the one on that client id, and those on the
/// other seats of the same person, kicked with it (kick_member).
fn bans_of<'a>(bans: &'a [crate::session::Ban], target: &str, now: f64) -> Vec<&'a crate::session::Ban> {
    let live = |b: &&crate::session::Ban| b.until > now;
    let named = |b: &crate::session::Ban| !target.is_empty() && b.client_id == target;
    let person = bans.iter().filter(live).find(|b| named(b)).map(|b| b.person.as_str()).unwrap_or("");
    bans.iter().filter(live).filter(|b| named(b) || (!person.is_empty() && b.person == person)).collect()
}

/// "Ann (host)", "the owner": one way of naming whoever did it, for logs and refusals.
pub fn said_by(name: &str, role: &str) -> String {
    let what = match role {
        "owner" => return "the server's owner".into(),
        "server-admin" => "server admin",
        "admin" => "session admin",
        r => r,
    };
    if name.is_empty() { what.to_string() } else if what.is_empty() { name.to_string() } else { format!("{} ({})", name, what) }
}

impl Core {
    pub(crate) fn resync_frame(&self, sid: &str) -> Obj {
        obj("resync.required").with("sessionId", sid).with("head", self.sess(sid).map(|s| s.revision).unwrap_or(0))
    }

    /// Ops the server made itself, to everyone on the branch: one frame each, or a reload when they
    /// would overflow the members' queues. Without the second way, one `session.revert` of a
    /// 3000-entity mission closed every connection of the session.
    pub(crate) fn send_applied(&mut self, sid: &str, applied: &[Value], branch: &str, reason: &str, except: Option<u64>) {
        if gitops::too_many_frames(applied) {
            let f = Value::Obj(self.resync_frame(sid).with("reason", reason));
            return self.broadcast_branch(sid, &f, branch, except);
        }
        for o in applied {
            let f = self.op_frame(sid, o);
            self.broadcast_branch(sid, &f, branch, except);
        }
    }

    pub(crate) fn find_snapshot(&self, sid: &str, msg: &Value) -> Option<Value> {
        let s = self.sess(sid)?;
        let ring = &s.snapshots;
        if let Some(id) = msg.get("id").as_str().filter(|i| !i.is_empty()) {
            return ring.iter().find(|x| x.get("id").as_str() == Some(id)).cloned();
        }
        if let Some(rev) = int_of(msg.get("revision")).or_else(|| int_of(msg.get("rev"))) {
            return ring.iter().rev().find(|x| x.get("revision").as_f64() == Some(rev as f64)).cloned();
        }
        s.snapshot.clone().or_else(|| ring.last().cloned())
    }

    pub fn name_of_value(&self, sid: &str) -> impl Fn(&str) -> Value + '_ {
        let s = self.sess(sid).unwrap();
        move |cid: &str| {
            let c = if cid.is_empty() { None } else { s.clients.get(cid) };
            let name = c.map(|c| c.name.clone()).filter(|n| !n.is_empty()).unwrap_or_else(|| if cid.is_empty() { "?".into() } else { cid.to_string() });
            let role = c.map(|c| c.role.clone()).filter(|r| !r.is_empty()).unwrap_or_else(|| "editor".into());
            Value::Obj(Obj::new().with("name", name).with("role", role).with("color", client_color(s, cid)))
        }
    }

    pub fn git_view(&mut self, sid: &str) -> Value {
        if self.sess(sid).map(|s| s.snapshot.is_none()).unwrap_or(false) {
            self.take_snapshot(sid, "", None);
        }
        let s = self.sess(sid).unwrap();
        let mut by_branch = Obj::new();
        let mut members = Vec::new();
        let mut players = Vec::new();
        for (cid, c) in s.clients.iter() {
            let b = if c.branch.is_empty() { MAIN.to_string() } else { c.branch.clone() };
            let who = if c.name.is_empty() { cid.clone() } else { c.name.clone() };
            if c.connected {
                let mut list = by_branch.get(&b).and_then(|v| v.as_arr()).cloned().unwrap_or_default();
                list.push(Value::from(who.as_str()));
                by_branch.set(&b, Value::Arr(list));
                members.push(Value::Obj(
                    Obj::new()
                        .with("clientId", cid.as_str())
                        .with("name", who.as_str())
                        .with("role", if c.role.is_empty() { "editor" } else { c.role.as_str() })
                        .with("color", client_color(s, cid))
                        .with("branch", b.as_str()),
                ));
            }
            players.push(Value::Obj(
                Obj::new()
                    .with("clientId", cid.as_str())
                    .with("name", who.as_str())
                    .with("role", if c.role.is_empty() { "player" } else { c.role.as_str() })
                    .with("ready", c.ready)
                    .with("connected", c.connected)
                    .with("branch", b.as_str()),
            ));
        }
        Value::Obj(
            Obj::new()
                .with("sessionId", sid)
                .with("revision", s.revision)
                .with("branches", Value::Arr(gitops::branch_list(s)))
                .with("snapshots", Value::Arr(snapshot_list(s)))
                .with("byBranch", by_branch)
                .with("members", Value::Arr(members))
                .with("players", Value::Arr(players)),
        )
    }

    pub fn activity_view(&self, sid: &str, limit: f64) -> Value {
        let s = self.sess(sid).unwrap();
        let name_of = self.name_of_value(sid);
        let entries = activity::activity_feed(s, limit, &name_of);
        let groups = activity::coalesce_activity(&entries, Some(2000.0));
        Value::Obj(
            Obj::new()
                .with("sessionId", sid)
                .with("revision", s.revision)
                .with("total", s.ops.len())
                .with("entries", Value::Arr(entries))
                .with("groups", Value::Arr(groups))
                .with("authors", Value::Arr(activity::author_stats(s, &name_of)))
                .with("presence", Value::Arr(presence::presence_list(s))),
        )
    }

    pub fn handle_more(&mut self, pid: u64, msg: &mut Value, kind: &str) {
        match kind {
            "client.join" => self.on_client_join(pid, msg),
            "seat.prove" => self.on_seat_prove(pid, msg),
            "ui.open" => {
                let want = json::js_string_or_empty(if msg.get("sessionId").truthy() { msg.get("sessionId") } else { &Value::Null });
                let sid = if want.is_empty() { self.peer_session(pid).unwrap_or_default() } else { want };
                let shown = if self.sess(&sid).is_some() && self.member_id(pid, &sid).is_some() { sid } else { String::new() };
                let view = msg.get("view").as_str().filter(|v| view_ok(v)).unwrap_or("git").to_string();
                self.ui_event_seq += 1;
                self.ui_events.push(UiEvent { seq: self.ui_event_seq, at: now_ms(), view: view.clone(), session_id: shown.clone() });
                if self.ui_events.len() > 32 {
                    let n = self.ui_events.len() - 32;
                    self.ui_events.drain(..n);
                }
                let cid = self.peer_client(pid).unwrap_or_default();
                self.log_event("ui-open", &view, &shown, &cid);
                self.reply(pid, obj("ui.opened").with("view", view).with("sessionId", shown));
            }
            "ui.query" => self.on_ui_query(pid, msg),
            "diag.unsynced" => self.on_diag_unsynced(pid, msg),
            "snapshot.list" => {
                let Some((sid, me)) = self.scoped(pid, msg) else { return };
                if self.sess(&sid).unwrap().snapshot.is_none() {
                    self.auto_snapshot(&sid);
                }
                let s = self.sess(&sid).unwrap();
                let mut f = obj("snapshot.list").with("sessionId", sid.as_str()).with("head", s.revision).with("snapshots", Value::Arr(snapshot_list(s)));
                // Additive, projects only (docs/PROJECTS.md section 5): the caller's branch's commits and
                // checkpoints, ids snapshot.restore and snapshot.diff accept. Old clients ignore them.
                let on = self.branch_of_client(&sid, Some(&me));
                if let Some((commits, more, checkpoints)) = self.snapshot_list_points(&sid, &on) {
                    f.set("branch", on.as_str().into());
                    f.set("commits", Value::Arr(commits));
                    f.set("commitsMore", more.into());
                    f.set("checkpoints", Value::Arr(checkpoints));
                }
                self.reply(pid, f);
            }
            "snapshot.diff" => self.on_snapshot_diff(pid, msg),
            "snapshot.restore" => self.on_snapshot_restore(pid, msg),
            "mission.replace" => self.on_mission_replace(pid, msg),
            "sync.verify" => {
                let Some((sid, me)) = self.scoped(pid, msg) else { return };
                let rev = int_of(msg.get("revision")).unwrap_or(-1);
                let b = self.branch_of_client(&sid, Some(&me));
                let Some(mut state) = fold_to_revision(self.sess(&sid).unwrap(), rev, Some(&b)) else {
                    let f = self.resync_frame(&sid);
                    return self.reply(pid, f);
                };
                self.state_view(&sid, &mut state);
                let only = attr_filter(msg.get("attrs"));
                let expected = digest_state(&state, only.as_deref());
                if msg.get("digest").as_str() == Some(expected.as_str()) {
                    self.reply(pid, obj("sync.ok").with("sessionId", sid.as_str()).with("revision", rev));
                } else {
                    self.reply(pid, obj("sync.mismatch").with("sessionId", sid.as_str()).with("revision", rev).with("expected", expected));
                }
            }
            "sync.digests" => self.on_sync_digests(pid, msg),
            "sync.entities" => self.on_sync_entities(pid, msg),
            "sync.full" => {
                let Some((sid, me)) = self.scoped(pid, msg) else { return };
                if self.throttled(&format!("f|{}|{}", sid, me), 2000.0) {
                    return self.send(pid, err_detail("resync-rate-limited", "sync.full min 2000 ms"));
                }
                let on = self.branch_of_client(&sid, Some(&me));
                let rev = self.sess(&sid).unwrap().revision;
                let Some(st) = self.fold_cached(&sid, rev, &on) else {
                    let f = self.resync_frame(&sid);
                    return self.reply(pid, f);
                };
                self.reply(pid, obj("sync.full.state").with("sessionId", sid.as_str()).with("revision", rev).with("branch", on).with("state", st));
            }
            "lobby.update" => self.on_lobby_update(pid, msg),
            "lobby.settings" => self.on_lobby_settings(pid, msg),
            "allow.get" | "allow.add" | "allow.remove" | "allow.invite" | "allow.revoke" => self.on_allow(pid, msg, kind),
            "console.pass" => self.on_console_pass(pid, msg),
            "lobby.role" => self.on_lobby_role(pid, msg),
            "lobby.kick" => self.on_lobby_kick(pid, msg),
            "lobby.unban" => self.on_lobby_unban(pid, msg),
            "test.propose" => self.on_test_propose(pid, msg),
            "test.vote" => {
                let Some((sid, me)) = self.scoped(pid, msg) else { return };
                let s = self.sess(&sid).unwrap();
                let ok = s.test_proposal.as_ref().map(|p| msg.get("proposalId").as_str() == Some(p.id.as_str())).unwrap_or(false);
                if !ok {
                    return self.send(pid, err_frame("unknown-proposal"));
                }
                if !can_do(s, Some(&me), "test") && role_of(s, Some(&me)) == Some("viewer") {
                    return self.send(pid, err_detail("op-denied", "vote"));
                }
                let accept = msg.get("accept").truthy();
                let s = self.sess_mut(&sid).unwrap();
                let p = s.test_proposal.as_mut().unwrap();
                p.accept.retain(|x| *x != me);
                p.decline.retain(|x| *x != me);
                if accept {
                    p.accept.push(me.clone());
                } else {
                    p.decline.push(me.clone());
                }
                let strs = |v: &Vec<String>| Value::Arr(v.iter().map(|x| Value::from(x.as_str())).collect());
                let f = Value::Obj(obj("test.tally").with("sessionId", sid.as_str()).with("proposalId", p.id.as_str()).with("accept", strs(&p.accept)).with("decline", strs(&p.decline)));
                self.broadcast(&sid, &f, None);
            }
            "test.start" => {
                let Some((sid, me)) = self.scoped(pid, msg) else { return };
                let s = self.sess(&sid).unwrap();
                if !is_privileged(s, Some(&me)) {
                    return self.send(pid, err_detail("test-denied", "host/admin only"));
                }
                let ok = s.test_proposal.as_ref().map(|p| msg.get("proposalId").as_str() == Some(p.id.as_str())).unwrap_or(false);
                if !ok {
                    return self.send(pid, err_frame("unknown-proposal"));
                }
                let snap = self.take_snapshot(&sid, "test-start", None);
                // A project keeps the state before the test as a checkpoint of the starter's branch
                // (docs/PROJECTS.md section 5), restorable with snapshot.restore { id }.
                let on = self.branch_of_client(&sid, Some(&me));
                let cp = self.project_checkpoint(&sid, &on, "test-start", &me).map(|c| c.get("id").clone());
                let s = self.sess_mut(&sid).unwrap();
                let prop = s.test_proposal.take().unwrap();
                let rev = s.revision;
                let accepted = prop.accept.clone();
                let list = if accepted.is_empty() { "(none)".to_string() } else { accepted.join(",") };
                self.log_event("test-start", &format!("accepted: {}", list), &sid, &me);
                let f = Value::Obj(
                    obj("test.started")
                        .with("sessionId", sid.as_str())
                        .with("proposalId", prop.id.as_str())
                        .with("joinHint", prop.join_hint.as_str())
                        .with("atRevision", rev)
                        .with("snapshotRev", snap.get("revision").clone())
                        .with("accepted", Value::Arr(accepted.iter().map(|x| Value::from(x.as_str())).collect()))
                        .with_opt("checkpoint", cp),
                );
                self.broadcast(&sid, &f, None);
                self.broadcast_lobby(&sid);
            }
            "test.return" => {
                let Some((sid, me)) = self.scoped(pid, msg) else { return };
                let since = int_of(msg.get("since")).unwrap_or(0);
                let b = self.branch_of_client(&sid, Some(&me));
                let (ops, resync) = self.session_state_for(&sid, since, &b);
                if resync || ops.len() > 200 {
                    let f = self.resync_frame(&sid);
                    return self.reply(pid, f);
                }
                for op in ops {
                    self.reply(pid, obj("op.broadcast").with("op", op));
                }
            }
            "presence.update" => self.on_presence_update(pid, msg),
            "ping.add" => self.on_ping_add(pid, msg),
            "prefs.offer" => self.on_prefs_offer(pid, msg),
            "live.update" => self.on_live_update(pid, msg),
            "mfile.mission" | "mfile.put" | "mfile.del" | "mfile.get" | "mfile.resolve" | "mfile.list" => self.handle_mfile(pid, msg),
            "lock.request" | "lock.release" => self.on_lock(pid, msg, kind == "lock.request"),
            "project.ready" | "project.handoff" | "project.took" | "replica.pull" | "replica.meta.get" | "replica.blob.get" => self.on_project(pid, msg, kind),
            _ => self.send(pid, err_frame("unknown-kind")),
        }
    }

    /// Nothing lands here in practice: every kind of this arm is in projh::PROJECT_KINDS, handled
    /// before handle_more is reached. Kept as the answer for a kind that ever drops out of that list.
    fn on_project(&mut self, pid: u64, msg: &Value, kind: &str) {
        let replica = kind.starts_with("replica.");
        let want = if msg.get("sessionId").truthy() { json::js_string(msg.get("sessionId")) } else { self.peer_session(pid).unwrap_or_default() };
        let known = self.sess(&want).is_some();
        let public = self.sess(&want).map(|s| s.settings.visibility == "public").unwrap_or(false);
        let code = if !known || (!public && self.member_id(pid, &want).is_none()) {
            "unknown-session"
        } else if self.member_id(pid, &want).is_none() {
            "not-joined"
        } else if self.is_detached_peer(&want, pid) {
            "detached"
        } else {
            "projects-off"
        };
        if replica {
            let f = Value::Obj(obj("replica.error").with("sessionId", if known { want.as_str() } else { "" }).with("code", code).with("detail", ""));
            self.mf_send(pid, &f);
        } else if code == "projects-off" {
            self.send(pid, err_detail(code, "projects are not enabled on this server"));
        } else {
            self.send(pid, err_frame(code));
        }
    }

    /// Puts another connected client into a session (the browser's say-so). It moves someone
    /// else, so it needs the admin token when one is configured; on an open server only a local host
    /// or admin may ask. The target gets a join.request and joins with its own credentials.
    fn on_client_join(&mut self, pid: u64, msg: &Value) {
        let caller_sid = self.peer_session(pid);
        let caller_priv = match &caller_sid {
            Some(s) if self.sess(s).is_some() => {
                let me = self.member_id(pid, s);
                is_privileged(self.sess(s).unwrap(), me.as_deref())
            }
            _ => false,
        };
        let local = self.peers.get(&pid).map(|p| p.local).unwrap_or(false);
        let authed = if !self.o.admin_token.is_empty() {
            msg.get("adminToken").as_str().map(|t| safe_equal(t, &self.o.admin_token)).unwrap_or(false)
        } else {
            caller_priv && local
        };
        let my_cid = self.peer_client(pid);
        if !authed {
            self.send(pid, err_detail("admin-denied", "client.join needs the admin token"));
            self.log_event("client-join", "denied", "", my_cid.as_deref().unwrap_or(""));
            return;
        }
        let want = msg.get("clientId").as_str().unwrap_or("").to_string();
        let code = msg.get("code").as_str().unwrap_or("").to_string();
        let target = if want.is_empty() { my_cid.clone().unwrap_or_default() } else { want };
        if target.is_empty() {
            return self.send(pid, err_frame("join-missing-ids"));
        }
        let mut found = self.peers.iter().filter(|(_, p)| p.alive && p.client_id.as_deref() == Some(target.as_str())).map(|(id, _)| *id).min();
        if found.is_none() {
            found = self.peers.iter().filter(|(_, p)| p.alive && p.listen_id.as_deref() == Some(target.as_str())).map(|(id, _)| *id).min();
        }
        let Some(found) = found else {
            self.send(pid, err_detail("unknown-client", &target));
            self.log_event("client-join", &format!("no such client {}", target), "", &target);
            return;
        };
        let mut probe = Obj::new().with("v", 1).with("kind", "session.join");
        if let Some(s) = msg.get_opt("sessionId") {
            probe.set("sessionId", s.clone());
        }
        if !code.is_empty() {
            probe.set("code", code.as_str().into());
        }
        let probe = Value::Obj(probe);
        self.ensure_loaded(&probe);
        match check_join(&self.sessions, &probe, Some(self.o.max_players_cap as f64)) {
            JoinCheck::Fail { code: c, detail, .. } => {
                self.reply(found, obj("join.refused").with("code", c).with("detail", detail.as_str()));
                self.send(pid, err_detail(c, &detail));
                self.log_event("client-join", &format!("refused {}", c), &target, &target);
            }
            JoinCheck::Ok { session_id, is_new, .. } => {
                let s = if is_new { None } else { self.sess(&session_id) };
                let Some(s) = s else {
                    return self.send(pid, err_detail("unknown-session", &json::js_string_or_empty(msg.get("sessionId"))));
                };
                let show = !code.is_empty() || s.settings.visibility == "public";
                let scode = if show { s.code.clone().unwrap_or_default() } else { String::new() };
                self.reply(found, obj("join.request").with("sessionId", session_id.as_str()).with("code", scode).with("via", "server").with("forClientId", target.as_str()));
                let asker = my_cid.unwrap_or_else(|| "?".into());
                self.log_event("client-join", &format!("{} -> {} (asked by {})", target, session_id, asker), &session_id, &target);
                self.reply(pid, obj("client.joined").with("sessionId", session_id.as_str()).with("clientId", target.as_str()));
            }
        }
    }

    fn on_ui_query(&mut self, pid: u64, msg: &Value) {
        let req = msg.get("reqId").clone();
        let req_ok = req.is_int();
        let fail = |me: &mut Core, code: &str| {
            let r = if req_ok { req.clone() } else { Value::Null };
            me.reply(pid, obj("ui.result").with("reqId", r).with("ok", false).with("error", code));
        };
        if !req_ok {
            return fail(self, "bad-request");
        }
        let view = msg.get("view").as_str().unwrap_or("").to_string();
        let params = if msg.get("params").is_obj() { msg.get("params").clone() } else { Value::obj() };
        let ok_res = |me: &mut Core, data: Value| me.reply(pid, obj("ui.result").with("reqId", req.clone()).with("ok", true).with("data", data));
        if view == "sessions" {
            let creator = params.get("creatorToken").as_str().or_else(|| msg.get("creatorToken").as_str()).map(String::from);
            let admin = params.get("adminToken").as_str().or_else(|| msg.get("adminToken").as_str()).map(|t| self.admin_token_ok(t)).unwrap_or(false);
            let lobbies = self.visible_lobbies(pid, creator.as_deref(), admin);
            return ok_res(self, Value::Obj(Obj::new().with("v", 1).with("lobbies", Value::Arr(lobbies)).with("server", EEM_VERSION)));
        }
        if !matches!(view.as_str(), "status" | "git" | "activity" | "history" | "clients") {
            return fail(self, "bad-view");
        }
        let sid = {
            let p = json::js_string_or_empty(params.get("sessionId"));
            if p.is_empty() {
                self.peer_session(pid).unwrap_or_default()
            } else {
                p
            }
        };
        let Some(s) = self.sess(&sid) else { return fail(self, "unknown-session") };
        // A stranger may read the views of an open public session only; the member list with its
        // states is for the host and admins. A private session answers a stranger as an id that
        // does not exist would; a public one with a password is no secret, so it says forbidden.
        let me = self.member_id(pid, &sid);
        if me.is_none() && s.settings.visibility != "public" {
            return fail(self, "unknown-session");
        }
        if me.is_none() && s.settings.password.is_some() {
            return fail(self, "forbidden");
        }
        // Behind a lock or a list (the session's or the server's), the views are a member's only:
        // history, git and activity name the authors and carry the op texts, which is the content
        // the join keeps from a stranger. Same refusal code as that join.
        if me.is_none() {
            let local = self.peers.get(&pid).map(|p| p.local).unwrap_or(false);
            let admin = params.get("adminToken").as_str().or_else(|| msg.get("adminToken").as_str()).map(|t| self.admin_token_ok(t)).unwrap_or(false);
            if let Some((code, _)) = self.content_gate_for(&sid, local, admin) {
                return fail(self, code);
            }
        }
        let Some(s) = self.sess(&sid) else { return fail(self, "unknown-session") };
        if view == "clients" && !(me.is_some() && is_privileged(s, me.as_deref())) {
            return fail(self, "forbidden");
        }
        let plimit = int_of(params.get("limit"));
        let limit = plimit.unwrap_or(80).clamp(1, 500);
        match view.as_str() {
            "status" => {
                let clients: Vec<Value> = s
                    .clients
                    .iter()
                    .map(|(cid, c)| {
                        Value::Obj(
                            Obj::new()
                                .with("clientId", cid.as_str())
                                .with("name", c.name.as_str())
                                .with("color", client_color(s, cid))
                                .with("role", c.role.as_str())
                                .with("branch", if c.branch.is_empty() { MAIN } else { c.branch.as_str() })
                                .with("connected", c.connected),
                        )
                    })
                    .collect();
                let d = Obj::new()
                    .with("serverVersion", EEM_VERSION)
                    .with("protocol", PROTOCOL_VERSION)
                    .with("sessionId", sid.as_str())
                    .with("revision", s.revision)
                    .with("clients", Value::Arr(clients));
                ok_res(self, Value::Obj(d));
            }
            "history" => {
                let names: Vec<String> = gitops::branch_list(s).iter().map(|b| json::js_string(b.get("name"))).collect();
                let want = match params.get_opt("branch") {
                    None => Value::from(self.branch_of_client(&sid, me.as_deref())),
                    Some(b) => b.clone(),
                };
                let Some(wb) = want.as_str().filter(|b| names.iter().any(|n| n == b)).map(String::from) else {
                    return fail(self, "unknown-branch");
                };
                let ent = match params.get_opt("entityId") {
                    None => Value::from(""),
                    Some(Value::Str(e)) if e.is_empty() => Value::from(""),
                    Some(v) => v.clone(),
                };
                let ok_ent = match ent.as_str() {
                    Some("") => true,
                    Some(e) => entity_ref_ok(e),
                    None => false,
                };
                if !ok_ent {
                    return fail(self, "bad-request");
                }
                let hl = plimit.unwrap_or(50).clamp(1, 200);
                let d = {
                    let name_of = self.name_of_value(&sid);
                    let hv = activity::history_view(s, &wb, hl as f64, ent.as_str().unwrap_or(""), &name_of);
                    let mut d = Obj::new().with("sessionId", sid.as_str()).with("revision", s.revision).with("branches", Value::Arr(names.iter().map(|n| Value::from(n.as_str())).collect()));
                    if let Value::Obj(h) = hv {
                        d.assign(&h);
                    }
                    d
                };
                ok_res(self, Value::Obj(d));
            }
            "git" => {
                let v = self.git_view(&sid);
                ok_res(self, v);
            }
            "activity" => {
                let v = self.activity_view(&sid, limit as f64);
                ok_res(self, v);
            }
            _ => {
                let ids = s.clients.key_list();
                let rows: Vec<Value> = ids.iter().map(|cid| self.lobby_peer_row(&sid, cid)).collect();
                ok_res(self, Value::Obj(Obj::new().with("sessionId", sid.as_str()).with("clients", Value::Arr(rows))));
            }
        }
    }

    /// The admin token, compared in constant time. Never true when none is configured.
    pub fn admin_token_ok(&self, t: &str) -> bool {
        !self.o.admin_token.is_empty() && safe_equal(t, &self.o.admin_token)
    }

    /// The sessions one socket may see listed (the dock's list, `ui.query` "sessions"): the public
    /// lobby, plus the sessions that are its own, private ones included: the one it is in, the
    /// ones its creator token made. The admin token sees them all. Its own rows skip the
    /// empty and age cuts, as /v1/sessions does for a creator. A loopback (single player) server
    /// lists nobody else's, but still the user's own. No row carries the join code.
    pub fn visible_lobbies(&self, pid: u64, creator: Option<&str>, admin: bool) -> Vec<Value> {
        let all = LobbyQuery { visibility: Some("all".into()), hide_empty: Some(false), ignore_age: true, ..Default::default() };
        if admin {
            return list_lobbies(self.sessions.sessions.values(), &all);
        }
        let mut out = if self.o.loopback { Vec::new() } else { list_lobbies(self.sessions.sessions.values(), &LobbyQuery::default()) };
        let mine: Vec<&crate::session::Session> = self
            .sessions
            .sessions
            .values()
            .filter(|s| self.member_id(pid, &s.session_id).is_some() || token_matches(creator, s.creator_hash.as_deref()))
            .collect();
        let have: Vec<String> = out.iter().map(|l| json::js_string(l.get("sessionId"))).collect();
        for l in list_lobbies(mine, &all) {
            if !have.contains(&json::js_string(l.get("sessionId"))) {
                out.push(l);
            }
        }
        out
    }

    fn on_snapshot_diff(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.scoped(pid, msg) else { return };
        // A project compares commits and checkpoints too (docs/PROJECTS.md section 5).
        let point = msg.get("id").as_str().filter(|i| crate::project::is_hex64(i) || i.starts_with("cp_")).map(String::from);
        let from_point = point.as_ref().and_then(|i| self.snapshot_of_point(&sid, i));
        let Some(snap) = from_point.or_else(|| self.find_snapshot(&sid, msg)) else { return self.send(pid, err_frame("no-snapshot")) };
        let on = self.branch_of_client(&sid, Some(&me));
        // Additive: `against` names a second version; absent or "head" keeps the old answer.
        // `against`: another version id, "head" (default) or {branch}: that branch's head.
        let s = self.sess(&sid).unwrap();
        let against_branch = msg.get("against").get("branch").as_str().map(String::from);
        let against = msg.get("against").as_str().filter(|a| !a.is_empty() && *a != "head").map(String::from);
        let (other, against_v) = if let Some(b) = &against_branch {
            if !s.branches.contains(b) {
                return self.send(pid, err_detail("unknown-branch", b));
            }
            (gitops::branch_state(s, b), Value::Obj(Obj::new().with("branch", b.as_str())))
        } else if let Some(aid) = &against {
            match s.snapshots.iter().find(|x| x.get("id").as_str() == Some(aid.as_str())) {
                Some(o) => (o.get("state").clone(), Value::from(aid.as_str())),
                None => return self.send(pid, err_detail("no-snapshot", aid)),
            }
        } else {
            match fold_to_revision(s, s.revision, Some(&on)) {
                Some(h) => (h, Value::from("head")),
                None => return self.send(pid, err_detail("resync-required", "revision predates retained history")),
            }
        };
        let mut d = gitops::diff_states(snap.get("state"), &other);
        let empty = |k: &str| d.get(k).as_arr().map(|a| a.is_empty()).unwrap_or(true);
        let identical = empty("entities") && empty("connections") && empty("mission");
        let lines: Vec<Value> = gitops::describe_diff(&d, 0).into_iter().map(Value::from).collect();
        gitops::enrich_diff(&mut d);
        let f = obj("snapshot.diffState")
            .with("sessionId", sid.as_str())
            .with("id", snap.get("id").as_str().unwrap_or(""))
            .with("revision", snap.get("revision").clone())
            .with_opt("label", snap.get_opt("label").cloned())
            .with_opt("createdAt", snap.get_opt("createdAt").cloned())
            .with("by", snap.get("by").as_str().unwrap_or(""))
            .with("byName", snap.get("byName").as_str().unwrap_or(""))
            .with("branch", on.as_str())
            .with("head", s.revision)
            .with("against", against_v)
            .with("truncated", d.get("truncated").clone())
            .with("diff", d.clone())
            .with("counts", d.get("counts").clone())
            .with("lines", Value::Arr(lines))
            .with("identical", identical);
        self.reply(pid, f);
    }

    /// `codeWithheld: n` on a restore, merge or revert answer when n rebuilt ops went in without
    /// their code (allowInit off): the actor learns the head did not get the code back. Additive;
    /// absent when nothing was taken out.
    pub(crate) fn code_withheld_note(&self, sid: &str) -> Option<Value> {
        self.sess(sid).map(|s| s.code_stripped).filter(|n| *n > 0).map(|n| Value::from(n as f64))
    }

    pub(crate) fn submit_synth(&mut self, sid: &str, me: &str, branch: &str, ops: Vec<Value>) -> Vec<Value> {
        let mut applied = Vec::new();
        let mut refused = 0usize;
        self.sess_mut(sid).unwrap().code_stripped = 0;
        for mut op in ops {
            op.set("sessionId", sid);
            op.set("branch", branch);
            op.set("clientId", me);
            let r = {
                let Core { sessions, file_log, .. } = self;
                let s = sessions.get_mut(sid).unwrap();
                crate::operations::submit_op(s, &op, true, &mut |id, o| file_log.append(id, o))
            };
            match r {
                Submit::Applied(o) => applied.push(o),
                // Not a client's mistake: the server built this op. Dropping it in silence is how a
                // restore lost whole entities with nothing in the log.
                Submit::Invalid(why) => {
                    refused += 1;
                    if refused <= 5 {
                        crate::logging::warn(
                            "synth.refused",
                            Obj::new().with("sessionId", sid).with("type", op.get("type").clone()).with("entityId", op.get("entityId").clone()).with("why", why),
                        );
                    }
                }
                Submit::Duplicate(_) => {}
            }
        }
        if refused > 5 {
            crate::logging::warn("synth.refused", Obj::new().with("sessionId", sid).with("count", refused));
        }
        applied
    }

    fn on_snapshot_restore(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.scoped(pid, msg) else { return };
        if !can_do(self.sess(&sid).unwrap(), Some(&me), "restore") {
            return self.send(pid, err_denied("restore", "restore"));
        }
        // A project restores commits and checkpoints too (docs/PROJECTS.md section 5).
        let point = msg.get("id").as_str().filter(|i| crate::project::is_hex64(i) || i.starts_with("cp_")).map(String::from);
        let from_point = point.as_ref().and_then(|i| self.snapshot_of_point(&sid, i));
        let is_point = from_point.is_some();
        let Some(snap) = from_point.or_else(|| self.find_snapshot(&sid, msg)) else { return self.send(pid, err_frame("no-snapshot")) };
        let on = self.branch_of_client(&sid, Some(&me));
        let local = msg.get("mode").as_str() == Some("local");
        let s = self.sess(&sid).unwrap();
        let head = fold_to_revision(s, s.revision, Some(&on));
        if head.is_none() && !local {
            return self.send(pid, err_detail("resync-required", "revision predates retained history"));
        }
        let target = as_state(snap.get("state"));
        let now_count = head.as_ref().map(live_count).unwrap_or(0);
        let then_count = live_count(&target);
        // A restore that empties the mission or removes more than half of it needs `confirm: true`:
        // a user restored an empty automatic snapshot and lost 61 entities. The member-only rewind
        // (`mode: "local"`) rebuilds that member's Eden the same way, so it is gated too.
        if msg.get("confirm").as_bool() != Some(true) && now_count > 0 && (then_count == 0 || then_count * 2 < now_count) {
            let f = obj("error")
                .with("code", "restore-shrinks")
                .with("detail", format!("this version has {} entities, the mission has {}: send again with confirm", then_count, now_count))
                .with("current", now_count)
                .with("target", then_count)
                .with("snapshotId", snap.get("id").as_str().unwrap_or(""))
                .with("revision", snap.get("revision").clone())
                .with("mode", if local { "local" } else { "shared" });
            return self.reply(pid, f);
        }
        if local {
            let f = obj("snapshot.state").with("sessionId", sid.as_str()).with("revision", s.revision).with("snapshot", snap).with("restore", true);
            return self.reply(pid, f);
        }
        let head = head.unwrap();
        let ops = gitops::revert_ops(&head, &target);
        if !ops.is_empty() && !is_point {
            self.take_snapshot(&sid, "pre-restore", Some(&me));
        }
        self.project_checkpoint(&sid, &on, "pre-restore", &me);
        let applied = self.submit_synth(&sid, &me, &on, ops);
        self.send_applied(&sid, &applied, &on, "restore", None);
        if snap.get("files").truthy() {
            let blobs = self.mf_blobs(&sid);
            let actor = self.mf_actor(&sid, &me);
            let allow = self.sess(&sid).unwrap().settings.allow_init;
            let rs = mf::restore_table(self.mf_of(&sid), &blobs, &on, snap.get("files"), &actor, allow);
            if !rs.changed.is_empty() {
                self.mf_save(&sid);
                self.mf_manifest_to_branch(&sid, &on);
            }
        }
        if self.proj(&sid).is_some() {
            let what = json::js_string_or_empty(snap.get("label"));
            let what = if what.is_empty() { json::js_slice_to(&json::js_string_or_empty(snap.get("id")), 12).to_string() } else { what };
            let _ = self.project_commit(&sid, &on, "restore", json::js_slice_to(&format!("restore {}", what), 200), &me, None);
        }
        let s = self.sess(&sid).unwrap();
        let after = fold_to_revision(s, s.revision, Some(&on));
        let by_name = s.clients.get(&me).map(|c| c.name.clone()).unwrap_or_else(|| me.clone());
        let sname = if snap.get("id").truthy() { json::js_string(snap.get("id")) } else { json::js_string(snap.get("revision")) };
        let verified = match after {
            Some(a) => {
                let want = if snap.get("state").truthy() { digest_state(&as_state(snap.get("state")), None) } else { json::js_string(snap.get("digest")) };
                Value::Bool(digest_state(&a, None) == want)
            }
            None => Value::Null,
        };
        let head_rev = s.revision;
        self.log_event("snapshot-restore", &format!("{} ({}): {} op(s) on {}", sname, json::js_string(snap.get("label")), applied.len(), on), &sid, &me);
        let f = Value::Obj(
            obj("snapshot.restored")
                .with("sessionId", sid.as_str())
                .with_opt("codeWithheld", self.code_withheld_note(&sid))
                .with("id", snap.get("id").as_str().unwrap_or(""))
                .with("revision", snap.get("revision").clone())
                .with_opt("label", snap.get_opt("label").cloned())
                .with("applied", applied.len())
                .with("branch", on.as_str())
                .with("head", head_rev)
                .with("by", me.as_str())
                .with("byName", by_name)
                .with("verified", verified),
        );
        self.broadcast(&sid, &f, None);
    }

    fn on_mission_replace(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.scoped(pid, msg) else { return };
        if !is_privileged(self.sess(&sid).unwrap(), Some(&me)) {
            self.send(pid, err_detail("op-denied", "mission.replace is host/admin only"));
            return;
        }
        let w_in = msg.get("world").as_str().map(|w| protocol::js_trim(w).to_string()).unwrap_or_default();
        if !w_in.is_empty() && !world_ok(&w_in) {
            return self.send(pid, err_detail("bad-world", "world: 1-48 of [A-Za-z0-9_-]"));
        }
        let m_name = clean_text(msg.get("name"), 120).unwrap_or_default();
        let on = self.branch_of_client(&sid, Some(&me));
        let s = self.sess(&sid).unwrap();
        let is_project = s.project.is_some();
        let cur_world = if is_project { self.branch_world(&sid, &on) } else if !s.settings.world.is_empty() { s.settings.world.clone() } else { s.settings.map.clone() };
        let world_changed = !w_in.is_empty() && w_in.to_lowercase() != cur_world.to_lowercase();
        // A project keeps a terrain per branch (docs/PROJECTS.md section 11); 0.6 sessions change it on main only.
        if world_changed && on != MAIN && !is_project {
            return self.send(pid, err_detail("bad-branch", "the terrain can only change on main"));
        }
        if self.throttled(&format!("mr|{}", sid), 3000.0) {
            return self.send(pid, err_detail("rate-limited", "mission.replace min 3000 ms"));
        }
        let s = self.sess(&sid).unwrap();
        let Some(head) = fold_to_revision(s, s.revision, Some(&on)) else {
            return self.send(pid, err_detail("resync-required", "revision predates retained history"));
        };
        let label = format!("pre-replace{}", if m_name.is_empty() { String::new() } else { format!(": {}", m_name) });
        let snap = self.take_snapshot(&sid, js_slice_to(&label, 80), Some(&me));
        self.project_checkpoint(&sid, &on, "pre-replace", &me);
        let mission = if head.get("mission").is_obj() { head.get("mission").clone() } else { Value::obj() };
        let target = as_state(&Value::Obj(Obj::new().with("entities", Value::obj()).with("mission", mission).with("connections", Value::Arr(vec![]))));
        let ops = gitops::revert_ops(&head, &target);
        let mut detached_now = 0usize;
        if world_changed && on != MAIN {
            // A branch of a project: its ref gets the terrain, its members on another terrain are detached.
            if let Some(r) = self.proj_mut(&sid).and_then(|p| p.refs.get_mut(&on)) {
                r.world = w_in.clone();
            }
            let wl = w_in.to_lowercase();
            let s = self.sess_mut(&sid).unwrap();
            for (cid, c) in s.clients.iter_mut() {
                let cb = if c.branch.is_empty() { MAIN } else { c.branch.as_str() };
                if *cid == me || cb != on {
                    continue;
                }
                if c.world.clone().unwrap_or_default().to_lowercase() != wl {
                    if !c.detached {
                        detached_now += 1;
                    }
                    c.detached = true;
                }
            }
            self.persist_meta(&sid);
        } else if world_changed {
            if let Some(r) = self.proj_mut(&sid).and_then(|p| p.refs.get_mut(MAIN)) {
                r.world = w_in.clone();
            }
            let req = if msg.get("requiredMods").is_arr() {
                let ss = sanitize_settings(&Value::Obj(Obj::new().with("requiredMods", msg.get("requiredMods").clone())));
                ss.get("requiredMods").and_then(|v| v.as_arr()).cloned().unwrap_or_default()
            } else {
                Vec::new()
            };
            let s = self.sess_mut(&sid).unwrap();
            s.settings.world = w_in.clone();
            s.settings.map = w_in.clone();
            s.settings.required_mods = req;
            let wl = w_in.to_lowercase();
            for (cid, c) in s.clients.iter_mut() {
                if *cid == me {
                    continue;
                }
                if c.world.clone().unwrap_or_default().to_lowercase() != wl {
                    if !c.detached {
                        detached_now += 1;
                    }
                    c.detached = true;
                }
            }
            self.persist_meta(&sid);
        }
        if let Some(r) = self.sess_mut(&sid).unwrap().clients.get_mut(&me) {
            r.detached = false;
            if !w_in.is_empty() {
                r.world = Some(w_in.clone());
            }
        }
        let applied = self.submit_synth(&sid, &me, &on, ops);
        self.send_applied(&sid, &applied, &on, "replace", Some(pid));
        if on == MAIN {
            let before = self.sess(&sid).unwrap().terrain.clone();
            if let Some(tv) = crate::session::Session::clean_terrain(msg.get("terrain")) {
                self.sess_mut(&sid).unwrap().terrain = Some(tv);
            } else if world_changed {
                self.sess_mut(&sid).unwrap().terrain = None;
            }
            if self.sess(&sid).unwrap().terrain != before {
                self.persist_meta(&sid);
            }
        }
        if is_project {
            let shown = if m_name.is_empty() { "mission replaced".to_string() } else { format!("replace: {}", m_name) };
            let _ = self.project_commit(&sid, &on, "replace", js_slice_to(&shown, 200), &me, None);
        }
        let s = self.sess(&sid).unwrap();
        let (world, req, _) = Core::session_facts(s);
        let world = if is_project && on != MAIN { self.branch_world(&sid, &on).into() } else { world };
        let by_name = s.clients.get(&me).map(|c| c.name.clone()).unwrap_or_else(|| me.clone());
        let shown_name = if m_name.is_empty() { "(unnamed)".to_string() } else { m_name.clone() };
        let shown_world = if w_in.is_empty() { cur_world.clone() } else { w_in.clone() };
        self.log_event(
            "mission-replace",
            &format!(
                "{} on {}: {} op(s) on {}, world {}, {} member(s) detached",
                shown_name,
                shown_world,
                applied.len(),
                on,
                if world_changed { "changed" } else { "kept" },
                detached_now
            ),
            &sid,
            &me,
        );
        let s = self.sess(&sid).unwrap();
        let done = obj("mission.replaced")
            .with("sessionId", sid.as_str())
            .with("branch", on.as_str())
            .with("head", s.revision)
            .with("world", world)
            .with("worldChanged", world_changed)
            .with("name", m_name.as_str())
            .with("requiredMods", Value::Arr(req))
            .with("snapshotId", snap.get("id").as_str().unwrap_or(""))
            .with("snapshotRevision", snap.get("revision").clone())
            .with("deleted", applied.len())
            .with("by", me.as_str())
            .with("byName", by_name);
        for p2 in self.peers_of(&sid) {
            if !self.peer_alive(p2) {
                continue;
            }
            let mut out = done.clone();
            let det = self.peer_client(p2).and_then(|c| self.sess(&sid).unwrap().clients.get(&c).map(|r| r.detached)).unwrap_or(false);
            if det {
                out.set("detached", true.into());
            }
            self.reply(p2, out);
        }
        self.broadcast_lobby(&sid);
    }

    /// A member's unsynced-detector report: kept for the host and admins, never relayed.
    fn on_diag_unsynced(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.scoped(pid, msg) else { return };
        let count = match msg.get("count") {
            Value::Num(n) if n.fract() == 0.0 && *n >= 0.0 && *n <= 1e9 => *n,
            _ => return self.send(pid, err_detail("bad-diag", "count")),
        };
        let mut reasons = Obj::new();
        match msg.get("reasons") {
            Value::Null => {}
            Value::Obj(o) if o.len() <= DIAG_MAX_REASONS => {
                for (k, v) in o.iter() {
                    let key_ok = !k.is_empty() && k.len() <= 24 && k.bytes().all(|b| b.is_ascii_lowercase() || b == b'_');
                    match v {
                        Value::Num(n) if key_ok && n.fract() == 0.0 && *n >= 0.0 && *n <= 1e9 => reasons.set(k, Value::Num(*n)),
                        _ => return self.send(pid, err_detail("bad-diag", "reasons")),
                    }
                }
            }
            _ => return self.send(pid, err_detail("bad-diag", "reasons")),
        }
        let now = now_ms();
        let s = self.sess_mut(&sid).unwrap();
        let Some(rec) = s.clients.get_mut(&me) else { return };
        let last = rec.unsynced.as_ref().and_then(|u| u.get("at").as_f64()).unwrap_or(0.0);
        if now - last < DIAG_MIN_MS {
            return self.send(pid, err_detail("diag-rate-limited", "one report every 30 s"));
        }
        rec.unsynced = Some(Value::Obj(Obj::new().with("count", count).with("reasons", reasons).with("at", now)));
        let f = Value::Obj(obj("diag.unsyncedState").with("sessionId", sid.as_str()).with("members", self.unsynced_map(&sid)));
        for p in self.peers_of(&sid) {
            let cid = self.peer_client(p);
            if self.peer_alive(p) && is_privileged(self.sess(&sid).unwrap(), cid.as_deref()) {
                self.send(p, f.clone());
            }
        }
    }

    /// clientId -> {name, count, reasons, at} of every member that reported.
    pub fn unsynced_map(&self, sid: &str) -> Value {
        let mut m = Obj::new();
        if let Some(s) = self.sess(sid) {
            for (id, c) in s.clients.iter() {
                if let Some(Value::Obj(u)) = &c.unsynced {
                    let mut row = u.clone();
                    row.set("name", c.name.as_str().into());
                    m.set(id, Value::Obj(row));
                }
            }
        }
        Value::Obj(m)
    }

    /// Desync heal: the client walks the per-entity digests of the revision it verified, then asks
    /// sync.entities for only the entities that differ. Both answers are bounded pages (500 digests,
    /// 50 entities), and the server stays the authority.
    fn on_sync_digests(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.scoped(pid, msg) else { return };
        let off = int_of(msg.get("offset")).filter(|x| *x > 0).unwrap_or(0);
        let lim = int_of(msg.get("limit")).filter(|x| *x > 0).map(|x| x.min(500)).unwrap_or(200);
        // The link pages (feature `linkDigests`): their own limit, one walk from offset 0 per second,
        // not the entity walk's 5 s, since a client reads them in the middle of a heal it already
        // started. Later pages are free, like the entity pages.
        let links = msg.get("part").as_str() == Some("links");
        if links && off == 0 && self.o.heal_min_ms > 0.0 && self.throttled(&format!("l|{}|{}", sid, me), 1000.0) {
            return self.send(pid, err_detail("heal-rate-limited", "one link walk per second"));
        }
        if !links && off == 0 && self.o.heal_min_ms > 0.0 {
            let k = format!("{}|{}", sid, me);
            let now = now_ms();
            let last = *self.heal_at.get(&k).unwrap_or(&0.0);
            if now - last < self.o.heal_min_ms {
                return self.send(pid, err_detail("heal-rate-limited", &format!("min {} ms", json::num_to_string(self.o.heal_min_ms))));
            }
            self.heal_at.insert(k, now);
            // A blunt bound: past 4000 keys the map is cleared, which at worst lets everyone heal once
            // early. Better than a map that grows with every client id ever seen.
            if self.heal_at.len() > 4000 {
                self.heal_at.clear();
            }
        }
        let head = self.sess(&sid).unwrap().revision;
        let mrev = int_of(msg.get("revision"));
        // A heal for a revision this session never reached (the client holds ops the server lost in a
        // restart, or talks to another session with the same id) was once answered for the head;
        // the client dropped that page and the heal timed out every 30 s (third 0.6.0 run). It is
        // told to resync instead.
        if matches!(mrev, Some(r) if r > head) {
            let f = self.resync_frame(&sid);
            return self.reply(pid, f);
        }
        let rev = mrev.filter(|r| *r >= 0).unwrap_or(head);
        let b = self.branch_of_client(&sid, Some(&me));
        let Some(mut st) = self.fold_cached(&sid, rev, &b) else {
            let f = self.resync_frame(&sid);
            return self.reply(pid, f);
        };
        self.state_view(&sid, &mut st);
        // The whole digest ends with the connections (`#type|from|to;...`) and the entity pages carry
        // none, so a link two editors disagree on would never be found: verify fails, the heal counts
        // 0 divergent and stops (seen in a two-PC session). So every page says what the links hash to;
        // a client whose own differ reads them with `part: "links"` and repairs them.
        let links_d = crate::snapshots::links_digest(&st);
        if links {
            let rows = crate::snapshots::link_rows(&st);
            let total = rows.len();
            let entries: Vec<Value> = rows.into_iter().skip(off as usize).take(lim as usize).map(|(_, p)| Value::Arr(p.iter().map(|x| Value::from(x.as_str())).collect())).collect();
            let done = off as usize + entries.len() >= total;
            let f = obj("sync.digests.page")
                .with("sessionId", sid.as_str())
                .with("revision", rev)
                .with("part", "links")
                .with("offset", off)
                .with("total", total)
                .with("links", links_d)
                .with("entries", Value::Arr(entries))
                .with("done", done);
            return self.reply(pid, f);
        }
        let only = attr_filter(msg.get("attrs"));
        let (total, entries) = entity_digests(&st, off as f64, lim as f64, only.as_deref());
        let done = off as usize + entries.len() >= total;
        let links_n = crate::snapshots::link_rows(&st).len();
        let f = obj("sync.digests.page")
            .with("sessionId", sid.as_str())
            .with("revision", rev)
            .with("offset", off)
            .with("total", total)
            .with("entries", Value::Arr(entries))
            .with("done", done)
            .with("links", links_d)
            .with("linksTotal", links_n);
        self.reply(pid, f);
    }

    fn on_sync_entities(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.scoped(pid, msg) else { return };
        if self.o.heal_min_ms > 0.0 && self.throttled(&format!("e|{}|{}", sid, me), 100.0) {
            return self.send(pid, err_detail("heal-rate-limited", "sync.entities min 100 ms"));
        }
        let want: Vec<String> = msg
            .get("ids")
            .as_arr()
            .map(|a| a.iter().filter_map(|x| x.as_str()).filter(|s| !s.is_empty() && json::js_len(s) <= 64).take(50).map(String::from).collect())
            .unwrap_or_default();
        let head = self.sess(&sid).unwrap().revision;
        let rev = int_of(msg.get("revision")).filter(|r| *r >= 0 && *r <= head).unwrap_or(head);
        let b = self.branch_of_client(&sid, Some(&me));
        let Some(st) = self.fold_cached(&sid, rev, &b) else {
            let f = self.resync_frame(&sid);
            return self.reply(pid, f);
        };
        let mut ents = Vec::new();
        let mut absent = Vec::new();
        let ents_obj = st.get("entities").as_obj();
        for id in want {
            let e = ents_obj.and_then(|o| o.get(&id));
            match e {
                Some(e) if e.truthy() && !e.get("deleted").truthy() => {
                    let or_null = |k: &str| if e.get(k).truthy() { e.get(k).clone() } else { Value::Null };
                    ents.push(Value::Obj(
                        Obj::new()
                            .with("entityId", id.as_str())
                            .with("kind", if e.get("kind").truthy() { e.get("kind").clone() } else { Value::from("") })
                            .with("class", eff_class(e))
                            .with("position", or_null("position"))
                            .with("rotation", or_null("rotation"))
                            .with("attrs", if e.get("attrs").truthy() { e.get("attrs").clone() } else { Value::obj() })
                            // What a create needs besides: without its group a waypoint the client
                            // lost could never be made again.
                            .with_opt("group", e.get_opt("group").filter(|v| v.is_str()).cloned())
                            .with_opt("wpIndex", e.get_opt("wpIndex").filter(|v| v.is_num()).cloned())
                            .with_opt("scale", e.get_opt("scale").filter(|v| v.is_num()).cloned())
                            .with_opt("mod", e.get_opt("mod").filter(|v| v.is_str()).cloned()),
                    ));
                }
                _ => absent.push(Value::from(id.as_str())),
            }
        }
        let f = obj("sync.entities.page").with("sessionId", sid.as_str()).with("revision", rev).with("entities", Value::Arr(ents)).with("absent", Value::Arr(absent));
        self.reply(pid, f);
    }

    fn on_lobby_update(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.scoped(pid, msg) else { return };
        let nm = clean_text(msg.get("name"), 48);
        let col = match msg.get_opt("color") {
            None => None,
            Some(c) => sanitize_hex_color(c),
        };
        let s = self.sess_mut(&sid).unwrap();
        let rec = s.clients.get_mut(&me).unwrap();
        if let Some(b) = msg.get("ready").as_bool() {
            rec.ready = b;
        }
        if let Some(n) = &nm {
            rec.name = n.clone();
        }
        let col_changed = col.is_some() && rec.color != col;
        if col.is_some() {
            rec.color = col;
        }
        rec.last_seen = now_ms();
        let has_presence = s.presence.contains(&me);
        if nm.is_some() || col_changed {
            self.persist_meta_soon(&sid);
        }
        self.broadcast_lobby(&sid);
        if (col_changed || nm.is_some()) && has_presence {
            self.broadcast_presence(&sid);
        }
    }

    fn on_lobby_settings(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.scoped(pid, msg) else { return };
        let s = self.sess(&sid).unwrap();
        if !is_privileged(s, Some(&me)) {
            return self.send(pid, err_detail("lobby-denied", "host/admin only"));
        }
        let src = if msg.get("settings").truthy() { msg.get("settings") } else { msg };
        let mut st = sanitize_settings(src);
        let is_host = role_of(s, Some(&me)) == Some("host");
        // These three change what runs or may happen on everyone's machine, so they are the host's
        // alone: strictLocks what others may edit, allowInit whether one member's SQF runs everywhere,
        // compatCode which mod functions do.
        if st.contains("strictLocks") && !is_host {
            st.remove("strictLocks");
            self.send(pid, err_detail("lobby-denied", "strictLocks is host only"));
        }
        if st.contains("allowInit") && !is_host {
            st.remove("allowInit");
            self.send(pid, err_detail("lobby-denied", "allowInit is host only"));
        }
        if st.contains("compatCode") && !is_host {
            st.remove("compatCode");
            self.send(pid, err_detail("lobby-denied", "compatCode is host only"));
        }
        let cap = self.o.max_players_cap;
        if let Some(n) = st.get("maxPlayers").and_then(|v| v.as_f64()) {
            if n > cap as f64 {
                st.set("maxPlayers", cap.into());
            }
        }
        let s = self.sess_mut(&sid).unwrap();
        let code_was = s.settings.allow_init;
        s.apply_settings(&st);
        let code_now = s.settings.allow_init;
        self.persist_meta(&sid);
        self.log_event("lobby-settings", &format!("by {}", me), &sid, &me);
        self.broadcast_lobby(&sid);
        // Code mission files appear or vanish from the manifests with allowInit.
        if code_was != code_now && self.mf_loaded(&sid) {
            for b in self.sess(&sid).unwrap().branches.key_list() {
                self.mf_manifest_to_branch(&sid, &b);
            }
        }
    }

    fn on_lobby_role(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.scoped(pid, msg) else { return };
        let target = json::js_string_or_empty(msg.get("clientId"));
        if let Some(d) = check_role_change(self.sess(&sid).unwrap(), Some(&me), &target, msg.get("role")) {
            return self.send(pid, err_detail(d, &format!("{} -> {} : {}", me, target, json::js_string(msg.get("role")))));
        }
        let role = msg.get("role").as_str().unwrap_or("").to_string();
        let s = self.sess_mut(&sid).unwrap();
        if role == "host" && target != me {
            if let Some(r) = s.clients.get_mut(&me) {
                r.role = "admin".into();
            }
            s.host_id = Some(target.clone());
        }
        if let Some(r) = s.clients.get_mut(&target) {
            r.role = role.clone();
        }
        if role == "host" {
            s.host_id = Some(target.clone());
        }
        self.persist_meta(&sid);
        self.log_event("lobby-role", &format!("{} -> {}", target, role), &sid, &me);
        self.broadcast_lobby(&sid);
    }

    fn on_lobby_kick(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.scoped(pid, msg) else { return };
        let target = json::js_string_or_empty(msg.get("clientId"));
        if role_of(self.sess(&sid).unwrap(), Some(&target)).is_none() || target == me {
            return self.send(pid, err_frame("unknown-client"));
        }
        if let Some(why) = self.kick_refused(&sid, &target, &KickRank::Member(me.clone())) {
            return self.send(pid, err_detail("lobby-denied", why));
        }
        let by = self.member_by(&sid, &me);
        let name = self.who_is(&sid, &target);
        self.kick_member(&sid, &target, &by, "kicked by host");
        self.acct.audit_in_game(&by.name, &by.role, "kick", &format!("{} {}", sid, name));
    }

    /// A member as the maker of a ban.
    pub fn member_by(&self, sid: &str, cid: &str) -> KickBy {
        let c = self.sess(sid).and_then(|s| s.clients.get(cid));
        KickBy { by: cid.to_string(), name: c.map(|c| c.name.clone()).unwrap_or_default(), role: c.map(|c| c.role.clone()).unwrap_or_default(), account: String::new() }
    }

    /// "Ann (cli_ann)", for the logs: a member, or somebody under a ban.
    pub fn who_is(&self, sid: &str, cid: &str) -> String {
        let s = self.sess(sid);
        let name = s.and_then(|s| s.clients.get(cid).map(|c| c.name.clone()).or_else(|| s.bans.iter().find(|b| b.client_id == cid).map(|b| b.name.clone()))).unwrap_or_default();
        if name.is_empty() { js_slice_to(cid, 64).to_string() } else { format!("{} ({})", name, js_slice_to(cid, 64)) }
    }

    /// The person behind a slot, "" when it never proved one.
    fn person_behind(&self, sid: &str, target: &str) -> String {
        let p = self.proven_person(sid, target);
        if p.is_empty() {
            self.sess(sid).and_then(|s| s.clients.get(target)).map(|c| c.person.clone()).unwrap_or_default()
        } else {
            p
        }
    }

    /// The slot named and every other slot of its person in this session: a player with two slots
    /// (two installs, or an old one kept) would otherwise stay in by the second.
    fn person_slots(&self, sid: &str, target: &str, person: &str) -> Vec<String> {
        let mut slots = vec![target.to_string()];
        if !person.is_empty() {
            if let Some(s) = self.sess(sid) {
                for (cid, c) in s.clients.iter() {
                    if c.person == person && cid != target {
                        slots.push(cid.clone());
                    }
                }
            }
            for cid in self.peers_of(sid).into_iter().filter_map(|p| self.peer_client(p)) {
                if !slots.contains(&cid) && self.proven_person(sid, &cid) == person {
                    slots.push(cid);
                }
            }
        }
        slots
    }

    /// Why this one may not remove `target`, or None. Judged on every seat the kick would end, not
    /// only the one named: an editor's seat of the host's own person once took the host out with it,
    /// and a host picking their own old seat banned themselves for a day.
    pub fn kick_refused(&self, sid: &str, target: &str, who: &KickRank) -> Option<&'static str> {
        let s = self.sess(sid)?;
        let slots = self.person_slots(sid, target, &self.person_behind(sid, target));
        let has = |r: &str| slots.iter().any(|c| role_of(s, Some(c)) == Some(r));
        match who {
            KickRank::Moderator if has("host") => Some("a moderator removes neither the host nor a session admin, and this person is the host"),
            KickRank::Moderator if has("admin") => Some("a moderator removes neither the host nor a session admin, and this person is a session admin"),
            KickRank::Moderator => None,
            KickRank::Member(me) => match role_of(s, Some(me)) {
                _ if slots.contains(me) => Some("that is you: this seat and yours belong to the same person, and removing it would keep you out too"),
                Some("host") => None,
                Some("admin") if has("host") => Some("a session admin removes editors and viewers, and this person is the host"),
                Some("admin") if has("admin") => Some("a session admin removes editors and viewers, and this person is a session admin"),
                Some("admin") => None,
                _ => Some("only the host or a session admin removes somebody"),
            },
        }
    }

    /// One kick, from the host's socket or the admin API (which asked kick_refused first). The
    /// kicked sockets are told and closed, then the member is kept out (a ban on its client id and,
    /// when it names another machine, its address) and the join code changes, so the code the
    /// kicked one still holds opens nothing. The people still in get the new code in the lobby.state
    /// that follows; the kicked sockets are gone before it is sent.
    pub fn kick_member(&mut self, sid: &str, target: &str, by: &KickBy, reason: &str) {
        let person = self.person_behind(sid, target);
        let slots = self.person_slots(sid, target, &person);
        let who = self.who_is(sid, target);
        let old = self.sess(sid).and_then(|s| s.code.clone()).unwrap_or_default();
        for slot in &slots {
            self.kick_slot(sid, slot, &person, by, &old, reason);
        }
        let rotated = !self.sessions.rotate_code(sid).is_empty();
        let more = if slots.len() > 1 { format!(" and {} more of their seats", slots.len() - 1) } else { String::new() };
        self.log_event(
            "lobby-kick",
            &format!("{} removed {}{}, kept out for 24 h by client id{}, {}", by.said(), who, more, if person.is_empty() { "" } else { " and as a person" }, if rotated { "code changed" } else { "no new code could be made" }),
            sid,
            &by.by,
        );
        self.persist_meta(sid);
        self.broadcast_lobby(sid);
    }

    fn kick_slot(&mut self, sid: &str, target: &str, person: &str, by: &KickBy, old_code: &str, reason: &str) {
        let mut addr = String::new();
        for p in self.peers_of(sid) {
            if self.peer_client(p).as_deref() != Some(target) {
                continue;
            }
            if let Some(peer) = self.peers.get(&p) {
                // Everyone behind a loopback or an unnamed tunnel shares that address: banning it
                // would ban the host's own machine, or the whole tunnel.
                let shared = peer.local || peer.addr.is_empty() || peer.addr == "tun:unknown" || crate::limits::is_loopback_addr(&peer.addr);
                if !shared {
                    addr = peer.addr.clone();
                }
            }
            self.reply(p, obj("kicked").with("sessionId", sid).with("reason", reason));
            self.set_peer_session(p, None);
            self.close_peer(p);
        }
        // The host or an admin at that same address (a house, a LAN party) would be shut out of
        // their own session at their next game start: the ban then holds by client id and person.
        if !addr.is_empty() && self.peers_of(sid).into_iter().any(|p| self.peers.get(&p).map(|x| x.addr == addr).unwrap_or(false) && is_privileged(self.sess(sid).unwrap(), self.peer_client(p).as_deref())) {
            addr.clear();
        }
        self.live_at.remove(&format!("{}|{}", sid, target));
        let now = now_ms();
        let s = self.sess_mut(sid).unwrap();
        let name = s.clients.get(target).map(|c| c.name.clone()).unwrap_or_default();
        s.prune_bans(now);
        s.add_ban(crate::session::Ban {
            client_id: target.to_string(),
            name,
            addr,
            person: person.to_string(),
            at: now,
            until: now + crate::session::BAN_MS,
            by: by.by.clone(),
            by_name: js_slice_to(&by.name, 48).to_string(),
            by_role: by.role.clone(),
            by_account: by.account.clone(),
            code: old_code.to_string(),
        });
        s.leave(target);
        // Held from this moment, not from the next meta write: a flood in between must not take
        // the banned person's record.
        self.held_refresh(sid);
    }

    /// The host or an admin of the session lets a kicked member back before the day is over.
    fn on_lobby_unban(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.scoped(pid, msg) else { return };
        if !is_privileged(self.sess(&sid).unwrap(), Some(&me)) {
            return self.send(pid, err_detail("lobby-denied", "only the host or an admin lifts a ban"));
        }
        let target = json::js_string_or_empty(msg.get("clientId"));
        let by = self.member_by(&sid, &me);
        let name = self.who_is(&sid, &target);
        if self.lift_ban(&sid, &target, &by).is_empty() {
            return self.send(pid, err_detail("unknown-client", &target));
        }
        self.acct.audit_in_game(&by.name, &by.role, "unban", &format!("{} {}", sid, name));
    }

    /// Why an account may not lift this ban, or None: a moderator lifts what they did themselves,
    /// nothing else. A ban of somebody else's at the same address counts, since letting this person
    /// in would open that one too. `bans`: the session's, from memory or from the index.
    pub fn unban_refused(bans: &[crate::session::Ban], target: &str, account: &str) -> Option<String> {
        let now = now_ms();
        let mine = bans_of(bans, target, now);
        let at_same = |b: &&crate::session::Ban| b.until > now && !b.addr.is_empty() && mine.iter().any(|m| m.addr == b.addr);
        let b = mine.iter().copied().chain(bans.iter().filter(at_same)).find(|b| b.by_account.is_empty() || b.by_account != account)?;
        Some(format!("a moderator lets back in only somebody they removed themselves; this ban was made by {}. The host or an admin can lift it", b.maker().unwrap_or_else(|| "somebody else".into())))
    }

    /// Lets the person behind `target` back in: every ban of theirs in this session, and their
    /// address on anybody else's (who stays out by client id and person). What was lifted; empty
    /// when nothing kept them out.
    pub fn lift_ban(&mut self, sid: &str, target: &str, by: &KickBy) -> Vec<crate::session::Ban> {
        let gone: Vec<crate::session::Ban> = self.sess(sid).map(|s| bans_of(&s.bans, target, now_ms()).into_iter().cloned().collect()).unwrap_or_default();
        if gone.is_empty() {
            return gone;
        }
        let who = self.who_is(sid, target);
        let s = self.sess_mut(sid).unwrap();
        s.bans.retain(|b| !gone.contains(b));
        let mut shared = Vec::new();
        for b in s.bans.iter_mut().filter(|b| !b.addr.is_empty() && gone.iter().any(|g| g.addr == b.addr)) {
            b.addr.clear();
            shared.push(b.name.clone());
        }
        self.persist_meta(sid);
        let also = if shared.is_empty() { String::new() } else { format!("; {} had the same address and now stays out by client id only", shared.join(", ")) };
        self.log_event("lobby-unban", &format!("{} let {} back in{}", by.said(), who, also), sid, &by.by);
        self.broadcast_lobby(sid);
        gone
    }

    /// The live ban a join by code runs into when that code is the one the kick retired: the
    /// session's id and the ban. Only for the one it keeps out (client id, address or person);
    /// anybody else with the old code gets `bad-code`, as for a code that never was.
    pub fn ban_by_old_code(&self, code: &str, cid: &str, addr: &str, person: &str) -> Option<(String, crate::session::Ban)> {
        let own = self.owns_client_id(person, cid);
        let hit = |b: &crate::session::Ban| (!cid.is_empty() && b.client_id == cid && !(own && b.person != person)) || (!addr.is_empty() && b.addr == addr) || (!person.is_empty() && b.person == person);
        self.held.live_bans(now_ms()).into_iter().find(|(_, _, b)| !code.is_empty() && b.code == code && hit(b)).map(|(sid, _, b)| (sid.to_string(), b.clone()))
    }

    /// One line per address and session every 10 s: a game that keeps trying is one event.
    pub fn log_banned(&mut self, sid: &str, cid: &str, addr: &str, b: &crate::session::Ban) {
        if !self.throttled(&format!("banned|{}|{}|{}", sid, addr, b.client_id), 10_000.0) {
            let by = b.maker().map(|m| format!("removed by {}, ", m)).unwrap_or_default();
            self.log_event("join-denied", &format!("banned: {} ({}ends in {})", if b.name.is_empty() { &b.client_id } else { &b.name }, by, b.left(now_ms())), sid, cid);
        }
    }

    fn on_test_propose(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.scoped(pid, msg) else { return };
        if !can_do(self.sess(&sid).unwrap(), Some(&me), "test") {
            return self.send(pid, err_denied("test", "test"));
        }
        if msg.get_opt("mode").is_some() && msg.get("mode").as_str() != Some("mp-preview") {
            return self.send(pid, err_frame("bad-test-mode"));
        }
        // A proposal saves a version and a checkpoint (a full state each): one per member per
        // commit gap, like commit.create, or a burst of them writes the disk full.
        let (now, gap) = (now_ms(), self.o.commit_min_gap_ms);
        let last = self.sess(&sid).unwrap().proposed_at.get(&me).copied().unwrap_or(f64::NEG_INFINITY);
        if now - last < gap {
            return self.send(pid, err_detail("rate-limited", &format!("one test proposal every {} ms", gap)));
        }
        self.sess_mut(&sid).unwrap().proposed_at.insert(me.clone(), now);
        let snap = self.take_snapshot(&sid, "test-autosave", None);
        let on = self.branch_of_client(&sid, Some(&me));
        let cp = self.project_checkpoint(&sid, &on, "test-autosave", &me).map(|c| c.get("id").clone());
        let s = self.sess_mut(&sid).unwrap();
        let from_name = s.clients.get(&me).map(|c| c.name.clone()).unwrap_or_else(|| me.clone());
        let p = TestProposal {
            id: crate::sys::random_hex(4),
            mode: "mp-preview".into(),
            from: me.clone(),
            from_name,
            join_hint: msg.get("joinHint").as_str().map(|h| js_slice_to(h, 128).to_string()).unwrap_or_default(),
            accept: vec![me.clone()],
            decline: vec![],
            at_revision: s.revision,
            snapshot_rev: snap.get("revision").as_f64().map(|x| x as i64),
        };
        let f = Value::Obj(
            obj("test.proposal")
                .with("sessionId", sid.as_str())
                .with("proposalId", p.id.as_str())
                .with("mode", p.mode.as_str())
                .with("from", p.from.as_str())
                .with("fromName", p.from_name.as_str())
                .with("joinHint", p.join_hint.as_str())
                .with("atRevision", p.at_revision)
                .with("snapshotRev", snap.get("revision").clone())
                .with_opt("checkpoint", cp),
        );
        let rev = s.revision;
        s.test_proposal = Some(p);
        self.log_event("test-propose", &format!("by {} at rev {}", me, rev), &sid, &me);
        self.broadcast(&sid, &f, None);
        self.broadcast_lobby(&sid);
    }

    fn on_presence_update(&mut self, pid: u64, msg: &Value) {
        let Some(sid) = self.peer_session(pid) else { return };
        if self.sess(&sid).is_none() {
            return;
        }
        let Some(me) = self.member_id(pid, &sid) else { return };
        let now = now_ms();
        self.lock_touch.insert(format!("{}|{}", sid, me), now);
        let pn = presence_name(msg.get("name"));
        let s = self.sess_mut(&sid).unwrap();
        let mut renamed = false;
        if let (Some(n), Some(rec)) = (&pn, s.clients.get_mut(&me)) {
            if rec.name != *n {
                rec.name = n.clone();
                renamed = true;
            }
        }
        let r = update_presence(s, &me, msg, Some(now));
        if renamed || r.identity {
            s.presence_fanout_at = 0.0;
        }
        let fan_at = s.presence_fanout_at;
        if renamed || r.identity {
            self.persist_meta_soon(&sid);
        }
        // An unchanged update is still relayed every 1.5 s: receivers fade a peer whose `updatedAt`
        // stops moving, so an idle collaborator must keep showing up. Fan-out is at most every
        // FANOUT_INTERVAL_MS, with a trailing flush so the last position of someone who stopped
        // moving still arrives.
        let beat = r.status == "unchanged" && now - fan_at >= 1500.0;
        if r.changed || renamed || r.identity || beat {
            if now - fan_at >= FANOUT_INTERVAL_MS {
                self.broadcast_presence(&sid);
            } else if !self.presence_timers.contains(&sid) {
                self.presence_timers.insert(sid.clone());
                self.schedule(FANOUT_INTERVAL_MS, Task::PresenceFanout(sid));
            }
        }
    }

    /// "Share my editor preferences" (feature `prefsOffer`): a member offers its Eden preference
    /// values and the others are asked whether to take them. A relay and nothing more: no op, no
    /// version, no undo, nothing on disk, nothing a later joiner is sent. Viewers may send too: a
    /// preference changes nobody's mission, and each receiver chooses to take it or not.
    fn on_prefs_offer(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.scoped(pid, msg) else { return };
        if msg.get_opt("clientId").is_some() && msg.get("clientId").as_str() != Some(me.as_str()) {
            return self.send(pid, err_detail("prefs-bad-payload", "clientId is not yours"));
        }
        let Some(items) = prefs_items(msg.get("items")) else {
            return self.send(pid, err_detail("prefs-bad-payload", "items: 1 to 32 [id, value] pairs, id ^[A-Za-z0-9]{1,32}$, value a finite number or a bool"));
        };
        // One offer per 10 s per member: each one opens a question on every other screen.
        if self.throttled(&format!("prefs|{}|{}", sid, me), 10_000.0) {
            return self.send(pid, err_detail("prefs-rate-limited", "one offer every 10 seconds"));
        }
        let name = self.sess(&sid).and_then(|s| s.clients.get(&me)).map(|c| c.name.clone()).unwrap_or_else(|| me.clone());
        let f = Value::Obj(obj("prefs.state").with("sessionId", sid.as_str()).with("clientId", me.as_str()).with("name", name).with("items", Value::Arr(items)));
        self.broadcast(&sid, &f, Some(pid));
    }

    fn on_ping_add(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.scoped(pid, msg) else { return };
        let pp = msg.get("pos");
        let ok_pos = pp.as_arr().map(|a| a.len() == 3 && a.iter().all(|v| v.as_f64().map(|x| x.is_finite() && x.abs() <= 100000.0).unwrap_or(false))).unwrap_or(false);
        if !ok_pos {
            return self.send(pid, err_frame("ping-bad-pos"));
        }
        let pk = match msg.get_opt("pingKind") {
            None => "attention".to_string(),
            Some(v) => match v.as_str() {
                Some(k) if PING_KINDS.contains(&k) => k.to_string(),
                _ => return self.send(pid, err_frame("ping-bad-kind")),
            },
        };
        let now = now_ms();
        let key = format!("{}|{}", sid, me);
        let mut live: Vec<f64> = self.ping_at.get(&key).cloned().unwrap_or_default().into_iter().filter(|t| now - t < PING_TTL_MS).collect();
        if let Some(last) = live.last() {
            if now - last < PING_MIN_GAP_MS {
                return self.send(pid, err_frame("ping-rate-limited"));
            }
        }
        if live.len() >= PING_MAX_ACTIVE {
            return self.send(pid, err_detail("ping-too-many", &format!("max {}", PING_MAX_ACTIVE)));
        }
        live.push(now);
        self.ping_at.insert(key, live);
        let s = self.sess(&sid).unwrap();
        let name = s.clients.get(&me).map(|c| c.name.clone()).unwrap_or_else(|| me.clone());
        let b = self.branch_of_client(&sid, Some(&me));
        let f = Value::Obj(
            obj("ping.state")
                .with("sessionId", sid.as_str())
                .with("clientId", me.as_str())
                .with("name", name)
                .with("color", client_color(s, &me))
                .with("pos", pp.clone())
                .with("pingKind", pk)
                .with("ttl", PING_TTL_MS)
                .with("branch", b.as_str()),
        );
        self.broadcast_branch(&sid, &f, &b, None);
    }

    fn on_live_update(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.scoped(pid, msg) else { return };
        if !can_do(self.sess(&sid).unwrap(), Some(&me), "edit") {
            return self.send(pid, err_denied("edit", "live.update needs edit"));
        }
        let phase = match msg.get("phase").as_str() {
            Some("end") => "end",
            Some("drag") => "drag",
            _ => return self.send(pid, err_frame("live-bad-phase")),
        };
        let now = now_ms();
        let key = format!("{}|{}", sid, me);
        // Ephemeral: relayed to the other members only, never stored, given a revision or folded.
        // About 10 Hz of drag per member; faster frames are dropped quietly. An `end` is relayed only
        // after a relayed drag, so peers can always clear their ghosts, and at most one per 95 ms.
        let st = self.live_at.entry(key).or_insert(LiveAt { drag: 0.0, end: 0.0, open: false });
        if phase == "drag" {
            if now - st.drag < 95.0 {
                return;
            }
            st.drag = now;
            st.open = true;
        } else {
            if !st.open || now - st.end < 95.0 {
                return;
            }
            st.end = now;
            st.open = false;
        }
        let items = sanitize_live_items(msg.get("items"));
        if phase == "drag" && items.is_empty() {
            return self.send(pid, err_frame("live-bad-payload"));
        }
        let s = self.sess(&sid).unwrap();
        let name = s.clients.get(&me).map(|c| c.name.clone()).unwrap_or_else(|| me.clone());
        let b = self.branch_of_client(&sid, Some(&me));
        let f = Value::Obj(
            obj("live.state")
                .with("sessionId", sid.as_str())
                .with("clientId", me.as_str())
                .with("name", name)
                .with("color", client_color(s, &me))
                .with("items", Value::Arr(items))
                .with("phase", phase)
                .with("branch", b.as_str()),
        );
        self.broadcast_branch(&sid, &f, &b, Some(pid));
    }

    fn on_lock(&mut self, pid: u64, msg: &Value, request: bool) {
        let Some(sid) = self.peer_session(pid) else { return };
        if self.sess(&sid).is_none() {
            return;
        }
        let Some(me) = self.member_id(pid, &sid) else { return };
        let ent = json::js_string_or_empty(msg.get("entityId"));
        // A release with no entity drops every lock the caller holds.
        if ent.is_empty() && !request {
            let s = self.sess_mut(&sid).unwrap();
            let before = s.locks.len();
            s.locks.retain(|_, l| l.client_id != me);
            if s.locks.len() != before {
                self.broadcast_locks(&sid);
            }
            return;
        }
        if ent.is_empty() {
            return self.send(pid, err_frame("lock-missing-entity"));
        }
        if json::js_len(&ent) > 64 {
            return self.send(pid, err_frame("lock-bad-entity"));
        }
        let mut changed = false;
        if request {
            if !can_do(self.sess(&sid).unwrap(), Some(&me), "lock") {
                return self.send(pid, err_denied("lock", "lock"));
            }
            let s = self.sess_mut(&sid).unwrap();
            let now = now_ms();
            let mine = s.locks.values().filter(|l| l.client_id == me).count();
            match s.locks.get_mut(&ent) {
                None => {
                    if mine >= MAX_LOCKS_PER_CLIENT {
                        return self.send(pid, err_detail("too-many-locks", &format!("max {}", MAX_LOCKS_PER_CLIENT)));
                    }
                    s.locks.set(&ent, Lock { client_id: me.clone(), since: now, soft: false });
                    changed = true;
                }
                Some(l) if l.client_id == me => {
                    l.since = now;
                    // An explicit request pins a soft lock: idle no longer releases it.
                    if l.soft {
                        l.soft = false;
                        changed = true;
                    }
                }
                Some(l) => {
                    let holder = l.client_id.clone();
                    self.reply(pid, obj("lock.denied").with("entityId", ent.as_str()).with("holder", holder));
                }
            }
        } else {
            let s = self.sess_mut(&sid).unwrap();
            if s.locks.get(&ent).map(|l| l.client_id == me).unwrap_or(false) {
                s.locks.remove(&ent);
                changed = true;
            }
        }
        if changed {
            self.broadcast_locks(&sid);
        }
    }
}

/// The pairs of a `prefs.offer`, rebuilt from what passed (nothing else in a pair survives), or
/// None when anything is off: no partial offer goes out.
fn prefs_items(v: &Value) -> Option<Vec<Value>> {
    let a = v.as_arr()?;
    if a.is_empty() || a.len() > 32 {
        return None;
    }
    let mut out = Vec::with_capacity(a.len());
    for it in a {
        let p = it.as_arr().filter(|p| p.len() == 2)?;
        let id = p[0].as_str().filter(|id| !id.is_empty() && id.len() <= 32 && id.bytes().all(|b| b.is_ascii_alphanumeric()))?;
        let val = match &p[1] {
            Value::Num(n) if n.is_finite() => Value::Num(*n),
            Value::Bool(b) => Value::Bool(*b),
            _ => return None,
        };
        out.push(Value::Arr(vec![Value::from(id), val]));
    }
    Some(out)
}
