//! One session in memory (members, ops, locks, branches, settings) and the session.json meta it
//! is saved as; the port of server/src/session.ts. The meta format is shared with the Node server
//! and with 0.6 data dirs: `meta` and `apply_meta` must round-trip, and a field only goes in when
//! it has a value, so older files keep their bytes.
use crate::crypto::{ct_eq, hex, scrypt, unhex_lenient};
use crate::json::{js_slice_to, Obj, Value};
use crate::limits::now_ms;
use crate::omap::OMap;
use crate::protocol::{self, CODE_ALPHABET, PERM_KEYS};
use crate::sys::{random_bytes, random_hex};
use std::collections::{HashMap, HashSet};

pub const MAIN: &str = "main";

/// Six letters from CODE_ALPHABET (no 0/O/1/I/L). 256 is not a multiple of its 31 letters, so the
/// first 8 come up 9 times in 256 instead of 8. Node does the same, and the code limiter (30 misses
/// a minute per caller) matters far more than that skew.
pub fn make_code() -> String {
    let mut b = [0u8; 6];
    random_bytes(&mut b);
    let a = CODE_ALPHABET.as_bytes();
    b.iter().map(|x| a[*x as usize % a.len()] as char).collect()
}

/// scrypt N=4096, r=8, p=1, 32 bytes, hex: exactly Node's parameters, or a password set on one
/// server stops matching on the other. Salted per session so that guessing offline against a
/// leaked session.json costs real memory and time.
pub fn hash_password(password: &str, salt: &str) -> String {
    hex(&scrypt(password.as_bytes(), salt.as_bytes(), 4096, 8, 1, 32))
}

pub fn verify_password(attempt: &str, salt: &str, hash: &str) -> bool {
    let got = unhex_lenient(&hash_password(attempt, salt));
    let want = unhex_lenient(hash);
    got.len() == want.len() && ct_eq(&got, &want)
}

#[derive(Clone, Debug)]
pub struct Settings {
    pub password: Option<(String, String)>,
    pub max_players: i64,
    pub permissions: Obj,
    pub required_mods: Vec<Value>,
    pub enforce_mods: bool,
    pub visibility: String,
    pub title: String,
    pub topic: String,
    pub map: String,
    pub world: String,
    pub strict_locks: bool,
    pub allow_init: bool,
    pub compat_code: String,
    /// No new member (access.rs). Host and session admins only.
    pub locked: bool,
    /// New members must be on the session's allow-list (access.rs), by proven identity.
    pub allow_list: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            password: None,
            max_players: 16,
            permissions: protocol::default_permissions(),
            required_mods: vec![],
            enforce_mods: false,
            visibility: "public".into(),
            title: String::new(),
            topic: String::new(),
            map: String::new(),
            world: String::new(),
            strict_locks: false,
            allow_init: false,
            compat_code: "reviewed".into(),
            locked: false,
            allow_list: false,
        }
    }
}

impl Settings {
    /// The stored form (meta file): the password as {salt, hash}.
    pub fn to_value(&self) -> Value {
        let pw = match &self.password {
            Some((s, h)) => Value::Obj(Obj::new().with("salt", s.as_str()).with("hash", h.as_str())),
            None => Value::Null,
        };
        Value::Obj(
            Obj::new()
                .with("password", pw)
                .with("maxPlayers", self.max_players)
                .with("permissions", self.permissions.clone())
                .with("permissionsV", protocol::PERMISSIONS_V)
                .with("requiredMods", Value::Arr(self.required_mods.clone()))
                .with("enforceMods", self.enforce_mods)
                .with("visibility", self.visibility.as_str())
                .with("title", self.title.as_str())
                .with("topic", self.topic.as_str())
                .with("map", self.map.as_str())
                .with("world", self.world.as_str())
                .with("strictLocks", self.strict_locks)
                .with("allowInit", self.allow_init)
                .with("compatCode", self.compat_code.as_str())
                .with("locked", self.locked)
                .with("allowList", self.allow_list),
        )
    }
}

#[derive(Clone, Debug, Default)]
pub struct ClientRecord {
    pub ws: Option<u64>,
    pub name: String,
    pub role: String,
    pub ready: bool,
    pub connected: bool,
    pub last_ack: i64,
    pub last_seen: f64,
    pub connected_at: f64,
    pub eem_version: String,
    pub arma_version: String,
    pub mods: Vec<Value>,
    pub branch: String,
    pub token_hash: String,
    /// What this seat is proven with at a new address (seat.rs). Saved beside the token's hash, and
    /// unlike it in no replica. "" until a join shows the token.
    pub seat_key: String,
    pub color: Option<String>,
    pub detached: bool,
    /// The session's content was replaced while this member was away: the revision they come back
    /// with counts in the old history, so the join sends the whole mission instead of a tail.
    pub old_content: bool,
    pub world: Option<String>,
    pub join_seq: Option<i64>,
    pub token_epoch: Option<i64>,
    /// The member's last `diag.unsynced` report ({count, reasons, at}); never persisted.
    pub unsynced: Option<Value>,
    /// The person this slot proved with a secret (people record id), saved as `person`: a ban on
    /// that person closes every slot of theirs, and still does after a restart.
    pub person: String,
}

impl ClientRecord {
    pub fn fresh() -> ClientRecord {
        let now = now_ms();
        ClientRecord {
            name: "anon".into(),
            role: "editor".into(),
            connected: true,
            last_seen: now,
            connected_at: now,
            branch: MAIN.into(),
            ..Default::default()
        }
    }
}

