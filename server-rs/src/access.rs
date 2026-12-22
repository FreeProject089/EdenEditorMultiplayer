//! Who may come in: the session lock, the server lock and the allow-lists (0.7.0, features `lock`
//! and `allowList`).
//!
//! - A locked session takes no new member. Its members come back to their own slots (client id
//!   plus that slot's resume token), as after a dropped link or a preview.
//! - A locked server takes no new session and no new member anywhere, from another machine. This
//!   machine's own tools and the admin token are not held to it (the owner has to be able to open
//!   the door again).
//! - An allow-list names PEOPLE: identity records (`per_...`), proven at each join by the secret
//!   the game keeps for this server (`idToken`). Never a name (anyone types any name) and never a
//!   client id (they are in every lobby.state). A member with no proven identity is not on any
//!   list, whatever it calls itself.
//! - An invite (`eeml_...`, one use, 7 days) lets one person in and puts them on the list. The
//!   server keeps its hash only.
//!
//! A session's host and admins are never kept out of their own session by its list or lock (they
//! run it); the server's list and lock hold them like anyone else.

use crate::json::{self, Obj, Value};

pub const INVITE_PREFIX: &str = "eeml_";
/// An invite is good for 7 days.
pub const INVITE_MS: f64 = 7.0 * 86_400_000.0;
/// People on one list. Past it the answer is `allow-full`.
pub const MAX_ALLOWED: usize = 500;
/// Live invites on one list. Expired ones are dropped first; past it, `allow-full`.
pub const MAX_INVITES: usize = 50;

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Allowed {
    /// The identity record's id (`per_` + 16 hex).
    pub person: String,
    /// The name the person had when added: for the list's reader, never for the check.
    pub name: String,
    pub at: f64,
    /// Who added them ("invite", a member's name, "owner", an account's name).
    pub by: String,
}

#[derive(Clone, Debug)]
pub struct Invite {
    pub hash: String,
    pub until: f64,
    pub by: String,
}

#[derive(Clone, Debug, Default)]
pub struct AllowList {
    pub people: Vec<Allowed>,
    pub invites: Vec<Invite>,
}

/// Where an invite or a list entry applies.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Scope {
    Session,
    Server,
}

impl AllowList {
    pub fn is_empty(&self) -> bool {
        self.people.is_empty() && self.invites.is_empty()
    }

    pub fn contains(&self, person: &str) -> bool {
        !person.is_empty() && self.people.iter().any(|p| p.person == person)
    }

    /// Adds a person; true when they were not there yet. Err: the list is full.
    pub fn add(&mut self, person: &str, name: &str, by: &str, now: f64) -> Result<bool, &'static str> {
        if !valid_person(person) {
            return Err("bad-person");
        }
        if self.contains(person) {
            return Ok(false);
        }
        if self.people.len() >= MAX_ALLOWED {
            return Err("allow-full");
        }
        self.people.push(Allowed { person: person.into(), name: json::js_slice_to(name, 48).into(), at: now, by: json::js_slice_to(by, 64).into() });
        Ok(true)
    }

    pub fn remove(&mut self, person: &str) -> bool {
        let n = self.people.len();
        self.people.retain(|p| p.person != person);
        n != self.people.len()
    }

    /// A new invite: the token, returned once. Expired invites go first.
    pub fn mint(&mut self, by: &str, now: f64) -> Result<(String, f64), &'static str> {
        self.invites.retain(|i| i.until > now);
        if self.invites.len() >= MAX_INVITES {
            return Err("allow-full");
        }
        let token = format!("{}{}", INVITE_PREFIX, crate::sys::random_hex(32));
        let until = now + INVITE_MS;
        self.invites.push(Invite { hash: crate::accounts::hash_of(&token), until, by: json::js_slice_to(by, 64).into() });
        Ok((token, until))
    }

    /// True when `token` is a live invite of this list (nothing is spent).
    pub fn holds(&self, token: &str, now: f64) -> bool {
        if !token.starts_with(INVITE_PREFIX) || token.len() > 128 {
            return false;
        }
        let h = crate::accounts::hash_of(token);
        self.invites.iter().any(|i| i.until > now && crate::limits::safe_equal(&i.hash, &h))
    }

    /// Spends `token`: true when it was live (it is gone either way).
    pub fn spend(&mut self, token: &str, now: f64) -> bool {
        let live = self.holds(token, now);
        let h = crate::accounts::hash_of(token);
        self.invites.retain(|i| i.until > now && !crate::limits::safe_equal(&i.hash, &h));
        live
    }

    /// Withdraws every live invite: how many there were.
    pub fn revoke_invites(&mut self) -> usize {
        let n = self.invites.len();
        self.invites.clear();
        n
    }

    /// The stored form: hashes, never a token.
    pub fn to_value(&self) -> Value {
        Value::Obj(
            Obj::new()
                .with("people", Value::Arr(self.people.iter().map(|p| Value::Obj(Obj::new().with("personId", p.person.as_str()).with("name", p.name.as_str()).with("at", p.at).with("by", p.by.as_str()))).collect()))
                .with("invites", Value::Arr(self.invites.iter().map(|i| Value::Obj(Obj::new().with("hash", i.hash.as_str()).with("until", i.until).with("by", i.by.as_str()))).collect())),
        )
    }

    /// Read back from a meta or list file, checked like a frame: a hand-edited file restores what
    /// it can, capped.
    pub fn from_value(v: &Value, now: f64) -> AllowList {
        let mut out = AllowList::default();
        for p in v.get("people").as_arr().map(|a| a.as_slice()).unwrap_or(&[]) {
            let person = p.str_of("personId").unwrap_or("");
            if valid_person(person) && !out.contains(person) && out.people.len() < MAX_ALLOWED {
                out.people.push(Allowed {
                    person: person.into(),
                    name: json::js_slice_to(p.str_of("name").unwrap_or(""), 48).into(),
                    at: p.get("at").as_f64().filter(|x| x.is_finite()).unwrap_or(0.0),
                    by: json::js_slice_to(p.str_of("by").unwrap_or(""), 64).into(),
                });
            }
        }
        for i in v.get("invites").as_arr().map(|a| a.as_slice()).unwrap_or(&[]) {
            let hash = i.str_of("hash").unwrap_or("");
            let until = i.get("until").as_f64().filter(|u| u.is_finite() && *u > now).map(|u| u.min(now + INVITE_MS));
            if let (true, Some(until)) = (hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_hexdigit()), until) {
                if out.invites.len() < MAX_INVITES {
                    out.invites.push(Invite { hash: hash.into(), until, by: json::js_slice_to(i.str_of("by").unwrap_or(""), 64).into() });
                }
            }
        }
        out
    }

    /// What a reader of the list sees: the people, and how many invites are live.
    pub fn public(&self, now: f64) -> Value {
        Value::Obj(
            Obj::new()
                .with("people", Value::Arr(self.people.iter().map(|p| Value::Obj(Obj::new().with("personId", p.person.as_str()).with("name", p.name.as_str()).with("addedAt", p.at).with("by", p.by.as_str()))).collect()))
                .with("invites", self.invites.iter().filter(|i| i.until > now).count() as f64),
        )
    }
}

