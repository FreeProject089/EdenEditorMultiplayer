//! Lobby rules: roles, permissions, join checks (port of lobby.ts). Pure logic, no sockets.

use crate::json::{js_slice_to, js_string, num_to_string, Obj, Value};
use crate::limits::token_matches;
use crate::presence::client_color;
use crate::protocol::{eem_major, js_trim, missing_mods, normalize_code, sanitize_mod_list, valid_code, valid_role, EEM_VERSION};
use crate::session::{verify_password, Session, SessionStore};

/// Role of `client_id` in the session, or None if unknown/absent (an empty id is absent).
pub fn role_of<'a>(session: &'a Session, client_id: Option<&str>) -> Option<&'a str> {
    let id = client_id.filter(|s| !s.is_empty())?;
    session.clients.get(id).map(|c| c.role.as_str())
}

pub fn is_privileged(session: &Session, client_id: Option<&str>) -> bool {
    matches!(role_of(session, client_id), Some("host") | Some("admin"))
}

/// Can this client perform an action gated by permission `perm`? Like the TS
/// (`perms[perm] !== false`), a permission key that is not set is allowed.
pub fn can_do(session: &Session, client_id: Option<&str>, perm: &str) -> bool {
    match role_of(session, client_id) {
        None => false,
        Some("host") | Some("admin") => true,
        Some("viewer") => false,
        Some(_) => session.settings.permissions.get(perm) != Some(&Value::Bool(false)),
    }
}

pub fn connected_count(session: &Session) -> usize {
    session.clients.values().filter(|c| c.connected).count()
}

/// Sanitized lobby.state broadcast payload (no password material).
pub fn public_lobby_state(session: &Session) -> Value {
    let clients: Vec<Value> = session
        .clients
        .iter()
        .map(|(id, c)| {
            let last_seen = if c.last_seen.is_nan() { 0.0 } else { c.last_seen };
            Value::Obj(
                Obj::new()
                    .with("clientId", id.as_str())
                    .with("name", c.name.as_str())
                    .with("role", c.role.as_str())
                    .with("ready", c.ready)
                    .with("connected", c.connected)
                    .with("lastSeen", last_seen)
                    .with("color", client_color(session, id))
                    .with_opt("detached", if c.detached { Some(Value::Bool(true)) } else { None }),
            )
        })
        .collect();
    let now = crate::limits::now_ms();
    let bans: Vec<Value> = session
        .bans
        .iter()
        .filter(|b| b.until > now)
        .map(|b| Value::Obj(Obj::new().with("clientId", b.client_id.as_str()).with("name", b.name.as_str()).with("until", b.until)))
        .collect();
    let tp = match &session.test_proposal {
        Some(t) => Value::Obj(
            Obj::new()
                .with("id", t.id.as_str())
                .with("mode", t.mode.as_str())
                .with("from", t.from.as_str())
                .with("fromName", t.from_name.as_str())
                .with("accept", Value::Arr(t.accept.iter().map(Value::from).collect()))
                .with("decline", Value::Arr(t.decline.iter().map(Value::from).collect()))
                .with("atRevision", t.at_revision)
                .with("joinHint", t.join_hint.as_str()),
        ),
        None => Value::Null,
    };
    Value::Obj(
        Obj::new()
            .with("v", 1)
            .with("kind", "lobby.state")
            .with("sessionId", session.session_id.as_str())
            .with("hostId", session.host_id.clone())
            .with("settings", session.public_settings())
            .with("maxPlayers", session.settings.max_players)
            .with("clients", Value::Arr(clients))
            .with("testProposal", tp)
            // Added after Node's keys. The code: lobby.state only ever goes to the session's own
            // sockets, and a kick changes the code, so this is how the people still in learn the
            // new one (the host's invite included). The bans: who is kept out and until when,
            // without the address, which is for the console only.
            .with("code", session.code.clone())
            .with_opt("bans", if bans.is_empty() { None } else { Some(Value::Arr(bans)) }),
    )
}