#[derive(Clone, Debug, Default)]
pub struct Branch {
    pub name: String,
    pub base: i64,
    pub parent: String,
    pub head: i64,
    pub seq: i64,
    pub merged: bool,
    pub created_at: f64,
    pub by: String,
    pub label: String,
    /// The parent's op count (`seq`) when this branch last took the parent's work: at the fork,
    /// then at each merge of the parent into it. None until known (old data, filled at load).
    pub sync_seq: Option<i64>,
    /// Revision of the last merge of the parent into this branch, 0 if never.
    pub sync_rev: i64,
    /// Timestamp of the newest op on the branch, 0 when unknown.
    pub last_at: f64,
}

#[derive(Clone, Debug)]
pub struct Lock {
    pub client_id: String,
    pub since: f64,
    pub soft: bool,
}

#[derive(Clone, Debug)]
pub struct TestProposal {
    pub id: String,
    pub mode: String,
    pub from: String,
    pub from_name: String,
    pub join_hint: String,
    pub accept: Vec<String>,
    pub decline: Vec<String>,
    pub at_revision: i64,
    #[allow(dead_code)]
    pub snapshot_rev: Option<i64>,
}

/// Someone the host or an admin kicked, kept out of this session until `until` (ms) or until a
/// host, an admin or the console lifts it. The client id is the kicked one's own choice, so it
/// alone stops nobody determined; the address is what holds, and it is only recorded when it
/// names another machine (a loopback or an unnamed tunnel address is everybody behind it).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Ban {
    pub client_id: String,
    pub name: String,
    pub addr: String,
    /// The person the kicked member had proven with its secret ("" when none): the ban follows
    /// them to a new client id and a new address.
    pub person: String,
    pub at: f64,
    pub until: f64,
    /// The client id of the member who made it, or "admin" for a kick from the console.
    pub by: String,
    /// The name of whoever made it, as it was then, and what they were: host, admin (a session
    /// admin), or from the console owner, server-admin, moderator. "" in a ban from before 0.7.1.
    pub by_name: String,
    pub by_role: String,
    /// The console account that made it ("" for a member or the owner): a moderator lifts their
    /// own bans only, and a name is anybody's to take.
    pub by_account: String,
    /// The join code this kick retired. The kicked player still holds it: a join with it is told
    /// `banned`, not `bad-code`, and is no guess (Core::ban_by_old_code). It opens nothing.
    pub code: String,
}

impl Ban {
    /// Who made it, for a log or a refusal: None in a ban from before 0.7.1, which kept an id only.
    pub fn maker(&self) -> Option<String> {
        if self.by_role.is_empty() { None } else { Some(crate::handlers2::said_by(&self.by_name, &self.by_role)) }
    }

    /// How long is left, for a person: "24 h", then "50 min".
    pub fn left(&self, now: f64) -> String {
        let min = ((self.until - now) / 60_000.0).ceil().max(1.0);
        if min >= 60.0 { format!("{} h", (min / 60.0).ceil()) } else { format!("{} min", min) }
    }

    /// The `banned` refusal's fields, on the socket and over HTTP: a sentence for a person, and the
    /// time left (`leftMs`, no clock to agree on) and who removed them (`byRole`, a role and never
    /// a name) for a client that says it in the player's language.
    pub fn refusal(&self, now: f64) -> Obj {
        let by = match self.by_role.as_str() {
            "host" => " by its host",
            "admin" => " by one of its admins",
            "owner" | "server-admin" | "moderator" => " by the people who run this server",
            _ => "",
        };
        Obj::new()
            .with("detail", format!("you were removed from this session{}; the host or an admin can let you back in, otherwise it ends in {}", by, self.left(now)))
            .with("until", self.until)
            .with("leftMs", (self.until - now).max(0.0).floor())
            .with_opt("byRole", if self.by_role.is_empty() { None } else { Some(self.by_role.as_str().into()) })
    }
}

/// How long a kick keeps someone out when nobody lifts it. A day: long enough for the session
/// it was about, short enough that a forgotten ban does not outlive the quarrel.
pub const BAN_MS: f64 = 24.0 * 60.0 * 60.0 * 1000.0;
/// Bans kept per session; the oldest goes first.
pub const MAX_BANS: usize = 64;

pub fn create_branch_store() -> OMap<Branch> {
    let mut m = OMap::new();
    m.set(
        MAIN,
        Branch { name: MAIN.into(), base: 0, head: 0, seq: 0, merged: false, created_at: now_ms(), by: String::new(), label: "main line".into(), parent: String::new(), ..Default::default() },
    );
    m
}

