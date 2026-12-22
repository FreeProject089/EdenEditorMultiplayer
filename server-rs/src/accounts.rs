//! Who may use the console beyond the admin key, and the server settings the console changes live.
//!
//! Four kinds of console credential, all sent in the `x-eem-admin` header (never in a URL):
//! - the admin key: the owner, everything (as before 0.7.0);
//! - an account token (`eema_...`): a named person with a server role:
//!   - `admin`: everything but the owner's actions (accounts, a new admin key, settings reset);
//!   - `moderator`: the session list (without join codes), the server's state and settings to read,
//!     each session's history, files list, activity and presence; members (kick anyone
//!     but the host and session admins, let back in only somebody they removed themselves, roles up
//!     to editor);
//!     a session's title, visibility, password and required mods; notes on known people. Not:
//!     allowInit, compatCode, strictLocks or the other settings, export, a mission file's text,
//!     import, snapshots, restore, merge, close, trash, server settings, accounts, forgetting a
//!     person (consoleh.rs ROUTES and moderate_limits);
//! - a host pass (`eemp_...`): the host or a session admin, for that one session, asked for over the
//!   socket (`console.pass`). It reads that session's members, title, visibility, password,
//!   required mods and versions list, and changes what its holder could change from the game. It
//!   ends when its holder's role changes (a handoff too), when they are kicked or leave, when the
//!   session closes or unloads, on a restart, or after PASS_MS, and never comes back;
//! - a join code (`x-eem-code`): read-only views of one session, unchanged (admin.rs member_ok).
//!
//! No password anywhere. Every secret is 32 bytes from the operating system's random source
//! (sys::random_bytes), shown once, and kept on disk only as its SHA-256. A fast hash is right for a
//! 256-bit random token (nobody can try 2^256 of them); it would be wrong for a password a person
//! chose, which is why there is none. Lookups compare hashes in constant time (limits::safe_equal).
//!
//! The "known people" record remembers who is who across sessions and reconnects. The secret is the
//! person: a record has an id of its own (`per_...`), and the client ids it came with are only
//! attributes (CLIENT_IDS_KEPT). A client that asks (`idToken: ""` in session.join) and is not
//! already someone gets a brand-new person and that person's secret, once (identity.state). A join
//! that presents a good secret is that person, `verified`, whatever its client id. A client id or a
//! name proves nothing: a join that only borrows a protected person's client id is `unverified` and
//! adds nothing to the record; no secret is ever bound to a record that already exists. Old clients
//! (no `idToken`) are `new` then `known` by client id at best, never `verified`, never merged into a
//! protected person.

use crate::json::{self, Obj, Value};
use crate::limits::{now_ms, safe_equal};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

pub const ACCOUNT_PREFIX: &str = "eema_";
pub const PASS_PREFIX: &str = "eemp_";
pub const INVITE_PREFIX: &str = "eemi_";
pub const ID_PREFIX: &str = "eemid_";
/// A host pass lives 12 hours; asking again gives a fresh one (and ends the old one).
pub const PASS_MS: f64 = 12.0 * 3_600_000.0;
/// An invite is redeemed within 48 hours or not at all.
pub const INVITE_MS: f64 = 48.0 * 3_600_000.0;
pub const MAX_ACCOUNTS: usize = 200;
pub const MAX_AUDIT: usize = 500;
pub const MAX_PEOPLE: usize = 2000;
/// The people file as a whole, listed people included (they do not count against MAX_PEOPLE):
/// the last bound, past every list's 500, the 2 s between invites and the new people an address
/// may make each minute. Past it nobody new gets a record, invited or not (`people-full`).
pub const MAX_PEOPLE_TOTAL: usize = 20_000;
pub const MAX_PASSES: usize = 500;
/// Live passes asked for from one address: a player hosts a few sessions, not dozens.
pub const PASSES_PER_ADDR: usize = 10;
/// Names kept per person, sessions kept per person, note length.
pub const NAMES_KEPT: usize = 5;
pub const SESSIONS_KEPT: usize = 10;
pub const NOTE_MAX: usize = 200;