/// A person id as the identity record makes them (`per_` + 16 hex). Older records keyed by a
/// client id are never listed: a client id is public.
pub fn valid_person(id: &str) -> bool {
    id.len() == 20 && id.starts_with("per_") && id[4..].bytes().all(|b| b.is_ascii_hexdigit())
}

// ---- the join gate and the socket messages ---------------------------------------------------

use crate::limits::{now_ms, token_matches};
use crate::server::{err_detail, obj, Core};
use std::collections::HashMap;

/// What a join that got through on an invite still has to do once it is in: spend the invite,
/// put the person on the list, hand out the secret made for them.
#[derive(Default, Debug)]
pub struct Admitted {
    pub invites: Vec<(Scope, String)>,
    pub person: String,
    /// A secret minted here for a joiner who asked for one ("idToken": ""), sent once.
    pub secret: Option<String>,
    /// The joiner asked for a secret and needs a person: made by `access_mint` once every other
    /// check of the join has passed, so a join refused later (banned, a client id in use) makes
    /// nobody and spends nothing of the address's new-people allowance.
    pub mint: bool,
}

/// Who every session's list and bans hold, loaded or not: person -> (session -> until), where a
/// list entry holds for good (f64::INFINITY) and a ban until it ends. Sessions nobody is in are
/// unloaded after EEM_IDLE_MS and all of them at a restart, and a record held only by such a
/// session once looked held by nothing: the next newcomer took its place and its player was
/// `not-listed` in their own session. Built at start from every stored meta, refreshed each time
/// a meta is written or loaded, dropped when a session's files go (Core::held_*).
/// The index key of a trash entry (`trash|<projectId>-<ms>`): `|` is in no session id.
pub const TRASH_KEY: &str = "trash|";

#[derive(Default, Debug)]
pub struct HeldIndex {
    by_sid: HashMap<String, Vec<(String, f64)>>,
    by_person: HashMap<String, HashMap<String, f64>>,
    /// The bans of every session, loaded or not, with the session's title: what the console's
    /// People page and the retired codes are read from, without paging every session in.
    bans: HashMap<String, (String, Vec<crate::session::Ban>)>,
    /// What each member's seat is proven with (seat.rs), kept with the rest for the same reason.
    pub seats: crate::seat::Seats,
}

impl HeldIndex {
    /// What a session holds: its listed people for good, its banned people until their ban ends.
    pub fn of(s: &crate::session::Session) -> Vec<(String, f64)> {
        let now = now_ms();
        let mut out: Vec<(String, f64)> = s.allow.people.iter().map(|p| (p.person.clone(), f64::INFINITY)).collect();
        out.extend(s.bans.iter().filter(|b| !b.person.is_empty() && b.until > now).map(|b| (b.person.clone(), b.until)));
        out
    }

    pub fn set(&mut self, sid: &str, entries: Vec<(String, f64)>) {
        self.drop_sid(sid);
        for (p, until) in &entries {
            let e = self.by_person.entry(p.clone()).or_default().entry(sid.to_string()).or_insert(0.0);
            *e = e.max(*until);
        }
        if !entries.is_empty() {
            self.by_sid.insert(sid.to_string(), entries);
        }
    }

