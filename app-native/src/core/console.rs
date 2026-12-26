//! The server console's 0.7.0 routes as the app speaks them: who the app's key is (`/me`), the live
//! server settings and their reset, a new admin key, accounts and their invites, the server's mark on
//! each member (`/people`), and a session's name. Shapes are those of server-rs/src/consoleh.rs.
//! Every secret (the new key, an invite) stays a `Secret`: no Debug form, never in a log line.
use super::admin::{ApiErr, Secret};
use eem_common::json::{Obj, Value};

/// An id sent back to the server as it came, or "" when it holds anything a cleaner would change
/// (an id altered for display would name someone else).
fn id_of(v: &Value, k: &str) -> String {
    let raw = v.str_of(k).unwrap_or("");
    if raw.len() <= 128 && eem_common::text::line(raw, 128) == raw { raw.to_string() } else { String::new() }
}
/// A string field as it may be shown: eem_common::text, 400 characters at most.
fn s(v: &Value, k: &str) -> String {
    eem_common::text::line(v.str_of(k).unwrap_or(""), 400)
}
fn n(v: &Value, k: &str) -> i64 {
    v.get(k).as_f64().filter(|x| x.is_finite()).map(|x| x as i64).unwrap_or(0)
}
fn b(v: &Value, k: &str) -> bool {
    v.get(k).as_bool().unwrap_or(false)
}
/// A list of short strings to show (setting names, at most 50 of 80 characters, cleaned).
fn strs(v: &Value, k: &str) -> Vec<String> {
    strs_of(v, k, 80).iter().map(|x| eem_common::text::line(x, 80)).filter(|x| !x.is_empty()).collect()
}
/// File paths: whole (a path cut short names another file), up to 1024 characters; one with a
/// hidden character is dropped rather than shown as another path.
fn paths(v: &Value, k: &str) -> Vec<String> {
    strs_of(v, k, 1024).into_iter().filter(|x| !x.chars().any(eem_common::text::hidden)).collect()
}
fn strs_of(v: &Value, k: &str, max: usize) -> Vec<String> {
    v.get(k).as_arr().map(|a| a.iter().filter_map(|x| x.as_str()).filter(|x| x.chars().count() <= max).map(String::from).take(50).collect()).unwrap_or_default()
}

// ---- who the key is -------------------------------------------------------------------------------

/// `GET /admin/api/me`: `owner` (the admin key), `admin` or `moderator` (an account), `host` (a pass).
#[derive(Clone, Debug, PartialEq, Default)]
pub struct Me {
    pub kind: String,
    pub role: String,
    pub name: String,
}

impl Me {
    pub fn owner(&self) -> bool {
        self.role == "owner"
    }
    /// Changes the live settings (the route needs the admin role or the key).
    pub fn admin(&self) -> bool {
        self.role == "owner" || self.role == "admin"
    }
}

/// None: not this server's answer (an older server has no /me: it answers 404).
pub fn me(j: &Value) -> Option<Me> {
    let w = j.get("who");
    w.as_obj()?;
    Some(Me { kind: s(w, "kind"), role: s(w, "role"), name: s(w, "name") })
}

// ---- live server settings -------------------------------------------------------------------------

/// The four limits the console changes while the server runs. `max_sessions` 0 and `max_data_mb` 0
/// mean no limit.
#[derive(Clone, Debug, PartialEq, Default)]
pub struct Limits {
    pub require_password: bool,
    pub max_sessions: i64,
    pub max_players: i64,
    pub max_data_mb: i64,
}

impl Limits {
    fn read(v: &Value) -> Limits {
        Limits { require_password: b(v, "requirePassword"), max_sessions: n(v, "maxSessions").max(0), max_players: n(v, "maxPlayers").max(0), max_data_mb: n(v, "maxDataMb").max(0) }
    }
}

#[derive(Clone, Debug, PartialEq, Default)]
pub struct Live {
    /// In force now.
    pub now: Limits,
    /// What a reset goes back to (the start values).
    pub start: Limits,
    /// Wire names of the settings the console changed.
    pub changed: Vec<String>,
    pub data_bytes: u64,
}

pub fn live(j: &Value) -> Option<Live> {
    j.get("settings").as_obj()?;
    Some(Live { now: Limits::read(j.get("settings")), start: Limits::read(j.get("defaults")), changed: strs(j, "changed"), data_bytes: j.get("dataBytes").as_f64().filter(|x| *x >= 0.0).unwrap_or(0.0) as u64 })
}

