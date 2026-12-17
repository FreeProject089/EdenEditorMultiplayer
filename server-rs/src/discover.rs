//! Public lobby discovery and server version reporting (port of discover.ts). Pure logic.

use crate::json::{js_cmp, Obj, Value};
use crate::presence::js_round;
use crate::protocol::js_trim;
use crate::session::Session;
use std::cmp::Ordering;

/// Cap on the discovery list: the Eden Join tab shows ten, sorts and slices.
pub const MAX_LISTED: usize = 200;

/// A session older than this has no reason to be advertised. 6 h is deliberately generous:
/// an author may leave a scene open for a long session.
pub const MAX_AGE_MS: f64 = 6.0 * 60.0 * 60.0 * 1000.0;

/// Grace window for a session with nobody connected yet (a host still completing its handshake,
/// the launcher's create-then-connect order). After it, an empty lobby is hidden.
pub const EMPTY_GRACE_MS: f64 = 60.0 * 1000.0;

/// The TS `LobbyQuery`. `Default` is the TS `{}`.
#[derive(Clone, Debug, Default)]
pub struct LobbyQuery {
    /// Some("all") returns everything (admin/debug use); anything else is 'public', which
    /// NEVER returns a private lobby.
    pub visibility: Option<String>,
    /// Free-text filter over title, topic and host name.
    pub search: Option<String>,
    /// Hide lobbies that have no connected client. None means true.
    pub hide_empty: Option<bool>,
    /// Also list sessions older than MAX_AGE_MS (admin and creator views).
    pub ignore_age: bool,
    /// None means now.
    pub now: Option<f64>,
}

pub fn host_name(s: &Session) -> String {
    match s.host_id.as_deref().and_then(|h| s.clients.get(h)) {
        Some(c) if !c.name.is_empty() => c.name.clone(),
        // A session that lost its host still deserves a label rather than "".
        _ => "unknown host".into(),
    }
}

fn connected_count(s: &Session) -> usize {
    s.clients.values().filter(|c| c.connected).count()
}

/// EEM version reported by the host, or '' when unknown.
fn host_version(s: &Session) -> String {
    s.host_id.as_deref().and_then(|h| s.clients.get(h)).map(|c| c.eem_version.clone()).unwrap_or_default()
}

fn or_else<'a>(a: &'a str, b: &'a str) -> &'a str {
    if a.is_empty() {
        b
    } else {
        a
    }
}

/// Build the discovery list: `PublicLobby` objects, busiest first, then freshest.
///
/// Security: this feeds the public Join tab, so it never carries the join code (the only
/// credential a private lobby has). `hasPassword` drives the lock icon.
pub fn list_lobbies<'a>(sessions: impl IntoIterator<Item = &'a Session>, q: &LobbyQuery) -> Vec<Value> {
    let public_only = q.visibility.as_deref() != Some("all");
    let hide_empty = q.hide_empty != Some(false);
    let now = q.now.unwrap_or_else(crate::limits::now_ms);
    let needle = js_trim(q.search.as_deref().unwrap_or("")).to_lowercase();

    // (players, createdAt, sessionId, row)
    let mut out: Vec<(usize, f64, String, Value)> = Vec::new();
    for s in sessions {
        let st = &s.settings;
        if public_only && st.visibility != "public" {
            continue;
        }
        let players = connected_count(s);
        let age = now - s.created_at;
        if hide_empty && players == 0 && age > EMPTY_GRACE_MS {
            continue;
        }
        if age > MAX_AGE_MS && !q.ignore_age {
            continue;
        }
        let host = host_name(s);
        if !needle.is_empty() {
            let hay = format!("{} {} {}", st.title, st.topic, host).to_lowercase();
            if !hay.contains(&needle) {
                continue;
            }
        }
        let row = Obj::new()
            .with("sessionId", s.session_id.as_str())
            .with("title", st.title.as_str())
            .with("topic", st.topic.as_str())
            .with("visibility", st.visibility.as_str())
            .with("hostName", host)
            .with("players", players)
            .with("maxPlayers", st.max_players)
            .with("hasPassword", st.password.is_some())
            // Public, like hasPassword: a client can say "locked" before anyone knocks.
            .with("locked", st.locked)
            .with("allowList", st.allow_list)
            .with("revision", s.revision)
            .with("createdAt", s.created_at)
            .with("requiredMods", Value::Arr(st.required_mods.clone()))
            .with("enforceMods", st.enforce_mods)
            .with("eemVersion", host_version(s))
            // Terrain as reported by the client, relayed as is.
            .with("map", or_else(&st.map, &st.world))
            .with("world", or_else(&st.world, &st.map))
            .with("branches", s.branches.len())
            // Added after Node's keys: the terrain with the mod that provides it, when known.
            .with("terrain", s.terrain_info(or_else(&st.world, &st.map)));
        out.push((players, s.created_at, s.session_id.clone(), Value::Obj(row)));
    }

    // sessionId tiebreak keeps the order stable across refreshes.
    out.sort_by(|a, b| {
        if a.0 != b.0 {
            return b.0.cmp(&a.0);
        }
        if a.1 != b.1 {
            return b.1.partial_cmp(&a.1).unwrap_or(Ordering::Equal);
        }
        js_cmp(&a.2, &b.2)
    });
    out.into_iter().take(MAX_LISTED).map(|r| r.3).collect()
}

