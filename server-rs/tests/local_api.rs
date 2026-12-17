//! `/v1/local/*`, the developer API: every refusal, every read route, the event stream, the write
//! routes behind `--local-api-write`, and the code-off rule (no stored code, even with the token).

mod common;
use common::*;
use std::io::{BufRead, BufReader, Write};

const TOK: &str = "tok-local-api-0123456789";
const ADM: &[(&str, &str)] = &[("x-eem-admin", TOK)];

fn lget(p: u16, path: &str) -> (u16, json::Value) {
    let (c, raw) = http(p, "GET", path, ADM, "");
    (c, jbody(&raw))
}

fn lpost(p: u16, path: &str, body: &str) -> (u16, json::Value) {
    let (c, raw) = http(p, "POST", path, ADM, body);
    (c, jbody(&raw))
}

fn err_of(r: &(u16, json::Value)) -> (u16, String) {
    (r.0, r.1.str_of("error").unwrap_or("").to_string())
}

/// An open event stream: the hello event already read.
struct Sse(BufReader<std::net::TcpStream>);

impl Sse {
    fn open(p: u16, query: &str) -> Sse {
        let mut s = std::net::TcpStream::connect(v4(p)).unwrap();
        s.set_read_timeout(Some(std::time::Duration::from_secs(10))).unwrap();
        write!(s, "GET /v1/local/events{query} HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\nx-eem-admin: {TOK}\r\nAccept: text/event-stream\r\n\r\n").unwrap();
        let mut r = BufReader::new(s);
        let mut head = String::new();
        loop {
            let mut l = String::new();
            r.read_line(&mut l).unwrap();
            if l == "\r\n" || l.is_empty() {
                break;
            }
            head.push_str(&l);
        }
        assert!(head.starts_with("HTTP/1.1 200"), "{head}");
        assert!(head.to_ascii_lowercase().contains("content-type: text/event-stream"), "{head}");
        let mut e = Sse(r);
        assert_eq!(e.next().0, "hello");
        e
    }
    /// (event, data) of the next event; comments skipped.
    fn next(&mut self) -> (String, String) {
        let (mut ev, mut data) = (String::new(), String::new());
        loop {
            let mut l = String::new();
            let n = self.0.read_line(&mut l).expect("event stream read");
            assert!(n > 0, "the stream ended");
            let l = l.trim_end_matches(['\r', '\n']);
            if l.is_empty() {
                if !ev.is_empty() || !data.is_empty() {
                    return (ev, data);
                }
                continue;
            }
            if let Some(v) = l.strip_prefix("event: ") {
                ev = v.to_string();
            } else if let Some(v) = l.strip_prefix("data: ") {
                data.push_str(v);
            }
        }
    }
    fn until(&mut self, kind: &str) -> json::Value {
        loop {
            let (e, d) = self.next();
            if e == kind {
                return jparse(&d);
            }
        }
    }
}

