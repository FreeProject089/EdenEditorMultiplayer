//! What the server console reads beyond the 0.6 routes: per-session details beside the overview
//! rows, the data cap's figures, and the trash with its restore.

mod common;
use common::*;

fn get(p: u16, path: &str) -> json::Value {
    let (st, raw) = http(p, "GET", path, ADM, "");
    assert_eq!(st, 200, "{path}: {raw}");
    jparse(body_of(&raw))
}

fn post(p: u16, path: &str, body: &str) -> json::Value {
    let (_, raw) = http(p, "POST", path, ADM, body);
    jparse(body_of(&raw))
}

#[test]
fn the_overview_carries_details_and_the_disk_figure() {
    let srv = start("con-ov", &["--max-data-mb", "50", "--retention-days", "30"], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let mut a = Ws::join(p, "con_ov", "cli_a");
    a.send(&opj("con_ov", "cli_a", "op_1", "ent_1", "entity.create", r#"{"class":"Land_CamoBox","position":[1,0,1]}"#));
    a.wait(|t| t.contains("op_1") && t.contains("op.ack"), "ack");
    let ov = get(p, "/admin/api/overview");
    let d = ov.get("details").get("con_ov");
    assert!(d.get("diskBytes").as_f64().unwrap_or(0.0) > 0.0, "{d:?}");
    assert!(d.get("lastAt").as_f64().unwrap_or(0.0) > 0.0, "{d:?}");
    assert!(d.get("codeShared").as_bool().is_some(), "{d:?}");
    assert_eq!(d.get("project").get("frozen").as_bool(), Some(false), "{d:?}");
    assert_eq!(ov.get("disk").get("capBytes").as_f64(), Some(50.0 * 1024.0 * 1024.0));
    assert_eq!(ov.get("disk").get("retentionDays").as_f64(), Some(30.0));
    // The figure the cap reads: the walk at start plus what was written since.
    let used = ov.get("disk").get("usedBytes").as_f64().unwrap();
    assert!(used >= 0.0);
    let srvj = get(p, "/admin/api/server");
    assert_eq!(srvj.get("disk").get("capBytes").as_f64(), Some(50.0 * 1024.0 * 1024.0));
    let caps = get(p, "/admin/api/capabilities");
    for f in ["sessionDetails", "trash", "reclaim", "metrics"] {
        assert!(caps.get("features").as_arr().unwrap().iter().any(|x| x.as_str() == Some(f)), "{f}");
    }
    // No cap: null, not 0 (0 would read as a full disk).
    let srv2 = start("con-ov2", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    assert!(matches!(get(srv2.port, "/admin/api/overview").get("disk").get("capBytes"), json::Value::Null));
}

#[test]
fn a_closed_project_comes_back_from_the_trash() {
    let srv = start("con-trash", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let mut a = Ws::join(p, "con_tr", "cli_a");
    a.send(&opj("con_tr", "cli_a", "op_1", "ent_1", "entity.create", r#"{"class":"Land_CamoBox","position":[1,0,1]}"#));
    a.wait(|t| t.contains("op_1") && t.contains("op.ack"), "ack");
    drop(a);
    assert!(get(p, "/admin/api/trash").get("items").as_arr().unwrap().is_empty(), "an empty trash");
    let closed = post(p, "/admin/api/close", r#"{"sessionId":"con_tr"}"#);
    assert_eq!(closed.get("ok").as_bool(), Some(true), "{closed:?}");
    let t = get(p, "/admin/api/trash");
    let items = t.get("items").as_arr().unwrap();
    assert_eq!(items.len(), 1, "{t:?}");
    let it = &items[0];
    assert_eq!(it.str_of("sessionId"), Some("con_tr"));
    assert!(it.get("bytes").as_f64().unwrap() > 0.0 && it.get("expiresAt").as_f64().unwrap() > it.get("trashedAt").as_f64().unwrap());
    let name = it.str_of("name").unwrap().to_string();

    // Refusals first: a name that is not an entry, a path, and the admin token.
    assert_eq!(post(p, "/admin/api/trash/restore", r#"{"name":"../projects"}"#).str_of("error"), Some("bad-name"));
    assert_eq!(post(p, "/admin/api/trash/restore", r#"{"name":"prj_0000000000000000-1"}"#).str_of("error"), Some("unknown-entry"));
    let (_, raw) = http(p, "POST", "/admin/api/trash/restore", &[("content-type", "application/json")], &format!(r#"{{"name":"{name}"}}"#));
    assert!(body_of(&raw).contains("admin-denied"), "{raw}");

    let r = post(p, "/admin/api/trash/restore", &format!(r#"{{"name":"{name}"}}"#));
    assert_eq!(r.get("ok").as_bool(), Some(true), "{r:?}");
    assert_eq!(r.str_of("sessionId"), Some("con_tr"));
    assert!(get(p, "/admin/api/trash").get("items").as_arr().unwrap().is_empty());
    // The session is back, with its op.
    let mut b = Ws::join(p, "con_tr", "cli_b");
    b.send(r#"{"v":1,"kind":"snapshot.list","sessionId":"con_tr"}"#);
    let l = b.wait(|t| t.contains(r#""kind":"snapshot.list""#), "snapshot.list");
    assert!(l.contains(r#""head":1"#), "{l}");
    // A second restore of the same project, once a live one holds its id, is refused.
    drop(b);
    assert_eq!(post(p, "/admin/api/close", r#"{"sessionId":"con_tr"}"#).get("ok").as_bool(), Some(true));
    let again = get(p, "/admin/api/trash");
    let name2 = again.get("items").as_arr().unwrap()[0].str_of("name").unwrap().to_string();
    let mut c = Ws::join(p, "con_tr", "cli_c");
    c.send(&opj("con_tr", "cli_c", "op_9", "ent_9", "entity.create", r#"{"class":"Land_CamoBox","position":[1,0,1]}"#));
    c.wait(|t| t.contains("op_9") && t.contains("op.ack"), "a new session took the id");
    let r = post(p, "/admin/api/trash/restore", &format!(r#"{{"name":"{name2}"}}"#));
    assert_eq!(r.str_of("error"), Some("session-exists"), "{r:?}");
}

#[test]
fn reclaim_shows_in_the_details() {
    let srv = start("con-rc", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    drop(Ws::join(p, "con_rc", "cli_h"));
    let data = stop_keep(srv);
    let pj = project_dir(&data, "con_rc").join("project.json");
    let mut meta = jparse(&std::fs::read_to_string(&pj).unwrap());
    if let json::Value::Obj(o) = &mut meta {
        o.set("epoch", 2.0.into());
        o.set("moved", json::Value::Obj(json::Obj::new()));
    }
    std::fs::write(&pj, json::stringify(&meta)).unwrap();
    let srv = start_in(data, "con-rc2", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    // A frozen project is not loaded until someone asks for it: a join (refused as stale) opens it.
    let (s, _) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
    let mut w = Ws(s);
    w.send(r#"{"v":1,"kind":"session.join","sessionId":"con_rc","clientId":"cli_m","name":"M","caps":["projects"]}"#);
    w.wait(|t| t.contains("stale-epoch") || t.contains("session.state"), "the join answer");
    let d = get(p, "/admin/api/overview").get("details").get("con_rc").clone();
    assert_eq!(d.get("project").get("frozen").as_bool(), Some(true), "{d:?}");
    assert_eq!(post(p, "/admin/api/project/reclaim", r#"{"sessionId":"con_rc"}"#).get("ok").as_bool(), Some(true));
    let d = get(p, "/admin/api/overview").get("details").get("con_rc").clone();
    assert_eq!(d.get("project").get("frozen").as_bool(), Some(false), "{d:?}");
    assert_eq!(d.get("project").get("epoch").as_f64(), Some(3.0));
}