/// Why a form cannot be sent as it is, as an i18n key; None when it can.
pub fn limits_problem(before: &Limits, after: &Limits) -> Option<&'static str> {
    if after.max_sessions != before.max_sessions && !(0..=100_000).contains(&after.max_sessions) {
        // 0 means no limit, as the server reports it and takes it.
        return Some("app.server.live.err.sessions");
    }
    if after.max_players != before.max_players && !(1..=256).contains(&after.max_players) {
        return Some("app.server.live.err.players");
    }
    if after.max_data_mb != before.max_data_mb && !(0..=10_000_000).contains(&after.max_data_mb) {
        return Some("app.server.live.err.data");
    }
    None
}

/// `POST /admin/api/server/settings` with only what changed (None: nothing did). Sending a value the
/// user did not touch would be refused when it is one the server reports but does not take (a
/// `maxSessions` of 0).
pub fn limits_body(before: &Limits, after: &Limits) -> Option<Value> {
    let mut o = Obj::new();
    if after.require_password != before.require_password {
        o.set("requirePassword", after.require_password.into());
    }
    if after.max_sessions != before.max_sessions {
        o.set("maxSessions", after.max_sessions.into());
    }
    if after.max_players != before.max_players {
        o.set("maxPlayers", after.max_players.into());
    }
    if after.max_data_mb != before.max_data_mb {
        o.set("maxDataMb", after.max_data_mb.into());
    }
    (!o.is_empty()).then(|| Value::Obj(Obj::new().with("settings", Value::Obj(o))))
}

/// What a reset answered: the settings that went back, and where the old file was kept.
#[derive(Clone, Debug, PartialEq, Default)]
pub struct Reset {
    pub live: Live,
    pub reset: Vec<String>,
    pub backup: String,
}

pub fn reset(j: &Value) -> Option<Reset> {
    Some(Reset { live: live(j)?, reset: strs(j, "reset"), backup: j.str_of("backup").filter(|b| b.chars().count() <= 1024 && !b.chars().any(|c| c.is_control())).unwrap_or("").to_string() })
}

pub fn confirm_body() -> Value {
    Value::Obj(Obj::new().with("confirm", true))
}

// ---- a new admin key ------------------------------------------------------------------------------

/// What `POST /admin/api/admin-key` answered. The key is shown once, then forgotten.
#[derive(Clone, PartialEq)]
pub struct NewKey {
    pub key: Secret,
    /// The key files the server wrote the new key into.
    pub files: Vec<String>,
    /// False: no file held the key (it came from the environment or a config value): a restart of
    /// the server brings the old one back unless its source is changed.
    pub survives_restart: bool,
}

impl std::fmt::Debug for NewKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "NewKey(***, {} file(s), survives {})", self.files.len(), self.survives_restart)
    }
}

pub fn new_key(j: &Value) -> Option<NewKey> {
    let k = j.str_of("adminKey")?.trim();
    // As hosting::adopt_token reads a key file: what the app could not read back is not a key.
    if !(12..=128).contains(&k.len()) || !k.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-') {
        return None;
    }
    Some(NewKey { key: Secret(k.to_string()), files: paths(j, "files"), survives_restart: b(j, "survivesRestart") })
}

/// The new key reached the file this app reads its key from: true when one of `files` is `mine`.
pub fn key_file_written(files: &[String], mine: &[String]) -> bool {
    let norm = |p: &str| p.replace('/', "\\").to_ascii_lowercase();
    files.iter().any(|f| mine.iter().any(|m| norm(m) == norm(f)))
}

/// A new key made through `conn` (the admin-key answer `j`): every Conn of this process sends it from
/// now on (admin::key_replaced), and the second value says whether the server wrote it into a key file
/// this app reads its key from.
pub fn take_new_key(conn: &super::admin::Conn, j: &Value) -> Option<(NewKey, bool)> {
    let k = new_key(j)?;
    let old = conn.key()?;
    super::admin::key_replaced(&old, &k.key.0);
    let port = super::url::Url::parse(&conn.base).map(|u| u.port_or_default()).unwrap_or(0);
    let on_disk = key_file_written(&k.files, &super::admin::local_key_files(port));
    Some((k, on_disk))
}

// ---- accounts -------------------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq, Default)]
pub struct Account {
    pub id: String,
    pub name: String,
    /// admin or moderator.
    pub role: String,
    pub disabled: bool,
    /// The invite was used: the person has a key.
    pub active: bool,
    pub invite_pending: bool,
    pub invite_expires_at: i64,
    pub last_used_at: i64,
    pub created_at: i64,
}