pub struct Session {
    pub session_id: String,
    pub code: Option<String>,
    pub revision: i64,
    pub ops: Vec<Value>,
    pub op_ids: HashSet<String>,
    pub op_id_to_rev: HashMap<String, i64>,
    pub entity_head: HashMap<String, i64>,
    /// Every id that was a waypoint at some point, and the places in `ops` of the ops that made, moved
    /// or deleted one (operations::index_op): what stamp_waypoint_rank reads instead of the whole log.
    pub wp_ids: HashSet<String>,
    pub wp_at: Vec<usize>,
    pub clients: OMap<ClientRecord>,
    pub presence: OMap<Value>,
    pub presence_fanout_at: f64,
    pub locks: OMap<Lock>,
    pub snapshot: Option<Value>,
    pub snapshots: Vec<Value>,
    pub compacted_before: i64,
    /// Bytes of the op history as stored (one JSON line per op), for the per-session budget
    /// (Opts::session_max_bytes). Counted by operations::index_op, at load and on every op.
    pub op_bytes: u64,
    pub settings: Settings,
    pub host_id: Option<String>,
    pub test_proposal: Option<TestProposal>,
    pub branches: OMap<Branch>,
    pub deleted_branches: Vec<String>,
    pub created_at: f64,
    pub creator_hash: Option<String>,
    pub last_active: f64,
    pub mfiles: Option<crate::mfiles::MfSession>,
    /// The `project` block of a meta file written by a server that had projects: kept verbatim.
    pub project_raw: Option<Value>,
    /// docs/PROJECTS.md: the project this session is the live room of.
    pub project: Option<Box<crate::project::Project>>,
    /// The terrain as the creating client described it: {world, mod, workshopId, description}.
    pub terrain: Option<Value>,
    /// The meta file is behind (a name or colour changed): Core::flush_meta writes it within a
    /// second, from the tick, instead of one durable write per change under the lock.
    pub dirty: bool,
    #[allow(dead_code)]
    pub presence_seq: i64,
    /// Ops the server rebuilt (restore, merge, revert) that went in without their code because
    /// allowInit was off (operations::submit_op). The handlers read it before and after, to tell
    /// the actor (`codeWithheld` on the answer). In memory only.
    pub code_stripped: u64,
    /// When each member last proposed a test (on_test_propose's throttle). In memory only.
    pub proposed_at: HashMap<String, f64>,
    /// People kicked from this session and kept out for a while (saved as `bans`).
    pub bans: Vec<Ban>,
    /// A public session imported as new has no host yet: the first one in becomes host only with the
    /// importer's creator token, the admin token, or from the server's own machine. Without it a
    /// public import would go to whoever joined first. Saved as `awaitCreator` while true.
    pub await_creator: bool,
    /// Who may come in when `settings.allow_list` is on, and the invites (access.rs). Saved as
    /// `allow` when not empty.
    pub allow: crate::access::AllowList,
    /// The creator token has let its maker in once: from then on it opens no gate (a kicked maker
    /// is not carried back in by it). Saved as `creatorSpent` while true.
    pub creator_spent: bool,
}

impl Session {
    pub fn new(session_id: &str) -> Session {
        let now = now_ms();
        Session {
            code_stripped: 0,
            proposed_at: HashMap::new(),
            await_creator: false,
            creator_spent: false,
            session_id: session_id.to_string(),
            code: None,
            revision: 0,
            ops: Vec::new(),
            op_ids: HashSet::new(),
            op_id_to_rev: HashMap::new(),
            entity_head: HashMap::new(),
            wp_ids: HashSet::new(),
            wp_at: Vec::new(),
            clients: OMap::new(),
            presence: OMap::new(),
            presence_fanout_at: 0.0,
            locks: OMap::new(),
            snapshot: None,
            snapshots: Vec::new(),
            compacted_before: 0,
            op_bytes: 0,
            settings: Settings::default(),
            host_id: None,
            test_proposal: None,
            branches: create_branch_store(),
            deleted_branches: Vec::new(),
            created_at: now,
            creator_hash: None,
            last_active: now,
            mfiles: None,
            project_raw: None,
            project: None,
            terrain: None,
            dirty: false,
            presence_seq: 0,
            bans: Vec::new(),
            allow: crate::access::AllowList::default(),
        }
    }

    /// Drops the bans whose time is up. True when one went.
    pub fn prune_bans(&mut self, now: f64) -> bool {
        let n = self.bans.len();
        self.bans.retain(|b| b.until > now);
        self.bans.len() != n
    }

    /// The live ban that keeps this client id or this address out, if any. An empty address
    /// matches nothing.
    pub fn ban_for(&self, client_id: &str, addr: &str, now: f64) -> Option<&Ban> {
        self.bans.iter().find(|b| b.until > now && ((!client_id.is_empty() && b.client_id == client_id) || (!addr.is_empty() && b.addr == addr)))
    }

    /// The live ban on a proven person, if any. "" matches nothing.
    pub fn ban_for_person(&self, person: &str, now: f64) -> Option<&Ban> {
        self.bans.iter().find(|b| b.until > now && !person.is_empty() && b.person == person)
    }

    /// The live ban that stops a join: by client id or address, by the person its secret proves, by
    /// the person its slot proved before. The address counts only against somebody the session does
    /// not know: a member behind the kicked one's address (a house, a LAN party) comes back to their
    /// own seat (`seat`: its token was shown) or, after a game restart, as the person of a seat here.
    /// `owns_id`: the client id is `person`'s own (Core::owns_client_id), so a ban left on it by
    /// somebody who borrowed it is not theirs: anyone could keep a protected person out by getting
    /// themselves kicked under that person's client id.
    pub fn ban_on_join(&self, client_id: &str, addr: &str, person: &str, owns_id: bool, seat: bool, now: f64) -> Option<&Ban> {
        let client_id = if owns_id && self.ban_for(client_id, "", now).map(|b| b.person != person).unwrap_or(false) { "" } else { client_id };
        let slot_person = self.clients.get(client_id).map(|c| c.person.as_str()).unwrap_or("");
        let member = seat || (!person.is_empty() && self.clients.values().any(|c| c.person == person));
        self.ban_for(client_id, if member { "" } else { addr }, now).or_else(|| self.ban_for_person(person, now)).or_else(|| self.ban_for_person(slot_person, now))
    }

