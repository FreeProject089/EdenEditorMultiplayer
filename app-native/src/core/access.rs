//! Who may come in (docs/dev/protocol.md "Who may come in", docs/dev/server.md "How do I keep a
//! session or the server to the people I choose?"): the lock and the allow-list of the whole server
//! and of one session, as the app reads them, asks for them and says them. Shapes are those of
//! server-rs/src/access.rs. A list invite (`eeml_` + 64 hex) is shown once and is a `Secret`: no
//! Debug form, never in a log line, never on disk but in the launch order the game reads and deletes.
use super::admin::{ApiErr, Secret};
use eem_common::json::{Obj, Value};

/// The server announces both in `features` (/v1/health, /admin/api/capabilities): nothing of this is
/// shown to an older server.
pub fn supported(features: &[String]) -> bool {
    features.iter().any(|f| f == "lock") && features.iter().any(|f| f == "allowList")
}

/// One person on a list: the server's id for them (`per_` + 16 hex), the name they had when added,
/// when and by whom.
#[derive(Clone, Debug, PartialEq, Default)]
pub struct Listed {
    pub person: String,
    pub name: String,
    pub added_at: i64,
    pub by: String,
}

/// A list as GET /admin/api/server/allow or /admin/api/session/allow answers it.
#[derive(Clone, Debug, PartialEq, Default)]
pub struct Gate {
    pub locked: bool,
    pub allow_list: bool,
    pub people: Vec<Listed>,
    /// How many invites are live (their text is shown once, at their making).
    pub invites: i64,
}

/// A person id as the server makes them. Anything else is not sent back (an id altered for display
/// would name someone else).
pub fn person_ok(id: &str) -> bool {
    id.len() == 20 && id.starts_with("per_") && id[4..].bytes().all(|b| b.is_ascii_hexdigit())
}

fn line(v: &Value, k: &str, max: usize) -> String {
    eem_common::text::line(v.str_of(k).unwrap_or(""), max)
}

/// None: not a list answer.
pub fn gate(j: &Value) -> Option<Gate> {
    let people = j.get("people").as_arr()?;
    Some(Gate {
        locked: j.get("locked").as_bool().unwrap_or(false),
        allow_list: j.get("allowList").as_bool().unwrap_or(false),
        people: people
            .iter()
            .take(500)
            .filter_map(|p| {
                let id = p.str_of("personId").unwrap_or("");
                person_ok(id).then(|| Listed { person: id.to_string(), name: line(p, "name", 48), added_at: p.get("addedAt").as_f64().filter(|x| x.is_finite()).unwrap_or(0.0) as i64, by: line(p, "by", 64) })
            })
            .collect(),
        invites: j.get("invites").as_f64().filter(|x| x.is_finite() && *x >= 0.0).unwrap_or(0.0) as i64,
    })
}

/// A list invite's text: `eeml_` + 64 lower-case hex.
pub fn invite_ok(s: &str) -> bool {
    s.len() == 69 && s.starts_with("eeml_") && s[5..].bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// The invite in an `invite` answer, with when it expires. None: no invite, or not shaped like one.
pub fn made_invite(j: &Value) -> Option<(Secret, i64)> {
    let t = j.str_of("invite")?.trim();
    invite_ok(t).then(|| (Secret(t.to_string()), j.get("expiresAt").as_f64().filter(|x| x.is_finite()).unwrap_or(0.0) as i64))
}

/// A list invite somewhere in pasted text (a join's invite field may hold the address, the code and
/// the list invite together): the first `eeml_` token, lower-cased.
pub fn invite_in(text: &str) -> Option<String> {
    text.split(|c: char| c.is_whitespace() || c == ',' || c == ';' || c == '"' || c == '\'' || c == '#' || c == '=' || c == '/' || c == '?' || c == '&')
        .map(|t| t.trim_matches(|c: char| !c.is_ascii_alphanumeric() && c != '_').to_ascii_lowercase())
        .find(|t| invite_ok(t))
}

/// The two gates, by their settings name.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Switch {
    Lock,
    List,
}