/// A fresh secret with its prefix: 32 random bytes as hex.
pub fn mint(prefix: &str) -> String {
    format!("{}{}", prefix, crate::sys::random_hex(32))
}

/// What is stored instead of a secret.
pub fn hash_of(secret: &str) -> String {
    crate::crypto::sha256_hex(format!("eem-console::{}", secret).as_bytes())
}

fn matches(secret: &str, hash: &str) -> bool {
    !hash.is_empty() && safe_equal(&hash_of(secret), hash)
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Role {
    Owner,
    Admin,
    Moderator,
}

impl Role {
    pub fn rank(self) -> u8 {
        match self {
            Role::Owner => 3,
            Role::Admin => 2,
            Role::Moderator => 1,
        }
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Role::Owner => "owner",
            Role::Admin => "admin",
            Role::Moderator => "moderator",
        }
    }
    /// The roles an account may hold: never owner (that is the admin key).
    pub fn account_role(s: &str) -> Option<Role> {
        match s {
            "admin" => Some(Role::Admin),
            "moderator" => Some(Role::Moderator),
            _ => None,
        }
    }
}

/// Who a console request is.
#[derive(Clone, Debug, PartialEq)]
pub enum Who {
    Owner,
    Account { id: String, name: String, role: Role },
    Pass { sid: String, cid: String, name: String, expires: f64 },
    None,
}

impl Who {
    pub fn role(&self) -> Option<Role> {
        match self {
            Who::Owner => Some(Role::Owner),
            Who::Account { role, .. } => Some(*role),
            _ => None,
        }
    }
    /// For the audit list and the log: never a secret.
    pub fn label(&self) -> String {
        match self {
            Who::Owner => "owner (admin key)".into(),
            Who::Account { name, role, .. } => format!("{} ({})", name, role.as_str()),
            Who::Pass { sid, name, .. } => format!("{} (host pass, {})", name, sid),
            Who::None => "nobody".into(),
        }
    }
    /// The account's id, "" for anyone else: what a ban remembers of who made it.
    pub fn account_id(&self) -> &str {
        match self {
            Who::Account { id, .. } => id,
            _ => "",
        }
    }
    pub fn json(&self) -> Value {
        let o = match self {
            Who::Owner => Obj::new().with("kind", "owner").with("role", "owner").with("name", "owner"),
            Who::Account { id, name, role } => Obj::new().with("kind", "account").with("role", role.as_str()).with("name", name.as_str()).with("id", id.as_str()),
            Who::Pass { sid, cid, name, expires } => Obj::new().with("kind", "pass").with("role", "host").with("name", name.as_str()).with("sessionId", sid.as_str()).with("clientId", cid.as_str()).with("expiresAt", *expires),
            Who::None => Obj::new().with("kind", "none"),
        };
        Value::Obj(o)
    }
}

#[derive(Clone, Debug)]
pub struct Account {
    pub id: String,
    pub name: String,
    pub role: Role,
    pub token_hash: String,
    pub invite_hash: String,
    pub invite_expires: f64,
    pub created_at: f64,
    pub created_by: String,
    pub disabled: bool,
    pub last_used: f64,
}