/// Result of `check_join`. The TS `JoinOk.session` reference becomes `session_id` plus
/// `is_new` (the caller looks the session up, then mutates the store).
#[derive(Clone, Debug, PartialEq)]
pub enum JoinCheck {
    Ok {
        /// True when no session exists yet (implicit create via join).
        is_new: bool,
        session_id: String,
        mods: Vec<Value>,
        missing: Vec<Value>,
        /// The joiner asked to be detached (different terrain, no op traffic). None for a new session.
        detached: Option<bool>,
    },
    Fail {
        code: &'static str,
        detail: String,
        missing: Option<Vec<Value>>,
        /// On `world-mismatch`: the terrain (and mods) the session needs.
        world: Option<String>,
        required_mods: Option<Vec<Value>>,
        /// On `world-mismatch`: the session's terrain with the mod that provides it, when known.
        terrain: Option<Value>,
    },
}

impl JoinCheck {
    fn fail(code: &'static str, detail: impl Into<String>) -> JoinCheck {
        JoinCheck::Fail { code, detail: detail.into(), missing: None, world: None, required_mods: None, terrain: None }
    }
    #[cfg(test)]
    /// The TS object, minus `session` (key order as in lobby.ts).
    pub fn to_value(&self) -> Value {
        match self {
            JoinCheck::Ok { is_new, session_id, mods, missing, detached } => Value::Obj(
                Obj::new()
                    .with("ok", true)
                    .with("isNew", *is_new)
                    .with("sessionId", session_id.as_str())
                    .with("mods", Value::Arr(mods.clone()))
                    .with("missing", Value::Arr(missing.clone()))
                    .with_opt("detached", detached.map(Value::Bool)),
            ),
            JoinCheck::Fail { code, detail, missing, world, required_mods, terrain } => Value::Obj(
                Obj::new()
                    .with("ok", false)
                    .with("code", *code)
                    .with("detail", detail.as_str())
                    .with_opt("world", world.clone().map(Value::Str))
                    .with_opt("requiredMods", required_mods.clone().map(Value::Arr))
                    .with_opt("missing", missing.clone().map(Value::Arr))
                    .with_opt("terrain", terrain.clone()),
            ),
        }
    }
}

/// `m.version || ''` and friends: the value itself when truthy.
fn or_empty(v: &Value) -> Value {
    if v.truthy() {
        v.clone()
    } else {
        Value::from("")
    }
}