impl Switch {
    pub fn wire(self) -> &'static str {
        match self {
            Switch::Lock => "locked",
            Switch::List => "allowList",
        }
    }
}

/// The server's switch: `POST /admin/api/server/settings`.
pub fn server_switch_body(s: Switch, on: bool) -> Value {
    Value::Obj(Obj::new().with("settings", Value::Obj(Obj::new().with(s.wire(), on))))
}

/// A session's switch: `POST /admin/api/session/settings`, nothing else of the session changes.
pub fn session_switch_body(sid: &str, s: Switch, on: bool) -> Value {
    Value::Obj(Obj::new().with("sessionId", sid).with("settings", Value::Obj(Obj::new().with(s.wire(), on))))
}

/// What a list route is asked: add, remove, invite or revoke. `sid` empty: the server's list.
pub fn allow_body(sid: &str, action: &str, client: Option<&str>, person: Option<&str>) -> Value {
    let mut o = Obj::new();
    if !sid.is_empty() {
        o.set("sessionId", sid.into());
    }
    o.set("action", action.into());
    if let Some(c) = client {
        o.set("clientId", c.into());
    }
    if let Some(p) = person {
        o.set("personId", p.into());
    }
    Value::Obj(o)
}

/// The session's list route with its id in the query.
pub fn session_allow_path(sid: &str) -> String {
    format!("/admin/api/session/allow?sessionId={}", super::admin::q(sid))
}

/// What a caller is offered, from /me's role (docs/dev/server.md, the table of who does what).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub struct Offers {
    /// Reads the list at all.
    pub see: bool,
    /// Turns a lock or a list on, takes people off, withdraws invites.
    pub tighten: bool,
    /// Turns a lock or a list off, adds people, makes invites.
    pub loosen: bool,
    /// Adds a person by their id from the people record (not only a member by client id).
    pub by_person: bool,
}

/// `server`: the server's own lock and list (moderators read them, admins change them); else one
/// session's (moderators make it stricter, never looser). `role` is /me's: owner, admin, moderator
/// or host (a pass on its own session).
pub fn offers(role: &str, server: bool) -> Offers {
    match (role, server) {
        ("owner" | "admin", _) => Offers { see: true, tighten: true, loosen: true, by_person: true },
        ("moderator", true) => Offers { see: true, ..Offers::default() },
        ("moderator", false) => Offers { see: true, tighten: true, ..Offers::default() },
        ("host", false) => Offers { see: true, tighten: true, loosen: true, by_person: false },
        _ => Offers::default(),
    }
}

/// Turning a list on with nobody on it keeps every newcomer out: asked first (the owner must not
/// lock themselves out by accident).
pub fn empty_list_warning(s: Switch, on: bool, g: &Gate) -> bool {
    s == Switch::List && on && g.people.is_empty()
}

/// A gate's refusal (and a list route's), as an i18n key. `rate-limited` is the list's own only
/// where the caller knows it came from a list route (`list_rate`).
pub fn err_key(e: &ApiErr) -> Option<&'static str> {
    Some(match e.code.as_str() {
        "not-listed" => "app.access.err.notListed",
        "server-locked" => "app.access.err.serverLocked",
        "session-locked" => "app.access.err.sessionLocked",
        "allow-full" => "app.access.err.full",
        "not-verified" => "app.access.err.notVerified",
        "unknown-client" => "app.access.err.unknownClient",
        "unknown-person" => "app.access.err.unknownPerson",
        "people-full" => "app.access.err.peopleFull",
        _ => return None,
    })
}

/// A read made with the join code alone, refused by a gate: from another machine a locked or
/// listed session's content reads only beside a seat (`x-eem-client`, `x-eem-token`).
pub fn read_err_key(e: &ApiErr) -> Option<&'static str> {
    match e.code.as_str() {
        "session-locked" => Some("app.access.err.readLocked"),
        "not-listed" => Some("app.access.err.readListed"),
        "server-locked" => Some("app.access.err.readServerLocked"),
        _ => None,
    }
}