impl Account {
    fn to_disk(&self) -> Value {
        Value::Obj(
            Obj::new()
                .with("id", self.id.as_str())
                .with("name", self.name.as_str())
                .with("role", self.role.as_str())
                .with("tokenHash", self.token_hash.as_str())
                .with("inviteHash", self.invite_hash.as_str())
                .with("inviteExpires", self.invite_expires)
                .with("createdAt", self.created_at)
                .with("createdBy", self.created_by.as_str())
                .with("disabled", self.disabled)
                .with("lastUsed", self.last_used),
        )
    }
    fn from_disk(v: &Value) -> Option<Account> {
        let s = |k: &str| v.str_of(k).unwrap_or("").to_string();
        let n = |k: &str| v.get(k).as_f64().unwrap_or(0.0);
        let id = s("id");
        if id.is_empty() {
            return None;
        }
        Some(Account {
            id,
            name: s("name"),
            role: Role::account_role(v.str_of("role").unwrap_or(""))?,
            token_hash: s("tokenHash"),
            invite_hash: s("inviteHash"),
            invite_expires: n("inviteExpires"),
            created_at: n("createdAt"),
            created_by: s("createdBy"),
            disabled: v.get("disabled").as_bool() == Some(true),
            last_used: n("lastUsed"),
        })
    }
    /// What the console lists: no hash.
    pub fn public(&self, now: f64) -> Value {
        Value::Obj(
            Obj::new()
                .with("id", self.id.as_str())
                .with("name", self.name.as_str())
                .with("role", self.role.as_str())
                .with("createdAt", self.created_at)
                .with("createdBy", self.created_by.as_str())
                .with("disabled", self.disabled)
                .with("lastUsedAt", if self.last_used > 0.0 { Value::Num(self.last_used) } else { Value::Null })
                .with("active", !self.token_hash.is_empty())
                .with("invitePending", !self.invite_hash.is_empty() && self.invite_expires > now)
                .with("inviteExpiresAt", if self.invite_hash.is_empty() { Value::Null } else { Value::Num(self.invite_expires) }),
        )
    }
}

/// A host pass, in memory only. What its holder was when they asked is kept with it: a pass works
/// only while all of it still holds (consoleh.rs pass_holds), so ids that clients choose cannot
/// bring it back in another session or slot of the same name.
#[derive(Clone, Debug)]
pub struct Pass {
    pub hash: String,
    pub sid: String,
    pub cid: String,
    pub name: String,
    pub expires: f64,
    /// The holder's role when they asked ("host" or "admin").
    pub role: String,
    /// The holder's slot: its resume token's hash. Someone else taking the id gets another.
    pub slot: String,
    /// The session's createdAt: a session closed and made again under the same id is not this one.
    pub born: f64,
    /// The address that asked (the per-address cap).
    pub addr: String,
}

/// One person as this server knows them. Since 0.7.0 the identity is the secret, not a client id:
/// the game makes a new client id for every run, so a person is found by the secret they present
/// (`idToken`), and the client ids seen are only attributes. A record made for an older client (no
/// secret) is found by its client id, and nothing is ever merged from it into a protected one.
#[derive(Clone, Debug, Default)]
pub struct Person {
    /// `per_` + 16 hex for a record made since 0.7.0; an older record keeps its client id here.
    pub id: String,
    /// The client ids this person joined with, newest first (CLIENT_IDS_KEPT).
    pub client_ids: Vec<String>,
    pub names: Vec<String>,
    pub first_seen: f64,
    pub last_seen: f64,
    /// Sessions this person was in: only the server's accounts ever see these.
    pub sessions: Vec<String>,
    pub visits: u64,
    /// The server's note (an account wrote it): never sent to a pass or to the game.
    pub note: String,
    /// Hosts' notes, each seen only by the host who wrote it, in that session:
    /// ("sid|createdAt|holder client id", note), newest first, at most HOST_NOTES_KEPT.
    pub host_notes: Vec<(String, String)>,
    pub secret_hash: String,
    /// The last join that presented the secret (0: never). Shown as "verified"; it keeps nothing
    /// by itself (see `returned_at`).
    pub verified_at: f64,
    /// The last join that presented the secret on a later day than the record was made (0:
    /// never). Saved as `returnedAt`. Only such a return keeps a record (pinned), for 90 days.
    pub returned_at: f64,
}

/// The day (UTC) a time in ms falls on: a return counts only on a later one than the first visit.
pub fn day_of(ms: f64) -> i64 {
    (ms / 86_400_000.0).floor() as i64
}

pub const CLIENT_IDS_KEPT: usize = 10;
/// A record holding a secret is not made room with for this long after it was last seen (90
/// days): its player has the secret and would come back as a stranger.
pub const SECRET_GRACE_MS: f64 = 90.0 * 86_400_000.0;
pub const HOST_NOTES_KEPT: usize = 5;
/// New person records one address may cause per minute (a flood of made-up ids makes none).
pub const NEW_PEOPLE_PER_MIN: u32 = 20;

