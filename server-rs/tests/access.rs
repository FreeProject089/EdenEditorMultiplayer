//! The session lock, the server lock, the allow-lists and their invites (src/access.rs). Each test
//! is a way in that must stay shut, next to the way in that must stay open.

mod common;
use common::json::Value;
use common::*;
use std::io::{Read, Write};

fn api(p: u16, method: &str, path: &str, cred: Option<&str>, body: &str) -> (u16, Value) {
    let h: Vec<(&str, &str)> = cred.map(|c| vec![("x-eem-admin", c)]).unwrap_or_default();
    let (st, raw) = http(p, method, path, &h, body);
    (st, common::json::parse(body_of(&raw)).unwrap_or(Value::Null))
}

fn account(p: u16, name: &str, role: &str) -> String {
    let (st, a) = api(p, "POST", "/admin/api/accounts", Some(TOK), &format!(r#"{{"action":"create","name":"{name}","role":"{role}"}}"#));
    assert_eq!(st, 200, "{a:?}");
    let inv = a.str_of("invite").unwrap().to_string();
    let (_, r) = api(p, "POST", "/admin/api/accounts/redeem", None, &format!(r#"{{"invite":"{inv}"}}"#));
    r.str_of("token").unwrap().to_string()
}

/// A socket from another machine: through the cloudflared tunnel the server was told about, from
/// `ip`. Never local, so only the gates decide.
fn far(p: u16, ip: &str) -> Ws {
    let mut s = connect(v4(p));
    write!(
        s,
        "GET / HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\ncf-ray: 1-AMS\r\ncf-connecting-ip: {ip}\r\n\r\n"
    )
    .unwrap();
    let mut head = Vec::new();
    let mut b = [0u8; 1];
    while !head.ends_with(b"\r\n\r\n") {
        if s.read(&mut b).unwrap_or(0) != 1 {
            break;
        }
        head.push(b[0]);
    }
    assert_eq!(status_of(&head), 101);
    Ws(s)
}

/// What a join gets: Ok((socket, session.state, the identity.state secret or "")), or Err(error code).
fn try_join(mut w: Ws, body: &str) -> Result<(Ws, Value, String), String> {
    w.send(body);
    let mut secret = String::new();
    loop {
        let t = w.wait(|t| t.contains(r#""kind":"error""#) || t.contains(r#""kind":"session.state""#) || t.contains(r#""kind":"identity.state""#), "a join answer");
        let v = jparse(&t);
        match v.str_of("kind") {
            Some("identity.state") => secret = v.str_of("idToken").unwrap_or("").to_string(),
            Some("session.state") => return Ok((w, v, secret)),
            _ => return Err(v.str_of("code").unwrap_or("?").to_string()),
        }
    }
}

fn join(sid: &str, cid: &str, extra: &str) -> String {
    format!(r#"{{"v":1,"kind":"session.join","sessionId":"{sid}","clientId":"{cid}","name":"{cid}"{extra}}}"#)
}

fn resume_of(st: &Value) -> String {
    st.get("you").str_of("resumeToken").unwrap().to_string()
}

/// One frame and the answer of `kind` (or the error).
fn ask(w: &mut Ws, frame: &str, kind: &str) -> Value {
    w.send(frame);
    let k = format!(r#""kind":"{kind}""#);
    jparse(&w.wait(|t| t.contains(&k) || t.contains(r#""kind":"error""#), kind))
}

fn settings(w: &mut Ws, sid: &str, s: &str) {
    let v = ask(w, &format!(r#"{{"v":1,"kind":"lobby.settings","sessionId":"{sid}","settings":{s}}}"#), "lobby.state");
    assert_eq!(v.str_of("kind"), Some("lobby.state"), "{v:?}");
}

/// Every text file under `dir`, end to end.
fn all_text(dir: &std::path::Path) -> String {
    let mut out = String::new();
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let p = e.path();
        if p.is_dir() {
            out.push_str(&all_text(&p));
        } else if let Ok(t) = std::fs::read_to_string(&p) {
            out.push_str(&t);
        }
    }
    out
}

fn people(v: &Value) -> Vec<String> {
    v.get("people").as_arr().map(|a| a.iter().filter_map(|p| p.str_of("personId").map(String::from)).collect()).unwrap_or_default()
}

#[test]
fn a_locked_session_takes_nobody_new_but_its_members_come_back() {
    let srv = start("acl-lock", &[], &[("EEM_ADMIN_TOKEN", TOK), ("EEM_TUNNEL", "cloudflared")]);
    let p = srv.port;
    let sid = "sess_lock";
    let mut host = Ws::join(p, sid, "cli_host");
    let (ed, st, _) = try_join(far(p, "198.51.100.1"), &join(sid, "cli_ed", "")).unwrap();
    let ed_tok = resume_of(&st);
    assert!(st.get("features").as_arr().unwrap().iter().any(|f| f.as_str() == Some("lock")), "the feature is announced");
    settings(&mut host, sid, r#"{"locked":true}"#);
    drop(ed);
    std::thread::sleep(std::time::Duration::from_millis(300));
    // A stranger, a stranger with a member's name, a member's client id without its token: out.
    assert_eq!(try_join(far(p, "198.51.100.2"), &join(sid, "cli_new", "")).err().as_deref(), Some("session-locked"));
    let named = format!(r#"{{"v":1,"kind":"session.join","sessionId":"{sid}","clientId":"cli_x","name":"cli_ed"}}"#);
    assert_eq!(try_join(far(p, "198.51.100.3"), &named).err().as_deref(), Some("session-locked"), "a name proves nothing");
    assert_eq!(try_join(far(p, "198.51.100.4"), &join(sid, "cli_ed", "")).err().as_deref(), Some("session-locked"), "a bare client id proves nothing");
    // The member with its slot's token comes back (an Eden preview does this every time).
    let (_ed, _, _) = try_join(far(p, "198.51.100.1"), &join(sid, "cli_ed", &format!(r#","resumeToken":"{ed_tok}""#))).expect("a member comes back");
    // The admin key opens it.
    try_join(far(p, "198.51.100.5"), &join(sid, "cli_adm", &format!(r#","adminToken":"{TOK}""#))).expect("the admin key");
    // The preflight says so before the socket does.
    let (_, raw) = http(p, "POST", "/v1/join", &[], &format!(r#"{{"sessionId":"{sid}"}}"#));
    let pre = jbody(&raw);
    assert_eq!((pre.get("locked").as_bool(), pre.get("allowList").as_bool()), (Some(true), Some(false)), "{raw}");
    // Kicked, a member has no slot to come back to: once the ban is lifted the lock still holds.
    let (st, _) = http(p, "POST", "/admin/api/kick", ADM, &format!(r#"{{"sessionId":"{sid}","clientId":"cli_ed"}}"#));
    assert_eq!(st, 200);
    let (st, _) = http(p, "POST", "/admin/api/unban", ADM, &format!(r#"{{"sessionId":"{sid}","clientId":"cli_ed"}}"#));
    assert_eq!(st, 200);
    assert_eq!(try_join(far(p, "198.51.100.1"), &join(sid, "cli_ed", &format!(r#","resumeToken":"{ed_tok}""#))).err().as_deref(), Some("session-locked"), "a kicked member's old token is no slot");
    settings(&mut host, sid, r#"{"locked":false}"#);
    try_join(far(p, "198.51.100.2"), &join(sid, "cli_new", "")).expect("unlocked");
}

#[test]
fn an_allow_list_names_proven_people_never_names_or_client_ids() {
    let srv = start("acl-list", &[], &[("EEM_ADMIN_TOKEN", TOK), ("EEM_TUNNEL", "cloudflared")]);
    let p = srv.port;
    let sid = "sess_list";
    let mut host = Ws::join(p, sid, "cli_host");
    let (a, a_st, a_secret) = try_join(far(p, "198.51.100.10"), &join(sid, "cli_a", r#","idToken":"""#)).unwrap();
    assert!(a_secret.starts_with("eemid_"), "a game that asks gets a secret");
    let a_tok = resume_of(&a_st);
    // An older game shows no identity: it cannot be listed.
    let (_old, _, _) = try_join(far(p, "198.51.100.11"), &join(sid, "cli_old", "")).unwrap();
    let v = ask(&mut host, &format!(r#"{{"v":1,"kind":"allow.add","sessionId":"{sid}","clientId":"cli_old"}}"#), "allow.state");
    assert_eq!(v.str_of("code"), Some("not-verified"), "{v:?}");
    let v = ask(&mut host, &format!(r#"{{"v":1,"kind":"allow.add","sessionId":"{sid}","clientId":"cli_a","reqId":"r1"}}"#), "allow.state");
    let listed = people(&v);
    assert_eq!(listed.len(), 1, "{v:?}");
    assert!(listed[0].starts_with("per_") && v.str_of("reqId") == Some("r1"));
    settings(&mut host, sid, r#"{"allowList":true}"#);
    drop(a);
    std::thread::sleep(std::time::Duration::from_millis(300));
    // Not a person on the list: a stranger, a stranger asking for a secret, a stranger with A's
    // name, a stranger with A's client id and no token, a stranger with a made-up secret.
    let out = |ip: &str, body: String| try_join(far(p, ip), &body).err();
    assert_eq!(out("198.51.100.12", join(sid, "cli_s", "")).as_deref(), Some("not-listed"));
    assert_eq!(out("198.51.100.13", join(sid, "cli_s", r#","idToken":"""#)).as_deref(), Some("not-listed"));
    assert_eq!(out("198.51.100.14", format!(r#"{{"v":1,"kind":"session.join","sessionId":"{sid}","clientId":"cli_s2","name":"cli_a","idToken":""}}"#)).as_deref(), Some("not-listed"));
    assert_eq!(out("198.51.100.15", join(sid, "cli_a", "")).as_deref(), Some("not-listed"));
    assert_eq!(out("198.51.100.16", join(sid, "cli_s", &format!(r#","idToken":"eemid_{}""#, "0".repeat(64)))).as_deref(), Some("not-listed"));
    // A members comes back to its slot whatever the list says; A's secret lets A in from another
    // install (a new client id) as well.
    try_join(far(p, "198.51.100.10"), &join(sid, "cli_a", &format!(r#","resumeToken":"{a_tok}""#))).expect("back in its slot");
    try_join(far(p, "198.51.100.17"), &join(sid, "cli_a2", &format!(r#","idToken":"{a_secret}""#))).expect("the person, not the install");
    // Only the host and admins read or change the list.
    let (mut e, _, _) = try_join(far(p, "198.51.100.17"), &join(sid, "cli_a3", &format!(r#","idToken":"{a_secret}""#))).unwrap();
    for k in ["allow.get", "allow.invite", "allow.revoke"] {
        let v = ask(&mut e, &format!(r#"{{"v":1,"kind":"{k}","sessionId":"{sid}"}}"#), "allow.state");
        assert_eq!(v.str_of("code"), Some("lobby-denied"), "{k}: {v:?}");
    }
    // Off the list, off the session (for a newcomer: the open slots stay).
    let v = ask(&mut host, &format!(r#"{{"v":1,"kind":"allow.remove","sessionId":"{sid}","personId":"{}"}}"#, listed[0]), "allow.state");
    assert!(people(&v).is_empty(), "{v:?}");
    assert_eq!(out("198.51.100.18", join(sid, "cli_a4", &format!(r#","idToken":"{a_secret}""#))).as_deref(), Some("not-listed"));
}

#[test]
fn an_invite_lets_one_person_in_once_and_only_where_it_was_made() {
    let srv = start("acl-inv", &[], &[("EEM_ADMIN_TOKEN", TOK), ("EEM_TUNNEL", "cloudflared")]);
    let p = srv.port;
    let sid = "sess_inv";
    let mut host = Ws::join(p, sid, "cli_host");
    let mut other = Ws::join(p, "sess_inv2", "cli_host2");
    settings(&mut host, sid, r#"{"allowList":true}"#);
    let v = ask(&mut host, &format!(r#"{{"v":1,"kind":"allow.invite","sessionId":"{sid}","reqId":"i1"}}"#), "allow.invite");
    let inv = v.str_of("invite").unwrap().to_string();
    assert!(inv.starts_with("eeml_") && v.get("expiresAt").as_f64().unwrap() > 0.0 && v.str_of("reqId") == Some("i1"), "{v:?}");
    let foreign = ask(&mut other, r#"{"v":1,"kind":"allow.invite","sessionId":"sess_inv2"}"#, "allow.invite").str_of("invite").unwrap().to_string();
    // Another session's invite opens nothing here.
    assert_eq!(try_join(far(p, "198.51.100.20"), &join(sid, "cli_f", &format!(r#","idToken":"","invite":"{foreign}""#))).err().as_deref(), Some("not-listed"));
    // A game with no identity at all cannot use one, and does not spend it.
    assert_eq!(try_join(far(p, "198.51.100.21"), &join(sid, "cli_d", &format!(r#","invite":"{inv}""#))).err().as_deref(), Some("not-listed"));
    // The invite, with a game that asks for an identity: in, listed, given a secret.
    let (d, _, d_secret) = try_join(far(p, "198.51.100.21"), &join(sid, "cli_d", &format!(r#","idToken":"","invite":"{inv}""#))).expect("the invite");
    assert!(d_secret.starts_with("eemid_"));
    // Spent: nobody else gets in on it.
    assert_eq!(try_join(far(p, "198.51.100.22"), &join(sid, "cli_e", &format!(r#","idToken":"","invite":"{inv}""#))).err().as_deref(), Some("not-listed"));
    drop(d);
    // D is on the list now: back from another install with the secret, no invite.
    try_join(far(p, "198.51.100.23"), &join(sid, "cli_d2", &format!(r#","idToken":"{d_secret}""#))).expect("listed by the invite");
    // Revoked invites are dead (one invite every 2 s per member).
    std::thread::sleep(std::time::Duration::from_millis(2100));
    let inv2 = ask(&mut host, &format!(r#"{{"v":1,"kind":"allow.invite","sessionId":"{sid}"}}"#), "allow.invite").str_of("invite").unwrap().to_string();
    std::thread::sleep(std::time::Duration::from_millis(2100));
    let v = ask(&mut host, &format!(r#"{{"v":1,"kind":"allow.revoke","sessionId":"{sid}"}}"#), "allow.state");
    assert_eq!(v.get("invites").as_f64(), Some(0.0), "{v:?}");
    assert_eq!(try_join(far(p, "198.51.100.24"), &join(sid, "cli_g", &format!(r#","idToken":"","invite":"{inv2}""#))).err().as_deref(), Some("not-listed"));
    // The list and a live invite survive a restart, and the invite is stored as a hash only.
    let inv3 = ask(&mut host, &format!(r#"{{"v":1,"kind":"allow.invite","sessionId":"{sid}"}}"#), "allow.invite").str_of("invite").unwrap().to_string();
    drop(host);
    drop(other);
    let data = stop_keep(srv);
    let disk = all_text(&data);
    assert!(disk.contains(r#""invites""#) && !disk.contains(&inv3[5..]), "the invite is on disk as a hash only");
    let srv = start_in(data, "acl-inv-2", &[], &[("EEM_ADMIN_TOKEN", TOK), ("EEM_TUNNEL", "cloudflared")]);
    let p = srv.port;
    try_join(far(p, "198.51.100.25"), &join(sid, "cli_d3", &format!(r#","idToken":"{d_secret}""#))).expect("still listed");
    try_join(far(p, "198.51.100.26"), &join(sid, "cli_h2", &format!(r#","idToken":"","invite":"{inv3}""#))).expect("still a live invite");
}

#[test]
fn the_server_lock_and_list_hold_strangers_not_this_machine_nor_the_admin_key() {
    let srv = start("acl-srv", &[], &[("EEM_ADMIN_TOKEN", TOK), ("EEM_TUNNEL", "cloudflared")]);
    let p = srv.port;
    let _maker = Ws::join(p, "sess_srv", "cli_maker");
    let (m, st, m_secret) = try_join(far(p, "198.51.100.30"), &join("sess_srv", "cli_m", r#","idToken":"""#)).unwrap();
    let m_tok = resume_of(&st);
    drop(m);
    let (st, v) = api(p, "POST", "/admin/api/server/settings", Some(TOK), r#"{"settings":{"locked":true}}"#);
    assert_eq!((st, v.get("settings").get("locked").as_bool()), (200, Some(true)), "{v:?}");
    let far_h: &[(&str, &str)] = &[("cf-ray", "1-AMS"), ("cf-connecting-ip", "198.51.100.31")];
    let (_, raw) = http(p, "GET", "/v1/info", &[], "");
    assert_eq!(jbody(&raw).get("locked").as_bool(), Some(true), "{raw}");
    // No new session and no new member from outside, by any door.
    assert_eq!(try_join(far(p, "198.51.100.31"), r#"{"v":1,"kind":"session.create","clientId":"cli_c","name":"C"}"#).err().as_deref(), Some("server-locked"));
    assert_eq!(try_join(far(p, "198.51.100.32"), &join("sess_srv", "cli_n", "")).err().as_deref(), Some("server-locked"));
    let (st, raw) = http(p, "POST", "/v1/session", far_h, r#"{"clientId":"cli_c"}"#);
    assert_eq!((st, jbody(&raw).str_of("error").map(String::from)), (403, Some("server-locked".into())), "{raw}");
    let (st, raw) = http(p, "POST", "/v1/session/import", far_h, r#"{"archive":{"v":1}}"#);
    assert_eq!((st, jbody(&raw).str_of("error").map(String::from)), (403, Some("server-locked".into())), "{raw}");
    // A member back in its slot, this machine, and the admin key: in.
    try_join(far(p, "198.51.100.30"), &join("sess_srv", "cli_m", &format!(r#","resumeToken":"{m_tok}""#))).expect("a member comes back");
    let _local = Ws::join(p, "sess_srv_local", "cli_owner");
    try_join(far(p, "198.51.100.33"), &join("sess_srv", "cli_adm", &format!(r#","adminToken":"{TOK}""#))).expect("the admin key");
    // The server's list: the lock off, the list on. Only people on it make or join sessions.
    api(p, "POST", "/admin/api/server/settings", Some(TOK), r#"{"settings":{"locked":false,"allowList":true}}"#);
    assert_eq!(try_join(far(p, "198.51.100.34"), &join("sess_srv", "cli_p", r#","idToken":"""#)).err().as_deref(), Some("not-listed"));
    let (st, raw) = http(p, "POST", "/v1/session", far_h, r#"{"clientId":"cli_c"}"#);
    assert_eq!((st, jbody(&raw).str_of("error").map(String::from)), (403, Some("not-listed".into())), "{raw}");
    // An admin lists M by person id; M creates a session of its own.
    let (_, ppl) = api(p, "GET", "/admin/api/people", Some(TOK), "");
    let pid = ppl.get("people").as_arr().unwrap().iter().find(|x| x.get("clientIds").as_arr().map(|c| c.iter().any(|c| c.as_str() == Some("cli_m"))).unwrap_or(false)).and_then(|x| x.str_of("id")).map(String::from).expect("M's record");
    let (st, v) = api(p, "POST", "/admin/api/server/allow", Some(TOK), &format!(r#"{{"action":"add","personId":"{pid}"}}"#));
    assert_eq!((st, people(&v)), (200, vec![pid.clone()]), "{v:?}");
    try_join(far(p, "198.51.100.35"), &format!(r#"{{"v":1,"kind":"session.create","clientId":"cli_m9","name":"M","idToken":"{m_secret}"}}"#)).expect("listed");
    // A server invite: one person, once.
    let (_, v) = api(p, "POST", "/admin/api/server/allow", Some(TOK), r#"{"action":"invite"}"#);
    let inv = v.str_of("invite").unwrap().to_string();
    try_join(far(p, "198.51.100.36"), &join("sess_srv", "cli_q", &format!(r#","idToken":"","invite":"{inv}""#))).expect("the server invite");
    assert_eq!(try_join(far(p, "198.51.100.37"), &join("sess_srv", "cli_r", &format!(r#","idToken":"","invite":"{inv}""#))).err().as_deref(), Some("not-listed"));
    // Forgotten, a person is off every list.
    let (st, _) = api(p, "POST", "/admin/api/people", Some(TOK), &format!(r#"{{"action":"forget","id":"{pid}"}}"#));
    assert_eq!(st, 200);
    let (_, v) = api(p, "GET", "/admin/api/server/allow", Some(TOK), "");
    assert!(!people(&v).contains(&pid), "{v:?}");
    // The list is a file of its own and survives a restart.
    let data = stop_keep(srv);
    let file = std::fs::read_to_string(data.join("console").join("allowlist.json")).unwrap();
    assert!(file.contains("per_") && !file.contains(&inv[5..]));
}

#[test]
fn a_moderator_and_a_pass_are_held_to_their_half_of_the_list() {
    let srv = start("acl-mod", &[], &[("EEM_ADMIN_TOKEN", TOK), ("EEM_TUNNEL", "cloudflared")]);
    let p = srv.port;
    let sid = "sess_mod";
    let mut host = Ws::join(p, sid, "cli_host");
    let _other = Ws::join(p, "sess_mod2", "cli_o");
    let m = account(p, "Mo", "moderator");
    let set = |cred: &str, s: &str| api(p, "POST", "/admin/api/session/settings", Some(cred), &format!(r#"{{"sessionId":"{sid}","settings":{s}}}"#)).0;
    // Stricter only: on, never off.
    assert_eq!(set(&m, r#"{"locked":true}"#), 200);
    assert_eq!(set(&m, r#"{"locked":false}"#), 403);
    assert_eq!(set(&m, r#"{"allowList":true}"#), 200);
    assert_eq!(set(&m, r#"{"allowList":false}"#), 403);
    let allow = |cred: &str, s: &str, action: &str| api(p, "POST", "/admin/api/session/allow", Some(cred), &format!(r#"{{"sessionId":"{s}","action":"{action}"}}"#));
    assert_eq!(allow(&m, sid, "invite").0, 403, "a moderator lets nobody in");
    assert_eq!(allow(&m, sid, "revoke").0, 200, "but withdraws invites");
    // The host's pass: its own session, all of it; another session, nothing.
    host.send(r#"{"v":1,"kind":"console.pass"}"#);
    let pass = jparse(&host.wait(|t| t.contains(r#""kind":"console.pass.state""#), "console.pass.state")).str_of("token").unwrap().to_string();
    let (st, v) = allow(&pass, sid, "invite");
    assert!(st == 200 && v.str_of("invite").unwrap_or("").starts_with("eeml_"), "{v:?}");
    assert_eq!(allow(&pass, "sess_mod2", "invite").0, 403);
    assert_eq!(api(p, "POST", "/admin/api/session/settings", Some(&pass), &format!(r#"{{"sessionId":"{sid}","settings":{{"locked":false}}}}"#)).0, 200, "the host's pass opens its own session");
    let (st, v) = api(p, "POST", "/admin/api/session/allow", Some(&pass), &format!(r#"{{"sessionId":"{sid}","action":"add","personId":"per_0123456789abcdef"}}"#));
    assert_eq!(st, 403, "a pass adds members it can see, not any id: {v:?}");
    let (st, v) = api(p, "GET", &format!("/admin/api/session/allow?sessionId={sid}"), Some(&pass), "");
    assert_eq!((st, v.get("invites").as_f64()), (200, Some(1.0)), "{v:?}");
    // The server's list is the admins'.
    assert_eq!(api(p, "POST", "/admin/api/server/allow", Some(&m), r#"{"action":"invite"}"#).0, 403);
    assert_eq!(api(p, "GET", "/admin/api/server/allow", Some(&m), "").0, 200);
    assert_eq!(api(p, "POST", "/admin/api/server/settings", Some(&m), r#"{"settings":{"locked":true}}"#).0, 403);
}

/// The lock and the list are public facts, like a password: every list row says them, so a client
/// shows a session as locked before anyone tries. A private session stays out of reach by its id
/// from another machine, and its lock does not give it away: the stranger hears unknown-session,
/// exactly as for an id that never existed.
#[test]
fn session_rows_say_locked_and_listed_and_a_private_one_still_does_not_exist_from_afar() {
    let srv = start("acl-rows", &[], &[("EEM_ADMIN_TOKEN", TOK), ("EEM_TUNNEL", "cloudflared")]);
    let p = srv.port;
    let mut host = Ws::join(p, "sess_pub", "cli_host");
    settings(&mut host, "sess_pub", r#"{"locked":true,"allowList":true}"#);
    let row_of = |rows: &Value, sid: &str| rows.as_arr().or(rows.get("sessions").as_arr()).or(rows.get("lobbies").as_arr()).unwrap_or_else(|| panic!("no rows: {rows:?}")).iter().find(|r| r.str_of("sessionId") == Some(sid)).cloned().unwrap_or(Value::Null);
    let flags = |r: &Value| (r.get("locked").as_bool(), r.get("allowList").as_bool());

    let (st, rows) = api(p, "GET", "/v1/sessions", None, "");
    assert_eq!(st, 200);
    assert_eq!(flags(&row_of(&rows, "sess_pub")), (Some(true), Some(true)), "/v1/sessions: {rows:?}");
    let list = ask(&mut host, r#"{"v":1,"kind":"session.list"}"#, "session.list");
    assert_eq!(flags(&row_of(list.get("sessions"), "sess_pub")), (Some(true), Some(true)), "session.list: {list:?}");
    let (_, ov) = api(p, "GET", "/admin/api/overview", Some(TOK), "");
    assert_eq!(flags(&row_of(ov.get("sessions"), "sess_pub")), (Some(true), Some(true)), "overview: {ov:?}");
    settings(&mut host, "sess_pub", r#"{"locked":false}"#);
    let (_, rows) = api(p, "GET", "/v1/sessions", None, "");
    assert_eq!(flags(&row_of(&rows, "sess_pub")), (Some(false), Some(true)), "a row follows the setting");

    // A private session, locked and listed: from another machine, by its id, it does not exist.
    let mut owner = Ws::join(p, "sess_priv", "cli_owner");
    settings(&mut owner, "sess_priv", r#"{"visibility":"private","locked":true,"allowList":true}"#);
    let (_, rows) = api(p, "GET", "/v1/sessions", None, "");
    assert!(matches!(row_of(&rows, "sess_priv"), Value::Null), "not listed: {rows:?}");
    let ghost = try_join(far(p, "198.51.100.9"), &join("sess_nobody", "cli_x", "")).err();
    let private = try_join(far(p, "198.51.100.9"), &join("sess_priv", "cli_x", "")).err();
    assert_eq!(ghost.as_deref(), Some("unknown-session"));
    assert_eq!(private, ghost, "a private session answers like one that never existed, lock or not");
}

/// A far HTTP caller: the tunnel the server was told about, from `ip`.
fn far_h(ip: &str) -> Vec<(&'static str, String)> {
    vec![("cf-ray", "1-AMS".to_string()), ("cf-connecting-ip", ip.to_string())]
}

fn http_as(p: u16, method: &str, path: &str, h: &[(&str, String)], body: &str) -> (u16, String) {
    let hh: Vec<(&str, &str)> = h.iter().map(|(k, v)| (*k, v.as_str())).collect();
    let (st, raw) = http(p, method, path, &hh, body);
    (st, body_of(&raw).to_string())
}

/// ui.query from a socket that joined nothing: from afar (`ip`) or from this machine (None).
/// (ok, error).
fn ui_sock(p: u16, ip: Option<&str>, sid: &str, view: &str) -> (bool, String) {
    let mut w = match ip {
        Some(ip) => far(p, ip),
        None => Ws(upgrade(v4(p), &format!("127.0.0.1:{p}"), None).0),
    };
    w.send(&format!(r#"{{"v":1,"kind":"ui.query","reqId":1,"view":"{view}","params":{{"sessionId":"{sid}"}}}}"#));
    let r = jparse(&w.wait(|t| t.contains(r#""kind":"ui.result""#), "a ui.result"));
    (r.get("ok").as_bool() == Some(true), r.str_of("error").unwrap_or("").to_string())
}

/// ui.query through POST /v1/send, an open kind, with a seat attached or not. (ok, error).
fn ui_send(p: u16, h: &[(&str, String)], sid: &str, view: &str, seat: Option<(&str, &str)>) -> (bool, String) {
    let extra = seat.map(|(c, t)| format!(r#","clientId":"{c}","resumeToken":"{t}""#)).unwrap_or_default();
    let (_, b) = http_as(p, "POST", "/v1/send", h, &format!(r#"{{"v":1,"kind":"ui.query","reqId":1,"view":"{view}","params":{{"sessionId":"{sid}"}}{extra}}}"#));
    let v = common::json::parse(&b).unwrap_or(Value::Null);
    let r = v.get("messages").as_arr().and_then(|m| m.iter().find(|x| x.str_of("kind") == Some("ui.result")).cloned()).unwrap_or(Value::Null);
    (r.get("ok").as_bool() == Some(true), r.str_of("error").unwrap_or("").to_string())
}

/// The views of ui.query that read a named session (`clients` was a host's and admins' already;
/// `sessions` is the public list).
const UI_VIEWS: [&str; 4] = ["status", "git", "activity", "history"];

/// The lock and the list keep a session's content too, not only its sockets. Every HTTP path that
/// reads a session's content is tried by a stranger who holds the join code (read from /v1/join
/// while the session was open, or kept from before a private session was locked): open, each
/// answers 200; locked, listed, or behind the server's lock, each answers the join's own refusal,
/// /v1/join hands out no code, and a member back in its seat, this machine and the admin key still
/// read. A kicked member's old seat reads nothing. Every cell is checked and the wrong ones are
/// listed together.
#[test]
fn a_locked_or_listed_session_keeps_its_content_from_strangers_on_every_read_path() {
    let srv = start("acl-content", &[], &[("EEM_ADMIN_TOKEN", TOK), ("EEM_TUNNEL", "cloudflared")]);
    let p = srv.port;
    let mut wrong: Vec<String> = vec![];
    let mut check = |ok: bool, what: String| {
        if !ok {
            wrong.push(what);
        }
    };
    for (sid, private) in [("sess_content", false), ("sess_content_p", true)] {
        let mut host = Ws::join(p, sid, "cli_host");
        host.send(&opj(sid, "cli_host", "op_c1", "ent_c1", "entity.create", r#"{"kind":"Object","class":"Land_CamoBox","position":[1,0,0],"rotation":[0,0,0]}"#));
        host.wait(|t| t.contains(r#""kind":"op.ack""#), "the ack");
        let (_ed, st, _) = try_join(far(p, "198.51.100.40"), &join(sid, "cli_ed", "")).unwrap();
        let ed_tok = resume_of(&st);
        let (_kk, st, _) = try_join(far(p, "198.51.100.41"), &join(sid, "cli_kk", "")).unwrap();
        let kk_tok = resume_of(&st);
        let (st, _) = api(p, "POST", "/admin/api/kick", Some(TOK), &format!(r#"{{"sessionId":"{sid}","clientId":"cli_kk"}}"#));
        assert_eq!(st, 200);
        // The code after the kick (a kick changes it).
        let (_, j) = http_as(p, "POST", "/v1/join", &[], &format!(r#"{{"sessionId":"{sid}"}}"#));
        let code = common::json::parse(&j).unwrap().str_of("code").unwrap_or("").to_string();
        assert_eq!(code.len(), 6, "a code for {sid}: {j}");
        if private {
            settings(&mut host, sid, r#"{"visibility":"private"}"#);
        }
        let stranger = far_h("198.51.100.50");
        // (path, whether a stranger with the code reads it while the session is open)
        let reads: Vec<(String, bool)> = vec![
            (format!("/v1/poll?sessionId={sid}"), !private),
            (format!("/v1/session/members?code={code}"), true),
            (format!("/admin/api/session?code={code}"), true),
            (format!("/admin/api/export?sessionId={sid}&code={code}"), true),
            (format!("/admin/api/git?sessionId={sid}&code={code}"), true),
            (format!("/admin/api/activity?sessionId={sid}&code={code}"), true),
            (format!("/admin/api/presence?sessionId={sid}&code={code}"), true),
            (format!("/admin/api/mfiles?sessionId={sid}&code={code}"), true),
        ];
        let seat_of = |cid: &str, tok: &str| {
            let mut h = far_h("198.51.100.40");
            h.push(("x-eem-client", cid.to_string()));
            h.push(("x-eem-token", tok.to_string()));
            h
        };
        let join_code = |h: &[(&str, String)], extra: &str| {
            let (_, b) = http_as(p, "POST", "/v1/join", h, &format!(r#"{{"sessionId":"{sid}"{extra}}}"#));
            common::json::parse(&b).map(|v| v.str_of("code").unwrap_or("").to_string()).unwrap_or_default()
        };
        for (r, open) in &reads {
            if *open {
                let (st, b) = http_as(p, "GET", r, &stranger, "");
                check(st == 200, format!("{sid} open: {r} answered {st} {b}"));
            }
        }
        if !private {
            check(join_code(&stranger, "") == code, format!("{sid} open: /v1/join hands the code out"));
        }
        // ui.query, by socket and by /v1/send: a public session's views are anyone's while open; a
        // private one is no session to a stranger.
        let ui_want = |gate: &str| if private { "unknown-session".to_string() } else { gate.to_string() };
        for v in UI_VIEWS {
            let (ok, e) = ui_sock(p, Some("198.51.100.51"), sid, v);
            check(ok == !private && (ok || e == "unknown-session"), format!("{sid} open: ui.query {v} by socket: {ok} {e}"));
            let (ok, e) = ui_send(p, &stranger, sid, v, None);
            check(ok == !private && (ok || e == "unknown-session"), format!("{sid} open: ui.query {v} by /v1/send: {ok} {e}"));
        }
        for (set, want) in [(r#"{"locked":true}"#, "session-locked"), (r#"{"locked":false,"allowList":true}"#, "not-listed")] {
            settings(&mut host, sid, set);
            for (r, open) in &reads {
                // A private session's poll was a seat's only before any lock (`forbidden`).
                let want = if *open { want } else { "forbidden" };
                let (st, b) = http_as(p, "GET", r, &stranger, "");
                check(st == 403 && b.contains(&format!(r#""error":"{want}""#)), format!("{sid} {set}: {r} answered {st} {b}"));
                let (st, b) = http_as(p, "GET", &format!("{r}&clientId=cli_kk&token={kk_tok}"), &seat_of("cli_kk", &kk_tok), "");
                check(st == 403, format!("{sid} {set}: the kicked member read {r}: {st} {b}"));
            }
            check(join_code(&stranger, "").is_empty(), format!("{sid} {set}: /v1/join gave a stranger the code"));
            for v in UI_VIEWS {
                let (ok, e) = ui_sock(p, Some("198.51.100.51"), sid, v);
                check(!ok && e == ui_want(want), format!("{sid} {set}: ui.query {v} by a stranger's socket: {ok} {e}"));
                let (ok, e) = ui_send(p, &stranger, sid, v, None);
                check(!ok && e == ui_want(want), format!("{sid} {set}: ui.query {v} by a stranger's /v1/send: {ok} {e}"));
                let (ok, e) = ui_send(p, &stranger, sid, v, Some(("cli_kk", &kk_tok)));
                check(!ok, format!("{sid} {set}: ui.query {v} with a kicked seat: {ok} {e}"));
                let (ok, e) = ui_send(p, &stranger, sid, v, Some(("cli_ed", &ed_tok)));
                check(ok, format!("{sid} {set}: ui.query {v} with a seat: {ok} {e}"));
                if !private {
                    let (ok, e) = ui_sock(p, None, sid, v);
                    check(ok, format!("{sid} {set}: ui.query {v} from this machine: {ok} {e}"));
                }
            }
            // The ways in that stay open: a seat, this machine, the admin key.
            let (st, b) = http_as(p, "GET", &format!("/v1/poll?sessionId={sid}&clientId=cli_ed&token={ed_tok}"), &stranger, "");
            check(st == 200, format!("{sid} {set}: the seated member polls: {st} {b}"));
            for (r, _) in &reads[1..] {
                let (st, b) = http_as(p, "GET", r, &seat_of("cli_ed", &ed_tok), "");
                check(st == 200, format!("{sid} {set}: {r} with a seat: {st} {b}"));
            }
            std::thread::sleep(std::time::Duration::from_millis(1100)); // one export a second per session
            let (st, b) = http_as(p, "GET", &format!("/v1/session/{sid}/export"), &seat_of("cli_ed", &ed_tok), "");
            check(st == 200, format!("{sid} {set}: /v1/session/:id/export with a seat: {st} {b}"));
            let (st, _) = http_as(p, "GET", &format!("/v1/session/{sid}/export"), &seat_of("cli_kk", &kk_tok), "");
            check(st == 403, format!("{sid} {set}: /v1/session/:id/export with a kicked seat: {st}"));
            // (By id, a private session never names its code: that predates the gates.)
            if !private {
                check(join_code(&stranger, &format!(r#","clientId":"cli_ed","resumeToken":"{ed_tok}""#)) == code, format!("{sid} {set}: a member back in its seat gets the code"));
            }
            for (r, _) in reads.iter().filter(|(_, open)| *open) {
                let (st, b) = http_as(p, "GET", r, &[], "");
                check(st == 200, format!("{sid} {set}: this machine reads {r}: {st} {b}"));
            }
            let admin = [stranger.clone(), vec![("x-eem-admin", TOK.to_string())]].concat();
            let (st, _) = http_as(p, "GET", &format!("/admin/api/git?sessionId={sid}"), &admin, "");
            check(st == 200, format!("{sid} {set}: the admin key reads: {st}"));
            if !private {
                let (st, _) = http_as(p, "GET", &format!("/v1/poll?sessionId={sid}"), &admin, "");
                check(st == 200, format!("{sid} {set}: the admin key polls: {st}"));
            }
        }
        settings(&mut host, sid, r#"{"allowList":false}"#);
        // The server's own lock holds the same windows shut.
        let (st, _) = api(p, "POST", "/admin/api/server/settings", Some(TOK), r#"{"settings":{"locked":true}}"#);
        assert_eq!(st, 200);
        for (r, open) in &reads {
            let want = if *open { "server-locked" } else { "forbidden" };
            let (st, b) = http_as(p, "GET", r, &stranger, "");
            check(st == 403 && b.contains(&format!(r#""error":"{want}""#)), format!("{sid} server locked: {r} answered {st} {b}"));
        }
        for v in UI_VIEWS {
            let (ok, e) = ui_sock(p, Some("198.51.100.51"), sid, v);
            check(!ok && e == ui_want("server-locked"), format!("{sid} server locked: ui.query {v} by socket: {ok} {e}"));
            let (ok, e) = ui_send(p, &stranger, sid, v, None);
            check(!ok && e == ui_want("server-locked"), format!("{sid} server locked: ui.query {v} by /v1/send: {ok} {e}"));
        }
        let (st, _) = api(p, "POST", "/admin/api/server/settings", Some(TOK), r#"{"settings":{"locked":false}}"#);
        assert_eq!(st, 200);
    }
    assert!(wrong.is_empty(), "{} cells wrong:\n{}", wrong.len(), wrong.join("\n"));
}

/// A moderator closes doors and never opens one: no session admin from a moderator, who could
/// then unlock the session and mint invites, and no ban of anybody else's lifted (that lets a
/// kicked person back). Their own they may take back: tests/bans.rs.
#[test]
fn a_moderator_makes_no_session_admin_and_lifts_no_other_ban() {
    let srv = start("acl-modrole", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let sid = "sess_modrole";
    let mut host = Ws::join(p, sid, "cli_host");
    let _v = Ws::join(p, sid, "cli_v");
    settings(&mut host, sid, r#"{"locked":true}"#);
    let mo = account(p, "Mod", "moderator");
    for r in ["admin", "host", "Admin", " admin", "owner"] {
        let (st, b) = api(p, "POST", "/admin/api/role", Some(&mo), &format!(r#"{{"sessionId":"{sid}","clientId":"cli_v","role":"{r}"}}"#));
        assert_eq!((st, b.str_of("error")), (403, Some("not-allowed")), "{r}: {b:?}");
    }
    let (st, b) = api(p, "POST", "/admin/api/role", Some(&mo), &format!(r#"{{"sessionId":"{sid}","clientId":"cli_v","role":"viewer"}}"#));
    assert_eq!(st, 200, "editor and viewer stay a moderator's to give: {b:?}");
    let (st, b) = api(p, "POST", "/admin/api/kick", Some(TOK), &format!(r#"{{"sessionId":"{sid}","clientId":"cli_v"}}"#));
    assert_eq!(st, 200, "the owner kicks: {b:?}");
    let (st, b) = api(p, "POST", "/admin/api/unban", Some(&mo), &format!(r#"{{"sessionId":"{sid}","clientId":"cli_v"}}"#));
    assert_eq!((st, b.str_of("error")), (403, Some("not-allowed")), "a moderator lifted a ban: {b:?}");
    let (st, b) = api(p, "POST", "/admin/api/unban", Some(TOK), &format!(r#"{{"sessionId":"{sid}","clientId":"cli_v"}}"#));
    assert_eq!(st, 200, "the owner does: {b:?}");
}

/// A kick keeps the person out, not only the client id and the address: the game makes a new
/// client id every run, and a secret goes wherever its player goes.
#[test]
fn a_ban_follows_the_proven_person_to_a_new_client_id_and_address() {
    let srv = start("acl-banperson", &[], &[("EEM_ADMIN_TOKEN", TOK), ("EEM_TUNNEL", "cloudflared")]);
    let p = srv.port;
    let sid = "sess_banp";
    let _host = Ws::join(p, sid, "cli_host");
    let (ann, _, secret) = try_join(far(p, "198.51.100.61"), &join(sid, "cli_ann1", r#","idToken":"""#)).unwrap();
    assert!(secret.starts_with("eemid_"), "a secret was handed out");
    let (st, _) = api(p, "POST", "/admin/api/kick", Some(TOK), &format!(r#"{{"sessionId":"{sid}","clientId":"cli_ann1"}}"#));
    assert_eq!(st, 200);
    drop(ann);
    let again = try_join(far(p, "198.51.100.62"), &join(sid, "cli_ann2", &format!(r#","idToken":"{secret}""#)));
    assert_eq!(again.err().as_deref(), Some("banned"), "new client id, new address, same person");
    try_join(far(p, "198.51.100.63"), &join(sid, "cli_bob", r#","idToken":"""#)).expect("someone else still joins");
}

/// The list names a person only once that person is on disk: an invite join followed at once by a
/// hard stop leaves no listed ghost behind.
#[test]
fn an_invited_person_is_on_disk_before_the_list_names_them() {
    let srv = start("acl-flush", &[], &[("EEM_ADMIN_TOKEN", TOK), ("EEM_TUNNEL", "cloudflared")]);
    let p = srv.port;
    let sid = "sess_flush";
    let mut host = Ws::join(p, sid, "cli_host");
    settings(&mut host, sid, r#"{"allowList":true}"#);
    let inv = ask(&mut host, &format!(r#"{{"v":1,"kind":"allow.invite","sessionId":"{sid}"}}"#), "allow.invite").str_of("invite").unwrap().to_string();
    let (_w, _, secret) = try_join(far(p, "198.51.100.71"), &join(sid, "cli_inv", &format!(r#","idToken":"","invite":"{inv}""#))).unwrap();
    let listed = people(&ask(&mut host, &format!(r#"{{"v":1,"kind":"allow.get","sessionId":"{sid}"}}"#), "allow.state"));
    let mut srv = srv;
    let _ = srv.child.kill(); // no clean stop: nothing gets a second to write
    let _ = srv.child.wait();
    let data = stop_keep(srv);
    let file = std::fs::read_to_string(data.join("console").join("people.json")).unwrap_or_default();
    assert!(listed.len() == 1 && file.contains(&listed[0]), "the listed person {listed:?} is in people.json: {file}");
    assert!(secret.starts_with("eemid_"), "a secret was made");
    let _ = std::fs::remove_dir_all(&data);
}

/// A session made locked takes the one who made it (its creator token); an invite join refused
/// after the gates (a client id in use) makes nobody and spends nothing; wrong invites count as
/// guesses, like wrong codes. Each part is judged on its own, the wrong ones listed together.
#[test]
fn the_maker_enters_its_locked_session_and_refused_or_wrong_invites_cost_the_guesser() {
    let srv = start("acl-maker", &[], &[("EEM_ADMIN_TOKEN", TOK), ("EEM_TUNNEL", "cloudflared")]);
    let p = srv.port;
    let mut wrong: Vec<String> = vec![];
    let (st, made) = http_as(p, "POST", "/v1/session", &far_h("198.51.100.81"), r#"{"settings":{"locked":true}}"#);
    let made = common::json::parse(&made).unwrap();
    assert_eq!(st, 200, "{made:?}");
    let sid = made.str_of("sessionId").unwrap().to_string();
    let ct = made.str_of("creatorToken").unwrap().to_string();
    let x = try_join(far(p, "198.51.100.82"), &join(&sid, "cli_x", "")).err();
    if x.as_deref() != Some("session-locked") {
        wrong.push(format!("a stranger at the made-locked session: {x:?}"));
    }
    match try_join(far(p, "198.51.100.81"), &join(&sid, "cli_maker", &format!(r#","creatorToken":"{ct}""#))) {
        Err(e) => wrong.push(format!("the maker was refused its own locked session: {e}")),
        Ok(_) => {}
    }

    // An invite join that the slot check refuses: nobody made, the invite still good. A seated
    // host from this machine runs the list, whatever happened above.
    let mut host = Ws::join(p, "sess_inv_refused", "cli_maker");
    let sid = "sess_inv_refused".to_string();
    settings(&mut host, &sid, r#"{"allowList":true}"#);
    let inv = ask(&mut host, &format!(r#"{{"v":1,"kind":"allow.invite","sessionId":"{sid}"}}"#), "allow.invite").str_of("invite").unwrap().to_string();
    let count = || api(p, "GET", "/admin/api/people", Some(TOK), "").1.get("people").as_arr().map(|a| a.len()).unwrap_or(0);
    let before = count();
    let taken = try_join(far(p, "198.51.100.83"), &join(&sid, "cli_maker", &format!(r#","idToken":"","invite":"{inv}""#)));
    if taken.as_ref().err().map(|e| e.as_str()) != Some("clientid-in-use") {
        wrong.push(format!("a join on a taken client id: {:?}", taken.as_ref().err()));
    }
    if count() != before {
        wrong.push(format!("a refused join made a person: {before} -> {}", count()));
    }
    if let Err(e) = try_join(far(p, "198.51.100.83"), &join(&sid, "cli_new", &format!(r#","idToken":"","invite":"{inv}""#))) {
        wrong.push(format!("the invite was spent by the refused join: {e}"));
    }

    // Wrong invites from one address: the join brake comes on, as for wrong codes.
    let mut braked = None;
    for i in 0..40 {
        let bad = format!("eeml_{:064x}", i);
        match try_join(far(p, "198.51.100.84"), &join(&sid, &format!("cli_g{i}"), &format!(r#","idToken":"","invite":"{bad}""#))).err().as_deref() {
            Some("not-listed") => {}
            Some("rate-limited") => {
                braked = Some(i);
                break;
            }
            other => {
                wrong.push(format!("wrong invite {i}: {other:?}"));
                break;
            }
        }
    }
    if braked.is_none() {
        wrong.push("40 wrong invites from one address met no brake".into());
    }
    assert!(wrong.is_empty(), "{} parts wrong:\n{}", wrong.len(), wrong.join("\n"));
}

/// The console reads and sets a session that is on disk but not loaded since the restart.
#[test]
fn console_routes_load_a_session_saved_before_the_restart() {
    let srv = start("acl-load", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let sid = "sess_cold";
    let mut host = Ws::join(p, sid, "cli_host");
    settings(&mut host, sid, r#"{"allowList":true}"#);
    drop(host);
    let data = stop_keep(srv);
    let srv = start_in(data, "acl-load-2", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let (st, a) = api(p, "GET", &format!("/admin/api/session/allow?sessionId={sid}"), Some(TOK), "");
    assert_eq!((st, a.get("allowList").as_bool()), (200, Some(true)), "{a:?}");
    let (st, b) = api(p, "POST", "/admin/api/session/settings", Some(TOK), &format!(r#"{{"sessionId":"{sid}","settings":{{"locked":true}}}}"#));
    assert!(st == 200 && b.get("ok").as_bool() != Some(false), "{b:?}");
}

/// A request through a proxy is not this machine, whatever header the proxy chose to add.
#[test]
fn any_proxy_header_makes_a_caller_a_stranger_to_the_server_lock() {
    let srv = start("acl-via", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let _host = Ws::join(p, "sess_via", "cli_host");
    let (st, _) = api(p, "POST", "/admin/api/server/settings", Some(TOK), r#"{"settings":{"locked":true}}"#);
    assert_eq!(st, 200);
    for h in ["Via: 1.1 caddy", "X-Client-IP: 203.0.113.9", "X-Original-Forwarded-For: 203.0.113.9", "Fly-Client-IP: 203.0.113.9", "X-Forwarded-Port: 443"] {
        let (s, code) = upgrade(v4(p), &format!("127.0.0.1:{p}\r\n{h}"), None);
        assert_eq!(code, 101);
        assert_eq!(try_join(Ws(s), &join("sess_via", "cli_v", "")).err().as_deref(), Some("server-locked"), "{h}");
    }
    let (s, _) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
    try_join(Ws(s), &join("sess_via", "cli_me", "")).expect("this machine still comes in");
}

/// A people record filled by strangers keeps no room from a real invitee, and an invitee never
/// erases a returning player. Seeded on disk: 2000 records, each made by a join asking for an
/// identity, then:
/// - one-off, and shown again the same day: room; the invite gets in;
/// - every record came back on a later day (kept): seven self-made invites (an attacker's own
///   sessions, lists on, one invite each) all get in and the oldest kept record is still there;
///   a plain newcomer on an open session gets in without an identity;
/// - every record noted: the invite still gets in, nothing erased;
/// - the whole file at its ceiling (MAX_PEOPLE_TOTAL, 20000 noted): `people-full`.
#[test]
fn a_flood_of_one_off_identities_never_keeps_an_invitee_out() {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as f64;
    for (tag, extra, rows_n, invites, want) in [
        ("acl-flood", r#""verifiedAt":0"#.to_string(), 2000, 1, None),
        ("acl-sameday", format!(r#""verifiedAt":{},"visits":2"#, now + 1.0), 2000, 1, None),
        ("acl-kept", format!(r#""verifiedAt":{now},"returnedAt":{now}"#), 2000, 7, None),
        ("acl-noted", r#""verifiedAt":0,"note":"keep""#.to_string(), 2000, 1, None),
        ("acl-ceiling", r#""verifiedAt":0,"note":"keep""#.to_string(), 20000, 1, Some("people-full")),
    ] {
        let data = common::tmp_dir(&format!("{tag}-data"));
        std::fs::create_dir_all(data.join("console")).unwrap();
        let rows: Vec<String> = (0..rows_n)
            .map(|i| format!(r#"{{"id":"per_{i:016x}","clientIds":["cli_f{i}"],"names":["F"],"firstSeen":{now},"lastSeen":{},"sessions":["sess_f"],"visits":1,"note":"","hostNotes":[],"secretHash":"{i:064x}",{extra}}}"#, now + i as f64))
            .collect();
        std::fs::write(data.join("console").join("people.json"), format!(r#"{{"v":1,"people":[{}]}}"#, rows.join(","))).unwrap();
        let srv = start_in(data, tag, &[], &[("EEM_ADMIN_TOKEN", TOK), ("EEM_TUNNEL", "cloudflared")]);
        let p = srv.port;
        let mut hosts = vec![];
        for k in 0..invites {
            let sid = format!("sess_flood{k}");
            let mut host = Ws::join(p, &sid, "cli_host");
            settings(&mut host, &sid, r#"{"allowList":true}"#);
            let inv = ask(&mut host, &format!(r#"{{"v":1,"kind":"allow.invite","sessionId":"{sid}"}}"#), "allow.invite").str_of("invite").unwrap().to_string();
            let got = try_join(far(p, &format!("203.0.113.{}", 7 + k)), &join(&sid, &format!("cli_inv{k}"), &format!(r#","idToken":"","invite":"{inv}""#)));
            match want {
                None => {
                    let (w, _, secret) = got.unwrap_or_else(|e| panic!("{tag}: invitee {k} was refused: {e}"));
                    assert!(secret.starts_with("eemid_"), "{tag}: and gets an identity");
                    hosts.push(w);
                }
                Some(code) => assert_eq!(got.err().as_deref(), Some(code), "{tag}: the whole file at its ceiling"),
            }
            hosts.push(host);
        }
        if tag == "acl-kept" || tag == "acl-noted" {
            let file = std::fs::read_to_string(srv.dirs[0].join("console").join("people.json")).unwrap();
            assert!(file.contains(&format!(r#""per_{:016x}""#, 0)), "{tag}: an invite erased the oldest kept record");
        }
        if tag == "acl-kept" {
            let _open = Ws::join(p, "sess_open", "cli_h2");
            let (_, _, secret) = try_join(far(p, "203.0.113.30"), &join("sess_open", "cli_plain", r#","idToken":"""#)).expect("a plain newcomer still joins an open session");
            assert_eq!(secret, "", "with no identity: no room was free to take");
        }
    }
}

/// A player on the list of a session nobody is in (unloaded at the restart) keeps their record
/// when the record is full and newcomers arrive, and gets back into that session with their
/// secret. Only in-memory sessions counted before, and Dave was `not-listed` in his own session.
#[test]
fn a_listed_player_of_an_unloaded_session_keeps_their_record_through_a_flood() {
    let srv = start("acl-dave", &[], &[("EEM_ADMIN_TOKEN", TOK), ("EEM_TUNNEL", "cloudflared")]);
    let p = srv.port;
    let sid = "sess_dave";
    let mut host = Ws::join(p, sid, "cli_host");
    settings(&mut host, sid, r#"{"allowList":true}"#);
    let inv = ask(&mut host, &format!(r#"{{"v":1,"kind":"allow.invite","sessionId":"{sid}"}}"#), "allow.invite").str_of("invite").unwrap().to_string();
    let (dave, _, secret) = try_join(far(p, "198.51.100.120"), &join(sid, "cli_dave", &format!(r#","idToken":"","invite":"{inv}""#))).unwrap();
    drop((dave, host));
    std::thread::sleep(std::time::Duration::from_millis(1500)); // the people file is written
    let data = stop_keep(srv);
    // The record full of newer one-off strangers: Dave's is the oldest, and nothing keeps it but
    // the list of a session that is not loaded.
    let file = data.join("console").join("people.json");
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as f64;
    let mut people = common::json::parse(&std::fs::read_to_string(&file).unwrap()).unwrap();
    // Dave's record last in the file, past 2000 others: a load that cut the file at 2000 lost him.
    let mine: Vec<Value> = people.get("people").as_arr().unwrap().clone();
    let mut rows: Vec<Value> = vec![];
    for i in 0..2000 {
        rows.push(common::json::parse(&format!(r#"{{"id":"per_{i:016x}","clientIds":[],"names":["F"],"firstSeen":{t},"lastSeen":{t},"sessions":["sess_f"],"visits":1,"note":"","hostNotes":[],"secretHash":"{i:064x}","verifiedAt":0}}"#, t = now + 1000.0 + i as f64)).unwrap());
    }
    rows.extend(mine);
    people.set("people", Value::Arr(rows));
    std::fs::write(&file, common::json::stringify(&people)).unwrap();
    let srv = start_in(data, "acl-dave-2", &[], &[("EEM_ADMIN_TOKEN", TOK), ("EEM_TUNNEL", "cloudflared")]);
    let p = srv.port;
    let _open = Ws::join(p, "sess_open", "cli_h2");
    for i in 0..5 {
        try_join(far(p, &format!("198.51.100.{}", 130 + i)), &join("sess_open", &format!("cli_new{i}"), r#","idToken":"""#)).expect("a newcomer");
    }
    let back = try_join(far(p, "198.51.100.121"), &join(sid, "cli_dave2", &format!(r#","idToken":"{secret}""#)));
    assert!(back.is_ok(), "Dave is not let back into his own session: {:?}", back.err());
}

/// A kick ends every slot of the kicked person, not only the one named: Ann in twice (two installs,
/// one secret) loses both sockets, both seats read nothing behind the lock, neither comes back with
/// its resume token from a new address, and a slot of hers that was offline at the kick is out too,
/// after a restart as well.
#[test]
fn a_kick_ends_every_slot_of_the_person() {
    let srv = start("acl-slots", &[], &[("EEM_ADMIN_TOKEN", TOK), ("EEM_TUNNEL", "cloudflared")]);
    let p = srv.port;
    let mut wrong: Vec<String> = vec![];
    let sid = "sess_slots";
    let mut host = Ws::join(p, sid, "cli_host");
    let (_a1, st1, secret) = try_join(far(p, "198.51.100.61"), &join(sid, "cli_a1", r#","idToken":"""#)).unwrap();
    let id = format!(r#","idToken":"{secret}""#);
    let (mut a2, st2, _) = try_join(far(p, "198.51.100.62"), &join(sid, "cli_a2", &id)).unwrap();
    let (a3, st3, _) = try_join(far(p, "198.51.100.64"), &join(sid, "cli_a3", &id)).unwrap();
    let (t1, t2, t3) = (resume_of(&st1), resume_of(&st2), resume_of(&st3));
    drop(a3); // offline at the kick, its slot kept
    std::thread::sleep(std::time::Duration::from_millis(300));
    settings(&mut host, sid, r#"{"locked":true}"#);
    let (st, _) = api(p, "POST", "/admin/api/kick", Some(TOK), &format!(r#"{{"sessionId":"{sid}","clientId":"cli_a1"}}"#));
    assert_eq!(st, 200);
    let kicked = a2.wait(|t| t.contains(r#""kind":"kicked""#) || t.contains(r#""kind":"lobby.state""#) && !t.contains("cli_a2"), "a2 is told");
    if !kicked.contains(r#""kind":"kicked""#) {
        wrong.push(format!("the second slot was not kicked: {kicked}"));
    }
    for (cid, tok) in [("cli_a1", &t1), ("cli_a2", &t2), ("cli_a3", &t3)] {
        let (st, b) = http_as(p, "GET", &format!("/v1/poll?sessionId={sid}&clientId={cid}&token={tok}"), &far_h("198.51.100.65"), "");
        if st != 403 {
            wrong.push(format!("{cid}'s seat polls after the kick: {st} {b}"));
        }
    }
    settings(&mut host, sid, r#"{"locked":false}"#);
    for (cid, tok) in [("cli_a1", &t1), ("cli_a2", &t2), ("cli_a3", &t3)] {
        let r = try_join(far(p, "198.51.100.66"), &join(sid, cid, &format!(r#","resumeToken":"{tok}""#))).err();
        if r.as_deref() != Some("banned") {
            wrong.push(format!("{cid} back with its resume token from a new address: {r:?}"));
        }
    }
    drop(host);
    let data = stop_keep(srv);
    let srv = start_in(data, "acl-slots-2", &[], &[("EEM_ADMIN_TOKEN", TOK), ("EEM_TUNNEL", "cloudflared")]);
    let p = srv.port;
    let r = try_join(far(p, "198.51.100.67"), &join(sid, "cli_a9", &id)).err();
    if r.as_deref() != Some("banned") {
        wrong.push(format!("after a restart, a new slot with her secret: {r:?}"));
    }

    drop(srv);
    assert!(wrong.is_empty(), "{} parts wrong:\n{}", wrong.len(), wrong.join("\n"));
}

/// POST /v1/join tells nobody which invite or secret opens a gated session: wrong ones count as
/// guesses (the brake comes on, 429), and a banned person's secret gets no code from a list that
/// still names them.
#[test]
fn v1_join_is_no_free_oracle_for_invites_or_banned_people() {
    let srv = start("acl-oracle", &[], &[("EEM_ADMIN_TOKEN", TOK), ("EEM_TUNNEL", "cloudflared")]);
    let p = srv.port;
    let mut wrong: Vec<String> = vec![];
    let sid = "sess_oracle";
    let mut host = Ws::join(p, sid, "cli_host");
    settings(&mut host, sid, r#"{"allowList":true}"#);
    let inv = ask(&mut host, &format!(r#"{{"v":1,"kind":"allow.invite","sessionId":"{sid}"}}"#), "allow.invite").str_of("invite").unwrap().to_string();
    let (_ann, _, secret) = try_join(far(p, "198.51.100.91"), &join(sid, "cli_ann", &format!(r#","idToken":"","invite":"{inv}""#))).unwrap();
    let code_for = |ip: &str, extra: &str| {
        let (st, b) = http_as(p, "POST", "/v1/join", &far_h(ip), &format!(r#"{{"sessionId":"{sid}"{extra}}}"#));
        (st, common::json::parse(&b).map(|v| v.str_of("code").unwrap_or("").to_string()).unwrap_or_default())
    };
    let (_, c) = code_for("198.51.100.92", &format!(r#","idToken":"{secret}""#));
    if c.len() != 6 {
        wrong.push(format!("the listed person gets no code: {c:?}"));
    }
    let (st, _) = api(p, "POST", "/admin/api/kick", Some(TOK), &format!(r#"{{"sessionId":"{sid}","clientId":"cli_ann"}}"#));
    assert_eq!(st, 200);
    let (_, c) = code_for("198.51.100.93", &format!(r#","idToken":"{secret}""#));
    if !c.is_empty() {
        wrong.push(format!("the banned person still gets the code: {c}"));
    }
    let mut braked = None;
    for i in 0..60 {
        let (st, c) = code_for("198.51.100.94", &format!(r#","invite":"eeml_{i:064x}""#));
        if st == 429 {
            braked = Some(i);
            break;
        }
        if !c.is_empty() {
            wrong.push(format!("wrong invite {i} got the code"));
            break;
        }
    }
    if braked.is_none() {
        wrong.push("60 wrong invites to /v1/join met no brake".into());
    }
    assert!(wrong.is_empty(), "{} parts wrong:\n{}", wrong.len(), wrong.join("\n"));
}

/// A maker kicked from the session it made locked is not carried back in by the creator token it
/// still holds: the token opens the gates once, for the first one in.
#[test]
fn a_kicked_maker_is_not_carried_back_by_its_creator_token() {
    let srv = start("acl-maker2", &[], &[("EEM_ADMIN_TOKEN", TOK), ("EEM_TUNNEL", "cloudflared")]);
    let p = srv.port;
    let mut wrong: Vec<String> = vec![];
    // The maker of a locked session, kicked, then back with a new client id, a new address, no
    // secret, and the creator token it still holds.
    let (_, made) = http_as(p, "POST", "/v1/session", &far_h("198.51.100.81"), r#"{"settings":{"locked":true}}"#);
    let made = common::json::parse(&made).unwrap();
    let msid = made.str_of("sessionId").unwrap().to_string();
    let ct = made.str_of("creatorToken").unwrap().to_string();
    let maker = try_join(far(p, "198.51.100.81"), &join(&msid, "cli_m1", &format!(r#","creatorToken":"{ct}""#)));
    if let Err(e) = &maker {
        wrong.push(format!("the maker could not enter its locked session: {e}"));
    }
    let (st, _) = api(p, "POST", "/admin/api/kick", Some(TOK), &format!(r#"{{"sessionId":"{msid}","clientId":"cli_m1"}}"#));
    assert_eq!(st, 200);
    let back = try_join(far(p, "198.51.100.85"), &join(&msid, "cli_m2", &format!(r#","creatorToken":"{ct}""#))).err();
    if back.as_deref() != Some("session-locked") {
        wrong.push(format!("the kicked maker came back with its token: {back:?}"));
    }
    assert!(wrong.is_empty(), "{} parts wrong:\n{}", wrong.len(), wrong.join("\n"));
}

/// A person ban outlives a full record: Bob, kicked (a one-day ban on his person) from a session
/// that is then unloaded by a restart, is the oldest record among 2000 strangers. Newcomers arrive;
/// his record is not the room they take, and his secret is still `banned` from a new slot and a
/// new address. Before, his record went first, his secret named nobody, and he walked back in as
/// a stranger.
#[test]
fn a_banned_person_keeps_their_record_and_their_ban_through_a_flood() {
    let srv = start("acl-bob", &[], &[("EEM_ADMIN_TOKEN", TOK), ("EEM_TUNNEL", "cloudflared")]);
    let p = srv.port;
    let sid = "sess_bob";
    let host = Ws::join(p, sid, "cli_host");
    let (bob, _, secret) = try_join(far(p, "198.51.100.140"), &join(sid, "cli_bob", r#","idToken":"""#)).unwrap();
    let (st, _) = api(p, "POST", "/admin/api/kick", Some(TOK), &format!(r#"{{"sessionId":"{sid}","clientId":"cli_bob"}}"#));
    assert_eq!(st, 200);
    drop((bob, host));
    std::thread::sleep(std::time::Duration::from_millis(1500));
    let data = stop_keep(srv);
    let file = data.join("console").join("people.json");
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as f64;
    let mut people = common::json::parse(&std::fs::read_to_string(&file).unwrap()).unwrap();
    let mut rows: Vec<Value> = people.get("people").as_arr().unwrap().clone();
    for i in 0..2000 {
        rows.push(common::json::parse(&format!(r#"{{"id":"per_{i:016x}","clientIds":[],"names":["F"],"firstSeen":{t},"lastSeen":{t},"sessions":["sess_f"],"visits":1,"note":"","hostNotes":[],"secretHash":"{i:064x}","verifiedAt":0}}"#, t = now + 1000.0 + i as f64)).unwrap());
    }
    people.set("people", Value::Arr(rows));
    std::fs::write(&file, common::json::stringify(&people)).unwrap();
    let srv = start_in(data, "acl-bob-2", &[], &[("EEM_ADMIN_TOKEN", TOK), ("EEM_TUNNEL", "cloudflared")]);
    let p = srv.port;
    let _open = Ws::join(p, "sess_open", "cli_h2");
    for i in 0..5 {
        try_join(far(p, &format!("198.51.100.{}", 150 + i)), &join("sess_open", &format!("cli_new{i}"), r#","idToken":"""#)).expect("a newcomer");
    }
    let back = try_join(far(p, "198.51.100.141"), &join(sid, "cli_bob2", &format!(r#","idToken":"{secret}""#))).err();
    assert_eq!(back.as_deref(), Some("banned"), "Bob's ban no longer matches him");
}

/// A session in the trash still holds its people: Trash > Restore brings its list back for 7 days,
/// and a list naming a person with no record lets nobody in. Fay, on the list of a session the
/// admin closes, is the oldest record of a full file; newcomers arrive while the server runs, then
/// again after a restart; the session comes back from the trash and Fay gets in with her secret.
/// Before, closing dropped the session's part of the index and the start read no trash.
#[test]
fn a_listed_player_of_a_trashed_session_keeps_their_record_until_the_trash_is_purged() {
    let data = common::tmp_dir("acl-fay-data");
    std::fs::create_dir_all(data.join("console")).unwrap();
    let later = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as f64 + 3_600_000.0;
    let rows: Vec<String> = (0..2000)
        .map(|i| format!(r#"{{"id":"per_{i:016x}","clientIds":[],"names":["F"],"firstSeen":{t},"lastSeen":{t},"sessions":["sess_f"],"visits":1,"note":"","hostNotes":[],"secretHash":"{i:064x}","verifiedAt":0}}"#, t = later + i as f64))
        .collect();
    std::fs::write(data.join("console").join("people.json"), format!(r#"{{"v":1,"people":[{}]}}"#, rows.join(","))).unwrap();
    let srv = start_in(data, "acl-fay", &[], &[("EEM_ADMIN_TOKEN", TOK), ("EEM_TUNNEL", "cloudflared")]);
    let p = srv.port;
    let sid = "sess_fay";
    let mut host = Ws::join(p, sid, "cli_host");
    settings(&mut host, sid, r#"{"allowList":true}"#);
    let inv = ask(&mut host, &format!(r#"{{"v":1,"kind":"allow.invite","sessionId":"{sid}"}}"#), "allow.invite").str_of("invite").unwrap().to_string();
    let (fay, _, secret) = try_join(far(p, "198.51.100.170"), &join(sid, "cli_fay", &format!(r#","idToken":"","invite":"{inv}""#))).unwrap();
    drop(fay);
    std::thread::sleep(std::time::Duration::from_millis(300));
    let (st, _) = api(p, "POST", "/admin/api/close", Some(TOK), &format!(r#"{{"sessionId":"{sid}"}}"#));
    assert_eq!(st, 200);
    drop(host);
    let _open = Ws::join(p, "sess_open", "cli_h2");
    for i in 0..3 {
        try_join(far(p, &format!("198.51.100.{}", 180 + i)), &join("sess_open", &format!("cli_new{i}"), r#","idToken":"""#)).expect("a newcomer");
    }
    std::thread::sleep(std::time::Duration::from_millis(1500)); // the people file is written
    drop(_open);
    let data = stop_keep(srv);
    let srv = start_in(data, "acl-fay-2", &[], &[("EEM_ADMIN_TOKEN", TOK), ("EEM_TUNNEL", "cloudflared")]);
    let p = srv.port;
    let _open = Ws::join(p, "sess_open2", "cli_h3");
    for i in 0..3 {
        try_join(far(p, &format!("198.51.100.{}", 190 + i)), &join("sess_open2", &format!("cli_newer{i}"), r#","idToken":"""#)).expect("a newcomer");
    }
    let (_, t) = api(p, "GET", "/admin/api/trash", Some(TOK), "");
    let name = t.get("items").as_arr().unwrap().iter().find_map(|e| e.str_of("name").filter(|n| !n.is_empty()).map(String::from)).expect("the closed session is in the trash");
    let (st, r) = api(p, "POST", "/admin/api/trash/restore", Some(TOK), &format!(r#"{{"name":"{name}"}}"#));
    assert_eq!(st, 200, "{r:?}");
    let back = try_join(far(p, "198.51.100.171"), &join(sid, "cli_fay2", &format!(r#","idToken":"{secret}""#)));
    assert!(back.is_ok(), "Fay is not let back into the restored session: {:?}", back.err());
}