/// The /version answer: `{server, protocol, eem, node, platform, uptimeSec, sessions, startedAt}`.
/// `node` is the runtime string the caller reports (the TS passes process.version).
pub fn version_info(eem_version: &str, protocol_version: i64, server_version: &str, started_at: f64, session_count: usize, node_version: &str, platform: &str) -> Value {
    version_info_at(eem_version, protocol_version, server_version, started_at, session_count, node_version, platform, crate::limits::now_ms())
}

#[allow(clippy::too_many_arguments)]
pub fn version_info_at(eem_version: &str, protocol_version: i64, server_version: &str, started_at: f64, session_count: usize, node_version: &str, platform: &str, now: f64) -> Value {
    Value::Obj(
        Obj::new()
            .with("server", server_version)
            .with("protocol", protocol_version)
            .with("eem", eem_version)
            .with("node", node_version)
            .with("platform", platform)
            .with("uptimeSec", js_round((now - started_at) / 1000.0))
            .with("sessions", session_count)
            .with("startedAt", crate::logging::iso_time(started_at)),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::json::{parse, stringify};
    use crate::session::{Branch, ClientRecord};

    fn rec(name: &str, connected: bool, eem: &str) -> ClientRecord {
        ClientRecord { name: name.into(), role: "editor".into(), connected, eem_version: eem.into(), branch: "main".into(), ..Default::default() }
    }

    /// The sessions the Node fixture builds (same order, same fields).
    fn fixture() -> Vec<Session> {
        let now = 100_000_000.0;
        let mut v = Vec::new();
        let mk = |id: &str, created: f64| {
            let mut s = Session::new(id);
            s.created_at = created;
            s
        };
        let mut a = mk("a", now - 1000.0);
        a.settings.title = "Alpha Op".into();
        a.settings.topic = "coop".into();
        a.settings.map = "Altis".into();
        a.join("h", rec("Hanna", true, "0.6.0"));
        a.clients.set("x", rec("X", true, ""));
        a.settings.password = Some(("s".into(), "h".into()));
        a.settings.required_mods = vec![parse(r#"{"name":"@CBA","version":"1"}"#).unwrap()];
        a.settings.enforce_mods = true;
        a.revision = 12;
        a.branches.set("b1", Branch { name: "b1".into(), base: 0, parent: "main".into(), head: 0, seq: 0, merged: false, created_at: 0.0, by: String::new(), label: String::new(), ..Default::default() });
        v.push(a);
        let mut b = mk("b", now - 2000.0);
        b.settings.title = "Bravo".into();
        b.settings.world = "Stratis".into();
        b.join("h", rec("", true, ""));
        v.push(b);
        let mut c = mk("c", now - 500.0);
        c.settings.visibility = "private".into();
        c.join("h", rec("Priv", true, ""));
        v.push(c);
        // Empty past the grace window.
        let mut d = mk("d", now - 120_000.0);
        d.join("h", rec("Gone", false, ""));
        v.push(d);
        // Empty within the grace window, host lost.
        let mut e = mk("e", now - 30_000.0);
        e.host_id = Some("nobody".into());
        v.push(e);
        // Too old.
        let mut f = mk("f", now - MAX_AGE_MS - 1.0);
        f.join("h", rec("Old", true, ""));
        v.push(f);
        // Same players and createdAt as "b": sessionId breaks the tie ("B" < "b").
        let mut g = mk("B", now - 2000.0);
        g.settings.topic = "Topic Ünïcode".into();
        g.join("h", rec("Zed", true, ""));
        v.push(g);
        v
    }

    /// Node's rows: the Rust rows minus `terrain`, which only this server adds (checked below).
    fn list(q: LobbyQuery) -> String {
        let s = fixture();
        let mut rows = list_lobbies(s.iter(), &LobbyQuery { now: Some(100_000_000.0), ..q });
        for r in rows.iter_mut() {
            assert!(r.get("terrain").is_obj(), "every row carries a terrain");
            r.as_obj_mut().unwrap().remove("terrain");
        }
        stringify(&Value::Arr(rows))
    }

    #[test]
    fn rows_name_the_terrain_mod() {
        let mut s = fixture();
        s[0].terrain = Session::clean_terrain(&crate::json::parse(r#"{"world":"Altis","mod":"@Altis Plus","workshopId":"123","x":"dropped"}"#).unwrap());
        let rows = list_lobbies(s.iter(), &LobbyQuery { now: Some(100_000_000.0), ..Default::default() });
        let a = rows.iter().find(|r| r.str_of("sessionId") == Some("a")).unwrap();
        assert_eq!(stringify(a.get("terrain")), r#"{"world":"Altis","mod":"@Altis Plus","workshopId":"123","description":""}"#);
    }

    #[test]
    fn list_lobbies_like_node() {
        assert_eq!(list(LobbyQuery::default()), LIST_DEFAULT_NODE);
        assert_eq!(list(LobbyQuery { visibility: Some("all".into()), hide_empty: Some(false), ignore_age: true, ..Default::default() }), LIST_ALL_NODE);
        assert_eq!(list(LobbyQuery { search: Some("  HANNA ".into()), ..Default::default() }), LIST_SEARCH_NODE);
        assert_eq!(list(LobbyQuery { search: Some("ünï".into()), ..Default::default() }), LIST_SEARCH2_NODE);
        assert_eq!(list(LobbyQuery { visibility: Some("ALL".into()), ..Default::default() }), LIST_DEFAULT_NODE);
    }

    #[test]
    fn list_is_capped() {
        let mut v = Vec::new();
        for i in 0..250 {
            let mut s = Session::new(&format!("s{i}"));
            s.created_at = 1000.0;
            s.join("h", rec("H", true, ""));
            v.push(s);
        }
        let out = list_lobbies(v.iter(), &LobbyQuery { now: Some(2000.0), ..Default::default() });
        assert_eq!(out.len(), MAX_LISTED);
        assert_eq!(out[0].str_of("sessionId"), Some("s0"));
        assert_eq!(out[1].str_of("sessionId"), Some("s1"));
        assert_eq!(out[2].str_of("sessionId"), Some("s10"));
    }

    #[test]
    fn version_info_like_node() {
        // versionInfo('0.6.0', 1, '0.6.0', 1700000000123, 3, 'v22.18.0', 'win32') with Date.now() = 1700000061623.
        let v = version_info_at("0.6.0", 1, "0.6.0", 1700000000123.0, 3, "v22.18.0", "win32", 1700000061623.0);
        assert_eq!(stringify(&v), VERSION_NODE);
        let v = version_info_at("0.6.0", 1, "0.6.0", 1700000000000.0, 0, "x", "linux", 1700000000500.0);
        assert_eq!(v.get("uptimeSec").as_f64(), Some(1.0));
    }

    const LIST_DEFAULT_NODE: &str = r##"[{"sessionId":"a","title":"Alpha Op","topic":"coop","visibility":"public","hostName":"Hanna","players":2,"maxPlayers":16,"hasPassword":true,"locked":false,"allowList":false,"revision":12,"createdAt":99999000,"requiredMods":[{"name":"@CBA","version":"1"}],"enforceMods":true,"eemVersion":"0.6.0","map":"Altis","world":"Altis","branches":2},{"sessionId":"B","title":"","topic":"Topic Ünïcode","visibility":"public","hostName":"Zed","players":1,"maxPlayers":16,"hasPassword":false,"locked":false,"allowList":false,"revision":0,"createdAt":99998000,"requiredMods":[],"enforceMods":false,"eemVersion":"","map":"","world":"","branches":1},{"sessionId":"b","title":"Bravo","topic":"","visibility":"public","hostName":"unknown host","players":1,"maxPlayers":16,"hasPassword":false,"locked":false,"allowList":false,"revision":0,"createdAt":99998000,"requiredMods":[],"enforceMods":false,"eemVersion":"","map":"Stratis","world":"Stratis","branches":1},{"sessionId":"e","title":"","topic":"","visibility":"public","hostName":"unknown host","players":0,"maxPlayers":16,"hasPassword":false,"locked":false,"allowList":false,"revision":0,"createdAt":99970000,"requiredMods":[],"enforceMods":false,"eemVersion":"","map":"","world":"","branches":1}]"##;
    const LIST_ALL_NODE: &str = r##"[{"sessionId":"a","title":"Alpha Op","topic":"coop","visibility":"public","hostName":"Hanna","players":2,"maxPlayers":16,"hasPassword":true,"locked":false,"allowList":false,"revision":12,"createdAt":99999000,"requiredMods":[{"name":"@CBA","version":"1"}],"enforceMods":true,"eemVersion":"0.6.0","map":"Altis","world":"Altis","branches":2},{"sessionId":"c","title":"","topic":"","visibility":"private","hostName":"Priv","players":1,"maxPlayers":16,"hasPassword":false,"locked":false,"allowList":false,"revision":0,"createdAt":99999500,"requiredMods":[],"enforceMods":false,"eemVersion":"","map":"","world":"","branches":1},{"sessionId":"B","title":"","topic":"Topic Ünïcode","visibility":"public","hostName":"Zed","players":1,"maxPlayers":16,"hasPassword":false,"locked":false,"allowList":false,"revision":0,"createdAt":99998000,"requiredMods":[],"enforceMods":false,"eemVersion":"","map":"","world":"","branches":1},{"sessionId":"b","title":"Bravo","topic":"","visibility":"public","hostName":"unknown host","players":1,"maxPlayers":16,"hasPassword":false,"locked":false,"allowList":false,"revision":0,"createdAt":99998000,"requiredMods":[],"enforceMods":false,"eemVersion":"","map":"Stratis","world":"Stratis","branches":1},{"sessionId":"f","title":"","topic":"","visibility":"public","hostName":"Old","players":1,"maxPlayers":16,"hasPassword":false,"locked":false,"allowList":false,"revision":0,"createdAt":78399999,"requiredMods":[],"enforceMods":false,"eemVersion":"","map":"","world":"","branches":1},{"sessionId":"e","title":"","topic":"","visibility":"public","hostName":"unknown host","players":0,"maxPlayers":16,"hasPassword":false,"locked":false,"allowList":false,"revision":0,"createdAt":99970000,"requiredMods":[],"enforceMods":false,"eemVersion":"","map":"","world":"","branches":1},{"sessionId":"d","title":"","topic":"","visibility":"public","hostName":"Gone","players":0,"maxPlayers":16,"hasPassword":false,"locked":false,"allowList":false,"revision":0,"createdAt":99880000,"requiredMods":[],"enforceMods":false,"eemVersion":"","map":"","world":"","branches":1}]"##;
    const LIST_SEARCH_NODE: &str = r##"[{"sessionId":"a","title":"Alpha Op","topic":"coop","visibility":"public","hostName":"Hanna","players":2,"maxPlayers":16,"hasPassword":true,"locked":false,"allowList":false,"revision":12,"createdAt":99999000,"requiredMods":[{"name":"@CBA","version":"1"}],"enforceMods":true,"eemVersion":"0.6.0","map":"Altis","world":"Altis","branches":2}]"##;
    const LIST_SEARCH2_NODE: &str = r##"[{"sessionId":"B","title":"","topic":"Topic Ünïcode","visibility":"public","hostName":"Zed","players":1,"maxPlayers":16,"hasPassword":false,"locked":false,"allowList":false,"revision":0,"createdAt":99998000,"requiredMods":[],"enforceMods":false,"eemVersion":"","map":"","world":"","branches":1}]"##;
    const VERSION_NODE: &str = r##"{"server":"0.6.0","protocol":1,"eem":"0.6.0","node":"v22.18.0","platform":"win32","uptimeSec":62,"sessions":3,"startedAt":"2023-11-14T22:13:20.123Z"}"##;
}