pub fn accounts(j: &Value) -> Option<Vec<Account>> {
    let a = j.get("accounts").as_arr()?;
    Some(a.iter().take(200).map(account).filter(|a| !a.id.is_empty()).collect())
}

fn account(v: &Value) -> Account {
    Account {
        id: id_of(v, "id"),
        name: s(v, "name"),
        role: s(v, "role"),
        disabled: b(v, "disabled"),
        active: b(v, "active"),
        invite_pending: b(v, "invitePending"),
        invite_expires_at: n(v, "inviteExpiresAt"),
        last_used_at: n(v, "lastUsedAt"),
        created_at: n(v, "createdAt"),
    }
}

/// The state of an account in one word, as an i18n key.
pub fn account_state(a: &Account) -> &'static str {
    if a.disabled {
        "app.acct.state.disabled"
    } else if a.active {
        "app.acct.state.active"
    } else if a.invite_pending {
        "app.acct.state.invited"
    } else {
        "app.acct.state.expired"
    }
}

pub const ACCOUNT_ROLES: [&str; 2] = ["admin", "moderator"];

pub fn create_body(name: &str, role: &str) -> Value {
    Value::Obj(Obj::new().with("action", "create").with("name", name.trim()).with("role", role))
}

/// disable, enable, reissue, delete; or role with `role`.
pub fn account_body(action: &str, id: &str, role: Option<&str>) -> Value {
    let mut o = Obj::new().with("action", action).with("id", id);
    if let Some(r) = role {
        o.set("role", r.into());
    }
    Value::Obj(o)
}

/// A one-time invite: the link to give, when it expires, and the address it was made for.
#[derive(Clone, PartialEq)]
pub struct Invite {
    pub name: String,
    pub link: Secret,
    pub expires_at: i64,
    /// "tunnel", "lan" or "local": which address the link uses (said next to it).
    pub reach: &'static str,
}

impl std::fmt::Debug for Invite {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Invite({}, ***, {})", self.name, self.reach)
    }
}

/// Where someone else opens this server's console, best first: the internet tunnel, then this
/// PC's network address, then this PC only. (`kind`, base address without a trailing slash.)
pub fn reach(h: &super::hosting::Hosting, port: u16) -> (&'static str, String) {
    if h.tunnel.state == "up" {
        if let Some(u) = super::url::Url::parse(&h.tunnel.url) {
            return ("tunnel", u.to_http().origin());
        }
    }
    let ips = if h.server.lan_addrs.is_empty() { super::net::lan_ips() } else { h.server.lan_addrs.clone() };
    match ips.iter().find(|ip| !ip.is_empty() && !ip.starts_with("127.")) {
        Some(ip) if ip.contains(':') => ("lan", format!("http://[{}]:{}", ip, port)),
        Some(ip) => ("lan", format!("http://{}:{}", ip, port)),
        None => ("local", format!("http://127.0.0.1:{}", port)),
    }
}

/// The invite in an account answer, as the console builds it (`<origin>/admin/#invite=<code>`): the
/// code rides after `#`, which a browser never sends to a server.
pub fn invite(j: &Value, (kind, base): (&'static str, String)) -> Option<Invite> {
    let code = j.str_of("invite")?.trim();
    if code.len() < 8 || code.len() > 128 || !code.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_') {
        return None;
    }
    Some(Invite { name: s(j.get("account"), "name"), link: Secret(format!("{}/admin/#invite={}", base.trim_end_matches('/'), code)), expires_at: n(j, "inviteExpiresAt"), reach: kind })
}

// ---- people ---------------------------------------------------------------------------------------

/// The server's mark on a member (`GET /admin/api/people?sessionId=`).
#[derive(Clone, Debug, PartialEq, Default)]
pub struct Mark {
    /// The server's own id for the person (`per_…`), what Forget names. Empty: a member the server
    /// has a status for but no record (nothing to forget).
    pub person: String,
    /// new, known, verified or unverified.
    pub status: String,
    pub note: String,
    pub visits: i64,
    /// The server gave this person's game a secret: nobody else passes for them. false also for a
    /// server that does not say.
    pub protected: bool,
}