fn str_list(v: &[String]) -> Value {
    Value::Arr(v.iter().map(|n| Value::from(n.as_str())).collect())
}

impl Person {
    fn to_disk(&self) -> Value {
        Value::Obj(
            Obj::new()
                .with("id", self.id.as_str())
                .with("clientIds", str_list(&self.client_ids))
                .with("names", str_list(&self.names))
                .with("firstSeen", self.first_seen)
                .with("lastSeen", self.last_seen)
                .with("sessions", str_list(&self.sessions))
                .with("visits", self.visits as f64)
                .with("note", self.note.as_str())
                .with("hostNotes", Value::Arr(self.host_notes.iter().map(|(k, n)| Value::Arr(vec![Value::from(k.as_str()), Value::from(n.as_str())])).collect()))
                .with("secretHash", self.secret_hash.as_str())
                .with("verifiedAt", self.verified_at)
                .with("returnedAt", self.returned_at),
        )
    }
    fn from_disk(v: &Value) -> Option<Person> {
        let id = v.str_of("id").unwrap_or("").to_string();
        if id.is_empty() {
            return None;
        }
        let list = |k: &str| -> Vec<String> { v.get(k).as_arr().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default() };
        let mut client_ids = list("clientIds");
        // A record from before person ids: its id was the client id.
        if client_ids.is_empty() && !id.starts_with("per_") {
            client_ids.push(id.clone());
        }
        let host_notes = v
            .get("hostNotes")
            .as_arr()
            .map(|a| a.iter().filter_map(|x| Some((x.as_arr()?.first()?.as_str()?.to_string(), x.as_arr()?.get(1)?.as_str()?.to_string()))).take(HOST_NOTES_KEPT).collect())
            .unwrap_or_default();
        Some(Person {
            id,
            client_ids,
            names: list("names"),
            first_seen: v.get("firstSeen").as_f64().unwrap_or(0.0),
            last_seen: v.get("lastSeen").as_f64().unwrap_or(0.0),
            sessions: list("sessions"),
            visits: v.get("visits").as_f64().unwrap_or(0.0) as u64,
            note: v.str_of("note").unwrap_or("").to_string(),
            host_notes,
            secret_hash: v.str_of("secretHash").unwrap_or("").to_string(),
            verified_at: v.get("verifiedAt").as_f64().unwrap_or(0.0),
            // Absent before the bounded keep rule: a proof on a later day than the first visit
            // was a return.
            returned_at: v.get("returnedAt").as_f64().unwrap_or_else(|| {
                let (f, at) = (v.get("firstSeen").as_f64().unwrap_or(0.0), v.get("verifiedAt").as_f64().unwrap_or(0.0));
                if at > 0.0 && day_of(at) > day_of(f) {
                    at
                } else {
                    0.0
                }
            }),
        })
    }
    /// Kept when the record is full and room is made: noted by the server or by a host, or a
    /// secret that came back on a later day than its first visit, for 90 days after that return.
    /// Not a secret shown once, nor one shown again the same day: 2000 joins asking for a secret
    /// and coming back once each, from rotating addresses, filled the record for good when any
    /// proof kept a record forever. (People on a list are kept too, and an invite join may still
    /// take a kept record's place: new_person.)
    pub fn pinned(&self, now: f64) -> bool {
        !self.note.is_empty() || !self.host_notes.is_empty() || (self.returned_at > 0.0 && now - self.returned_at < SECRET_GRACE_MS)
    }
    /// What the server's accounts see: no secret, a flag that one is bound; no host's note.
    pub fn public(&self) -> Value {
        Value::Obj(
            Obj::new()
                .with("id", self.id.as_str())
                .with("clientIds", str_list(&self.client_ids))
                .with("names", str_list(&self.names))
                .with("firstSeen", self.first_seen)
                .with("lastSeen", self.last_seen)
                .with("sessions", str_list(&self.sessions))
                .with("visits", self.visits as f64)
                .with("note", self.note.as_str())
                .with("protected", !self.secret_hash.is_empty())
                .with("verifiedAt", if self.verified_at > 0.0 { Value::Num(self.verified_at) } else { Value::Null }),
        )
    }
    /// What a host's pass sees of a member of its session: nothing about other sessions or client
    /// ids, not the server's note; its own note, if it wrote one there.
    pub fn for_pass(&self, note_key: &str) -> Value {
        let note = self.host_notes.iter().find(|(k, _)| k == note_key).map(|(_, n)| n.as_str()).unwrap_or("");
        Value::Obj(
            Obj::new()
                .with("id", self.id.as_str())
                .with("names", str_list(&self.names))
                .with("firstSeen", self.first_seen)
                .with("lastSeen", self.last_seen)
                .with("visits", self.visits as f64)
                .with("note", note)
                .with("protected", !self.secret_hash.is_empty()),
        )
    }
    /// A join that is this person: name, client id and session first in their lists.
    pub fn seen(&mut self, sid: &str, cid: &str, name: &str, now: f64) {
        let front = |l: &mut Vec<String>, v: &str, keep: usize| {
            l.retain(|x| x != v);
            l.insert(0, v.to_string());
            l.truncate(keep);
        };
        front(&mut self.names, name, NAMES_KEPT);
        front(&mut self.client_ids, cid, CLIENT_IDS_KEPT);
        front(&mut self.sessions, sid, SESSIONS_KEPT);
        self.last_seen = now;
        self.visits += 1;
    }
}