    /// A session's whole entry, from its loaded state or its stored meta.
    pub fn take_in(&mut self, sid: &str, s: &crate::session::Session) {
        self.set(sid, HeldIndex::of(s));
        self.seats.take_in(sid, s);
        if !s.bans.is_empty() && !sid.starts_with(TRASH_KEY) {
            self.bans.insert(sid.to_string(), (s.settings.title.clone(), s.bans.clone()));
        }
    }

    /// One session's bans, as last indexed.
    pub fn bans_in(&self, sid: &str) -> &[crate::session::Ban] {
        self.bans.get(sid).map(|(_, b)| b.as_slice()).unwrap_or(&[])
    }

    /// Every live ban: (session id, title, ban), the newest first.
    pub fn live_bans(&self, now: f64) -> Vec<(&str, &str, &crate::session::Ban)> {
        let mut v: Vec<_> = self.bans.iter().flat_map(|(sid, (title, bs))| bs.iter().filter(|b| b.until > now).map(move |b| (sid.as_str(), title.as_str(), b))).collect();
        v.sort_by(|a, b| b.2.at.total_cmp(&a.2.at));
        v
    }

    pub fn has(&self, sid: &str) -> bool {
        self.by_sid.contains_key(sid) || self.bans.contains_key(sid)
    }

    pub fn drop_trash(&mut self) {
        let keys: Vec<String> = self.by_sid.keys().filter(|k| k.starts_with(TRASH_KEY)).cloned().collect();
        for k in keys {
            self.drop_sid(&k);
        }
    }

    pub fn drop_sid(&mut self, sid: &str) {
        self.bans.remove(sid);
        let Some(old) = self.by_sid.remove(sid) else { return };
        for (p, _) in old {
            if let Some(m) = self.by_person.get_mut(&p) {
                m.remove(sid);
                if m.is_empty() {
                    self.by_person.remove(&p);
                }
            }
        }
    }

    /// On some session's list, loaded or not.
    pub fn listed(&self, person: &str) -> bool {
        self.by_person.get(person).map(|m| m.values().any(|u| u.is_infinite())).unwrap_or(false)
    }

    /// On a list, or under a ban that has not ended.
    pub fn held(&self, person: &str, now: f64) -> bool {
        self.by_person.get(person).map(|m| m.values().any(|u| *u > now)).unwrap_or(false)
    }

    /// The sessions whose list names this person (to take them off every one). Not the trash:
    /// a restored list may name someone forgotten since, who then proves nothing and gets nothing.
    pub fn lists_of(&self, person: &str) -> Vec<String> {
        self.by_person.get(person).map(|m| m.iter().filter(|(s, u)| u.is_infinite() && !s.starts_with(TRASH_KEY)).map(|(s, _)| s.clone()).collect()).unwrap_or_default()
    }
}

pub const NOT_LISTED_SERVER: &str = "this server lets in listed people only; ask its owner for an invite";
pub const NOT_LISTED_SESSION: &str = "this session lets in listed people only; ask its host for an invite";
pub const PEOPLE_FULL: &str = "this server's record of people is full of people it keeps; its owner has to make room (console, People)";

impl Core {
    /// The person a join proves with its identity secret, or "" (looked up, nothing changed).
    pub fn person_by_secret(&self, id_token: Option<&str>) -> String {
        let Some(t) = id_token.filter(|t| t.starts_with(crate::accounts::ID_PREFIX)) else { return String::new() };
        let h = crate::accounts::hash_of(t);
        self.acct.people.iter().find(|p| crate::limits::hash_hit(&p.secret_hash, &h)).map(|p| p.id.clone()).unwrap_or_default()
    }

    /// Whether this client id is on the record of the person whose secret was just shown.
    pub fn owns_client_id(&self, person: &str, cid: &str) -> bool {
        !person.is_empty() && !cid.is_empty() && self.acct.person(person).map(|p| p.client_ids.iter().any(|c| c == cid)).unwrap_or(false)
    }

    /// The index entry of a session, from memory.
    pub fn held_refresh(&mut self, sid: &str) {
        if let Some(s) = self.sessions.get(sid) {
            self.held.take_in(sid, s);
        }
    }

    /// The index entry of a session, from its stored meta (a session not loaded). A plain read:
    /// load_meta sets a damaged file aside, and doing that at start would rob load_session of the
    /// rebuild it does when it finds one (a damaged meta here just holds nobody yet).
    pub fn held_from_disk(&mut self, sid: &str) {
        let Some(m) = std::fs::read_to_string(self.file_log.meta_file_for(sid)).ok().and_then(|r| json::parse(&r).ok()) else { return };
        let mut s = crate::session::Session::new(sid);
        s.apply_meta(&m, None);
        self.held.take_in(sid, &s);
    }

    /// Every stored session, at start, and every one in the trash.
    pub fn held_build(&mut self) {
        for (sid, _) in self.file_log.list_metas() {
            self.held_from_disk(&sid);
        }
        self.held_trash_rescan();
    }

    /// A session whose files just went (closed, swept, retired): a project went to the trash, where
    /// Trash > Restore can bring its list back for 7 days, so its people stay held until the purge.
    /// (A 0.6 session's flat files are gone for good: the rescan finds nothing of it.)
    pub fn held_gone(&mut self, sid: &str) {
        self.held.seats.gone(sid);
        if self.held.has(sid) {
            self.held.drop_sid(sid);
            self.held_trash_rescan();
        }
    }