/// Somebody a kick keeps out (`GET /admin/api/bans`).
#[derive(Clone, Debug, PartialEq, Default)]
pub struct Ban {
    pub client_id: String,
    pub name: String,
    pub until: i64,
    /// Who made it: their name and what they were ("" in a ban made before 0.7.1).
    pub by_name: String,
    pub by_role: String,
    /// Whether this key may lift it (a moderator: their own only).
    pub can_lift: bool,
}

/// The bans of one session. A kick leaves one per seat of the person; one row is enough, since
/// letting back in is for the person. None: the server has no such route (older) or refused it.
pub fn bans(j: &Value, sid: &str) -> Option<Vec<Ban>> {
    let mut seen: Vec<String> = Vec::new();
    Some(
        j.get("bans")
            .as_arr()?
            .iter()
            .filter(|b| b.str_of("sessionId") == Some(sid))
            .filter(|b| {
                let who = b.str_of("person").unwrap_or("").to_string();
                let again = !who.is_empty() && seen.contains(&who);
                seen.push(who);
                !again
            })
            .map(|b| Ban {
                client_id: id_of(b, "clientId"),
                name: s(b, "name"),
                until: n(b, "until"),
                by_name: s(b, "byName"),
                by_role: s(b, "byRole"),
                can_lift: b.get("canLift").as_bool() == Some(true),
            })
            .filter(|b| !b.client_id.is_empty())
            .collect(),
    )
}

pub fn unban_body(sid: &str, cid: &str) -> Value {
    Value::Obj(Obj::new().with("sessionId", sid).with("clientId", cid))
}

impl Mark {
    /// The word shown, as an i18n key, and whether it asks for attention. `verified` and `known` both
    /// read "seen before" (verified only adds that the id proved itself, in the tooltip);
    /// `unverified` is a known id that came without its secret: maybe someone else.
    pub fn word(&self) -> (&'static str, bool) {
        match self.status.as_str() {
            "new" => ("app.people.new", false),
            "verified" => ("app.people.verified", false),
            "unverified" => ("app.people.unverified", true),
            _ => ("app.people.known", false),
        }
    }
}

/// By client id (the member list's key). A row of a session's people carries `clientId` beside the
/// person's own `id`; an older server keyed people by client id, so its `id` stands for both.
/// None: the server has no such route (older) or refused it.
pub fn marks(j: &Value) -> Option<std::collections::BTreeMap<String, Mark>> {
    let a = j.get("people").as_arr()?;
    Some(
        a.iter()
            .take(512)
            .filter_map(|p| {
                let id = id_of(p, "id");
                let cid = match id_of(p, "clientId") {
                    c if c.is_empty() => id.clone(),
                    c => c,
                };
                (!cid.is_empty()).then(|| (cid, Mark { person: id, status: s(p, "status"), note: s(p, "note"), visits: n(p, "visits"), protected: p.get("protected").as_bool() == Some(true) }))
            })
            .collect(),
    )
}

pub fn forget_body(id: &str) -> Value {
    Value::Obj(Obj::new().with("action", "forget").with("id", id))
}

// ---- a session's name -----------------------------------------------------------------------------

/// The server keeps 64 characters of a title.
pub const TITLE_MAX: usize = 64;

/// The name as it will be sent, or None when there is none.
pub fn clean_title(t: &str) -> Option<String> {
    let t: String = t.chars().filter(|c| !c.is_control()).collect::<String>().trim().chars().take(TITLE_MAX).collect();
    (!t.is_empty()).then_some(t)
}

/// `POST /admin/api/session/settings` with the name only: nothing else of the session changes.
pub fn rename_body(sid: &str, title: &str) -> Value {
    Value::Obj(Obj::new().with("sessionId", sid).with("settings", Value::Obj(Obj::new().with("title", title))))
}

/// The name the server kept (its answer's `settings.title`).
pub fn renamed(j: &Value) -> Option<String> {
    j.get("settings").str_of("title").map(|t| t.chars().take(TITLE_MAX).collect())
}

/// The console's page for one session. Only an address the app reached itself, and a session id of
/// the server's own alphabet (console.js `route`): nothing else goes into a browser.
pub fn console_session_url(base: &str, sid: &str) -> Option<String> {
    let u = super::url::Url::parse(base)?;
    if !matches!(u.scheme.as_str(), "http" | "https") || sid.is_empty() || sid.len() > 64 || !sid.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-') {
        return None;
    }
    Some(format!("{}/admin/#sessions/{}/members", u.server_base(), sid))
}