/// The launch values of the settings the console may change live, kept to reset to.
#[derive(Clone, Debug)]
pub struct Launch {
    pub require_password: bool,
    pub max_sessions: usize,
    pub max_players_cap: i64,
    pub max_data_bytes: u64,
}

/// The settings the console changes live, by their wire name.
pub const LIVE_SETTINGS: [&str; 6] = ["requirePassword", "maxSessions", "maxPlayers", "maxDataMb", "locked", "allowList"];

/// Bytes an audit line takes on disk and in the list, at most. Each part is cut to fit.
pub const AUDIT_LINE_MAX: usize = 256;
/// An audit file is put aside (as `.1`, replacing the one before) past this size.
pub const AUDIT_FILE_MAX: u64 = 256 * 1024;

/// `s` cut to at most `max` bytes, on a character boundary.
pub fn clip(s: &str, max: usize) -> String {
    if s.len() <= max {
        return s.to_string();
    }
    let mut i = max;
    while i > 0 && !s.is_char_boundary(i) {
        i -= 1;
    }
    s[..i].to_string()
}

/// One audit line, never over AUDIT_LINE_MAX bytes as JSON (escapes included).
fn audit_line(who: &str, action: &str, target: &str) -> Value {
    let (mut w, mut t) = (80usize, 96usize);
    loop {
        let v = Value::Obj(Obj::new().with("t", now_ms()).with("who", clip(who, w)).with("action", clip(action, 40)).with("target", clip(target, t)));
        if json::stringify(&v).len() <= AUDIT_LINE_MAX || (w == 0 && t == 0) {
            return v;
        }
        // Escapes made it longer than its bytes: shorter parts until it fits.
        t /= 2;
        if t == 0 {
            w /= 2;
        }
    }
}