    /// The trash part of the index, read again from `<data>/trash/*/session.json` (start, a
    /// session trashed, a restore, a purge). Keyed `trash|<entry>`, never a session id.
    pub fn held_trash_rescan(&mut self) {
        self.held.drop_trash();
        let Ok(rd) = std::fs::read_dir(self.o.data_dir.join("trash")) else { return };
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            let Some(m) = std::fs::read_to_string(e.path().join("session.json")).ok().and_then(|r| json::parse(&r).ok()) else { continue };
            // apply_meta reads nothing from a meta naming another session.
            let mut s = crate::session::Session::new(m.str_of("sessionId").unwrap_or(""));
            s.apply_meta(&m, None);
            let held = HeldIndex::of(&s);
            self.held.set(&format!("{}{}", TRASH_KEY, name), held);
        }
    }

    /// The server lock and the server's list, for a new session made over HTTP (POST /v1/session,
    /// an archive import as new). No identity travels there, so with the list on only this
    /// machine and the admin token make sessions.
    pub fn server_gate_http(&self, local: bool, admin: bool) -> Option<(&'static str, &'static str)> {
        if local || admin {
            return None;
        }
        if self.o.server_locked {
            return Some(("server-locked", "this server takes no new session or member right now"));
        }
        if self.o.server_allow_list {
            return Some(("not-listed", NOT_LISTED_SERVER));
        }
        None
    }

    /// The gates, for a read of a session's content over HTTP (ops, archive, history, activity,
    /// presence, files, the members list, the join code). A door that keeps a stranger's socket out
    /// must not leave the windows open: whoever the join would refuse is refused here too, with the
    /// same code. None: the gates are open, the route's own rules decide. This machine and the
    /// admin key pass, as they pass the join; a seated member passes through `seated`, checked by
    /// the caller with the credentials its route takes.
    pub fn content_gate(&self, sid: &str, req: &crate::http::Request) -> Option<(&'static str, &'static str)> {
        self.content_gate_for(sid, crate::limits::really_local(&req.remote, req), self.is_admin_req(req))
    }

    /// The same gate for a caller that is not an HTTP request (a socket, or /v1/send's temporary
    /// peer): `local` is the peer's own flag, `admin` a valid admin token it brought.
    pub fn content_gate_for(&self, sid: &str, local: bool, admin: bool) -> Option<(&'static str, &'static str)> {
        if local || admin {
            return None;
        }
        if self.o.server_locked {
            return Some(("server-locked", "this server takes no new session or member right now"));
        }
        if self.o.server_allow_list {
            return Some(("not-listed", NOT_LISTED_SERVER));
        }
        let s = self.sess(sid)?;
        if s.settings.locked {
            Some(("session-locked", "the host locked this session: nobody new comes in"))
        } else if s.settings.allow_list {
            Some(("not-listed", NOT_LISTED_SESSION))
        } else {
            None
        }
    }

    /// A member in its own slot: its client id and that slot's resume token.
    /// A kicked member keeps its slot record for a while, token and all; the ban is what says the
    /// stay is over, so a seat under a live ban is no seat.
    pub fn seated(&self, sid: &str, cid: &str, token: Option<&str>) -> bool {
        let Some(s) = self.sess(sid) else { return false };
        let now = now_ms();
        !cid.is_empty()
            && s.ban_for(cid, "", now).is_none()
            && s.clients.get(cid).map(|r| !r.token_hash.is_empty() && token_matches(token, Some(r.token_hash.as_str())) && s.ban_for_person(&r.person, now).is_none()).unwrap_or(false)
    }

    /// Would the gates let this joiner in as a newcomer, without spending anything: a listed person
    /// (by the secret it holds) or a live invite of each list that is on. For the join code that
    /// /v1/join hands out before the socket.
    pub fn would_admit(&self, sid: &str, msg: &Value) -> bool {
        let now = now_ms();
        let person = self.person_by_secret(msg.get("idToken").as_str());
        let invite = msg.get("invite").as_str().unwrap_or("");
        let Some(s) = self.sess(sid) else { return false };
        if s.settings.locked || self.o.server_locked {
            return false;
        }
        // A kicked person is not let in by the list that still names them, nor by a client id
        // under a ban: the join would answer `banned`, so the code stays theirs to not have.
        if s.ban_for_person(&person, now).is_some() || s.ban_for(msg.get("clientId").as_str().unwrap_or(""), "", now).is_some() {
            return false;
        }
        let ok = |l: &AllowList| l.contains(&person) || (!invite.is_empty() && l.holds(invite, now));
        (!self.o.server_allow_list || ok(&self.acct.allow)) && (!s.settings.allow_list || ok(&s.allow))
    }

    /// Before a join or create is let in. Err: the refusal (code, detail); nothing changed.
    /// `is_new`: the join makes the session (its maker is its host). See the module comment for
    /// who passes.
    #[allow(clippy::too_many_arguments)]
    pub fn access_gate(&mut self, sid: &str, cid: &str, is_new: bool, admin_ok: bool, local: bool, msg: &mut Value) -> Result<Admitted, (&'static str, String)> {
        let mut out = Admitted::default();
        if admin_ok {
            return Ok(out);
        }
        let now = now_ms();
        let id_token = msg.get("idToken").as_str().map(|t| json::js_slice_to(t, 128).to_string());
        let person = self.person_by_secret(id_token.as_deref());
        let invite = msg.get("invite").as_str().map(|t| json::js_slice_to(t, 128).to_string()).unwrap_or_default();
        // A member back in its own slot (its client id and that slot's resume token) passes every
        // gate: a lock or a list keeps out who is new, it never ends a member's stay. The game
        // joins again after every Eden preview (AGENTS.md 4.26), so anything else would throw a
        // member out at their next Play. This machine taking back its own host or admin seat
        // (handlers.rs stale_slot) is the same.
        let back = match self.sess(sid).and_then(|s| s.clients.get(cid)) {
            Some(r) => (!r.token_hash.is_empty() && token_matches(msg.get("resumeToken").as_str(), Some(r.token_hash.as_str()))) || (local && (r.role == "host" || r.role == "admin")),
            None => false,
        };
        if back {
            return Ok(out);
        }
        // The session's maker, by its creator token: a session made locked (POST /v1/session with
        // settings.locked) must still take the one who made it. The server's own gates still
        // hold for it, as they did when it was made.
        // Once only: the first join spends it (Session::creator_spent), so a maker kicked later
        // is not carried back past a lock by the token it still holds.
        let maker = self.sess(sid).map(|s| !s.creator_spent && s.clients.is_empty() && token_matches(msg.get("creatorToken").as_str(), s.creator_hash.as_deref())).unwrap_or(false);
        if !local {
            if self.o.server_locked {
                return Err(("server-locked", "this server takes no new session or member right now".into()));
            }
            if self.o.server_allow_list && !self.acct.allow.contains(&person) {
                if invite.is_empty() || !self.acct.allow.holds(&invite, now) {
                    return Err(("not-listed", NOT_LISTED_SERVER.into()));
                }
                if self.acct.allow.people.len() >= MAX_ALLOWED {
                    return Err(("allow-full", "the server's list is full (500 people); its owner has to make room".into()));
                }
                out.invites.push((Scope::Server, invite.clone()));
            }
        }
        if !is_new && !maker {
            if let Some(s) = self.sess(sid) {
                if s.settings.locked {
                    return Err(("session-locked", "the host locked this session: nobody new comes in".into()));
                }
                if s.settings.allow_list && !s.allow.contains(&person) {
                    if invite.is_empty() || !s.allow.holds(&invite, now) {
                        return Err(("not-listed", NOT_LISTED_SESSION.into()));
                    }
                    if s.allow.people.len() >= MAX_ALLOWED {
                        return Err(("allow-full", "the session's list is full (500 people); its host has to make room".into()));
                    }
                    out.invites.push((Scope::Session, invite.clone()));
                }
            }
        }
        if out.invites.is_empty() {
            return Ok(out);
        }
        // In on an invite: the list takes a person, so the joiner must be one. A game that knows
        // nothing of identity (no idToken at all) cannot be listed.
        match id_token.as_deref() {
            None => return Err(("not-listed", "an invite needs a game that keeps an identity for this server (EEM 0.7.0 or later)".into())),
            Some(_) if !person.is_empty() => out.person = person,
            Some(_) => out.mint = true,
        }
        Ok(out)
    }

    /// The person for an invite join that asked for a secret, made once the join has passed every
    /// check, so the list names them before they are in (people_seen then finds them by that
    /// secret). Err: the refusal; nothing was made.
    pub fn access_mint(&mut self, sid: &str, name: &str, addr: &str, msg: &mut Value, a: &mut Admitted) -> Result<(), (&'static str, String)> {
        if !a.mint {
            return Ok(());
        }
        match self.new_person(sid, "", name, addr, true, true) {
            Ok((pid, Some(secret))) => {
                msg.set("idToken", secret.as_str());
                a.person = pid;
                a.secret = Some(secret);
                a.mint = false;
                Ok(())
            }
            Ok((_, None)) => Err(("rate-limited", "no identity could be made; try again".into())),
            Err("people-full") => Err(("people-full", PEOPLE_FULL.into())),
            Err(_) => Err(("rate-limited", "too many new people from this address this minute; try again in a minute".into())),
        }
    }

    /// After the join is in: the invites it came with are spent and its person listed.
    pub fn access_admitted(&mut self, sid: &str, cid: &str, name: &str, a: &Admitted) {
        let now = now_ms();
        for (scope, inv) in &a.invites {
            match scope {
                Scope::Server => {
                    self.flush_person_now();
                    self.acct.allow.spend(inv, now);
                    let _ = self.acct.allow.add(&a.person, name, "invite", now);
                    if let Err(e) = self.acct.save_allow() {
                        crate::logging::warn("access.allowlist_write_failed", Obj::new().with("detail", e));
                    }
                    self.log_event("allow-invite-used", &format!("{} joined the server's list", name), sid, cid);
                }
                Scope::Session => {
                    self.flush_person_now();
                    if let Some(s) = self.sess_mut(sid) {
                        s.allow.spend(inv, now);
                        let _ = s.allow.add(&a.person, name, "invite", now);
                    }
                    self.persist_meta(sid);
                    self.log_event("allow-invite-used", &format!("{} joined the session's list", name), sid, cid);
                }
            }
        }
    }

    /// The people record on disk before a list names someone in it: written a second later by the
    /// tick, a crash in between would leave the list naming a person nobody can prove to be.
    fn flush_person_now(&mut self) {
        self.acct.people_dirty = true;
        self.acct.flush_people();
    }

    /// The person behind a member of `sid`, when that member proved one at its join (its secret,
    /// or a record made for it with a secret). "" otherwise: a member with no proven identity is
    /// never listed.
    pub fn proven_person(&self, sid: &str, cid: &str) -> String {
        let Some((st, pid)) = self.acct.status.get(&format!("{}|{}", sid, cid)) else { return String::new() };
        if !matches!(*st, "verified" | "new") {
            return String::new();
        }
        self.acct.people.iter().find(|p| &p.id == pid && !p.secret_hash.is_empty()).map(|p| p.id.clone()).unwrap_or_default()
    }

    pub fn allow_state(&self, sid: &str) -> Obj {
        let s = self.sess(sid).unwrap();
        let mut o = obj("allow.state").with("sessionId", sid).with("locked", s.settings.locked).with("allowList", s.settings.allow_list);
        let pubv = s.allow.public(now_ms());
        o.set("people", pubv.get("people").clone());
        o.set("invites", pubv.get("invites").clone());
        o
    }

    /// `allow.get | allow.add | allow.remove | allow.invite | allow.revoke`: the session's list,
    /// for its host and admins (the game panel and the app).
    pub fn on_allow(&mut self, pid: u64, msg: &Value, kind: &str) {
        let Some((sid, me)) = self.scoped(pid, msg) else { return };
        let s = self.sess(&sid).unwrap();
        if !crate::lobby::is_privileged(s, Some(&me)) {
            return self.send(pid, err_detail("lobby-denied", "host/admin only"));
        }
        let rq = msg.get("reqId").clone();
        let answer = |me_: &mut Core, mut o: Obj| {
            if rq.truthy() {
                o.set("reqId", rq.clone());
            }
            me_.reply(pid, o);
        };
        let by = s.clients.get(&me).map(|c| c.name.clone()).unwrap_or_default();
        let now = now_ms();
        match kind {
            "allow.get" => {}
            "allow.add" => {
                let target = json::js_string_or_empty(msg.get("clientId"));
                if self.sess(&sid).map(|s| !s.clients.contains(&target)).unwrap_or(true) {
                    return self.send(pid, err_detail("unknown-client", "not a member of this session"));
                }
                let person = self.proven_person(&sid, &target);
                if person.is_empty() {
                    return self.send(pid, err_detail("not-verified", "this member has no proven identity on this server (an older game, or one that did not show its secret): send them an invite instead"));
                }
                let name = self.sess(&sid).unwrap().clients.get(&target).map(|c| c.name.clone()).unwrap_or_default();
                if let Err(e) = self.sess_mut(&sid).unwrap().allow.add(&person, &name, &by, now) {
                    return self.send(pid, err_detail(e, if e == "allow-full" { "the list holds 500 people" } else { "not a person id" }));
                }
                self.persist_meta(&sid);
                self.log_event("allow-add", &format!("{} by {}", name, by), &sid, &me);
            }
            "allow.remove" => {
                let person = json::js_string_or_empty(msg.get("personId"));
                if !self.sess_mut(&sid).unwrap().allow.remove(&person) {
                    return self.send(pid, err_detail("unknown-person", "nobody with this id is on the list"));
                }
                self.persist_meta(&sid);
                self.log_event("allow-remove", &format!("{} by {}", person, by), &sid, &me);
            }
            "allow.invite" => {
                if self.throttled(&format!("allow-invite|{}|{}", sid, me), 2000.0) {
                    return self.send(pid, err_detail("rate-limited", "one invite every 2 seconds"));
                }
                let r = self.sess_mut(&sid).unwrap().allow.mint(&by, now);
                let (token, until) = match r {
                    Ok(x) => x,
                    Err(e) => return self.send(pid, err_detail(e, "50 live invites at most; revoke some first")),
                };
                self.persist_meta(&sid);
                self.log_event("allow-invite", &format!("by {}", by), &sid, &me);
                return answer(self, obj("allow.invite").with("sessionId", sid.as_str()).with("invite", token).with("expiresAt", until));
            }
            "allow.revoke" => {
                let n = self.sess_mut(&sid).unwrap().allow.revoke_invites();
                self.persist_meta(&sid);
                self.log_event("allow-revoke", &format!("{} invite(s) by {}", n, by), &sid, &me);
            }
            _ => return,
        }
        let st = self.allow_state(&sid);
        answer(self, st);
    }
}