/// A list route's refusal in words: its own codes, the brake on invites, a moderator asking to let
/// someone in.
pub fn list_err_key(e: &ApiErr) -> Option<&'static str> {
    match e.code.as_str() {
        "rate-limited" | "http-429" => Some("app.access.err.rate"),
        "not-allowed" | "http-403" => Some("app.access.err.notAllowed"),
        _ => err_key(e),
    }
}

/// A new session or an import as a new session refused by the server's gates: the words say where
/// one may still be made from.
pub fn create_err_key(e: &ApiErr) -> Option<&'static str> {
    match e.code.as_str() {
        "server-locked" => Some("app.access.err.newLocked"),
        "not-listed" => Some("app.access.err.newListed"),
        _ => None,
    }
}

/// What `POST /v1/join` says of the gates, before the game connects.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub struct JoinGates {
    pub locked: bool,
    pub allow_list: bool,
    pub server_locked: bool,
    pub server_allow_list: bool,
}

pub fn join_gates(j: &Value) -> JoinGates {
    let b = |k: &str| j.get(k).as_bool().unwrap_or(false);
    JoinGates { locked: b("locked"), allow_list: b("allowList"), server_locked: b("serverLocked"), server_allow_list: b("serverAllowList") }
}

/// Why a join may be turned away, as an i18n key, asked before Arma starts. None: nothing in the
/// way, or the app holds the host seat it reserved (a seat is a slot: it passes every gate). A
/// member already in gets back in through the game's own slot, which the app cannot see: so this is
/// a question ("Join anyway"), never a refusal.
pub fn join_warning(g: JoinGates, has_invite: bool, has_seat: bool) -> Option<&'static str> {
    if has_seat {
        return None;
    }
    if g.server_locked || g.locked {
        return Some(if g.server_locked { "app.access.join.serverLocked" } else { "app.access.join.locked" });
    }
    match (g.allow_list, g.server_allow_list, has_invite) {
        (true, true, _) => Some("app.access.join.bothLists"),
        (true, false, false) | (false, true, false) => Some("app.access.join.listed"),
        _ => None,
    }
}

/// A short mark for a session that turns newcomers away (the Sessions list), as an i18n key.
pub fn mark(locked: bool, listed: bool) -> Option<&'static str> {
    match (locked, listed) {
        (true, _) => Some("app.access.mark.locked"),
        (false, true) => Some("app.access.mark.listed"),
        _ => None,
    }
}

/// A session's lock and list as its settings carry them (GET /admin/api/session/settings).
pub fn session_flags(j: &Value) -> (bool, bool) {
    let s = j.get("settings");
    (s.get("locked").as_bool().unwrap_or(false), s.get("allowList").as_bool().unwrap_or(false))
}