pub struct State {
    pub dir: PathBuf,
    pub accounts: Vec<Account>,
    /// What the owner and the accounts did. Kept apart from the passes' lines, so a busy host
    /// never pushes an account change or a new admin key out of the list.
    pub audit: Vec<Value>,
    /// What host passes did (every one of them is any player's to get).
    pub audit_pass: Vec<Value>,
    /// Lines not on disk yet: (pass line?, JSON text), appended by flush().
    audit_pending: Vec<(bool, String)>,
    pub passes: Vec<Pass>,
    pub people: Vec<Person>,
    pub people_dirty: bool,
    /// New person records caused per address in the current minute: (window start, count).
    pub new_people: HashMap<String, (f64, u32)>,
    /// Changes made through each pass in the current 10 s window: (window start, count).
    pub pass_posts: HashMap<String, (f64, u32)>,
    /// "sid|cid" -> (new / known / verified / unverified, the person's id or ""), as the join found it.
    pub status: HashMap<String, (&'static str, String)>,
    pub launch: Launch,
    /// The console's changes to the launch values (server-settings.json).
    pub overrides: Obj,
    /// The files the admin key was read from, rewritten when the console makes a new key.
    pub token_files: Vec<PathBuf>,
    /// The server's allow-list (access.rs), in allowlist.json.
    pub allow: crate::access::AllowList,
}

/// The last MAX_AUDIT lines of an audit file and the one put aside before it.
fn read_audit(dir: &Path, name: &str) -> Vec<Value> {
    let mut lines: Vec<Value> = Vec::new();
    for f in [dir.join(format!("{}.1", name)), dir.join(name)] {
        if let Ok(t) = std::fs::read_to_string(&f) {
            lines.extend(t.lines().filter_map(|l| json::parse(l).ok()).filter(|v| v.is_obj()));
        }
    }
    let n = lines.len();
    lines.drain(..n.saturating_sub(MAX_AUDIT));
    lines
}

impl State {
    pub fn load(data_dir: &Path, launch: Launch, token_files: Vec<PathBuf>) -> State {
        let dir = data_dir.join("console");
        let acc = crate::store::load_object(&dir.join("accounts.json"), "accounts");
        let accounts = acc.as_ref().and_then(|v| v.get("accounts").as_arr().cloned()).unwrap_or_default().iter().filter_map(Account::from_disk).take(MAX_ACCOUNTS).collect();
        let people = crate::store::load_object(&dir.join("people.json"), "people")
            .and_then(|v| v.get("people").as_arr().cloned())
            .unwrap_or_default()
            .iter()
            .filter_map(Person::from_disk)
            // The whole file: listed people past the 2000 ordinary ones were cut here at every
            // restart, and their lists then named nobody.
            .take(MAX_PEOPLE_TOTAL)
            .collect();
        let overrides = crate::store::load_object(&dir.join("server-settings.json"), "server-settings").and_then(|v| v.as_obj().cloned()).unwrap_or_default();
        let allow = crate::store::load_object(&dir.join("allowlist.json"), "allowlist").map(|v| crate::access::AllowList::from_value(&v, now_ms())).unwrap_or_default();
        let mut st = State {
            audit: read_audit(&dir, "audit.log"),
            audit_pass: read_audit(&dir, "audit-pass.log"),
            dir,
            accounts,
            audit_pending: Vec::new(),
            passes: Vec::new(),
            people,
            people_dirty: false,
            new_people: HashMap::new(),
            pass_posts: HashMap::new(),
            status: HashMap::new(),
            launch,
            overrides,
            token_files,
            allow,
        };
        // An accounts.json from before the audit had its own file: its lines move there once,
        // each cut to size, and the accounts file is written again without them.
        if let Some(old) = acc.as_ref().and_then(|v| v.get("audit").as_arr().cloned()).filter(|a| !a.is_empty()) {
            if st.audit.is_empty() {
                for l in old.iter().rev().take(MAX_AUDIT).rev() {
                    let w = l.str_of("who").unwrap_or("").to_string();
                    let line = audit_line(&w, l.str_of("action").unwrap_or(""), l.str_of("target").unwrap_or(""));
                    let mut line = line;
                    if let (Some(o), Some(t)) = (line.as_obj_mut(), l.get("t").as_f64()) {
                        o.set("t", t.into());
                        o.set("who", clip(l.str_of("who").unwrap_or(""), 80).into());
                    }
                    st.audit_pending.push((false, json::stringify(&line)));
                    st.audit.push(line);
                }
                st.flush_audit(true);
            }
            st.save_accounts();
        }
        st
    }