/// Pure admission check: resolves by code/id, then applies the version gate, password,
/// capacity, terrain and mod checks. Does NOT mutate. `max_players_cap` is the TS
/// `store.maxPlayersCap` (the Rust SessionStore has no such field); None, 0 or NaN mean 256.
pub fn check_join(store: &SessionStore, msg: &Value, max_players_cap: Option<f64>) -> JoinCheck {
    let code = normalize_code(msg.get("code"));
    let session: Option<&Session> = if !code.is_empty() {
        if !valid_code(&Value::from(code.as_str())) {
            return JoinCheck::fail("bad-code", "code format");
        }
        match store.id_by_code(&code).and_then(|id| store.get(&id)) {
            Some(s) => Some(s),
            None => return JoinCheck::fail("bad-code", "unknown code"),
        }
    } else {
        let sid = crate::json::js_string_or_empty(msg.get("sessionId"));
        if sid.is_empty() {
            return JoinCheck::fail("join-missing-ids", "sessionId or code required");
        }
        store.get(&sid)
    };

    // EEM addon version gate (major must match; absent = legacy client, allowed).
    if let Some(ev) = msg.get_opt("eemVersion") {
        if ev.as_str() != Some("") {
            let got = eem_major(ev);
            let want = eem_major(&Value::from(EEM_VERSION));
            if got.is_none() || got != want {
                let want_s = want.map(|w| w.to_string()).unwrap_or_else(|| "null".into());
                return JoinCheck::fail("incompatible-eem", format!("client {}, server wants major {} (server {})", js_string(ev), want_s, EEM_VERSION));
            }
        }
    }

    let requested_id = crate::json::js_string_or_empty(msg.get("sessionId"));
    let mods = sanitize_mod_list(msg.get("mods"));

    let Some(session) = session else {
        // Implicit create via join (back-compat): brand-new session.
        return JoinCheck::Ok { is_new: true, session_id: requested_id, mods, missing: vec![], detached: None };
    };
    let session_id = session.session_id.clone();
    let client_id = msg.get("clientId").as_str();

    // Password gate. A member presenting the resume token issued to its clientId already passed it
    // (preview, dropped socket, Rejoin); a kicked member has no record, so is not re-admitted.
    let back = client_id.and_then(|id| session.clients.get(id));
    let resumed = back.map(|b| token_matches(msg.get("resumeToken").as_str(), Some(b.token_hash.as_str()))).unwrap_or(false);
    if let Some((salt, hash)) = &session.settings.password {
        if !resumed {
            // Cut at 128 characters as Node does, so a megabyte "password" costs no more to hash.
            let attempt = msg.get("password").as_str().map(|p| js_slice_to(p, 128)).unwrap_or("");
            if !verify_password(attempt, salt, hash) {
                return JoinCheck::fail("wrong-password", "incorrect session password");
            }
        }
    }
    // Capacity (rejoining clients don't consume a slot).
    let rejoin = client_id.map(|id| session.clients.contains(id)).unwrap_or(false);
    let srv_cap = match max_players_cap {
        Some(c) if c != 0.0 && !c.is_nan() => c,
        _ => 256.0,
    };
    let eff_max = (session.settings.max_players as f64).min(srv_cap);
    if !rejoin && connected_count(session) as f64 >= eff_max {
        return JoinCheck::fail("session-full", format!("max {} players", num_to_string(eff_max)));
    }
    // Terrain check, only when both sides state a world (older clients send none).
    let want_world = msg.get("world").as_str().map(js_trim).unwrap_or("");
    let st = &session.settings;
    let have_world = if !st.world.is_empty() { st.world.as_str() } else { st.map.as_str() };
    // A detached joiner exchanges no ops, so terrain and mods do not matter to it.
    let detached = msg.get("detached") == &Value::Bool(true);
    if !detached && !want_world.is_empty() && !have_world.is_empty() && want_world.to_lowercase() != have_world.to_lowercase() {
        return JoinCheck::Fail {
            code: "world-mismatch",
            detail: format!("this session is on terrain \"{}\", you have \"{}\"", have_world, want_world),
            missing: None,
            world: Some(have_world.to_string()),
            required_mods: Some(st.required_mods.clone()),
            terrain: Some(session.terrain_info(have_world)),
        };
    }
    let missing = missing_mods(&st.required_mods, &mods);
    if !detached && st.enforce_mods && !missing.is_empty() {
        let names: Vec<String> = missing
            .iter()
            .map(|m| match m.get("name") {
                Value::Null => String::new(),
                v => js_string(v),
            })
            .collect();
        return JoinCheck::Fail {
            code: "missing-mods",
            detail: names.join(", "),
            missing: Some(
                missing
                    .iter()
                    .map(|m| {
                        Value::Obj(
                            Obj::new()
                                .with("name", m.get("name").clone())
                                .with("version", or_empty(m.get("version")))
                                .with("workshopId", or_empty(m.get("workshopId"))),
                        )
                    })
                    .collect(),
            ),
            world: None,
            required_mods: None,
            terrain: None,
        };
    }
    JoinCheck::Ok { is_new: false, session_id, mods, missing, detached: Some(detached) }
}