    /// Records a ban, replacing an older one for the same client id.
    pub fn add_ban(&mut self, b: Ban) {
        self.bans.retain(|x| x.client_id != b.client_id);
        self.bans.push(b);
        while self.bans.len() > MAX_BANS {
            self.bans.remove(0);
        }
    }

    pub fn is_host(&self, id: &str) -> bool {
        self.host_id.as_deref() == Some(id)
    }

    pub fn public_settings(&self) -> Value {
        let s = &self.settings;
        Value::Obj(
            Obj::new()
                .with("maxPlayers", s.max_players)
                .with("hasPassword", s.password.is_some())
                .with("permissions", s.permissions.clone())
                .with("requiredMods", Value::Arr(s.required_mods.clone()))
                .with("enforceMods", s.enforce_mods)
                .with("strictLocks", s.strict_locks)
                .with("allowInit", s.allow_init)
                .with("compatCode", if s.compat_code.is_empty() { "reviewed" } else { s.compat_code.as_str() })
                .with("visibility", s.visibility.as_str())
                .with("title", s.title.as_str())
                .with("topic", s.topic.as_str())
                .with("map", s.map.as_str())
                .with("world", if s.world.is_empty() { s.map.as_str() } else { s.world.as_str() })
                .with("locked", s.locked)
                .with("allowList", s.allow_list),
        )
    }

    pub fn join(&mut self, client_id: &str, rec: ClientRecord) {
        self.clients.set(client_id, rec);
        if self.host_id.is_none() && !self.await_creator {
            self.host_id = Some(client_id.to_string());
        }
    }

    /// Removes the member, its presence and its locks. If it was the host, the slot goes to an
    /// admin member if there is one, else to the earliest `connected_at`, connected or not (a
    /// record loaded from disk has 0, so it wins). Same order as Node.
    pub fn leave(&mut self, client_id: &str) {
        self.clients.remove(client_id);
        self.presence.remove(client_id);
        self.locks.retain(|_, l| l.client_id != client_id);
        if self.is_host(client_id) {
            let mut next: Option<(String, i32, f64)> = None;
            for (id, c) in self.clients.iter() {
                let rank = if c.role == "admin" { 0 } else { 1 };
                let better = match &next {
                    None => true,
                    Some((_, r, at)) => rank < *r || (rank == *r && c.connected_at < *at),
                };
                if better {
                    next = Some((id.clone(), rank, c.connected_at));
                }
            }
            match next {
                Some((id, _, _)) => {
                    if let Some(c) = self.clients.get_mut(&id) {
                        c.role = "host".into();
                    }
                    self.host_id = Some(id);
                }
                None => self.host_id = None,
            }
        }
    }

    /// Takes the values as given: every caller passes `protocol::sanitize_settings` output with
    /// the player cap already applied. An empty `password` removes it; any other gets a fresh salt.
    pub fn apply_settings(&mut self, s: &Obj) {
        let st = &mut self.settings;
        if let Some(p) = s.get("password").and_then(|v| v.as_str()) {
            if p.is_empty() {
                st.password = None;
            } else {
                let salt = random_hex(8);
                st.password = Some((salt.clone(), hash_password(p, &salt)));
            }
        }
        if let Some(n) = s.get("maxPlayers").and_then(|v| v.as_int()) {
            st.max_players = n;
        }
        if let Some(p) = s.get("permissions").and_then(|v| v.as_obj()) {
            st.permissions.assign(p);
        }
        if let Some(r) = s.get("requiredMods").and_then(|v| v.as_arr()) {
            st.required_mods = r.clone();
        }
        let b = |k: &str| s.get(k).and_then(|v| v.as_bool());
        if let Some(v) = b("enforceMods") {
            st.enforce_mods = v;
        }
        if let Some(v) = b("strictLocks") {
            st.strict_locks = v;
        }
        if let Some(v) = b("allowInit") {
            st.allow_init = v;
        }
        if let Some(v) = b("locked") {
            st.locked = v;
        }
        if let Some(v) = b("allowList") {
            st.allow_list = v;
        }
        if let Some(v) = s.get("compatCode").and_then(|v| v.as_str()) {
            st.compat_code = v.into();
        }
        let t = |k: &str| s.get(k).and_then(|v| v.as_str()).map(String::from);
        if let Some(v) = t("visibility") {
            st.visibility = v;
        }
        if let Some(v) = t("title") {
            st.title = v;
        }
        if let Some(v) = t("topic") {
            st.topic = v;
        }
        if let Some(v) = t("map") {
            st.map = v;
        }
        if let Some(v) = t("world") {
            st.world = v;
        }
    }

    /// The session's terrain (main): `world` from the settings; `mod`, `workshopId`, `description`
    /// as the creating client gave them, else the first required mod that adds no classes (a
    /// terrain-only mod). Empty strings when nothing is known. No join code, no names of people.
    pub fn terrain_info(&self, world: &str) -> Value {
        let mut t = Obj::new().with("world", world).with("mod", "").with("workshopId", "").with("description", "");
        if let Some(g) = self.terrain.as_ref().filter(|g| g.is_obj()) {
            for k in ["mod", "workshopId", "description"] {
                if let Some(v) = g.get(k).as_str() {
                    t.set(k, v.into());
                }
            }
        } else if let Some(m) = self.settings.required_mods.iter().find(|m| m.get("classes").as_f64() == Some(0.0)) {
            for (k, f) in [("mod", "name"), ("workshopId", "workshopId")] {
                if let Some(v) = m.get(f).as_str() {
                    t.set(k, v.into());
                }
            }
        }
        Value::Obj(t)
    }