    fn write(&self, name: &str, v: &Value) -> std::io::Result<()> {
        std::fs::create_dir_all(&self.dir)?;
        crate::store::set_mode(&self.dir, 0o700);
        let f = self.dir.join(name);
        crate::store::write_private(&f, json::stringify(v).as_bytes())?;
        Ok(())
    }

    /// The accounts, nothing else (the audit has its own files).
    pub fn save_accounts(&self) {
        let v = Value::Obj(Obj::new().with("v", 1).with("accounts", Value::Arr(self.accounts.iter().map(|a| a.to_disk()).collect())));
        if let Err(e) = self.write("accounts.json", &v) {
            crate::logging::warn("console.accounts_write_failed", Obj::new().with("detail", e.to_string()));
        }
    }

    /// The server's allow-list, written at once (a change is rare, and must survive a crash).
    pub fn save_allow(&self) -> Result<(), String> {
        self.write("allowlist.json", &self.allow.to_value()).map_err(|e| e.to_string())
    }

    /// Called from the tick: the people record is written at most once a second, not on every join.
    pub fn flush_people(&mut self) {
        if !self.people_dirty {
            return;
        }
        self.people_dirty = false;
        let v = Value::Obj(Obj::new().with("v", 1).with("people", Value::Arr(self.people.iter().map(|p| p.to_disk()).collect())));
        if let Err(e) = self.write("people.json", &v) {
            crate::logging::warn("console.people_write_failed", Obj::new().with("detail", e.to_string()));
        }
    }

    /// The waiting audit lines, appended to their files (a few hundred bytes each, never a rewrite
    /// of anything). A file past AUDIT_FILE_MAX is put aside first. `sync`: on disk before return.
    fn flush_audit(&mut self, sync: bool) {
        if self.audit_pending.is_empty() {
            return;
        }
        let pending = std::mem::take(&mut self.audit_pending);
        let _ = std::fs::create_dir_all(&self.dir);
        crate::store::set_mode(&self.dir, 0o700);
        for pass in [false, true] {
            let text: String = pending.iter().filter(|(p, _)| *p == pass).map(|(_, l)| format!("{}\n", l)).collect();
            if text.is_empty() {
                continue;
            }
            let f = self.dir.join(if pass { "audit-pass.log" } else { "audit.log" });
            if std::fs::metadata(&f).map(|m| m.len() > AUDIT_FILE_MAX).unwrap_or(false) {
                let _ = std::fs::rename(&f, self.dir.join(format!("{}.1", f.file_name().unwrap().to_string_lossy())));
            }
            if let Err(e) = crate::store::append_private(&f, text.as_bytes(), sync) {
                crate::logging::warn("console.audit_write_failed", Obj::new().with("detail", e.to_string()));
            }
        }
    }

    fn push_audit(&mut self, who: &Who, action: &str, target: &str) {
        self.push_line(matches!(who, Who::Pass { .. }), audit_line(&who.label(), action, target));
    }

    /// A kick or an unban made from the game: who removed whom has to outlive the event log (300
    /// lines, in memory). Among the hosts' lines, like what they do through a pass: any player can
    /// host, so it never pushes an account change out of the owner's list.
    pub fn audit_in_game(&mut self, name: &str, role: &str, action: &str, target: &str) {
        self.push_line(true, audit_line(&format!("{} ({}, in the game)", clip(name, 48), if role == "admin" { "session admin" } else { role }), action, target));
    }

    fn push_line(&mut self, pass: bool, line: Value) {
        self.audit_pending.push((pass, json::stringify(&line)));
        let ring = if pass { &mut self.audit_pass } else { &mut self.audit };
        ring.push(line);
        let n = ring.len();
        if n > MAX_AUDIT {
            ring.drain(..n - MAX_AUDIT);
        }
    }

    /// An audit line kept with the next flush (a second at most): for the lines a busy console can
    /// write often (every kick, every note).
    pub fn audit_later(&mut self, who: &Who, action: &str, target: &str) {
        self.push_audit(who, action, target);
    }

