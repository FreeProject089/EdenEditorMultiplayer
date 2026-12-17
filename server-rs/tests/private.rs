//! Private sessions: "visible only to the people invited and to the server's admins" (the owner's
//! rule for 0.7). Each test is one gap the audit found, written to fail before its fix.

mod common;
use common::*;

/// A socket from another machine, as a tunnel delivers it: a loopback connection with the
/// tunnel's header naming the real address. Each `ip` is its own limiter bucket and ban key.
fn remote(p: u16, ip: &str) -> Ws {
    let (s, st) = upgrade(v4(p), &format!("127.0.0.1:{p}\r\ncf-ray: 1-AMS\r\ncf-connecting-ip: {ip}"), None);
    assert_eq!(st, 101);
    Ws(s)
}

fn local(p: u16) -> Ws {
    let (s, st) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
    assert_eq!(st, 101);
    Ws(s)
}

/// The first frame that answers a join: the state, or the refusal.
fn join_answer(w: &mut Ws) -> common::json::Value {
    jparse(&w.wait(|t| t.contains(r#""kind":"session.state""#) || t.contains(r#""kind":"error""#), "the join answer"))
}

/// A private session made by a local host. Returns the host socket, the code and the creator token.
fn private_session(p: u16, sid: &str) -> (Ws, String, String) {
    let mut h = local(p);
    h.send(&format!(r#"{{"v":1,"kind":"session.create","sessionId":"{sid}","clientId":"cli_host","name":"Host","visibility":"private"}}"#));
    let made = jparse(&h.wait(|t| t.contains(r#""kind":"session.created""#), "session.created"));
    let code = made.str_of("code").expect("a code").to_string();
    let creator = made.str_of("creatorToken").expect("a creator token").to_string();
    h.wait(|t| t.contains(r#""kind":"session.state""#), "the host's state");
    (h, code, creator)
}

fn dock_list(w: &mut Ws, extra: &str) -> String {
    w.send(&format!(r#"{{"v":1,"kind":"ui.query","reqId":7,"view":"sessions"{extra}}}"#));
    w.wait(|t| t.contains(r#""kind":"ui.result""#), "ui.result")
}

/// The dock's list (ui.query "sessions") is more than the public list: a private session's
/// creator, a current member and the admin see it there; a stranger does not, and no row carries
/// the code.
#[test]
fn the_dock_list_shows_a_private_session_to_its_own_people() {
    let srv = start("priv-dock", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let sid = "sess_0123456789abcdef_dock";
    let (_h, code, creator) = private_session(p, sid);

    let mut stranger = remote(p, "198.51.100.10");
    let l = dock_list(&mut stranger, "");
    assert!(l.contains(r#""ok":true"#) && !l.contains(sid), "a stranger does not see it: {l}");
    let l = dock_list(&mut stranger, r#","params":{"creatorToken":"0000000000000000000000000000000000000000000000000000000000000000","adminToken":"nope-nope-nope"}"#);
    assert!(!l.contains(sid), "wrong tokens open nothing: {l}");

    let mut member = remote(p, "198.51.100.11");
    member.send(&format!(r#"{{"v":1,"kind":"session.join","code":"{code}","clientId":"cli_m","name":"M"}}"#));
    assert_eq!(join_answer(&mut member).str_of("kind"), Some("session.state"));
    let l = dock_list(&mut member, "");
    assert!(l.contains(sid), "a member sees the session it is in: {l}");
    assert!(!l.contains(&code), "never the code: {l}");

    let mut owner = remote(p, "198.51.100.12");
    let l = dock_list(&mut owner, &format!(r#","params":{{"creatorToken":"{creator}"}}"#));
    assert!(l.contains(sid) && !l.contains(&code), "the creator sees it: {l}");

    let mut admin = remote(p, "198.51.100.13");
    let l = dock_list(&mut admin, &format!(r#","params":{{"adminToken":"{TOK}"}}"#));
    assert!(l.contains(sid) && !l.contains(&code), "the admin sees it: {l}");
    admin.send(&format!(r#"{{"v":1,"kind":"session.list","adminToken":"{TOK}"}}"#));
    let l = admin.wait(|t| t.contains(r#""kind":"session.list""#), "session.list");
    assert!(l.contains(sid), "session.list shows it to the admin too: {l}");
}

/// Single player (EEM_LOOPBACK): the dock list stays empty for others, but shows the user their
/// own session.
#[test]
fn a_loopback_server_lists_only_your_own_session() {
    let srv = start("priv-loop", &[], &[("EEM_LOOPBACK", "1")]);
    let p = srv.port;
    let sid = "sess_0123456789abcdef_loop";
    let (mut h, _code, _) = private_session(p, sid);
    let l = dock_list(&mut h, "");
    assert!(l.contains(sid), "the host sees its own session: {l}");
    let mut other = local(p);
    let l = dock_list(&mut other, "");
    assert!(!l.contains(sid), "nobody else is listed: {l}");
}

/// A kicked member who kept the code would walk straight back in. A kick rotates the code (the
/// people still in get it in lobby.state, the kicked socket never does), and the kicked client id
/// and address are refused until the ban runs out or the host or an admin lifts it.
#[test]
fn a_kick_rotates_the_code_and_bans_the_kicked() {
    let srv = start("priv-kick", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let sid = "sess_0123456789abcdef_kick";
    let (mut h, code, _) = private_session(p, sid);
    let mut a = remote(p, "198.51.100.20");
    a.send(&format!(r#"{{"v":1,"kind":"session.join","code":"{code}","clientId":"cli_a","name":"Alice"}}"#));
    assert_eq!(join_answer(&mut a).str_of("kind"), Some("session.state"));
    let mut b = remote(p, "198.51.100.21");
    b.send(&format!(r#"{{"v":1,"kind":"session.join","code":"{code}","clientId":"cli_b","name":"Bob"}}"#));
    assert_eq!(join_answer(&mut b).str_of("kind"), Some("session.state"));

    h.send(r#"{"v":1,"kind":"lobby.kick","clientId":"cli_a"}"#);
    // The kicked socket: told, then closed, and never handed the new code.
    let mut seen = Vec::new();
    while let Some((op, payload)) = read_frame(&mut a.0) {
        if op == 0x8 {
            break;
        }
        seen.push(String::from_utf8_lossy(&payload).into_owned());
    }
    assert!(seen.iter().any(|t| t.contains(r#""kind":"kicked""#)), "{seen:?}");
    let lb = jparse(&b.wait(|t| t.contains(r#""kind":"lobby.state""#) && t.contains(r#""bans""#), "lobby.state after the kick"));
    let new_code = lb.str_of("code").expect("lobby.state carries the code").to_string();
    assert!(!new_code.is_empty() && new_code != code, "the code changed: {lb:?}");
    assert!(seen.iter().all(|t| !t.contains(&new_code)), "the kicked socket never saw it: {seen:?}");
    assert!(lb.get("bans").as_arr().map(|a| a.iter().any(|x| x.str_of("clientId") == Some("cli_a"))).unwrap_or(false), "the ban shows: {lb:?}");
    assert!(!lb.to_json().contains("198.51.100.20"), "no address in lobby.state: {lb:?}");

    // The old code is dead for everyone.
    let mut c = remote(p, "198.51.100.22");
    c.send(&format!(r#"{{"v":1,"kind":"session.join","code":"{code}","clientId":"cli_c","name":"C"}}"#));
    assert_eq!(join_answer(&mut c).str_of("code"), Some("bad-code"));
    // The new code works for others, not for the kicked: same address with another id, or the
    // same id from another address.
    let mut c = remote(p, "198.51.100.22");
    c.send(&format!(r#"{{"v":1,"kind":"session.join","code":"{new_code}","clientId":"cli_c","name":"C"}}"#));
    assert_eq!(join_answer(&mut c).str_of("kind"), Some("session.state"));
    for (ip, cid) in [("198.51.100.20", "cli_a2"), ("198.51.100.29", "cli_a")] {
        let mut w = remote(p, ip);
        w.send(&format!(r#"{{"v":1,"kind":"session.join","code":"{new_code}","clientId":"{cid}","name":"A"}}"#));
        let f = join_answer(&mut w);
        assert_eq!(f.str_of("code"), Some("banned"), "{ip} {cid}: {f:?}");
    }
    let (_, raw) = http(p, "POST", "/v1/join", &[("cf-ray", "1-AMS"), ("cf-connecting-ip", "198.51.100.20")], &format!(r#"{{"code":"{new_code}"}}"#));
    assert!(body_of(&raw).contains(r#""error":"banned""#), "the HTTP probe says so too: {raw}");

    // The admin sees the ban, address included, and lifts it.
    let (_, raw) = http(p, "GET", "/admin/api/overview", ADM, "");
    let bans = jbody(&raw).get("details").get(sid).get("bans").clone();
    let row = bans.as_arr().and_then(|a| a.first()).cloned().unwrap_or(common::json::Value::Null);
    assert_eq!(row.str_of("clientId"), Some("cli_a"), "{raw}");
    assert_eq!(row.str_of("addr"), Some("tun:198.51.100.20"), "{raw}");
    assert!(row.get("until").as_f64().unwrap_or(0.0) > 0.0, "{raw}");
    let (_, raw) = http(p, "POST", "/admin/api/unban", &[], &format!(r#"{{"sessionId":"{sid}","clientId":"cli_a"}}"#));
    assert!(!body_of(&raw).contains(r#""ok":true"#), "the admin token is needed: {raw}");
    let (_, raw) = http(p, "POST", "/admin/api/unban", ADM, &format!(r#"{{"sessionId":"{sid}","clientId":"cli_a"}}"#));
    assert!(body_of(&raw).contains(r#""ok":true"#), "{raw}");
    let mut w = remote(p, "198.51.100.20");
    w.send(&format!(r#"{{"v":1,"kind":"session.join","code":"{new_code}","clientId":"cli_a","name":"A"}}"#));
    assert_eq!(join_answer(&mut w).str_of("kind"), Some("session.state"), "back in once lifted");

    // The admin's kick does the same; the host lifts that one from the socket.
    let (_, raw) = http(p, "POST", "/admin/api/kick", ADM, &format!(r#"{{"sessionId":"{sid}","clientId":"cli_a"}}"#));
    assert!(body_of(&raw).contains(r#""ok":true"#), "{raw}");
    let lb = jparse(&b.wait(|t| t.contains(r#""kind":"lobby.state""#) && !t.contains(&format!(r#""code":"{new_code}""#)), "lobby.state after the admin kick"));
    let third = lb.str_of("code").unwrap().to_string();
    assert!(third != new_code, "the admin kick rotates too: {lb:?}");
    b.send(r#"{"v":1,"kind":"lobby.unban","clientId":"cli_a"}"#);
    let f = jparse(&b.wait(|t| t.contains(r#""kind":"error""#) || t.contains(r#""kind":"lobby.state""#), "an editor's unban"));
    assert_eq!(f.str_of("code"), Some("lobby-denied"), "an editor cannot lift a ban: {f:?}");
    h.send(r#"{"v":1,"kind":"lobby.unban","clientId":"cli_a"}"#);
    // The host's socket holds the earlier lobby.states too: the one wanted has no ban left and
    // still the third code, which is the point.
    h.wait(|t| t.contains(r#""kind":"lobby.state""#) && !t.contains(r#""bans""#) && t.contains(&format!(r#""code":"{third}""#)), "lobby.state without bans, same code");

    // A member who simply left keeps nothing special: the code stays, the way back is open.
    b.send(r#"{"v":1,"kind":"session.leave"}"#);
    b.wait(|t| t.contains(r#""kind":"session.left""#), "session.left");
    let mut b2 = remote(p, "198.51.100.21");
    b2.send(&format!(r#"{{"v":1,"kind":"session.join","code":"{third}","clientId":"cli_b","name":"Bob"}}"#));
    assert_eq!(join_answer(&mut b2).str_of("kind"), Some("session.state"), "a leaver comes back with the same code");
}

/// On disk: the ban list is saved with the session (an additive `bans` field of
/// session.json), and a session.json written before it existed still loads.
#[test]
fn bans_survive_a_restart_and_old_files_load() {
    let srv = start("priv-bans", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let sid = "sess_0123456789abcdef_bans";
    let (mut h, code, _) = private_session(p, sid);
    let mut a = remote(p, "198.51.100.30");
    a.send(&format!(r#"{{"v":1,"kind":"session.join","code":"{code}","clientId":"cli_a","name":"Alice"}}"#));
    assert_eq!(join_answer(&mut a).str_of("kind"), Some("session.state"));
    h.send(r#"{"v":1,"kind":"lobby.kick","clientId":"cli_a"}"#);
    let lb = jparse(&h.wait(|t| t.contains(r#""kind":"lobby.state""#) && t.contains(r#""bans""#), "the ban"));
    let new_code = lb.str_of("code").unwrap().to_string();
    drop((h, a));
    std::thread::sleep(std::time::Duration::from_millis(300));
    let data = stop_keep(srv);
    let sj = project_dir(&data, sid).join("session.json");
    let saved = std::fs::read_to_string(&sj).unwrap();
    assert!(saved.contains(r#""bans""#) && saved.contains("cli_a") && saved.contains(&new_code), "{saved}");

    let srv = start_in(data, "priv-bans2", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let mut w = remote(p, "198.51.100.30");
    w.send(&format!(r#"{{"v":1,"kind":"session.join","code":"{new_code}","clientId":"cli_a9","name":"A"}}"#));
    assert_eq!(join_answer(&mut w).str_of("code"), Some("banned"), "the ban came back with the session");
    let data = stop_keep(srv);

    // The same file as 0.7.0 before this change wrote it: no `bans` key.
    let mut m = jparse(&std::fs::read_to_string(&sj).unwrap());
    if let common::json::Value::Obj(o) = &mut m {
        o.remove("bans");
    }
    std::fs::write(&sj, common::json::stringify(&m)).unwrap();
    let srv = start_in(data, "priv-bans3", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let mut w = remote(p, "198.51.100.30");
    w.send(&format!(r#"{{"v":1,"kind":"session.join","code":"{new_code}","clientId":"cli_a9","name":"A"}}"#));
    assert_eq!(join_answer(&mut w).str_of("kind"), Some("session.state"), "an old file loads, with no ban");
}

/// A private session and an id that does not exist must answer a stranger alike, on every
/// path that takes an id, or the answer tells which ids are real.
#[test]
fn a_private_id_answers_like_an_unknown_one() {
    let srv = start("priv-oracle", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let sid = "sess_0123456789abcdef_priv";
    let none = "sess_fedcba9876543210_none";
    let (_h, code, _) = private_session(p, sid);

    let ws_answer = |id: &str, ip: &str, frame: &str| {
        let mut w = remote(p, ip);
        w.send(&frame.replace("SID", id));
        let t = w.wait(|t| t.contains(r#""kind":"error""#) || t.contains(r#""kind":"ui.result""#) || t.contains(r#""kind":"session.state""#) || t.contains(r#""kind":"replica.error""#), "an answer");
        t.replace(id, "ID")
    };
    for frame in [
        r#"{"v":1,"kind":"session.join","sessionId":"SID","clientId":"cli_x","name":"X"}"#,
        r#"{"v":1,"kind":"ui.query","reqId":1,"view":"status","params":{"sessionId":"SID"}}"#,
        r#"{"v":1,"kind":"ui.query","reqId":1,"view":"history","params":{"sessionId":"SID"}}"#,
        r#"{"v":1,"kind":"commit.list","sessionId":"SID"}"#,
        r#"{"v":1,"kind":"op.submit","op":{"operationId":"o1","clientId":"cli_x","sessionId":"SID","revision":0,"entityId":"e1","baseRevision":0,"type":"entity.delete","payload":{},"timestamp":1}}"#,
    ] {
        assert_eq!(ws_answer(sid, "198.51.100.40", frame), ws_answer(none, "198.51.100.41", frame), "{frame}");
    }
    let http_answer = |id: &str, ip: &str, m: &str, path: &str, body: &str| {
        let (st, raw) = http(p, m, &path.replace("SID", id), &[("cf-ray", "1-AMS"), ("cf-connecting-ip", ip)], &body.replace("SID", id));
        (st, body_of(&raw).replace(id, "ID"))
    };
    for (m, path, body) in [
        ("GET", "/v1/session/members?sessionId=SID", ""),
        ("POST", "/v1/join", r#"{"sessionId":"SID"}"#),
        ("POST", "/v1/session/close-empty", r#"{"sessionId":"SID","creatorToken":"x"}"#),
        ("GET", "/v1/poll?sessionId=SID&since=0", ""),
        ("GET", "/v1/session/SID/export", ""),
    ] {
        assert_eq!(http_answer(sid, "198.51.100.42", m, path, body), http_answer(none, "198.51.100.43", m, path, body), "{m} {path}");
    }
    // A create naming the id: from another machine it gets an id of the server's own either way,
    // never "session-exists" for the private one, never the asked id for the unknown one.
    for id in [sid, none] {
        let mut w = remote(p, "198.51.100.46");
        w.send(&format!(r#"{{"v":1,"kind":"session.create","sessionId":"{id}","clientId":"cli_mk","name":"Mk"}}"#));
        let f = jparse(&w.wait(|t| t.contains(r#""kind":"session.created""#) || t.contains(r#""kind":"error""#), "the create answer"));
        let got = f.str_of("sessionId").unwrap_or("");
        assert!(got.starts_with("sess_") && got != id, "{id}: {f:?}");
        let (_, raw) = http(p, "POST", "/v1/session", &[("cf-ray", "1-AMS"), ("cf-connecting-ip", "198.51.100.47")], &format!(r#"{{"sessionId":"{id}"}}"#));
        let j = jbody(&raw);
        assert!(j.str_of("sessionId").map(|g| g.starts_with("sess_") && g != id).unwrap_or(false), "{id} over HTTP: {raw}");
    }
    // The way in still works: the code, and the admin token by id.
    let mut w = remote(p, "198.51.100.44");
    w.send(&format!(r#"{{"v":1,"kind":"session.join","code":"{code}","clientId":"cli_y","name":"Y"}}"#));
    assert_eq!(join_answer(&mut w).str_of("kind"), Some("session.state"));
    let mut w = remote(p, "198.51.100.45");
    w.send(&format!(r#"{{"v":1,"kind":"session.join","sessionId":"{sid}","clientId":"cli_adm","name":"Adm","adminToken":"{TOK}"}}"#));
    assert_eq!(join_answer(&mut w).str_of("kind"), Some("session.state"), "the admin joins by id");
    // An unknown id from another machine is not created by a join any more (session.create is
    // the way), or the refusal of a private one would stand out next to it.
    let (_, raw) = http(p, "GET", "/admin/api/overview", ADM, "");
    assert!(!body_of(&raw).contains(none), "no session was made for the unknown id: {raw}");
}

/// What stays public: a public session is no secret, so a stranger still hears that its
/// views need the password, and a join without one is told the password is wrong.
#[test]
fn a_public_session_with_a_password_still_says_so() {
    let srv = start("priv-pub", &[], &[]);
    let p = srv.port;
    let sid = "sess_0123456789abcdef_pubp";
    let mut h = local(p);
    h.send(&format!(r#"{{"v":1,"kind":"session.create","sessionId":"{sid}","clientId":"cli_host","name":"Host","visibility":"public","password":"pw-1234"}}"#));
    h.wait(|t| t.contains(r#""kind":"session.state""#), "state");
    let mut w = remote(p, "198.51.100.50");
    w.send(&format!(r#"{{"v":1,"kind":"ui.query","reqId":1,"view":"status","params":{{"sessionId":"{sid}"}}}}"#));
    let t = w.wait(|t| t.contains("ui.result"), "ui.result");
    assert!(t.contains(r#""error":"forbidden""#), "{t}");
    w.send(&format!(r#"{{"v":1,"kind":"session.join","sessionId":"{sid}","clientId":"cli_x","name":"X"}}"#));
    assert_eq!(join_answer(&mut w).str_of("code"), Some("wrong-password"));
}

/// /health, /v1/info and /v1/version must not count private sessions for anyone who asks.
/// Another machine gets the public count; this machine and the admin token get the total.
#[test]
fn the_session_count_hides_private_sessions_from_strangers() {
    let srv = start("priv-health", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let (_h, _, _) = private_session(p, "sess_0123456789abcdef_hlth");
    let n = |path: &str, h: &[(&str, &str)]| jbody(&http(p, "GET", path, h, "").1).get("sessions").as_f64();
    for path in ["/health", "/v1/health", "/v1/info", "/v1/version"] {
        assert_eq!(n(path, &[("cf-ray", "1-AMS"), ("cf-connecting-ip", "198.51.100.60")]), Some(0.0), "{path} from another machine");
        assert_eq!(n(path, &[]), Some(1.0), "{path} from this machine");
        assert_eq!(n(path, &[("cf-ray", "1-AMS"), ("cf-connecting-ip", "198.51.100.60"), ("x-eem-admin", TOK)]), Some(1.0), "{path} with the admin token");
    }
}