    /// `settings.world`, else `settings.map`.
    pub fn world_name(&self) -> &str {
        if !self.settings.world.is_empty() {
            &self.settings.world
        } else {
            &self.settings.map
        }
    }

    /// The terrain object a client sent (`session.create`, `mission.replace`), cut to the known keys.
    pub fn clean_terrain(t: &Value) -> Option<Value> {
        let o = t.as_obj()?;
        let mut tv = Obj::new();
        for k in ["world", "mod", "workshopId", "description"] {
            if let Some(v) = o.get(k).and_then(|v| v.as_str()) {
                tv.set(k, js_slice_to(protocol::js_trim(v), 128).into());
            }
        }
        Some(Value::Obj(tv))
    }

    pub fn meta(&self) -> Value {
        let mut clients = Vec::new();
        for (id, c) in self.clients.iter() {
            let mut row = Obj::new()
                .with("clientId", id.as_str())
                .with("name", c.name.as_str())
                .with("role", c.role.as_str())
                .with("color", c.color.clone().unwrap_or_default())
                .with("tokenHash", c.token_hash.as_str())
                .with("armaVersion", c.arma_version.as_str())
                .with("eemVersion", c.eem_version.as_str());
            if let Some(j) = c.join_seq {
                row.set("joinSeq", j.into());
            }
            if let Some(e) = c.token_epoch {
                row.set("tokenEpoch", e.into());
            }
            if !c.seat_key.is_empty() {
                row.set("seatKey", c.seat_key.as_str().into());
            }
            if !c.person.is_empty() {
                row.set("person", c.person.as_str().into());
            }
            if c.old_content {
                row.set("oldContent", true.into());
            }
            clients.push(Value::Obj(row));
        }
        let mut branches = Vec::new();
        for b in self.branches.values() {
            if b.name == MAIN {
                continue;
            }
            branches.push(Value::Obj(
                Obj::new()
                    .with("name", b.name.as_str())
                    .with("base", b.base)
                    .with("parent", if b.parent.is_empty() { MAIN } else { b.parent.as_str() })
                    .with("merged", b.merged)
                    .with("createdAt", b.created_at)
                    .with("by", b.by.as_str())
                    .with("label", b.label.as_str())
                    .with("parentSeqAtSync", b.sync_seq.map(Value::from).unwrap_or(Value::Null))
                    .with("lastMergedParentRevision", b.sync_rev),
            ));
        }
        let mut m = Obj::new()
            .with("v", 1)
            .with("sessionId", self.session_id.as_str())
            .with("code", self.code.clone())
            .with("hostId", self.host_id.clone())
            .with("createdAt", self.created_at)
            .with("creatorHash", self.creator_hash.clone().unwrap_or_default())
            .with("settings", self.settings.to_value())
            .with("clients", Value::Arr(clients))
            .with("branches", Value::Arr(branches))
            .with("deleted", Value::Arr(self.deleted_branches.iter().map(|s| Value::from(s.as_str())).collect()));
        if let Some(p) = &self.project_raw {
            m.set("project", p.clone());
        }
        // Written only when known, so a session that never had one keeps its 0.6 bytes.
        if let Some(t) = self.terrain.as_ref().filter(|t| t.is_obj()) {
            m.set("terrain", t.clone());
        }
        // Also only when there is one: a session nobody was kicked from keeps its old bytes.
        let now = now_ms();
        let some = |s: &str| if s.is_empty() { None } else { Some(Value::from(s)) };
        let live: Vec<Value> = self
            .bans
            .iter()
            .filter(|b| b.until > now)
            .map(|b| {
                Value::Obj(
                    Obj::new().with("clientId", b.client_id.as_str()).with("name", b.name.as_str()).with("addr", b.addr.as_str()).with("at", b.at).with("until", b.until).with("by", b.by.as_str()).with_opt("person", some(&b.person))
                        .with_opt("byName", some(&b.by_name))
                        .with_opt("byRole", some(&b.by_role))
                        .with_opt("byAccount", some(&b.by_account))
                        .with_opt("code", some(&b.code)),
                )
            })
            .collect();
        if !live.is_empty() {
            m.set("bans", Value::Arr(live));
        }
        if self.await_creator {
            m.set("awaitCreator", true.into());
        }
        if self.creator_spent {
            m.set("creatorSpent", true.into());
        }
        if !self.allow.is_empty() {
            m.set("allow", self.allow.to_value());
        }
        Value::Obj(m)
    }