/// Validate a role assignment. None if allowed, else the error code. The host may assign any
/// role, including host (it then becomes admin), but cannot demote itself. An admin may only move
/// plain members between editor and viewer: never the host, another admin or itself.
pub fn check_role_change(session: &Session, actor_id: Option<&str>, target_id: &str, role: &Value) -> Option<&'static str> {
    if !valid_role(role) {
        return Some("bad-role");
    }
    if !session.clients.contains(target_id) {
        return Some("unknown-client");
    }
    let role = role.as_str().unwrap_or("");
    match role_of(session, actor_id) {
        Some("host") => {
            // Host may assign anything, including transferring host (self becomes admin).
            if actor_id == Some(target_id) && role != "host" {
                return Some("role-denied");
            }
            None
        }
        Some("admin") => {
            if session.host_id.as_deref() == Some(target_id) {
                return Some("role-denied");
            }
            if matches!(role_of(session, Some(target_id)), Some("host") | Some("admin")) {
                return Some("role-denied");
            }
            if role != "editor" && role != "viewer" {
                return Some("role-denied");
            }
            None
        }
        _ => Some("role-denied"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::json::{parse, stringify};
    use crate::session::{hash_password, ClientRecord, TestProposal};

    fn j(s: &str) -> Value {
        parse(s).unwrap()
    }

    fn rec(name: &str, role: &str, connected: bool) -> ClientRecord {
        ClientRecord { name: name.into(), role: role.into(), connected, branch: "main".into(), ..Default::default() }
    }

    /// The store the Node fixture builds (see the fixture script in the report).
    fn fixture() -> SessionStore {
        let mut st = SessionStore::default();
        let s = st.get_or_create("s1");
        s.created_at = 1000.0;
        s.code = Some("ABCDEF".into());
        s.settings.max_players = 3;
        s.settings.world = "Altis".into();
        s.settings.enforce_mods = true;
        s.settings.required_mods = vec![j(r#"{"name":"@CBA_A3","version":"3.1","workshopId":"450814997"}"#), j(r#"{"name":"@ACE"}"#)];
        s.settings.password = Some(("00112233aabbccdd".into(), hash_password("pw", "00112233aabbccdd")));
        s.join("h", rec("Host", "host", true));
        let mut a = rec("Ad", "admin", true);
        a.color = Some("#2e3ba3".into());
        a.last_seen = 5.0;
        a.token_hash = crate::limits::hash_token("tok");
        s.clients.set("a", a);
        let mut v = rec("Vi", "viewer", false);
        v.detached = true;
        s.clients.set("v", v);
        s.clients.set("e", rec("Ed", "editor", true));
        s.settings.permissions.set("edit", Value::Bool(false));
        s.test_proposal = Some(TestProposal {
            id: "t1".into(),
            mode: "local".into(),
            from: "h".into(),
            from_name: "Host".into(),
            join_hint: String::new(),
            accept: vec!["h".into()],
            decline: vec![],
            at_revision: 7,
            snapshot_rev: None,
        });
        st.by_code.insert("ABCDEF".into(), "s1".into());
        st
    }

    #[test]
    fn roles_and_permissions() {
        let st = fixture();
        let s = st.get("s1").unwrap();
        assert_eq!(role_of(s, Some("h")), Some("host"));
        assert_eq!(role_of(s, Some("")), None);
        assert_eq!(role_of(s, None), None);
        assert!(is_privileged(s, Some("a")));
        assert!(!is_privileged(s, Some("e")));
        assert!(!can_do(s, Some("e"), "edit"));
        assert!(can_do(s, Some("e"), "undo"));
        assert!(can_do(s, Some("e"), "restore"), "on by default");
        assert!(can_do(s, Some("e"), "unknownPerm"));
        assert!(can_do(s, Some("a"), "edit"));
        assert!(!can_do(s, Some("v"), "undo"));
        assert!(!can_do(s, Some("zz"), "undo"));
        assert_eq!(connected_count(s), 3);
        // Node: checkRoleChange over the same fixture.
        let rc = |actor: Option<&str>, t: &str, r: &str| check_role_change(s, actor, t, &j(r)).unwrap_or("null");
        assert_eq!(rc(Some("h"), "e", "\"admin\""), "null");
        assert_eq!(rc(Some("h"), "h", "\"admin\""), "role-denied");
        assert_eq!(rc(Some("h"), "h", "\"host\""), "null");
        assert_eq!(rc(Some("a"), "e", "\"viewer\""), "null");
        assert_eq!(rc(Some("a"), "e", "\"admin\""), "role-denied");
        assert_eq!(rc(Some("a"), "h", "\"editor\""), "role-denied");
        assert_eq!(rc(Some("a"), "a", "\"editor\""), "role-denied");
        assert_eq!(rc(Some("e"), "v", "\"editor\""), "role-denied");
        assert_eq!(rc(None, "v", "\"editor\""), "role-denied");
        assert_eq!(rc(Some("h"), "zz", "\"editor\""), "unknown-client");
        assert_eq!(rc(Some("h"), "e", "\"boss\""), "bad-role");
        assert_eq!(rc(Some("h"), "e", "5"), "bad-role");
    }

    #[test]
    fn lobby_state_like_node() {
        let st = fixture();
        assert_eq!(stringify(&public_lobby_state(st.get("s1").unwrap())), LOBBY_STATE_NODE);
    }

    const LOBBY_STATE_NODE: &str = r##"{"v":1,"kind":"lobby.state","sessionId":"s1","hostId":"h","settings":{"maxPlayers":3,"hasPassword":true,"permissions":{"edit":false,"undo":true,"save":true,"restore":true,"test":true,"lock":true},"requiredMods":[{"name":"@CBA_A3","version":"3.1","workshopId":"450814997"},{"name":"@ACE"}],"enforceMods":true,"strictLocks":false,"allowInit":false,"compatCode":"reviewed","visibility":"public","title":"","topic":"","map":"","world":"Altis","locked":false,"allowList":false},"maxPlayers":3,"clients":[{"clientId":"h","name":"Host","role":"host","ready":false,"connected":true,"lastSeen":0,"color":"#7a2259"},{"clientId":"a","name":"Ad","role":"admin","ready":false,"connected":true,"lastSeen":5,"color":"#2e3ba3"},{"clientId":"v","name":"Vi","role":"viewer","ready":false,"connected":false,"lastSeen":0,"color":"#2c5217","detached":true},{"clientId":"e","name":"Ed","role":"editor","ready":false,"connected":true,"lastSeen":0,"color":"#9639cc"}],"testProposal":{"id":"t1","mode":"local","from":"h","fromName":"Host","accept":["h"],"decline":[],"atRevision":7,"joinHint":""},"code":"ABCDEF"}"##;

    #[test]
    fn check_join_like_node() {
        let st = fixture();
        let cases = JOIN_CASES_NODE;
        for (msg, cap, want) in cases {
            let got = stringify(&check_join(&st, &j(msg), *cap).to_value());
            // The rows were recorded on a 0.6.0 server; the refusal names whatever version this is.
            let want = want.replace("(server 0.6.0)", &format!("(server {})", EEM_VERSION));
            assert_eq!(got, want, "{msg}");
        }
    }

    // Each row: the join frame, store.maxPlayersCap, then the Node result with `session` removed.
    const JOIN_CASES_NODE: &[(&str, Option<f64>, &str)] = &[
        ("{}", None, r##"{"ok":false,"code":"join-missing-ids","detail":"sessionId or code required"}"##),
        ("{\"code\":\"abc\"}", None, r##"{"ok":false,"code":"bad-code","detail":"code format"}"##),
        ("{\"code\":\" abcdef \"}", None, r##"{"ok":false,"code":"wrong-password","detail":"incorrect session password"}"##),
        ("{\"code\":\"ZZZZZZ\"}", None, r##"{"ok":false,"code":"bad-code","detail":"unknown code"}"##),
        ("{\"sessionId\":\"nope\"}", None, r##"{"ok":true,"isNew":true,"sessionId":"nope","mods":[],"missing":[]}"##),
        ("{\"sessionId\":\"nope\",\"eemVersion\":\"1.0\"}", None, r##"{"ok":false,"code":"incompatible-eem","detail":"client 1.0, server wants major 0 (server 0.6.0)"}"##),
        ("{\"sessionId\":\"s1\",\"eemVersion\":null}", None, r##"{"ok":false,"code":"incompatible-eem","detail":"client null, server wants major 0 (server 0.6.0)"}"##),
        ("{\"sessionId\":\"s1\",\"eemVersion\":\"\"}", None, r##"{"ok":false,"code":"wrong-password","detail":"incorrect session password"}"##),
        ("{\"sessionId\":\"s1\",\"eemVersion\":{\"a\":1}}", None, r##"{"ok":false,"code":"incompatible-eem","detail":"client [object Object], server wants major 0 (server 0.6.0)"}"##),
        ("{\"sessionId\":\"s1\",\"eemVersion\":\"0.9.1\",\"password\":\"pw\"}", None, r##"{"ok":false,"code":"session-full","detail":"max 3 players"}"##),
        ("{\"sessionId\":\"s1\",\"password\":\"pw\",\"clientId\":\"e\"}", None, r##"{"ok":false,"code":"missing-mods","detail":"@CBA_A3, @ACE","missing":[{"name":"@CBA_A3","version":"3.1","workshopId":"450814997"},{"name":"@ACE","version":"","workshopId":""}]}"##),
        ("{\"sessionId\":\"s1\",\"clientId\":\"a\",\"resumeToken\":\"tok\",\"world\":\" altis \",\"mods\":[{\"name\":\"@cba_a3\"},{\"name\":\"ace\",\"version\":\"vvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvv\"},{\"name\":\"\"},{\"name\":5},null]}", None, r##"{"ok":true,"isNew":false,"sessionId":"s1","mods":[{"name":"@cba_a3","version":""},{"name":"ace","version":"vvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvv"}],"missing":[],"detached":false}"##),
        ("{\"sessionId\":\"s1\",\"clientId\":\"a\",\"resumeToken\":\"tok\",\"world\":\"Stratis\"}", None, r##"{"ok":false,"code":"world-mismatch","detail":"this session is on terrain \"Altis\", you have \"Stratis\"","world":"Altis","requiredMods":[{"name":"@CBA_A3","version":"3.1","workshopId":"450814997"},{"name":"@ACE"}],"terrain":{"world":"Altis","mod":"","workshopId":"","description":""}}"##),
        ("{\"sessionId\":\"s1\",\"clientId\":\"a\",\"resumeToken\":\"tok\",\"world\":\"Stratis\",\"detached\":true}", None, r##"{"ok":true,"isNew":false,"sessionId":"s1","mods":[],"missing":[{"name":"@CBA_A3","version":"3.1","workshopId":"450814997"},{"name":"@ACE"}],"detached":true}"##),
        ("{\"sessionId\":\"s1\",\"clientId\":\"a\",\"resumeToken\":\"bad\",\"password\":\"pw\"}", None, r##"{"ok":false,"code":"missing-mods","detail":"@CBA_A3, @ACE","missing":[{"name":"@CBA_A3","version":"3.1","workshopId":"450814997"},{"name":"@ACE","version":"","workshopId":""}]}"##),
        ("{\"sessionId\":\"s1\",\"password\":\"pw\"}", Some(2.0), r##"{"ok":false,"code":"session-full","detail":"max 2 players"}"##),
        ("{\"sessionId\":\"s1\",\"password\":\"pw\"}", Some(0.0), r##"{"ok":false,"code":"session-full","detail":"max 3 players"}"##),
        ("{\"sessionId\":\"s1\",\"password\":\"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\"}", None, r##"{"ok":false,"code":"wrong-password","detail":"incorrect session password"}"##),
        ("{\"sessionId\":5}", None, r##"{"ok":true,"isNew":true,"sessionId":"5","mods":[],"missing":[]}"##),
        ("{\"code\":5,\"sessionId\":\"s1\",\"clientId\":\"e\",\"password\":\"pw\",\"detached\":\"yes\"}", None, r##"{"ok":false,"code":"missing-mods","detail":"@CBA_A3, @ACE","missing":[{"name":"@CBA_A3","version":"3.1","workshopId":"450814997"},{"name":"@ACE","version":"","workshopId":""}]}"##),
    ];
}
