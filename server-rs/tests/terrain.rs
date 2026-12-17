//! The session's terrain, with the mod that provides it: kept on disk, on the wire, in the lists,
//! and in the refusal a joiner on another terrain gets, so its UI can name the mod to subscribe to.

mod common;
use common::*;

const TOK: &str = "tok-terrain-admin-0123456789";
const ADM: &[(&str, &str)] = &[("x-eem-admin", TOK)];

fn host(p: u16, sid: &str, terrain: &str) -> (Ws, json::Value) {
    let (s, st) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
    assert_eq!(st, 101);
    let mut w = Ws(s);
    w.send(&format!(
        r#"{{"v":1,"kind":"session.join","sessionId":"{sid}","clientId":"cli_h","name":"H","world":"Altis","settings":{{"visibility":"public","world":"Altis"}}{terrain}}}"#
    ));
    let t = w.wait(|t| t.contains(r#""kind":"session.state""#), "session.state");
    (w, jparse(&t))
}

/// A second client on `world`; the first error or state it gets.
fn joiner(p: u16, sid: &str, world: &str) -> json::Value {
    let (s, _) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
    let mut w = Ws(s);
    w.send(&format!(r#"{{"v":1,"kind":"session.join","sessionId":"{sid}","clientId":"cli_j","name":"J","world":"{world}"}}"#));
    jparse(&w.wait(|t| t.contains(r#""kind":"error""#) || t.contains(r#""kind":"session.state""#), "join answer"))
}

fn row<'a>(rows: &'a json::Value, sid: &str) -> &'a json::Value {
    rows.as_arr().unwrap().iter().find(|r| r.str_of("sessionId") == Some(sid)).unwrap_or_else(|| panic!("{sid} listed"))
}

#[test]
fn the_terrain_mod_is_kept_shown_and_named_in_a_refusal() {
    let srv = start("terr", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let (_h, st) = host(p, "terr_1", r#","terrain":{"world":"Altis","mod":"@Altis Plus","workshopId":"1234567","description":"bigger"}"#);
    assert_eq!(st.get("terrain").str_of("mod"), Some("@Altis Plus"), "session.state carries the terrain");

    let (code, raw) = http(p, "GET", "/v1/sessions", &[], "");
    assert_eq!(code, 200);
    let t = row(jbody(&raw).get("lobbies"), "terr_1").get("terrain").clone();
    assert_eq!((t.str_of("world"), t.str_of("mod"), t.str_of("workshopId")), (Some("Altis"), Some("@Altis Plus"), Some("1234567")), "/v1/sessions");

    let (_, raw) = http(p, "GET", "/admin/api/overview", ADM, "");
    assert_eq!(row(jbody(&raw).get("lobbies"), "terr_1").get("terrain").str_of("mod"), Some("@Altis Plus"), "admin overview");

    let e = joiner(p, "terr_1", "Stratis");
    assert_eq!(e.str_of("code"), Some("world-mismatch"));
    assert_eq!((e.get("terrain").str_of("mod"), e.get("terrain").str_of("workshopId")), (Some("@Altis Plus"), Some("1234567")), "the refusal names the mod: {e:?}");

    // Kept on disk: a restart on the same data dir refuses with the same mod.
    drop(_h);
    let data = stop_keep(srv);
    let meta = std::fs::read_to_string(project_dir(&data, "terr_1").join("session.json")).unwrap();
    assert!(meta.contains(r#""terrain":{"world":"Altis","mod":"@Altis Plus""#), "session.json holds the terrain: {meta}");
    let srv = start_in(data, "terr2", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let e = joiner(srv.port, "terr_1", "Stratis");
    assert_eq!(e.get("terrain").str_of("mod"), Some("@Altis Plus"), "after a restart: {e:?}");
}

#[test]
fn a_session_file_without_terrain_opens_unchanged() {
    let srv = start("terr0", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let (h, _) = host(srv.port, "terr_0", "");
    drop(h);
    let data = stop_keep(srv);
    let file = project_dir(&data, "terr_0").join("session.json");
    let before = std::fs::read(&file).unwrap();
    assert!(!String::from_utf8_lossy(&before).contains("terrain"), "no key when the client gave none");
    let srv = start_in(data.clone(), "terr0b", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let e = joiner(srv.port, "terr_0", "Stratis");
    let t = e.get("terrain");
    assert_eq!((t.str_of("world"), t.str_of("mod")), (Some("Altis"), Some("")), "the world alone: {e:?}");
    // A refused join writes nothing.
    assert_eq!(std::fs::read(&file).unwrap(), before);
}