    /// Re-applies a meta file; every field is type-checked and a malformed file restores what it can.
    /// The file is not trusted any more than a frame: lengths are cut and lists capped (256 members,
    /// 64 branches, 128 mods) as in Node's applyMeta, so a hand-edited file cannot balloon memory.
    pub fn apply_meta(&mut self, m: &Value, by_code: Option<&mut HashMap<String, String>>) {
        if !m.is_object_like() || m.str_of("sessionId") != Some(self.session_id.as_str()) {
            return;
        }
        if let Some(st) = m.get("settings").as_obj() {
            let d = &mut self.settings;
            let pw = st.get("password").cloned().unwrap_or(Value::Null);
            if pw.truthy() {
                if let (Some(s), Some(h)) = (pw.str_of("salt"), pw.str_of("hash")) {
                    d.password = Some((s.to_string(), h.to_string()));
                }
            }
            if let Some(n) = st.get("maxPlayers") {
                if n.is_int() && (1.0..=256.0).contains(&n.as_f64().unwrap_or(0.0)) {
                    d.max_players = n.as_int().unwrap_or(16);
                }
            }
            if let Some(p) = st.get("permissions") {
                if p.is_object_like() {
                    for k in PERM_KEYS {
                        if let Some(b) = p.get(k).as_bool() {
                            d.permissions.set(k, b.into());
                        }
                    }
                    // Up to 0.7.0 restore was off by default, and nothing in the panel, the app or the
                    // console could switch it: a file with exactly those defaults holds nobody's
                    // choice, and takes today's. Any other value was set by hand and stays.
                    let untouched = PERM_KEYS.iter().all(|k| p.get(k).as_bool() == Some(*k != "restore"));
                    if untouched && !st.contains("permissionsV") {
                        d.permissions.set("restore", true.into());
                    }
                }
            }
            if let Some(r) = st.get("requiredMods").and_then(|v| v.as_arr()) {
                d.required_mods = r
                    .iter()
                    .filter(|x| x.str_of("name").map(|n| !protocol::is_official_dlc(n)).unwrap_or(false))
                    .take(128)
                    .cloned()
                    .collect();
            }
            let b = |k: &str| st.get(k).and_then(|v| v.as_bool());
            if let Some(v) = b("enforceMods") {
                d.enforce_mods = v;
            }
            if let Some(v) = b("strictLocks") {
                d.strict_locks = v;
            }
            if let Some(v) = b("allowInit") {
                d.allow_init = v;
            }
            if let Some(v) = b("locked") {
                d.locked = v;
            }
            if let Some(v) = b("allowList") {
                d.allow_list = v;
            }
            if let Some(v) = st.get("compatCode").and_then(|v| v.as_str()) {
                if protocol::valid_compat_code(v) {
                    d.compat_code = v.into();
                }
            }
            if let Some(v) = st.get("visibility").and_then(|v| v.as_str()) {
                if v == "public" || v == "private" {
                    d.visibility = v.into();
                }
            }
            let t = |k: &str, n: usize| st.get(k).and_then(|v| v.as_str()).map(|s| js_slice_to(s, n).to_string());
            if let Some(v) = t("title", 64) {
                d.title = v;
            }
            if let Some(v) = t("topic", 96) {
                d.topic = v;
            }
            if let Some(v) = t("map", 64) {
                d.map = v;
            }
            if let Some(v) = t("world", 64) {
                d.world = v;
            }
        }
        if let Some(c) = m.str_of("code") {
            if (4..=8).contains(&c.len()) && c.bytes().all(|b| b.is_ascii_uppercase() || (b'2'..=b'9').contains(&b)) {
                self.code = Some(c.to_string());
                if let Some(bc) = by_code {
                    bc.insert(c.to_string(), self.session_id.clone());
                }
            }
        }
        if let Some(n) = m.get("createdAt").as_f64() {
            self.created_at = n;
        }
        if let Some(t) = Self::clean_terrain(m.get("terrain")) {
            self.terrain = Some(t);
        }
        if let Some(h) = m.str_of("creatorHash") {
            if h.len() == 64 && h.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
                self.creator_hash = Some(h.to_string());
            }
        }
        if let Some(cs) = m.get("clients").as_arr() {
            for c in cs.iter().take(256) {
                let Some(id) = c.str_of("clientId") else { continue };
                if id.is_empty() || crate::json::js_len(id) > 64 {
                    continue;
                }
                let role = c.str_of("role").filter(|r| protocol::ROLES.contains(r)).unwrap_or("editor");
                let color = c.str_of("color").filter(|s| color_ok(s)).map(String::from);
                let pos_int = |k: &str| {
                    let v = c.get(k);
                    if v.is_int() && v.as_f64().unwrap_or(0.0) >= 1.0 {
                        v.as_int()
                    } else {
                        None
                    }
                };
                let rec = ClientRecord {
                    ws: None,
                    name: c.str_of("name").map(|s| js_slice_to(s, 48).to_string()).unwrap_or_else(|| "anon".into()),
                    role: role.into(),
                    eem_version: c.str_of("eemVersion").map(|s| js_slice_to(s, 16).to_string()).unwrap_or_default(),
                    arma_version: c.str_of("armaVersion").map(|s| js_slice_to(s, 32).to_string()).unwrap_or_default(),
                    branch: MAIN.into(),
                    token_hash: c.str_of("tokenHash").unwrap_or("").to_string(),
                    seat_key: c.str_of("seatKey").unwrap_or("").to_string(),
                    color,
                    join_seq: pos_int("joinSeq"),
                    token_epoch: pos_int("tokenEpoch"),
                    old_content: c.get("oldContent").as_bool() == Some(true),
                    person: c.str_of("person").filter(|p| crate::access::valid_person(p)).unwrap_or("").to_string(),
                    ..Default::default()
                };
                self.clients.set(id, rec);
            }
        }
        if let Some(p) = m.get_opt("project") {
            if p.is_object_like() {
                self.project_raw = Some(p.clone());
            }
        }
        // Absent before 0.7.0's imports: the first one in is host, as it always was.
        self.await_creator = m.get("awaitCreator").as_bool() == Some(true) && self.host_id.is_none();
        // Absent before 0.7.0's review: the gate also wants no member record (access.rs), which
        // covers a session saved with members before the flag existed.
        self.creator_spent = m.get("creatorSpent").as_bool() == Some(true);
        // Absent before 0.7.0's allow-lists: nobody listed.
        if let Some(a) = m.get_opt("allow") {
            self.allow = crate::access::AllowList::from_value(a, now_ms());
        }
        // Absent before 0.7.0's kick bans: nobody is kept out.
        if let Some(bs) = m.get("bans").as_arr() {
            let now = now_ms();
            self.bans = bs
                .iter()
                .filter_map(|b| {
                    let cut = |k: &str, n: usize| b.str_of(k).map(|s| js_slice_to(s, n).to_string()).unwrap_or_default();
                    let until = b.get("until").as_f64().filter(|u| u.is_finite() && *u > now)?;
                    let client_id = cut("clientId", 64);
                    let addr = cut("addr", 64);
                    if client_id.is_empty() && addr.is_empty() {
                        return None;
                    }
                    Some(Ban { client_id, name: cut("name", 48), addr, person: b.str_of("person").filter(|p| crate::access::valid_person(p)).unwrap_or("").to_string(), at: b.get("at").as_f64().unwrap_or(0.0), until: until.min(now + BAN_MS), by: cut("by", 64), by_name: cut("byName", 48), by_role: cut("byRole", 16), by_account: cut("byAccount", 64), code: cut("code", 16) })
                })
                .take(MAX_BANS)
                .collect();
        }
        if let Some(h) = m.str_of("hostId") {
            if self.clients.contains(h) {
                self.host_id = Some(h.to_string());
            }
        }
        if let Some(bs) = m.get("branches").as_arr() {
            for b in bs.iter().take(64) {
                let Some(name) = b.str_of("name") else { continue };
                if name == MAIN || self.branches.contains(name) {
                    continue;
                }
                let base = if b.get("base").is_int() { b.get("base").as_int().unwrap_or(0) } else { 0 };
                let parent = b.str_of("parent").filter(|p| *p != name && protocol::branch_ok(p)).unwrap_or(MAIN);
                self.branches.set(
                    name,
                    Branch {
                        name: name.into(),
                        base,
                        head: base,
                        seq: 0,
                        parent: parent.into(),
                        merged: b.get("merged").truthy(),
                        created_at: b.get("createdAt").as_f64().unwrap_or_else(now_ms),
                        by: b.str_of("by").map(|s| js_slice_to(s, 64).to_string()).unwrap_or_default(),
                        label: b.str_of("label").map(|s| js_slice_to(s, 80).to_string()).unwrap_or_default(),
                        sync_seq: b.get("parentSeqAtSync").as_int().filter(|n| *n >= 0),
                        sync_rev: b.get("lastMergedParentRevision").as_int().filter(|n| *n >= 0).unwrap_or(0),
                        last_at: 0.0,
                    },
                );
            }
        }
        if let Some(d) = m.get("deleted").as_arr() {
            for n in d.iter().take(256) {
                if let Some(s) = n.as_str() {
                    if !self.deleted_branches.iter().any(|x| x == s) {
                        self.deleted_branches.push(s.to_string());
                    }
                }
            }
        }
    }

    pub fn rebuild_branch_refs(&mut self) {
        for b in self.branches.values_mut() {
            b.seq = 0;
            b.head = if b.name == MAIN { 0 } else { b.base };
        }
        for op in &self.ops {
            let name = branch_of(op).to_string();
            if !self.branches.contains(&name) {
                if self.deleted_branches.contains(&name) {
                    continue;
                }
                self.branches.set(
                    &name,
                    Branch { name: name.clone(), created_at: now_ms(), ..Default::default() },
                );
            }
            let b = self.branches.get_mut(&name).unwrap();
            let s = op.get("seq");
            b.seq = b.seq.max(if s.is_int() { s.as_int().unwrap_or(0) } else { b.seq + 1 });
            let r = rev_of(op);
            if r > b.head {
                b.head = r;
            }
            if let Some(t) = crate::limits::real_ms(op.get("timestamp").as_f64()) {
                b.last_at = b.last_at.max(t);
            }
        }
        // Data written before ahead/behind existed: the parent's count at the fork (or last
        // merge in), read once from the op log and persisted with the next meta write.
        let missing: Vec<(String, String, i64)> = self
            .branches
            .values()
            .filter(|b| b.name != MAIN && b.sync_seq.is_none())
            .map(|b| (b.name.clone(), if b.parent.is_empty() { MAIN.to_string() } else { b.parent.clone() }, b.base.max(b.sync_rev)))
            .collect();
        for (name, parent, rev) in missing {
            let n = self.seq_at(&parent, rev);
            if let Some(b) = self.branches.get_mut(&name) {
                b.sync_seq = Some(n);
            }
        }
    }

    /// The op count of `branch` at revision `rev`: the `seq` of its last op at or before it.
    /// Ops compacted away count as 0, so `behind` can only overstate on a compacted log.
    pub fn seq_at(&self, branch: &str, rev: i64) -> i64 {
        self.ops.iter().rev().filter(|o| branch_of(o) == branch && rev_of(o) <= rev).find_map(|o| o.get("seq").as_int()).unwrap_or(0)
    }

    /// `ahead`: ops on the branch since it forked. `behind`: ops on its parent since the fork
    /// or the last merge of the parent into it. Counts of ops, not commit-graph distance yet.
    pub fn ahead_behind(&self, b: &Branch) -> (i64, i64) {
        if b.name == MAIN {
            return (0, 0);
        }
        let parent = if b.parent.is_empty() { MAIN } else { b.parent.as_str() };
        let pseq = self.branches.get(parent).map(|p| p.seq).unwrap_or(0);
        (b.seq, (pseq - b.sync_seq.unwrap_or(0)).max(0))
    }
}

