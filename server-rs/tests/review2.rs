//! Access-control attacks that slipped past the first round of rights checks. Each test is the
//! attack, and must keep failing.

mod common;
use common::json::Value;
use common::*;
use std::cell::RefCell;

fn api(p: u16, method: &str, path: &str, cred: Option<&str>, body: &str) -> (u16, Value) {
    let h: Vec<(&str, &str)> = cred.map(|c| vec![("x-eem-admin", c)]).unwrap_or_default();
    let (st, raw) = http(p, method, path, &h, body);
    (st, common::json::parse(body_of(&raw)).unwrap_or(Value::Null))
}

fn account(p: u16, name: &str, role: &str) -> String {
    let (st, a) = api(p, "POST", "/admin/api/accounts", Some(TOK), &format!(r#"{{"action":"create","name":"{name}","role":"{role}"}}"#));
    assert_eq!(st, 200, "{a:?}");
    let inv = a.str_of("invite").expect("an invite").to_string();
    let (st, r) = api(p, "POST", "/admin/api/accounts/redeem", None, &format!(r#"{{"invite":"{inv}"}}"#));
    assert_eq!(st, 200, "{r:?}");
    r.str_of("token").unwrap().to_string()
}

/// Joins; returns the socket, the session.state text and an identity.state seen before it.
fn join_with(p: u16, sid: &str, cid: &str, name: &str, extra: &str) -> (Ws, String, String) {
    let (s, st) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
    assert_eq!(st, 101);
    let mut w = Ws(s);
    w.send(&format!(r#"{{"v":1,"kind":"session.join","sessionId":"{sid}","clientId":"{cid}","name":"{name}"{extra}}}"#));
    let ident = RefCell::new(String::new());
    let state = w.wait(
        |t| {
            if t.contains(r#""kind":"identity.state""#) {
                *ident.borrow_mut() = t.to_string();
            }
            if t.contains(r#""kind":"error""#) {
                panic!("{cid} joining {sid}: {t}");
            }
            t.contains(r#""kind":"session.state""#)
        },
        "session.state",
    );
    (w, state, ident.into_inner())
}

/// A join over a socket whose tunnel headers name `ip`; the first answer that is an error or a state.
fn join_from(p: u16, ip: &str, body: &str) -> String {
    join_via(p, &format!("cf-ray: 1-AMS\r\ncf-connecting-ip: {ip}\r\n"), body)
}

/// The same through a proxy that names its caller in a header the server does not believe (as
/// Caddy or nginx without EEM_TRUST_PROXY): every caller shares one bucket.
fn join_behind_proxy(p: u16, ip: &str, body: &str) -> String {
    join_via(p, &format!("X-Forwarded-For: {ip}\r\n"), body)
}

fn join_via(p: u16, headers: &str, body: &str) -> String {
    let mut s = connect(v4(p));
    use std::io::Write;
    write!(
        s,
        "GET / HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n{headers}\r\n"
    )
    .unwrap();
    let mut head = Vec::new();
    let mut b = [0u8; 1];
    use std::io::Read;
    while !head.ends_with(b"\r\n\r\n") {
        if s.read(&mut b).unwrap_or(0) != 1 {
            break;
        }
        head.push(b[0]);
    }
    assert_eq!(status_of(&head), 101, "{}", String::from_utf8_lossy(&head));
    let mut w = Ws(s);
    w.send(body);
    w.wait(|t| t.contains(r#""kind":"error""#) || t.contains(r#""kind":"session.state""#), "a join answer")
}

/// A moderator who could loosen settings would read a private session's id, make it public,
/// clear its password and join it by id as an editor. A moderator only makes a session stricter.
#[test]
fn a_moderator_only_makes_a_session_stricter() {
    let srv = start("r2-mod", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let (hs, _) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
    let mut h = Ws(hs);
    h.send(r#"{"v":1,"kind":"session.create","sessionId":"sess_r1","clientId":"cli_h","name":"H","settings":{"visibility":"private","password":"pw-host-1"}}"#);
    h.wait(|t| t.contains(r#""kind":"session.created""#), "created");
    let m = account(p, "Mo", "moderator");
    let set = |body: &str| api(p, "POST", "/admin/api/session/settings", Some(&m), &format!(r#"{{"sessionId":"sess_r1","settings":{body}}}"#));
    // A required mod the host set.
    let (st, v) = api(p, "POST", "/admin/api/session/settings", Some(TOK), r#"{"sessionId":"sess_r1","settings":{"requiredMods":[{"name":"@CBA_A3"}]}}"#);
    assert_eq!(st, 200, "{v:?}");
    for bad in [r#"{"requiredMods":[]}"#, r#"{"requiredMods":[{"name":"@Other"}]}"#, r#"{"visibility":"public"}"#, r#"{"password":""}"#, r#"{"password":"mine-now"}"#, r#"{"visibility":"public","password":""}"#, r#"{"visibility":"listed"}"#] {
        let (st, v) = set(bad);
        assert!(st == 403 && v.str_of("error") == Some("not-allowed"), "a moderator set {bad}: {st} {v:?}");
    }
    // Stricter is fine: private stays private, a name, a password where there was none.
    let (st, v) = set(r#"{"visibility":"private","title":"Locked op","requiredMods":[{"name":"@CBA_A3"},{"name":"@ACE"}]}"#);
    assert_eq!(st, 200, "{v:?}");
    let (hs2, _) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
    let mut h2 = Ws(hs2);
    h2.send(r#"{"v":1,"kind":"session.create","sessionId":"sess_r1b","clientId":"cli_h2","name":"H2","settings":{"visibility":"public"}}"#);
    h2.wait(|t| t.contains(r#""kind":"session.created""#), "created");
    let (st, v) = api(p, "POST", "/admin/api/session/settings", Some(&m), r#"{"sessionId":"sess_r1b","settings":{"password":"now-closed"}}"#);
    assert_eq!(st, 200, "a password where there was none: {v:?}");
    // The host's password still opens sess_r1, and nothing else does.
    let (s1, _) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
    let mut j = Ws(s1);
    j.send(r#"{"v":1,"kind":"session.join","sessionId":"sess_r1","clientId":"cli_m","name":"M"}"#);
    let t = j.wait(|t| t.contains(r#""kind":"error""#) || t.contains(r#""kind":"session.state""#), "the join answer");
    assert!(t.contains("password"), "joined without the host's password: {t}");
    j.send(r#"{"v":1,"kind":"session.join","sessionId":"sess_r1","clientId":"cli_m","name":"M","password":"pw-host-1"}"#);
    j.wait(|t| t.contains(r#""kind":"session.state""#), "the host's password still opens it");
}

/// An address past its 20 new people a minute gets no record for the next joiner. Without care,
/// someone could then join their own room with that member's client id, ask for a secret, and
/// leave the real member `unverified` under the borrower's name from then on.
#[test]
fn a_braked_member_is_not_taken_over_by_a_borrowed_client_id() {
    let srv = start("r2-preempt", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let _host = Ws::join(p, "sess_r2", "cli_h");
    let _fill_host = Ws::join(p, "sess_r2fill", "cli_fh");
    // Behind one tunnel address, 20 joins use up its new people for the minute...
    let shared = "198.51.100.50";
    for i in 0..21 {
        let t = join_from(p, shared, &format!(r#"{{"v":1,"kind":"session.join","sessionId":"sess_r2fill","clientId":"cli_fill{i}","name":"f"}}"#));
        assert!(t.contains(r#""kind":"session.state""#), "{t}");
    }
    // ...so the member, from there too, gets no record.
    let st = join_from(p, shared, r#"{"v":1,"kind":"session.join","sessionId":"sess_r2","clientId":"cli_member","name":"Member"}"#);
    let tok = jparse(&st).get("you").str_of("resumeToken").unwrap().to_string();
    // The borrower, from elsewhere, in a room of its own, with the member's client id, asks for a secret.
    let t = join_from(p, "203.0.113.66", r#"{"v":1,"kind":"session.create","clientId":"cli_member","name":"Borrower","idToken":""}"#);
    assert!(t.contains(r#""kind":"session.state""#), "{t}");
    let (_, v) = api(p, "GET", "/admin/api/people", Some(TOK), "");
    for rec in v.get("people").as_arr().unwrap() {
        if rec.get("protected").as_bool() == Some(true) {
            assert!(!common::json::stringify(rec.get("clientIds")).contains("cli_member"), "a protected record took a member's client id: {rec:?}");
        }
    }
    // The member comes back to its own slot: not `unverified`, never shown with the borrower's name.
    join_from(p, shared, &format!(r#"{{"v":1,"kind":"session.join","sessionId":"sess_r2","clientId":"cli_member","name":"Member","resumeToken":"{tok}"}}"#));
    let (_, v) = api(p, "GET", "/admin/api/people?sessionId=sess_r2", Some(TOK), "");
    let row = v.get("people").as_arr().and_then(|a| a.iter().find(|x| x.str_of("clientId") == Some("cli_member")).cloned()).unwrap_or(Value::Null);
    assert_ne!(row.str_of("status"), Some("unverified"), "{row:?}");
    assert!(!common::json::stringify(&row).contains("Borrower"), "{row:?}");
}

/// Limiters keyed on the whole IPv6 address give 60 addresses of one /64 no brake, and join codes
/// could be guessed without limit. A /64 is one caller.
#[test]
fn an_ipv6_line_is_one_caller_for_the_join_brake() {
    let srv = start("r2-v6", &[], &[]);
    let p = srv.port;
    let mut braked = 0;
    for i in 0..60 {
        let t = join_from(p, &format!("2001:db8:77:1::{:x}", i + 1), &format!(r#"{{"v":1,"kind":"session.join","code":"ZZZZ{:02}","clientId":"cli_g{i}","name":"g"}}"#, i));
        if t.contains("rate-limited") {
            braked += 1;
        }
    }
    assert!(braked >= 20, "60 wrong codes from one /64, braked {braked} times");
}

/// An audit answer that merged both rings and kept the newest 300 would let a pass posting 1440
/// times push every owner and account line out. Each ring answers its own newest lines.
#[test]
fn a_busy_pass_does_not_push_the_owners_audit_out() {
    let srv = start("r2-audit", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let _acct = account(p, "Ann", "admin");
    // Ten hosts' passes (ten is what one address may hold), 30 changes each per 10 s (their
    // pace limit), twice: 350 pass lines after the owner's one.
    let mut hosts = Vec::new();
    let mut passes = Vec::new();
    for k in 0..10 {
        let sid = format!("sess_r4_{k}");
        let mut h = Ws::join(p, &sid, &format!("cli_h{k}"));
        h.send(r#"{"v":1,"kind":"console.pass","reqId":"cp"}"#);
        let pass = jparse(&h.wait(|t| t.contains("console.pass.state"), "pass")).str_of("token").unwrap().to_string();
        passes.push((sid, pass));
        hosts.push(h);
    }
    for round in 0..2 {
        for (sid, pass) in &passes {
            for i in 0..(if round == 0 { 30 } else { 5 }) {
                let (st, v) = api(p, "POST", "/admin/api/session/settings", Some(pass), &format!(r#"{{"sessionId":"{sid}","settings":{{"title":"T{i}"}}}}"#));
                assert_eq!(st, 200, "{i}: {v:?}");
            }
        }
        if round == 0 {
            std::thread::sleep(std::time::Duration::from_millis(10_500));
        }
    }
    let (_, v) = api(p, "GET", "/admin/api/audit", Some(TOK), "");
    let own = common::json::stringify(v.get("audit"));
    assert!(own.contains("account-create"), "the owner's line was pushed out: {}", &own[..own.len().min(300)]);
    assert!(v.get("passAudit").as_arr().map(|a| a.len()).unwrap_or(0) >= 300);
}

/// cf-ray is no proof of cloudflared: Caddy and nginx pass a client's own cf-ray and
/// cf-connecting-ip through, and a client would choose its limiter bucket. Without EEM_TUNNEL the
/// headers name nobody, and two "different" callers share one brake.
#[test]
fn cf_headers_name_nobody_without_a_declared_tunnel() {
    let srv = start("r2-cf", &[], &[("EEM_TUNNEL", "")]);
    let p = srv.port;
    let mut braked = 0;
    for i in 0..40 {
        let t = join_from(p, &format!("198.51.100.{}", i + 1), &format!(r#"{{"v":1,"kind":"session.join","code":"QQQQ{:02}","clientId":"cli_q{i}","name":"q"}}"#, i));
        if t.contains("rate-limited") {
            braked += 1;
        }
    }
    assert!(braked >= 10, "40 'different' cf-connecting-ip values each got a fresh brake: braked {braked}");
}

/// Behind a proxy that names nobody (one shared bucket), 30 wrong codes must not keep out a player
/// with the right code, nor the host rejoining with its token, minute after minute.
#[test]
fn a_right_code_and_a_rejoin_get_in_past_others_misses() {
    let srv = start("r2-lock", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    // The host's session, made through the proxy (everyone shares one key).
    let created = join_behind_proxy(p, "203.0.113.1", r#"{"v":1,"kind":"session.create","clientId":"cli_host","name":"Host","settings":{"visibility":"private"}}"#);
    let st = jparse(&created);
    let sid = st.str_of("sessionId").unwrap().to_string();
    let tok = st.get("you").str_of("resumeToken").unwrap().to_string();
    let (_, v) = api(p, "GET", &format!("/admin/api/session?sessionId={sid}"), Some(TOK), "");
    let code = v.get("session").str_of("code").map(String::from).or_else(|| st.get("session").str_of("code").map(String::from)).unwrap_or_default();
    assert_eq!(code.len(), 6, "the session's code: {v:?}");
    let misses = || {
        for i in 0..30 {
            join_behind_proxy(p, "203.0.113.2", &format!(r#"{{"v":1,"kind":"session.join","code":"WWWW{:02}","clientId":"cli_w{i}","name":"w"}}"#, i));
        }
    };
    misses();
    // A player with the right code gets in (within the slow lane), right after 30 misses.
    let got = join_behind_proxy(p, "203.0.113.3", &format!(r#"{{"v":1,"kind":"session.join","code":"{code}","clientId":"cli_p","name":"P"}}"#));
    assert!(got.contains(r#""kind":"session.state""#), "the right code was refused for others' misses: {got}");
    misses();
    // The host comes back with its slot's token.
    let back = join_behind_proxy(p, "203.0.113.1", &format!(r#"{{"v":1,"kind":"session.join","sessionId":"{sid}","clientId":"cli_host","name":"Host","resumeToken":"{tok}"}}"#));
    assert!(back.contains(r#""kind":"session.state""#), "the host was kept out by others' misses: {back}");
}

/// A pass outlives a dropped socket (the grace counts from the drop, not from
/// the holder's last message), and the session it opens is the holder's.
#[test]
fn a_pass_survives_its_holder_dropping_the_link() {
    let srv = start("r2-passdrop", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let mut h = Ws::join(p, "sess_r8", "cli_h8");
    h.send(r#"{"v":1,"kind":"console.pass","reqId":"cp"}"#);
    let pass = jparse(&h.wait(|t| t.contains("console.pass.state"), "pass")).str_of("token").unwrap().to_string();
    drop(h);
    std::thread::sleep(std::time::Duration::from_millis(800));
    let (st, v) = api(p, "GET", "/admin/api/me", Some(&pass), "");
    assert_eq!(st, 200, "the pass ended with the socket: {v:?}");
    assert_eq!(v.get("who").str_of("kind"), Some("pass"), "{v:?}");
}