/// A person the server knows and can put on its list by id: (person id, name, proven). Only ids of
/// the server's alphabet; `protected` people hold an identity secret and can prove they are them.
pub fn known_people(j: &Value) -> Vec<(String, String, bool)> {
    j.get("people")
        .as_arr()
        .map(|a| {
            a.iter()
                .take(500)
                .filter_map(|p| {
                    let id = p.str_of("id").unwrap_or("");
                    let name = p.get("names").as_arr().and_then(|n| n.first()).and_then(|n| n.as_str()).unwrap_or("");
                    person_ok(id).then(|| (id.to_string(), eem_common::text::line(name, 48), p.get("protected").as_bool().unwrap_or(false)))
                })
                .collect()
        })
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    fn j(s: &str) -> Value {
        eem_common::json::parse(s).unwrap()
    }
    fn err(code: &str) -> ApiErr {
        ApiErr { code: code.into(), message: String::new(), data: Value::Null }
    }
    const INV: &str = "eeml_0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    // As server-rs/src/access.rs writes them (list_json, allow_route).
    #[test]
    fn reads_a_list_and_its_invite() {
        let g = gate(&j(r#"{"ok":true,"sessionId":"s","locked":false,"allowList":true,"people":[{"personId":"per_0123456789abcdef","name":"An​n","addedAt":1797000000000,"by":"Host"},{"personId":"cli_1","name":"x"}],"invites":1}"#)).unwrap();
        assert_eq!((g.locked, g.allow_list, g.invites, g.people.len()), (false, true, 1, 1), "a client id is never a listed person");
        assert_eq!((g.people[0].name.as_str(), g.people[0].added_at), ("Ann", 1_797_000_000_000));
        assert_eq!(gate(&j(r#"{"ok":false,"error":"x"}"#)), None);
        let a = j(&format!(r#"{{"ok":true,"people":[],"invites":1,"invite":"{INV}","expiresAt":1797600000000}}"#));
        let (s, until) = made_invite(&a).unwrap();
        assert_eq!((s.0.as_str(), until), (INV, 1_797_600_000_000));
        assert!(!format!("{:?}", s).contains("eeml_"), "no Debug form");
        assert_eq!(made_invite(&j(r#"{"invite":"eeml_zz"}"#)), None);
    }

    #[test]
    fn finds_a_list_invite_in_pasted_text() {
        assert_eq!(invite_in(&format!("ws://203.0.113.4:8090/ABCD12 {}", INV.to_uppercase())).as_deref(), Some(INV));
        assert_eq!(invite_in(&format!("invite: \"{INV}\".")).as_deref(), Some(INV));
        assert_eq!(invite_in(&format!("http://h/admin/#invite={INV}")).as_deref(), Some(INV));
        assert_eq!(invite_in("ws://h:8090/ABCD12"), None);
        assert_eq!(invite_in(&INV[..60]), None, "cut short is no invite");
    }

    #[test]
    fn bodies_carry_only_what_is_asked() {
        let s = |v: Value| eem_common::json::stringify(&v);
        assert_eq!(s(server_switch_body(Switch::Lock, true)), r#"{"settings":{"locked":true}}"#);
        assert_eq!(s(session_switch_body("s1", Switch::List, false)), r#"{"sessionId":"s1","settings":{"allowList":false}}"#);
        assert_eq!(s(allow_body("", "add", None, Some("per_0123456789abcdef"))), r#"{"action":"add","personId":"per_0123456789abcdef"}"#);
        assert_eq!(s(allow_body("s1", "add", Some("cli_1"), None)), r#"{"sessionId":"s1","action":"add","clientId":"cli_1"}"#);
        assert_eq!(s(allow_body("s1", "revoke", None, None)), r#"{"sessionId":"s1","action":"revoke"}"#);
        assert_eq!(session_allow_path("s 1"), "/admin/api/session/allow?sessionId=s%201");
    }

    /// The table of docs/dev/server.md: a moderator closes, never opens; reads the server's list only.
    #[test]
    fn what_each_role_is_offered() {
        let m = offers("moderator", false);
        assert!(m.see && m.tighten && !m.loosen && !m.by_person);
        assert_eq!(offers("moderator", true), Offers { see: true, ..Offers::default() });
        assert!(offers("admin", true).loosen && offers("owner", false).by_person);
        let h = offers("host", false);
        assert!(h.loosen && !h.by_person, "a pass adds members of its session, not people by id");
        assert_eq!(offers("host", true), Offers::default());
        assert_eq!(offers("", false), Offers::default());
    }

    #[test]
    fn a_list_switched_on_empty_is_asked_first() {
        let empty = Gate::default();
        assert!(empty_list_warning(Switch::List, true, &empty));
        assert!(!empty_list_warning(Switch::List, false, &empty));
        assert!(!empty_list_warning(Switch::Lock, true, &empty));
        let one = Gate { people: vec![Listed { person: "per_0123456789abcdef".into(), ..Listed::default() }], ..Gate::default() };
        assert!(!empty_list_warning(Switch::List, true, &one));
    }

    #[test]
    fn every_refusal_has_its_words() {
        for c in ["not-listed", "server-locked", "session-locked", "allow-full", "not-verified", "unknown-client", "unknown-person"] {
            assert!(err_key(&err(c)).is_some(), "{c}");
            assert!(crate::core::admin::limit_key(&err(c)).is_some(), "{c} through limit_key");
        }
        assert_eq!(list_err_key(&err("rate-limited")), Some("app.access.err.rate"));
        assert_eq!(list_err_key(&err("not-allowed")), Some("app.access.err.notAllowed"));
        assert_eq!(err_key(&err("rate-limited")), None, "elsewhere the general brake says it");
        assert_eq!(create_err_key(&err("server-locked")), Some("app.access.err.newLocked"));
        assert_eq!(create_err_key(&err("not-listed")), Some("app.access.err.newListed"));
        // A read with the code alone, refused by a gate, says which gate; people-full says who makes room.
        assert_eq!(read_err_key(&err("session-locked")), Some("app.access.err.readLocked"));
        assert_eq!(read_err_key(&err("not-listed")), Some("app.access.err.readListed"));
        assert_eq!(read_err_key(&err("server-locked")), Some("app.access.err.readServerLocked"));
        assert_eq!(read_err_key(&err("admin-denied")), None);
        assert_eq!(err_key(&err("people-full")), Some("app.access.err.peopleFull"));
        assert_eq!(list_err_key(&err("people-full")), Some("app.access.err.peopleFull"));
        for l in 0..crate::gen::i18n::LANGS.len() {
            for k in ["app.access.err.notListed", "app.access.err.rate", "app.access.err.newListed", "app.access.join.bothLists", "app.access.err.peopleFull", "app.access.err.readLocked", "app.access.err.readListed", "app.access.err.readServerLocked", "app.join.banned", "app.join.rate"] {
                assert!(!crate::ui::tr::t(l, k).starts_with("app."), "{k} in language {l}");
            }
        }
    }

    #[test]
    fn a_join_is_asked_about_before_arma_starts() {
        let g = join_gates(&j(r#"{"ok":true,"sessionId":"s","locked":false,"allowList":true,"serverLocked":false,"serverAllowList":false}"#));
        assert_eq!(join_warning(g, false, false), Some("app.access.join.listed"));
        assert_eq!(join_warning(g, true, false), None, "an invite opens one list");
        assert_eq!(join_warning(g, false, true), None, "the app's own seat passes");
        let both = JoinGates { allow_list: true, server_allow_list: true, ..g };
        assert_eq!(join_warning(both, true, false), Some("app.access.join.bothLists"));
        assert_eq!(join_warning(JoinGates { locked: true, ..JoinGates::default() }, true, false), Some("app.access.join.locked"));
        assert_eq!(join_warning(JoinGates { server_locked: true, ..JoinGates::default() }, false, false), Some("app.access.join.serverLocked"));
        assert_eq!(join_warning(join_gates(&j(r#"{"ok":true}"#)), false, false), None, "an older server says nothing");
        assert_eq!((mark(true, true), mark(false, true), mark(false, false)), (Some("app.access.mark.locked"), Some("app.access.mark.listed"), None));
        assert_eq!(session_flags(&j(r#"{"ok":true,"settings":{"locked":true,"allowList":false}}"#)), (true, false));
    }

    #[test]
    fn known_people_are_those_the_server_can_list() {
        let p = known_people(&j(r#"{"ok":true,"people":[{"id":"per_0123456789abcdef","names":["Ann","A"],"protected":true},{"id":"cli_7","names":["Old"]},{"id":"per_fedcba9876543210","names":[],"protected":false}],"total":3}"#));
        assert_eq!(p, vec![("per_0123456789abcdef".into(), "Ann".into(), true), ("per_fedcba9876543210".into(), String::new(), false)]);
        assert!(supported(&["lock".into(), "allowList".into()]) && !supported(&["lock".into()]));
    }
}