pub fn color_ok(s: &str) -> bool {
    let b = s.as_bytes();
    (b.len() == 7 || b.len() == 9) && b[0] == b'#' && b[1..].iter().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(c))
}

pub fn branch_of(op: &Value) -> &str {
    match op.get("branch").as_str() {
        Some(b) if !b.is_empty() => b,
        _ => MAIN,
    }
}

pub fn rev_of(op: &Value) -> i64 {
    op.get("revision").as_f64().unwrap_or(0.0) as i64
}

#[derive(Default)]
pub struct SessionStore {
    pub sessions: OMap<Session>,
    pub by_code: HashMap<String, String>,
}

impl SessionStore {
    pub fn get(&self, id: &str) -> Option<&Session> {
        self.sessions.get(id)
    }
    pub fn get_mut(&mut self, id: &str) -> Option<&mut Session> {
        self.sessions.get_mut(id)
    }
    pub fn get_or_create(&mut self, id: &str) -> &mut Session {
        if !self.sessions.contains(id) {
            self.sessions.set(id, Session::new(id));
        }
        self.sessions.get_mut(id).unwrap()
    }
    pub fn id_by_code(&self, code: &str) -> Option<String> {
        self.by_code.get(code).filter(|id| self.sessions.contains(id)).cloned()
    }
    /// The session's code, minting one if it has none. Empty after 50 collisions in a row.
    pub fn assign_code(&mut self, id: &str) -> String {
        if let Some(c) = self.sessions.get(id).and_then(|s| s.code.clone()) {
            return c;
        }
        for _ in 0..50 {
            let c = make_code();
            if !self.by_code.contains_key(&c) {
                self.by_code.insert(c.clone(), id.to_string());
                if let Some(s) = self.sessions.get_mut(id) {
                    s.code = Some(c.clone());
                }
                return c;
            }
        }
        String::new()
    }
    /// A fresh code for the session; the old one stops opening it at once. Empty, with the old
    /// code gone all the same, after 50 collisions in a row.
    pub fn rotate_code(&mut self, id: &str) -> String {
        if let Some(old) = self.sessions.get_mut(id).and_then(|s| s.code.take()) {
            self.by_code.remove(&old);
        }
        self.assign_code(id)
    }
    pub fn close(&mut self, id: &str) {
        if let Some(c) = self.sessions.get(id).and_then(|s| s.code.clone()) {
            self.by_code.remove(&c);
        }
        self.sessions.remove(id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn password_and_meta_round_trip() {
        let salt = "00112233aabbccdd";
        let h = hash_password("pw", salt);
        assert!(verify_password("pw", salt, &h));
        assert!(!verify_password("px", salt, &h));
        let mut s = Session::new("s1");
        s.apply_settings(&protocol::sanitize_settings(&crate::json::parse(r#"{"password":"x","title":"T","maxPlayers":9}"#).unwrap()));
        s.code = Some("ABCDEF".into());
        s.join("c1", ClientRecord::fresh());
        let m = s.meta();
        let mut t = Session::new("s1");
        t.apply_meta(&m, None);
        assert_eq!(crate::json::stringify(&t.meta()), crate::json::stringify(&m));
    }

    /// restore:false was the 0.7.0 default with no screen to change it. A file that holds exactly
    /// those defaults takes today's; a choice, or a file written since, is kept.
    #[test]
    fn restore_is_opened_only_where_nobody_chose() {
        let load = |perms: &str, extra: &str| {
            let mut s = Session::new("sess_perm");
            let m = crate::json::parse(&format!(r#"{{"sessionId":"sess_perm","settings":{{"permissions":{perms}{extra}}}}}"#)).unwrap();
            s.apply_meta(&m, None);
            s.settings.permissions.get("restore").and_then(|v| v.as_bool())
        };
        let old = r#"{"edit":true,"undo":true,"save":true,"restore":false,"test":true,"lock":true}"#;
        assert_eq!(load(old, ""), Some(true));
        assert_eq!(load(&old.replace(r#""lock":true"#, r#""lock":false"#), ""), Some(false), "someone set these by hand");
        assert_eq!(load(old, r#","permissionsV":2"#), Some(false), "written since: a choice");
        // The round trip: switched off by a host, saved, loaded.
        let mut s = Session::new("sess_perm");
        s.apply_settings(&protocol::sanitize_settings(&crate::json::parse(r#"{"permissions":{"restore":false}}"#).unwrap()));
        let saved = s.settings.to_value();
        let mut t = Session::new("sess_perm");
        t.apply_meta(&Value::Obj(Obj::new().with("sessionId", "sess_perm").with("settings", saved)), None);
        assert_eq!(t.settings.permissions.get("restore").and_then(|v| v.as_bool()), Some(false));
    }
}