#[test]
fn every_refusal_has_its_own_answer() {
    // A server with no admin token has no local API.
    let bare = start("local-bare", &["--dedicated"], &[]);
    assert_eq!(err_of(&lget(bare.port, "/v1/local/sessions")), (403, "token-required".into()));
    drop(bare);
    // Bound beyond loopback: off, token or not.
    let wide = start("local-wide", &["--bind", "0.0.0.0"], &[("EEM_ADMIN_TOKEN", TOK)]);
    assert_eq!(err_of(&lget(wide.port, "/v1/local/sessions")), (403, "local-api-off".into()));
    drop(wide);

    let srv = start("local-gates", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    assert_eq!(lget(p, "/v1/local/sessions").0, 200, "the open door");
    let with = |h: &[(&str, &str)]| {
        let mut all = ADM.to_vec();
        all.extend_from_slice(h);
        let (c, raw) = http(p, "GET", "/v1/local/sessions", &all, "");
        (c, jbody(&raw).str_of("error").unwrap_or("").to_string())
    };
    assert_eq!(with(&[("Origin", "http://evil.example")]), (403, "origin-denied".into()));
    assert_eq!(with(&[("Origin", &format!("http://localhost:{p}"))]).0, 200, "a page of this machine");
    assert_eq!(with(&[("X-Forwarded-For", "203.0.113.5")]), (403, "local-only".into()), "through a proxy");
    assert_eq!(with(&[("Host", "eem.example.org")]), (403, "local-only".into()), "a rebound name");
    let (c, raw) = http(p, "GET", "/v1/local/sessions", &[], "");
    assert_eq!((c, jbody(&raw).str_of("error").map(String::from)), (403, Some("admin-denied".into())), "no token");
    let (c, raw) = http(p, "GET", "/v1/local/sessions", &[("x-eem-admin", "wrong")], "");
    assert_eq!((c, jbody(&raw).str_of("error").map(String::from)), (403, Some("admin-denied".into())), "a wrong token");
    let _a = Ws::join(p, "loc_ro", "cli_host");
    assert_eq!(err_of(&lpost(p, "/v1/local/sessions/loc_ro/ops", r#"{"tool":"gen","op":{"type":"entity.create","entityId":"e1","payload":{"class":"Land_CamoBox","position":[0,0,0]}}}"#)), (403, "read-only".into()));
    assert_eq!(err_of(&lpost(p, "/v1/local/sessions/loc_ro/versions", "{}")), (403, "read-only".into()));
    assert_eq!(err_of(&lpost(p, "/v1/local/sessions/loc_ro/merge-preview", r#"{"from":"main"}"#)), (403, "read-only".into()));
    assert_eq!(lget(p, "/v1/local/sessions/loc_ro/entities").1.get("total").as_f64(), Some(0.0), "the refused write changed nothing");
    assert_eq!(err_of(&lget(p, "/v1/local/sessions/nope/members")), (404, "unknown-session".into()));
    assert_eq!(err_of(&lget(p, "/v1/local/x")), (404, "not-found".into()));
}

#[test]
fn read_routes_and_the_event_stream() {
    let srv = start("local-read", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let sid = "loc_r";
    let mut a = Ws::join(p, sid, "cli_host");
    for i in 0..5 {
        a.send(&opj(sid, "cli_host", &format!("op_r{i}"), &format!("ent_{i}"), "entity.create", r#"{"class":"Land_CamoBox","position":[1,0,1]}"#));
        a.wait(|t| t.contains(&format!("op_r{i}")) && t.contains("op.ack"), "ack");
    }
    a.send(&format!(r#"{{"v":1,"kind":"snapshot.create","sessionId":"{sid}","label":"five boxes"}}"#));
    a.wait(|t| t.contains("snapshot.saved"), "version");
    a.send(&format!(r#"{{"v":1,"kind":"branch.create","sessionId":"{sid}","name":"feat"}}"#));
    a.wait(|t| t.contains(r#""created":true"#), "branch");

    let (c, l) = lget(p, "/v1/local/sessions");
    assert_eq!(c, 200);
    let row = l.get("sessions").as_arr().unwrap().iter().find(|r| r.str_of("sessionId") == Some(sid)).unwrap();
    assert_eq!((row.get("revision").as_f64(), row.get("members").as_f64()), (Some(5.0), Some(1.0)));

    let m = lget(p, &format!("/v1/local/sessions/{sid}/members")).1;
    assert_eq!(m.get("members").as_arr().unwrap()[0].str_of("role"), Some("host"));

    let b = lget(p, &format!("/v1/local/sessions/{sid}/branches")).1;
    let names: Vec<&str> = b.get("branches").as_arr().unwrap().iter().filter_map(|r| r.str_of("name")).collect();
    assert!(names.contains(&"main") && names.contains(&"feat"), "{names:?}");

    let v = lget(p, &format!("/v1/local/sessions/{sid}/versions")).1;
    assert!(v.get("snapshots").as_arr().unwrap().iter().any(|s| s.str_of("label") == Some("five boxes")), "{v:?}");

    let cm = lget(p, &format!("/v1/local/sessions/{sid}/commits?all=1")).1;
    assert!(!cm.get("commits").as_arr().unwrap().is_empty(), "a version is a commit: {cm:?}");

    // Paging: 2 + 2 + 1, sorted by id, `next` null at the end.
    let mut seen = Vec::new();
    let mut off = 0.0;
    loop {
        let (c, pg) = lget(p, &format!("/v1/local/sessions/{sid}/entities?limit=2&offset={off}"));
        assert_eq!(c, 200);
        assert_eq!(pg.get("total").as_f64(), Some(5.0));
        for e in pg.get("entities").as_arr().unwrap() {
            seen.push(e.str_of("id").unwrap().to_string());
        }
        match pg.get("next").as_f64() {
            Some(n) => off = n,
            None => break,
        }
    }
    assert_eq!(seen, ["ent_0", "ent_1", "ent_2", "ent_3", "ent_4"]);
    assert_eq!(err_of(&lget(p, &format!("/v1/local/sessions/{sid}/entities?limit=0"))), (400, "bad-paging".into()));
    assert_eq!(err_of(&lget(p, &format!("/v1/local/sessions/{sid}/entities?branch=nope"))), (404, "unknown-branch".into()));

    // The stream: a member's op arrives as the frame members get, with its session.
    let mut ev = Sse::open(p, &format!("?sessionId={sid}"));
    a.send(&opj(sid, "cli_host", "op_live", "ent_live", "entity.create", r#"{"class":"Land_CamoBox","position":[2,0,2]}"#));
    let d = ev.until("op.broadcast");
    assert_eq!(d.str_of("sessionId"), Some(sid));
    assert_eq!(d.get("frame").get("op").str_of("operationId"), Some("op_live"));
}

#[test]
fn a_stream_of_an_unknown_session_is_refused() {
    let srv = start("local-404", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    assert_eq!(err_of(&lget(srv.port, "/v1/local/events?sessionId=nope")), (404, "unknown-session".into()));
}

#[test]
fn writes_need_the_flag_and_go_through_the_member_path() {
    let srv = start("local-write", &["--local-api-write"], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let sid = "loc_w";
    let mut a = Ws::join(p, sid, "cli_host");
    a.send(&format!(r#"{{"v":1,"kind":"branch.create","sessionId":"{sid}","name":"feat"}}"#));
    a.wait(|t| t.contains(r#""created":true"#), "branch");
    let mut ev = Sse::open(p, &format!("?sessionId={sid}"));

    let (c, r) = lpost(p, &format!("/v1/local/sessions/{sid}/ops"), r#"{"tool":"gen","ops":[{"type":"entity.create","entityId":"ent_t1","payload":{"class":"Land_CamoBox","position":[3,0,3]}}]}"#);
    assert_eq!(c, 200, "{r:?}");
    assert_eq!(r.str_of("clientId"), Some("tool_gen"));
    // The host sees the tool's op like any member's, signed by the tool.
    let f = a.wait(|t| t.contains("ent_t1") && t.contains("op.broadcast"), "tool op");
    assert!(f.contains(r#""name":"gen (tool)""#), "{f}");
    assert_eq!(ev.until("op.broadcast").get("frame").get("op").str_of("clientId"), Some("tool_gen"));
    let m = lget(p, &format!("/v1/local/sessions/{sid}/members")).1;
    let tool = m.get("members").as_arr().unwrap().iter().find(|x| x.str_of("clientId") == Some("tool_gen")).cloned().unwrap();
    assert_eq!((tool.str_of("role"), tool.get("connected").as_bool()), (Some("editor"), Some(false)));
    assert_eq!(lget(p, &format!("/v1/local/sessions/{sid}/entities")).1.get("total").as_f64(), Some(1.0));

    // Refusals of the member path come back: an op on a branch that does not exist, a bad tool name.
    assert_eq!(err_of(&lpost(p, &format!("/v1/local/sessions/{sid}/ops"), r#"{"tool":"a b","op":{}}"#)), (400, "bad-tool".into()));
    assert_eq!(err_of(&lpost(p, &format!("/v1/local/sessions/{sid}/ops"), r#"{"tool":"gen","branch":"nope","op":{"type":"entity.delete","entityId":"ent_t1","payload":{}}}"#)), (404, "unknown-branch".into()));

    // An op on feat, then a version and a trial merge that applies nothing.
    let (c, _) = lpost(p, &format!("/v1/local/sessions/{sid}/ops"), r#"{"tool":"gen","branch":"feat","op":{"type":"entity.create","entityId":"ent_f1","payload":{"class":"Land_CamoBox","position":[4,0,4]}}}"#);
    assert_eq!(c, 200);
    let (c, v) = lpost(p, &format!("/v1/local/sessions/{sid}/versions"), r#"{"label":"from a tool"}"#);
    assert_eq!((c, v.str_of("label")), (200, Some("from a tool")), "{v:?}");
    assert!(v.str_of("id").map(|i| !i.is_empty()).unwrap_or(false));
    let before = lget(p, &format!("/v1/local/sessions/{sid}/entities")).1.get("revision").as_f64();
    let (c, mp) = lpost(p, &format!("/v1/local/sessions/{sid}/merge-preview"), r#"{"from":"feat","into":"main"}"#);
    assert_eq!(c, 200, "{mp:?}");
    assert_eq!(mp.get("counts").get("created").as_f64(), Some(1.0), "the preview lists feat's box: {mp:?}");
    let after = lget(p, &format!("/v1/local/sessions/{sid}/entities")).1;
    assert_eq!((after.get("revision").as_f64(), after.get("total").as_f64()), (before, Some(1.0)), "the trial merge applied nothing");
}

#[test]
fn code_off_sessions_never_hand_code_to_the_local_api() {
    let srv = start("local-code", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let sid = "loc_c";
    let set = |on: bool| {
        let (_, raw) = http(p, "POST", "/admin/api/session/settings", ADM, &format!(r#"{{"sessionId":"{sid}","settings":{{"allowInit":{on}}}}}"#));
        assert!(body_of(&raw).contains(r#""ok":true"#), "{raw}");
    };
    let mut a = Ws::join(p, sid, "cli_host");
    set(true);
    a.send(&opj(sid, "cli_host", "op_c1", "ent_c1", "entity.create", r#"{"class":"Land_CamoBox","position":[1,0,1],"attrs":{"init":"hint 'CODE_A'","name":"box_a"}}"#));
    a.wait(|t| t.contains("op_c1") && t.contains("op.ack"), "code entity");
    // Code on feat too, to come back to main by a merge once code is off.
    a.send(&format!(r#"{{"v":1,"kind":"branch.create","sessionId":"{sid}","name":"feat"}}"#));
    a.wait(|t| t.contains(r#""created":true"#), "feat");
    a.send(&format!(r#"{{"v":1,"kind":"branch.switch","sessionId":"{sid}","name":"feat"}}"#));
    a.wait(|t| t.contains(r#""switched":true"#), "on feat");
    a.send(&opj(sid, "cli_host", "op_c2", "ent_c2", "entity.create", r#"{"class":"Land_CamoBox","position":[2,0,2],"attrs":{"init":"hint 'CODE_B'","name":"box_b"}}"#));
    a.wait(|t| t.contains("op_c2") && t.contains("op.ack"), "code on feat");
    a.send(&format!(r#"{{"v":1,"kind":"branch.switch","sessionId":"{sid}","name":"main"}}"#));
    a.wait(|t| t.contains(r#""switched":true"#), "on main");
    assert!(http(p, "GET", &format!("/v1/local/sessions/{sid}/entities"), ADM, "").1.contains("CODE_A"), "code on: served");
    set(false);
    let (_, raw) = http(p, "GET", &format!("/v1/local/sessions/{sid}/entities"), ADM, "");
    assert!(!raw.contains("CODE_A"), "code off: withheld even with the admin token: {raw}");
    assert!(raw.contains("box_a"), "the rest stays: {raw}");
    // The merge brings feat's code to main: the stream gets the frames members get, code removed.
    let mut ev = Sse::open(p, &format!("?sessionId={sid}"));
    let (_, raw) = http(p, "POST", "/admin/api/branch", ADM, &format!(r#"{{"sessionId":"{sid}","action":"merge","from":"feat","into":"main"}}"#));
    assert!(body_of(&raw).contains(r#""ok":true"#), "{raw}");
    let d = loop {
        let (_, d) = ev.next();
        if d.contains("box_b") {
            break d;
        }
    };
    assert!(!d.contains("CODE_B"), "the stream withholds code: {d}");
}