/// An error as the Server page says it: the route's own message first.
pub fn err_words(e: &ApiErr) -> String {
    if e.message.is_empty() || e.message == super::admin::KEY_STALE {
        e.code.clone()
    } else {
        e.message.chars().take(200).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn j(s: &str) -> Value {
        eem_common::json::parse(s).unwrap()
    }

    // The answers as the server writes them (probed against server-rs on 2026-12-16).
    #[test]
    fn server_text_is_shown_without_hidden_characters() {
        let a = accounts(&j("{\"ok\":true,\"accounts\":[{\"id\":\"acc_1\",\"name\":\"Ho\u{200b}st\",\"role\":\"a\u{202e}b\"},{\"id\":\"a\u{85}x\",\"name\":\"y\"}]}")).unwrap();
        assert_eq!((a[0].name.as_str(), a[0].role.as_str(), a[0].id.as_str()), ("Host", "ab", "acc_1"));
        assert_eq!(a.len(), 1, "an id with a hidden character is not sent back altered: the row is dropped");
        let r = reset(&j("{\"ok\":true,\"settings\":{},\"defaults\":{},\"reset\":[\"\u{85}x\",\"\u{200b}\"]}"));
        if let Some(r) = r {
            assert_eq!(r.reset, vec!["x".to_string()]);
        }
    }

    #[test]
    fn reads_the_console_answers() {
        let m = me(&j(r#"{"ok":true,"who":{"kind":"owner","role":"owner","name":"owner"}}"#)).unwrap();
        assert!(m.owner() && m.admin());
        let acc = me(&j(r#"{"ok":true,"who":{"kind":"account","role":"moderator","name":"Pat","id":"acc_1"}}"#)).unwrap();
        assert!(!acc.owner() && !acc.admin());
        assert_eq!(me(&j(r#"{"error":"not-found"}"#)), None);

        let l = live(&j(r#"{"ok":true,"settings":{"requirePassword":false,"maxSessions":1000,"maxPlayers":20,"maxDataMb":0},"defaults":{"requirePassword":false,"maxSessions":1000,"maxPlayers":128,"maxDataMb":0},"changed":["maxPlayers"],"dataBytes":512}"#)).unwrap();
        assert_eq!((l.now.max_players, l.start.max_players, l.changed.clone(), l.data_bytes), (20, 128, vec!["maxPlayers".to_string()], 512));

        let r = reset(&j(r#"{"ok":true,"settings":{"requirePassword":false,"maxSessions":1000,"maxPlayers":128,"maxDataMb":0},"defaults":{"maxPlayers":128},"changed":[],"reset":["requirePassword","maxPlayers"],"backup":"C:\\d\\console\\server-settings.json.bak","kept":["sessions"]}"#)).unwrap();
        assert_eq!(r.reset, vec!["requirePassword".to_string(), "maxPlayers".into()]);
        assert!(r.backup.ends_with(".bak"));

        let k = new_key(&j(r#"{"ok":true,"adminKey":"343894eeefa3185be9636490d9182ad57c853325e4748df0","files":["C:\\h\\admin.token"],"survivesRestart":true}"#)).unwrap();
        assert!(k.survives_restart && k.files.len() == 1);
        assert!(!format!("{:?}", k).contains("3438"), "the key has no Debug form");
        assert!(key_file_written(&k.files, &["c:/h/admin.token".into()]) && !key_file_written(&k.files, &["C:\\other\\admin.token".into()]));
        assert_eq!(new_key(&j(r#"{"adminKey":"a b"}"#)), None);
    }

    #[test]
    fn live_limits_send_only_what_changed() {
        let before = Limits { require_password: false, max_sessions: 0, max_players: 128, max_data_mb: 0 };
        assert_eq!(limits_body(&before, &before), None);
        let mut after = before.clone();
        after.max_players = 20;
        assert_eq!(eem_common::json::stringify(&limits_body(&before, &after).unwrap()), r#"{"settings":{"maxPlayers":20}}"#);
        // "No limit" (0) unchanged is never sent; asked for, it is a value like another.
        assert_eq!(limits_problem(&before, &after), None);
        let mut back = Limits { max_sessions: 10, ..before.clone() };
        let was = back.clone();
        back.max_sessions = 0;
        assert_eq!(limits_problem(&was, &back), None);
        back.max_sessions = 100_001;
        assert_eq!(limits_problem(&was, &back), Some("app.server.live.err.sessions"));
        after.max_players = 300;
        assert_eq!(limits_problem(&before, &after), Some("app.server.live.err.players"));
    }

    #[test]
    fn accounts_and_invites() {
        let a = accounts(&j(r#"{"ok":true,"accounts":[{"id":"acc_a8","name":"Pat","role":"moderator","createdAt":1,"createdBy":"owner (admin key)","disabled":false,"lastUsedAt":null,"active":false,"invitePending":true,"inviteExpiresAt":1797565850530}]}"#)).unwrap();
        assert_eq!((a[0].name.as_str(), a[0].last_used_at, account_state(&a[0])), ("Pat", 0, "app.acct.state.invited"));
        assert_eq!(eem_common::json::stringify(&create_body(" Pat ", "admin")), r#"{"action":"create","name":"Pat","role":"admin"}"#);
        assert_eq!(eem_common::json::stringify(&account_body("role", "acc_1", Some("moderator"))), r#"{"action":"role","id":"acc_1","role":"moderator"}"#);
        let ans = j(r#"{"ok":true,"account":{"id":"acc_a8","name":"Pat"},"invite":"eemi_a0a0781d577d0b7ff60547a9bb58bd2437c6ab5ff65bd6e03d2501ce7f338272","inviteExpiresAt":1797565850530}"#);
        let i = invite(&ans, ("lan", "http://192.168.1.20:8090".into())).unwrap();
        assert_eq!(i.link.0, "http://192.168.1.20:8090/admin/#invite=eemi_a0a0781d577d0b7ff60547a9bb58bd2437c6ab5ff65bd6e03d2501ce7f338272");
        assert!(!format!("{:?}", i).contains("eemi_"));
        assert_eq!(invite(&j(r#"{"invite":"x/../y"}"#), ("lan", "http://h".into())), None);

        let mut h = super::super::hosting::Hosting::default();
        h.server.lan_addrs = vec!["192.168.1.20".into()];
        assert_eq!(reach(&h, 8090), ("lan", "http://192.168.1.20:8090".into()));
        h.tunnel.state = "up".into();
        h.tunnel.url = "wss://a-b-c.trycloudflare.com".into();
        assert_eq!(reach(&h, 8090), ("tunnel", "https://a-b-c.trycloudflare.com".into()));
    }

    #[test]
    fn people_marks_and_session_names() {
        let m = marks(&j(r#"{"ok":true,"people":[{"id":"c1","names":["Pat"],"status":"new","visits":1},{"id":"c2","status":"unverified","note":"<b>x</b>"},{"id":"c3","status":"verified"}],"total":3}"#)).unwrap();
        assert_eq!(m["c1"].word(), ("app.people.new", false));
        assert_eq!(m["c2"].word(), ("app.people.unverified", true));
        assert_eq!(m["c3"].word(), ("app.people.verified", false));
        assert_eq!(m["c1"].person, "c1", "an older server: the id is the client id");
        // Today's rows: the person's own id beside the member's client id; a status with no record has
        // an empty person id (nothing to forget).
        let m = marks(&j(r#"{"ok":true,"people":[{"id":"per_ab","clientId":"cli_1","status":"known"},{"id":"","clientId":"cli_2","status":"new"}]}"#)).unwrap();
        assert_eq!((m["cli_1"].person.as_str(), m["cli_2"].person.as_str()), ("per_ab", ""));
        assert_eq!(marks(&j(r#"{"error":"not-found"}"#)), None);
        assert_eq!(eem_common::json::stringify(&forget_body("c1")), r#"{"action":"forget","id":"c1"}"#);

        assert_eq!(clean_title("  Night\u{7} raid "), Some("Night raid".into()));
        assert_eq!(clean_title("   "), None);
        assert_eq!(clean_title(&"x".repeat(80)).unwrap().len(), TITLE_MAX);
        assert_eq!(eem_common::json::stringify(&rename_body("s1", "Bravo")), r#"{"sessionId":"s1","settings":{"title":"Bravo"}}"#);
        assert_eq!(renamed(&j(r#"{"ok":true,"settings":{"title":"Bravo"}}"#)).as_deref(), Some("Bravo"));

        assert_eq!(console_session_url("http://127.0.0.1:8090", "sess_1").as_deref(), Some("http://127.0.0.1:8090/admin/#sessions/sess_1/members"));
        assert_eq!(console_session_url("https://eem.example.org/eem/", "s-2").as_deref(), Some("https://eem.example.org/eem/admin/#sessions/s-2/members"));
        assert_eq!(console_session_url("http://h:8090", "a/b"), None);
        assert_eq!(console_session_url("javascript:alert(1)", "s"), None);
    }
}