// ---- the console's routes ------------------------------------------------------------------------

use crate::accounts::{Role, Who};
use crate::http::{Request, Response};

fn answer(status: u16, o: Obj) -> Response {
    Response::json(status, &Value::Obj(o))
}

fn refused(status: u16, code: &str, detail: &str) -> Response {
    // The shape of consoleh.rs's own refusals: { ok: false, error, message }.
    answer(status, Obj::new().with("ok", false).with("error", code).with("message", detail))
}

impl Core {
    fn list_json(&self, scope: Scope, sid: &str) -> Obj {
        let now = now_ms();
        let (locked, listed, l) = match scope {
            Scope::Server => (self.o.server_locked, self.o.server_allow_list, &self.acct.allow),
            Scope::Session => {
                let s = self.sess(sid).unwrap();
                (s.settings.locked, s.settings.allow_list, &s.allow)
            }
        };
        let p = l.public(now);
        let mut o = Obj::new().with("ok", true);
        if scope == Scope::Session {
            o.set("sessionId", sid.into());
        }
        o.with("locked", locked).with("allowList", listed).with("people", p.get("people").clone()).with("invites", p.get("invites").clone())
    }

    /// GET and POST /admin/api/session/allow and /admin/api/server/allow (consoleh.rs ROUTES says
    /// who reaches them; a moderator is held to remove and revoke here, the stricter half).
    /// POST body: `{sessionId?, action: add | remove | invite | revoke, clientId?, personId?}`.
    pub fn allow_route(&mut self, req: &Request, who: &Who) -> Response {
        let server = req.path == "/admin/api/server/allow";
        let scope = if server { Scope::Server } else { Scope::Session };
        let body = req.body_obj();
        let sid = if server { String::new() } else { req.q("sessionId").map(String::from).unwrap_or_else(|| json::js_string_or_empty(body.get("sessionId"))) };
        if !server && self.sess(&sid).is_none() {
            return refused(200, "unknown-session", crate::server::NO_SUCH_SESSION);
        }
        if req.method != "POST" {
            return answer(200, self.list_json(scope, &sid));
        }
        let action = body.get("action").as_str().unwrap_or("").to_string();
        let rank = who.role().map(|r| r.rank()).unwrap_or(0);
        if who.role() == Some(Role::Moderator) && matches!(action.as_str(), "add" | "invite") {
            return refused(403, "not-allowed", "a moderator may take people off a list and withdraw invites, never let anyone in");
        }
        let by = match who {
            Who::Pass { sid: ps, cid, .. } => self.sess(ps).and_then(|s| s.clients.get(cid)).map(|c| c.name.clone()).unwrap_or_else(|| "host pass".into()),
            w => w.label(),
        };
        let now = now_ms();
        let mut minted = None;
        let target = match action.as_str() {
            "add" => {
                let cid = json::js_string_or_empty(body.get("clientId"));
                let (person, name) = if !cid.is_empty() {
                    if server || !self.sess(&sid).unwrap().clients.contains(&cid) {
                        return refused(200, "unknown-client", "not a member of this session");
                    }
                    let p = self.proven_person(&sid, &cid);
                    if p.is_empty() {
                        return refused(200, "not-verified", "this member has no proven identity on this server: send them an invite instead");
                    }
                    (p, self.sess(&sid).unwrap().clients.get(&cid).map(|c| c.name.clone()).unwrap_or_default())
                } else {
                    // By person id: the server's accounts read the people record, a pass does not.
                    let pid = json::js_string_or_empty(body.get("personId"));
                    if rank < Role::Admin.rank() {
                        return refused(403, "not-allowed", "a host pass adds a member of its session (clientId)");
                    }
                    match self.acct.people.iter().find(|p| p.id == pid && valid_person(&p.id)) {
                        Some(p) => (p.id.clone(), p.names.first().cloned().unwrap_or_default()),
                        None => return refused(200, "unknown-person", "no such person on this server"),
                    }
                };
                let l = if server { &mut self.acct.allow } else { &mut self.sess_mut(&sid).unwrap().allow };
                if let Err(e) = l.add(&person, &name, &by, now) {
                    return refused(200, e, "the list holds 500 people");
                }
                person
            }
            "remove" => {
                let pid = json::js_string_or_empty(body.get("personId"));
                let l = if server { &mut self.acct.allow } else { &mut self.sess_mut(&sid).unwrap().allow };
                if !l.remove(&pid) {
                    return refused(200, "unknown-person", "nobody with this id is on the list");
                }
                pid
            }
            "invite" => {
                let l = if server { &mut self.acct.allow } else { &mut self.sess_mut(&sid).unwrap().allow };
                match l.mint(&by, now) {
                    Ok(x) => minted = Some(x),
                    Err(e) => return refused(200, e, "50 live invites at most; revoke them first"),
                }
                String::new()
            }
            "revoke" => {
                let l = if server { &mut self.acct.allow } else { &mut self.sess_mut(&sid).unwrap().allow };
                format!("{} invite(s)", l.revoke_invites())
            }
            _ => return refused(400, "bad-request", "action: add, remove, invite or revoke"),
        };
        if server {
            if let Err(e) = self.acct.save_allow() {
                return refused(500, "write-failed", &e);
            }
        } else {
            self.persist_meta(&sid);
        }
        let what = format!("{}-allow-{}", if server { "server" } else { "session" }, action);
        self.acct.audit_later(who, &what, &if server { target.clone() } else { format!("{} {}", sid, target) });
        let mut o = self.list_json(scope, &sid);
        if let Some((t, until)) = minted {
            o.set("invite", t.into());
            o.set("expiresAt", until.into());
        }
        answer(200, o)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The trash holds its people until the purge, not a moment longer: an entry 8 days old is
    /// purged by the housekeeping and the person it listed is ordinary again; one a day old keeps
    /// holding. A meta in the trash names its own session, and that is what it is read as.
    #[test]
    fn the_trash_holds_its_people_until_it_is_purged() {
        let mut c = crate::transport::tests::test_core("held-trash");
        let now = now_ms();
        let put = |c: &Core, name: &str, sid: &str, person: &str| {
            let d = c.o.data_dir.join("trash").join(name);
            std::fs::create_dir_all(&d).unwrap();
            let m = format!(r#"{{"v":1,"sessionId":"{sid}","allow":{{"people":[{{"personId":"{person}","name":"X","at":1,"by":"t"}}],"invites":[]}}}}"#);
            std::fs::write(d.join("session.json"), m).unwrap();
        };
        put(&c, &format!("prj_old-{}", (now - 8.0 * 86_400_000.0) as u64), "sess_old", "per_00000000000000b1");
        put(&c, &format!("prj_new-{}", (now - 86_400_000.0) as u64), "sess_new", "per_00000000000000b2");
        c.held_build();
        assert!(c.held.listed("per_00000000000000b1") && c.held.listed("per_00000000000000b2"), "the trash holds its people");
        assert!(c.held.lists_of("per_00000000000000b2").is_empty(), "forget edits no list in the trash");
        c.project_housekeeping(now);
        assert!(!c.held.listed("per_00000000000000b1"), "purged: ordinary again");
        assert!(c.held.listed("per_00000000000000b2"), "still in the trash: still held");
        let _ = std::fs::remove_dir_all(&c.o.data_dir);
    }

    /// A ban ends by itself: the day is over (until <= now) and the seat, the person and the list
    /// work again with nobody lifting anything. The day itself (BAN_MS) is not shortened for a
    /// test, so the end is set back here instead.
    #[test]
    fn a_ban_ends_by_itself_when_its_day_is_over() {
        let mut c = crate::transport::tests::test_core("ban-expiry");
        let now = now_ms();
        let s = c.sessions.get_or_create("sess_ban");
        let mut r = crate::session::ClientRecord::fresh();
        r.token_hash = crate::limits::hash_token("tok_ann");
        r.person = "per_00000000000000a1".into();
        s.clients.set("cli_ann", r);
        s.settings.allow_list = true;
        let _ = s.allow.add("per_00000000000000a1", "Ann", "test", now);
        let ban = |until: f64| crate::session::Ban { client_id: "cli_ann".into(), name: "Ann".into(), addr: String::new(), person: "per_00000000000000a1".into(), at: now - 1000.0, until, by: "t".into(), ..Default::default() };
        c.sessions.get_or_create("sess_ban").add_ban(ban(now + 60_000.0));
        assert!(!c.seated("sess_ban", "cli_ann", Some("tok_ann")), "a live ban ends the seat");
        let s = c.sessions.get_or_create("sess_ban");
        assert!(s.ban_for("cli_ann", "", now).is_some() && s.ban_for_person("per_00000000000000a1", now).is_some());
        s.bans.clear();
        s.add_ban(ban(now - 1.0));
        assert!(s.ban_for("cli_ann", "", now).is_none() && s.ban_for_person("per_00000000000000a1", now).is_none(), "an ended ban keeps nobody out");
        assert!(c.seated("sess_ban", "cli_ann", Some("tok_ann")), "the seat is good again");
    }

    #[test]
    fn an_invite_is_spent_once_and_a_list_keys_on_person_ids_only() {
        let mut l = AllowList::default();
        let now = 1_000_000.0;
        assert_eq!(l.add("cli_abc", "Ann", "host", now), Err("bad-person"), "a client id is never listed");
        assert_eq!(l.add("per_0123456789abcdef", "Ann", "host", now), Ok(true));
        assert_eq!(l.add("per_0123456789abcdef", "Other name", "host", now), Ok(false));
        assert!(l.contains("per_0123456789abcdef") && !l.contains("Ann"));
        let (tok, until) = l.mint("host", now).unwrap();
        assert!(tok.starts_with(INVITE_PREFIX) && until == now + INVITE_MS);
        assert!(l.holds(&tok, now) && !l.holds(&tok, until + 1.0) && !l.holds("eeml_nope", now));
        // Stored and read back: the hash only, and it still works.
        let stored = json::stringify(&l.to_value());
        assert!(!stored.contains(&tok[5..]), "no token on disk");
        let mut back = AllowList::from_value(&json::parse(&stored).unwrap(), now);
        assert!(back.contains("per_0123456789abcdef") && back.holds(&tok, now));
        assert!(back.spend(&tok, now) && !back.spend(&tok, now), "one use");
        for _ in 0..MAX_INVITES {
            back.mint("x", now).unwrap();
        }
        assert_eq!(back.mint("x", now), Err("allow-full"));
        assert_eq!(back.mint("x", now + INVITE_MS + 1.0).map(|_| ()), Ok(()), "expired ones make room");
    }
}