    /// The newest `n` lines of each ring, newest first: (owner and accounts, passes).
    pub fn audit_rings(&self, n: usize) -> (Vec<Value>, Vec<Value>) {
        let newest = |r: &mut dyn Iterator<Item = &Value>| -> Vec<Value> {
            let mut v: Vec<Value> = r.cloned().collect();
            v.sort_by(|a, b| b.get("t").as_f64().unwrap_or(0.0).total_cmp(&a.get("t").as_f64().unwrap_or(0.0)));
            v.truncate(n);
            v
        };
        (newest(&mut self.audit.iter()), newest(&mut self.audit_pass.iter()))
    }

    /// What is only in memory, to disk: people and late audit lines. From the tick and at shutdown.
    pub fn flush(&mut self) {
        self.flush_people();
        self.flush_audit(false);
    }

    /// An account change: the accounts written at once, with its audit line synced (account
    /// changes are rare and must survive a crash a moment later).
    pub fn audit(&mut self, who: &Who, action: &str, target: &str) {
        self.push_audit(who, action, target);
        self.flush_audit(true);
        self.save_accounts();
    }

    pub fn account_by_token(&mut self, token: &str) -> Option<&mut Account> {
        if !token.starts_with(ACCOUNT_PREFIX) {
            return None;
        }
        self.accounts.iter_mut().find(|a| !a.disabled && matches(token, &a.token_hash))
    }

    pub fn person(&self, id: &str) -> Option<&Person> {
        self.people.iter().find(|p| p.id == id)
    }
}

/// The new key written over every file that held the old one. A file holding anything else is
/// left alone: a rotation never clobbers a file it does not own. Returns the files rewritten.
pub fn rewrite_token_files(files: &[PathBuf], old: &str, new: &str) -> Vec<String> {
    let mut done = Vec::new();
    for f in files {
        if done.contains(&f.display().to_string()) {
            continue;
        }
        let Ok(t) = std::fs::read_to_string(f) else { continue };
        if !safe_equal(t.trim(), old) {
            continue;
        }
        if crate::store::write_private(f, format!("{}\n", new).as_bytes()).is_ok() {
            done.push(f.display().to_string());
        }
    }
    done
}

/// The token file a hosting.json in `dir` names (the game's and the app's record of their server).
pub fn hosting_token_file(dir: &Path) -> Option<PathBuf> {
    let text = std::fs::read_to_string(dir.join("hosting.json")).ok()?;
    let v = json::parse(&text).ok()?;
    let f = v.get("server").str_of("tokenFile")?.to_string();
    (!f.is_empty()).then(|| PathBuf::from(f))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn secrets_are_long_random_and_stored_as_hashes() {
        let a = mint(ACCOUNT_PREFIX);
        let b = mint(ACCOUNT_PREFIX);
        assert!(a.starts_with(ACCOUNT_PREFIX) && a.len() == ACCOUNT_PREFIX.len() + 64 && a != b);
        let h = hash_of(&a);
        assert_eq!(h.len(), 64);
        assert!(!h.contains(&a[5..]) && matches(&a, &h) && !matches(&b, &h) && !matches(&a, ""));
    }

    #[test]
    fn a_rotation_rewrites_only_files_that_held_the_old_key() {
        let d = std::env::temp_dir().join(format!("eem-acct-{}", crate::sys::random_hex(4)));
        std::fs::create_dir_all(&d).unwrap();
        let mine = d.join("admin.token");
        let other = d.join("other.token");
        std::fs::write(&mine, "old-key-0123456789\n").unwrap();
        std::fs::write(&other, "someone-else-0123456789").unwrap();
        let done = rewrite_token_files(&[mine.clone(), other.clone(), d.join("missing")], "old-key-0123456789", "new-key-9876543210");
        assert_eq!(done, vec![mine.display().to_string()]);
        assert_eq!(std::fs::read_to_string(&mine).unwrap().trim(), "new-key-9876543210");
        assert_eq!(std::fs::read_to_string(&other).unwrap(), "someone-else-0123456789");
        let _ = std::fs::remove_dir_all(&d);
    }
}
