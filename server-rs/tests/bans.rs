//! Who a kick may hit, what an identity proves, and what an unban gives back (handlers2.rs
//! kick_member / lift_bans, consoleh.rs). Every attacker comes from another machine: loopback is
//! exempt from address bans, hidden ids and the stale host slot, so a local run would prove little.

mod common;
use common::json::Value;
use common::*;
use std::io::{Read, Write};
use std::time::Duration;

const ENV: &[(&str, &str)] = &[("EEM_ADMIN_TOKEN", TOK), ("EEM_TUNNEL", "cloudflared")];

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

/// A socket from another machine, through the tunnel the server was told about.
fn far(p: u16, ip: &str) -> Ws {
    let mut s = connect(v4(p));
    write!(
        s,
        "GET / HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: AAAAAAAAAAAAAAAAAAAAAA==\r\nSec-WebSocket-Version: 13\r\ncf-ray: 1-AMS\r\ncf-connecting-ip: {ip}\r\n\r\n"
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

struct In {
    w: Ws,
    tok: String,
    secret: String,
}

/// Ok: in the session, with the slot token and the identity secret if one came. Err: the frame.
fn try_in(mut w: Ws, body: &str) -> Result<In, Value> {
    w.send(body);
    let mut secret = String::new();
    loop {
        let v = jparse(&w.wait(|t| t.contains(r#""kind":"error""#) || t.contains(r#""kind":"session.state""#) || t.contains(r#""kind":"identity.state""#), "a join answer"));
        match v.str_of("kind") {
            Some("identity.state") => secret = v.str_of("idToken").unwrap_or("").to_string(),
            Some("session.state") => return Ok(In { w, tok: v.get("you").str_of("resumeToken").unwrap_or("").to_string(), secret }),
            _ => return Err(v),
        }
    }
}

fn join(sid: &str, cid: &str, extra: &str) -> String {
    format!(r#"{{"v":1,"kind":"session.join","sessionId":"{sid}","clientId":"{cid}","name":"{cid}"{extra}}}"#)
}

fn code_of(r: Result<In, Value>) -> String {
    match r {
        Ok(_) => "in".into(),
        Err(v) => v.str_of("code").unwrap_or("?").to_string(),
    }
}

fn frame_as(w: &mut Ws, frame: &str) {
    w.send(frame);
    std::thread::sleep(Duration::from_millis(250));
}

/// A public session made by a host from another machine: (host, session id).
fn public_by(p: u16, ip: &str, cid: &str, extra: &str) -> (In, String) {
    let mut w = far(p, ip);
    w.send(&format!(r#"{{"v":1,"kind":"session.create","clientId":"{cid}","name":"{cid}","settings":{{"visibility":"public"}},"visibility":"public"{extra}}}"#));
    let mut secret = String::new();
    let mut sid = String::new();
    loop {
        let v = jparse(&w.wait(|t| t.contains(r#""kind":"session.created""#) || t.contains(r#""kind":"error""#) || t.contains(r#""kind":"session.state""#) || t.contains(r#""kind":"identity.state""#), "a create answer"));
        match v.str_of("kind") {
            Some("session.created") => sid = v.str_of("sessionId").unwrap().to_string(),
            Some("identity.state") => secret = v.str_of("idToken").unwrap_or("").to_string(),
            Some("session.state") => return (In { w, tok: v.get("you").str_of("resumeToken").unwrap_or("").to_string(), secret }, sid),
            _ => panic!("{v:?}"),
        }
    }
}

/// The members the console sees, as `id:role`, sorted.
fn members(p: u16, sid: &str) -> Vec<String> {
    let (_, g) = api(p, "GET", &format!("/admin/api/git?sessionId={sid}"), Some(TOK), "");
    let mut v: Vec<String> = g.get("players").as_arr().map(|a| a.iter().map(|x| format!("{}:{}", x.str_of("clientId").unwrap_or(""), x.str_of("role").unwrap_or(""))).collect()).unwrap_or_default();
    v.sort();
    v
}

fn person(p: u16, name: &str) -> Value {
    let (_, r) = api(p, "GET", "/admin/api/people", Some(TOK), "");
    r.get("people").as_arr().unwrap().iter().find(|x| x.get("names").as_arr().map(|n| n.iter().any(|n| n.as_str() == Some(name))).unwrap_or(false) && x.get("protected").as_bool() == Some(true)).cloned().unwrap_or(Value::Null)
}

fn act(p: u16, cred: &str, what: &str, sid: &str, cid: &str) -> (u16, Value) {
    api(p, "POST", &format!("/admin/api/{what}"), Some(cred), &format!(r#"{{"sessionId":"{sid}","clientId":"{cid}"}}"#))
}

/// What "protected" promises: nobody becomes that person, takes their seat, their place on a list
/// or their rights with what others can see of them (client id, name) or with a made-up secret.
#[test]
fn a_protected_person_is_not_taken_over_from_outside() {
    let srv = start("bans-identity", &[], ENV);
    let p = srv.port;
    let (mut host, sid) = public_by(p, "198.51.100.1", "cli_host", r#","idToken":"""#);
    let ann = try_in(far(p, "198.51.100.2"), &join(&sid, "cli_ann", r#","idToken":"""#)).unwrap_or_else(|e| panic!("{e:?}"));
    assert!(ann.secret.starts_with("eemid_"));
    frame_as(&mut host.w, &format!(r#"{{"v":1,"kind":"lobby.role","sessionId":"{sid}","clientId":"cli_ann","role":"admin"}}"#));
    let ann_tok = ann.tok.clone();
    let before = person(p, "cli_ann");
    let mut wrong: Vec<String> = Vec::new();
    let forged = format!("eemid_{}", "0".repeat(64));
    for (what, extra) in [("bare id", String::new()), ("asks for a secret", r#","idToken":"""#.into()), ("made-up secret", format!(r#","idToken":"{forged}""#)), ("made-up seat token", r#","resumeToken":"nope""#.into())] {
        let got = code_of(try_in(far(p, "203.0.113.9"), &join(&sid, "cli_ann", &extra)));
        if !matches!(got.as_str(), "clientid-in-use" | "resume-token-required" | "bad-resume-token") {
            wrong.push(format!("connected, {what}: {got}"));
        }
    }
    drop(ann.w);
    std::thread::sleep(Duration::from_millis(400));
    for (what, extra) in [("bare id", String::new()), ("asks for a secret", r#","idToken":"""#.into()), ("made-up secret", format!(r#","idToken":"{forged}""#)), ("made-up seat token", r#","resumeToken":"nope""#.into())] {
        // From Ann's own address too: an address proves nothing.
        for ip in ["203.0.113.9", "198.51.100.2"] {
            let got = code_of(try_in(far(p, ip), &join(&sid, "cli_ann", &extra)));
            if !matches!(got.as_str(), "resume-token-required" | "bad-resume-token") {
                wrong.push(format!("offline, {what} from {ip}: {got}"));
            }
        }
    }
    // Her name and id in a room of the attacker's own: no secret of hers, nothing in her record.
    for (i, extra) in ["", r#","idToken":"""#, &format!(r#","idToken":"{forged}""#)].iter().enumerate() {
        let (eve, _) = public_by(p, &format!("203.0.113.{}", 20 + i), "cli_ann", extra);
        if !eve.secret.is_empty() {
            wrong.push(format!("a borrowed client id was handed a secret ({extra})"));
        }
    }
    let after = person(p, "cli_ann");
    if common::json::stringify(&before) != common::json::stringify(&after) {
        wrong.push(format!("the record changed: {before:?} -> {after:?}"));
    }
    // The list names Ann; her name, id and address open nothing, her secret does, from anywhere.
    frame_as(&mut host.w, &format!(r#"{{"v":1,"kind":"allow.add","sessionId":"{sid}","clientId":"cli_ann"}}"#));
    frame_as(&mut host.w, &format!(r#"{{"v":1,"kind":"lobby.settings","sessionId":"{sid}","settings":{{"allowList":true}}}}"#));
    for extra in [String::new(), r#","idToken":"""#.to_string(), format!(r#","idToken":"{forged}""#), format!(r#","idToken":"{forged}","invite":"eeml_{}""#, "0".repeat(64))] {
        let b = format!(r#"{{"v":1,"kind":"session.join","sessionId":"{sid}","clientId":"cli_eve","name":"cli_ann"{extra}}}"#);
        let got = code_of(try_in(far(p, "198.51.100.2"), &b));
        if got != "not-listed" {
            wrong.push(format!("the list let in {extra}: {got}"));
        }
    }
    let ok = try_in(far(p, "192.0.2.77"), &join(&sid, "cli_ann_new", &format!(r#","idToken":"{}""#, ann.secret)));
    if let Err(e) = &ok {
        wrong.push(format!("Ann with her secret, new id, new address: {e:?}"));
    }
    // A new id has no rights of the old seat; the old seat comes back with its own token only.
    let m = members(p, &sid);
    if !m.contains(&"cli_ann_new:editor".to_string()) || !m.contains(&"cli_ann:admin".to_string()) || m.iter().any(|x| x.contains("eve")) {
        wrong.push(format!("members: {m:?}"));
    }
    if let Err(e) = try_in(far(p, "192.0.2.77"), &join(&sid, "cli_ann", &format!(r#","resumeToken":"{ann_tok}""#))) {
        wrong.push(format!("her own seat: {e:?}"));
    }
    assert!(wrong.is_empty(), "\n{}", wrong.join("\n"));
}

/// Who a kick may reach. A moderator: neither the host nor a session admin, not even through
/// another seat of the same person. Nobody removes themselves by picking their own second seat.
#[test]
fn a_kick_never_reaches_above_the_one_who_asks() {
    let srv = start("bans-reach", &[], ENV);
    let p = srv.port;
    let mo = account(p, "Mo", "moderator");
    let (mut host, sid) = public_by(p, "198.51.100.1", "cli_host", r#","idToken":"""#);
    let mut adm = try_in(far(p, "198.51.100.2"), &join(&sid, "cli_adm", r#","idToken":"""#)).unwrap_or_else(|e| panic!("{e:?}"));
    frame_as(&mut host.w, &format!(r#"{{"v":1,"kind":"lobby.role","sessionId":"{sid}","clientId":"cli_adm","role":"admin"}}"#));
    // The host's and the admin's second seats (a second PC, an old game): editors.
    let _h2 = try_in(far(p, "198.51.100.3"), &join(&sid, "cli_host2", &format!(r#","idToken":"{}""#, host.secret))).unwrap_or_else(|e| panic!("{e:?}"));
    let _a2 = try_in(far(p, "198.51.100.4"), &join(&sid, "cli_adm2", &format!(r#","idToken":"{}""#, adm.secret))).unwrap_or_else(|e| panic!("{e:?}"));
    let all = members(p, &sid);
    assert_eq!(all, ["cli_adm2:editor", "cli_adm:admin", "cli_host2:editor", "cli_host:host"]);
    let mut wrong: Vec<String> = Vec::new();
    for t in ["cli_host", "cli_adm", "cli_host2", "cli_adm2"] {
        let (st, v) = act(p, &mo, "kick", &sid, t);
        if st != 403 || v.str_of("message").unwrap_or("").is_empty() {
            wrong.push(format!("a moderator's kick of {t}: {st} {v:?}"));
        }
        if members(p, &sid) != all {
            wrong.push(format!("a moderator's kick of {t} left {:?}", members(p, &sid)));
            break;
        }
    }
    // The admin: not the host by the host's other seat, not itself by its own.
    if members(p, &sid) == all {
        for t in ["cli_host2", "cli_adm2", "cli_adm", "cli_host"] {
            frame_as(&mut adm.w, &format!(r#"{{"v":1,"kind":"lobby.kick","sessionId":"{sid}","clientId":"{t}"}}"#));
            if members(p, &sid) != all {
                wrong.push(format!("the session admin's kick of {t} left {:?}", members(p, &sid)));
                break;
            }
        }
    }
    // The host: not itself.
    if members(p, &sid) == all {
        for t in ["cli_host2", "cli_host"] {
            frame_as(&mut host.w, &format!(r#"{{"v":1,"kind":"lobby.kick","sessionId":"{sid}","clientId":"{t}"}}"#));
            if members(p, &sid) != all {
                wrong.push(format!("the host's kick of {t} left {:?}", members(p, &sid)));
                break;
            }
        }
    }
    assert!(wrong.is_empty(), "\n{}", wrong.join("\n"));
    // What stays allowed: the host removes the admin, every seat.
    frame_as(&mut host.w, &format!(r#"{{"v":1,"kind":"lobby.kick","sessionId":"{sid}","clientId":"cli_adm"}}"#));
    assert_eq!(members(p, &sid), ["cli_host2:editor", "cli_host:host"]);
}

/// Two players behind one address (a house, a LAN party): a kick of one must not keep out the
/// other, who is a member, when their game joins again after a preview or a restart.
#[test]
fn a_kick_does_not_shut_out_the_members_behind_the_same_address() {
    let srv = start("bans-house", &[], ENV);
    let p = srv.port;
    let ip = "198.51.100.7";
    let (host, sid) = public_by(p, ip, "cli_host", r#","idToken":"""#);
    let (mut host_w, tok, secret) = (host.w, host.tok, host.secret);
    let _x = try_in(far(p, ip), &join(&sid, "cli_x", r#","idToken":"""#)).unwrap_or_else(|e| panic!("{e:?}"));
    let bob = try_in(far(p, ip), &join(&sid, "cli_bob", r#","idToken":"""#)).unwrap_or_else(|e| panic!("{e:?}"));
    frame_as(&mut host_w, &format!(r#"{{"v":1,"kind":"lobby.kick","sessionId":"{sid}","clientId":"cli_x"}}"#));
    drop(host_w);
    drop(bob.w);
    std::thread::sleep(Duration::from_millis(400));
    let mut wrong: Vec<String> = Vec::new();
    // The preflight the app sends, then the join: the host's seat, Bob's seat, the host after a
    // restart (a new client id, the same secret).
    for (who, extra) in [("cli_host", format!(r#","resumeToken":"{tok}""#)), ("cli_bob", format!(r#","resumeToken":"{}""#, bob.tok)), ("cli_host_again", format!(r#","idToken":"{secret}""#))] {
        let (_, raw) = http(p, "POST", "/v1/join", &[("cf-ray", "1-AMS"), ("cf-connecting-ip", ip)], &format!(r#"{{"sessionId":"{sid}","clientId":"{who}"{extra}}}"#));
        if jbody(&raw).str_of("error").is_some() {
            wrong.push(format!("{who}, /v1/join: {}", body_of(&raw)));
        }
        let got = code_of(try_in(far(p, ip), &join(&sid, who, &extra)));
        if got != "in" {
            wrong.push(format!("{who}: {got}"));
        }
    }
    // The kicked one stays out, by id and by person.
    for (who, extra) in [("cli_x", String::new()), ("cli_x2", format!(r#","idToken":"{}""#, _x.secret))] {
        let got = code_of(try_in(far(p, "203.0.113.50"), &join(&sid, who, &extra)));
        if got != "banned" {
            wrong.push(format!("the kicked {who} from elsewhere: {got}"));
        }
    }
    assert!(wrong.is_empty(), "\n{}", wrong.join("\n"));
}

/// The same house with the host elsewhere: the ban names the address, and still only the kicked one
/// and strangers are held by it, never the member who lives there too.
#[test]
fn an_address_ban_holds_strangers_and_not_the_members_who_share_it() {
    let srv = start("bans-shared", &[], ENV);
    let p = srv.port;
    let ip = "198.51.100.8";
    let (mut host, sid) = public_by(p, "198.51.100.1", "cli_host", "");
    let _x = try_in(far(p, ip), &join(&sid, "cli_x", "")).unwrap_or_else(|e| panic!("{e:?}"));
    let bob = try_in(far(p, ip), &join(&sid, "cli_bob", r#","idToken":"""#)).unwrap_or_else(|e| panic!("{e:?}"));
    frame_as(&mut host.w, &format!(r#"{{"v":1,"kind":"lobby.kick","sessionId":"{sid}","clientId":"cli_x"}}"#));
    assert_eq!(bans(p, TOK)[0].str_of("addr"), Some(format!("tun:{ip}").as_str()), "the address is part of this ban");
    drop(bob.w);
    std::thread::sleep(Duration::from_millis(400));
    let mut wrong: Vec<String> = Vec::new();
    let (seat, id) = (format!(r#","resumeToken":"{}""#, bob.tok), format!(r#","idToken":"{}""#, bob.secret));
    for (who, extra, want) in [("cli_bob", seat.as_str(), "in"), ("cli_bob_again", id.as_str(), "in"), ("cli_new", "", "banned"), ("cli_new", r#","idToken":"""#, "banned"), ("cli_bob", r#","resumeToken":"nope""#, "banned")] {
        let (_, raw) = http(p, "POST", "/v1/join", &[("cf-ray", "1-AMS"), ("cf-connecting-ip", ip)], &format!(r#"{{"sessionId":"{sid}","clientId":"{who}"{extra}}}"#));
        let pre = jbody(&raw).str_of("error").unwrap_or("in").to_string();
        let got = code_of(try_in(far(p, ip), &join(&sid, who, extra)));
        if (pre.as_str(), got.as_str()) != (want, want) {
            wrong.push(format!("{who}{extra}: /v1/join {pre}, join {got}, want {want}"));
        }
    }
    assert!(wrong.is_empty(), "\n{}", wrong.join("\n"));
}

/// A client id is public: getting kicked under somebody else's must not keep its owner out.
#[test]
fn a_kick_earned_under_a_borrowed_client_id_does_not_hold_its_owner() {
    let srv = start("bans-borrowed", &[], ENV);
    let p = srv.port;
    let (_h0, home) = public_by(p, "198.51.100.1", "cli_h0", "");
    let ann = try_in(far(p, "198.51.100.2"), &join(&home, "cli_ann", r#","idToken":"""#)).unwrap_or_else(|e| panic!("{e:?}"));
    let (mut host, sid) = public_by(p, "198.51.100.3", "cli_h1", "");
    let _eve = try_in(far(p, "203.0.113.9"), &join(&sid, "cli_ann", "")).unwrap_or_else(|e| panic!("{e:?}"));
    frame_as(&mut host.w, &format!(r#"{{"v":1,"kind":"lobby.kick","sessionId":"{sid}","clientId":"cli_ann"}}"#));
    assert_eq!(code_of(try_in(far(p, "203.0.113.9"), &join(&sid, "cli_ann", ""))), "banned", "Eve");
    assert_eq!(code_of(try_in(far(p, "203.0.113.10"), &join(&sid, "cli_ann", ""))), "banned", "the id without its owner's secret");
    let mut own = try_in(far(p, "198.51.100.2"), &join(&sid, "cli_ann", &format!(r#","idToken":"{}""#, ann.secret))).map_err(|e| format!("Ann, with her secret: {e:?}")).unwrap();
    // Kicked herself, she is out: her own ban is on her person.
    own.w.send(r#"{"v":1,"kind":"ping"}"#);
    frame_as(&mut host.w, &format!(r#"{{"v":1,"kind":"lobby.kick","sessionId":"{sid}","clientId":"cli_ann"}}"#));
    assert_eq!(code_of(try_in(far(p, "198.51.100.2"), &join(&sid, "cli_ann", &format!(r#","idToken":"{}""#, ann.secret)))), "banned");
}

/// The code a kick retires is what the kicked player still holds: typing it again says `banned`
/// with who can help and when it ends, and never counts as guessing codes.
#[test]
fn the_retired_code_says_banned_and_is_no_guess() {
    let srv = start("bans-code", &[], ENV);
    let p = srv.port;
    let mut host = Ws::join(p, "sess_bc", "cli_host");
    let lobby = |w: &mut Ws, f: &str| {
        w.send(f);
        jparse(&w.wait(|t| t.contains(r#""kind":"lobby.state""#), "lobby.state"))
    };
    let first = lobby(&mut host, r#"{"v":1,"kind":"lobby.settings","sessionId":"sess_bc","settings":{"visibility":"private"}}"#).str_of("code").unwrap().to_string();
    let by_code = |c: &str, cid: &str| format!(r#"{{"v":1,"kind":"session.join","code":"{c}","clientId":"{cid}","name":"{cid}"}}"#);
    let _x = try_in(far(p, "198.51.100.8"), &by_code(&first, "cli_x")).unwrap_or_else(|e| panic!("{e:?}"));
    frame_as(&mut host, r#"{"v":1,"kind":"lobby.kick","sessionId":"sess_bc","clientId":"cli_x"}"#);
    let mut wrong = Vec::new();
    for i in 0..40 {
        match try_in(far(p, "198.51.100.8"), &by_code(&first, "cli_x")) {
            Ok(_) => wrong.push("let in".to_string()),
            Err(v) => {
                let d = v.str_of("detail").unwrap_or("");
                let left = v.get("leftMs").as_f64().unwrap_or(0.0);
                if v.str_of("code") != Some("banned") || !d.contains(" h") || d.contains("1440") || !d.contains("host") || !(left > 86_000_000.0 && left <= 86_400_000.0) || v.get("until").as_f64().is_none() {
                    wrong.push(format!("try {i}: {v:?}"));
                    break;
                }
            }
        }
    }
    // Somebody else with the old code learns nothing about the session.
    let got = code_of(try_in(far(p, "203.0.113.60"), &by_code(&first, "cli_z")));
    if got != "bad-code" {
        wrong.push(format!("a stranger with the old code: {got}"));
    }
    // Let back in: at once, with the code of now, whatever they tried before.
    let (st, r) = act(p, TOK, "unban", "sess_bc", "cli_x");
    let now = r.str_of("code").unwrap_or("").to_string();
    if st != 200 || now.is_empty() || now == first {
        wrong.push(format!("the unban names the code to give them: {st} {r:?}"));
    }
    let got = code_of(try_in(far(p, "198.51.100.8"), &by_code(&now, "cli_x")));
    if got != "in" {
        wrong.push(format!("after the unban: {got}"));
    }
    assert!(wrong.is_empty(), "\n{}", wrong.join("\n"));
}

fn bans(p: u16, cred: &str) -> Vec<Value> {
    let (st, r) = api(p, "GET", "/admin/api/bans", Some(cred), "");
    assert_eq!(st, 200, "{r:?}");
    r.get("bans").as_arr().unwrap().to_vec()
}

/// "Let back in" undoes the kick whole: every seat of the person, their person, their address,
/// also where that address stands on somebody else's ban. The other one stays out all the same.
#[test]
fn an_unban_gives_back_everything_the_kick_took() {
    let srv = start("bans-whole", &[], ENV);
    let p = srv.port;
    let (mut host, sid) = public_by(p, "198.51.100.1", "cli_host", "");
    let house = "198.51.100.9";
    let ann = try_in(far(p, house), &join(&sid, "cli_ann", r#","idToken":"""#)).unwrap_or_else(|e| panic!("{e:?}"));
    let id = format!(r#","idToken":"{}""#, ann.secret);
    let _ann2 = try_in(far(p, "198.51.100.10"), &join(&sid, "cli_ann2", &id)).unwrap_or_else(|e| panic!("{e:?}"));
    let zed = try_in(far(p, house), &join(&sid, "cli_zed", r#","idToken":"""#)).unwrap_or_else(|e| panic!("{e:?}"));
    for t in ["cli_zed", "cli_ann"] {
        frame_as(&mut host.w, &format!(r#"{{"v":1,"kind":"lobby.kick","sessionId":"{sid}","clientId":"{t}"}}"#));
    }
    let mut wrong: Vec<String> = Vec::new();
    for (ip, who, extra) in [(house, "cli_ann", ""), ("198.51.100.10", "cli_ann2", ""), ("203.0.113.1", "cli_new", id.as_str())] {
        let got = code_of(try_in(far(p, ip), &join(&sid, who, extra)));
        if got != "banned" {
            wrong.push(format!("before, {who}: {got}"));
        }
    }
    // By the second seat's row: whichever the console shows first is the same person.
    frame_as(&mut host.w, &format!(r#"{{"v":1,"kind":"lobby.unban","sessionId":"{sid}","clientId":"cli_ann2"}}"#));
    for (ip, who, extra) in [(house, "cli_ann", ""), ("198.51.100.10", "cli_ann2", ""), ("203.0.113.1", "cli_new", id.as_str()), (house, "cli_new2", id.as_str())] {
        let got = code_of(try_in(far(p, ip), &join(&sid, who, extra)));
        if got != "in" {
            wrong.push(format!("after, {who} from {ip}: {got}"));
        }
    }
    for (who, extra) in [("cli_zed", String::new()), ("cli_zed2", format!(r#","idToken":"{}""#, zed.secret))] {
        let got = code_of(try_in(far(p, house), &join(&sid, who, &extra)));
        if got != "banned" {
            wrong.push(format!("the other one, {who}: {got}"));
        }
    }
    assert!(wrong.is_empty(), "\n{}", wrong.join("\n"));
}

/// A moderator takes back their own kick and nobody else's; the list says beforehand which, and
/// shows an address to admins alone.
#[test]
fn a_moderator_lets_back_in_only_those_they_removed() {
    let srv = start("bans-own", &[], ENV);
    let p = srv.port;
    let (mo, mia, adam) = (account(p, "Mo", "moderator"), account(p, "Mia", "moderator"), account(p, "Adam", "admin"));
    let (mut host, sid) = public_by(p, "198.51.100.1", "cli_host", "");
    let mut keep = Vec::new();
    for (n, c) in ["cli_a", "cli_b", "cli_c", "cli_d", "cli_e"].iter().enumerate() {
        // cli_d and cli_e share an address.
        let ip = if n >= 3 { "198.51.100.30".to_string() } else { format!("198.51.100.{}", 20 + n) };
        keep.push(try_in(far(p, &ip), &join(&sid, c, "")).unwrap_or_else(|e| panic!("{e:?}")));
    }
    assert_eq!(act(p, &mo, "kick", &sid, "cli_a").0, 200);
    assert_eq!(act(p, &adam, "kick", &sid, "cli_b").0, 200);
    frame_as(&mut host.w, &format!(r#"{{"v":1,"kind":"lobby.kick","sessionId":"{sid}","clientId":"cli_c"}}"#));
    assert_eq!(act(p, &mo, "kick", &sid, "cli_d").0, 200);
    assert_eq!(act(p, &adam, "kick", &sid, "cli_e").0, 200);
    let row = |cred: &str, c: &str| bans(p, cred).into_iter().find(|b| b.str_of("clientId") == Some(c)).unwrap_or(Value::Null);
    let lifts = |cred: &str| ["cli_a", "cli_b", "cli_c", "cli_d"].map(|c| row(cred, c).get("canLift").as_bool());
    assert_eq!(lifts(&mia), [Some(false); 4]);
    assert_eq!(lifts(&adam), [Some(true); 4]);
    assert_eq!(lifts(&mo)[..3], [Some(true), Some(false), Some(false)]);
    assert_eq!(lifts(&mo)[3], Some(false), "cli_e's ban at the same address is not Mo's: the button would only be refused");
    let made: Vec<(String, String)> = ["cli_a", "cli_b", "cli_c"].iter().map(|c| (row(&mo, c).str_of("byName").unwrap().into(), row(&mo, c).str_of("byRole").unwrap().into())).collect();
    assert_eq!(made, [("Mo".to_string(), "moderator".to_string()), ("Adam".into(), "server-admin".into()), ("cli_host".into(), "host".into())]);
    // Everything a moderator can read, whole: no address, and never the code a kick retired.
    let texts = |cred: &str| ["bans".to_string(), "overview".into(), "people".into()].map(|r| common::json::stringify(&api(p, "GET", &format!("/admin/api/{r}"), Some(cred), "").1)).join("\n");
    assert!(!texts(&mo).contains("198.51.100."), "an address reached a moderator");
    assert!(texts(&adam).contains("198.51.100.21"), "an admin reads it");
    // The retired code and the account id stay on the server: nobody's console reads them.
    for who in [mo.as_str(), adam.as_str(), TOK] {
        assert!(bans(p, who).iter().all(|b| b.get_opt("code").is_none() && b.get_opt("byAccount").is_none()));
    }
    for (c, by) in [("cli_b", "Adam (server admin)"), ("cli_c", "cli_host (host)"), ("cli_d", "Adam (server admin)")] {
        let (st, v) = act(p, &mo, "unban", &sid, c);
        assert_eq!((st, v.str_of("message").unwrap_or("").contains(by)), (403, true), "{c}: {v:?}");
    }
    assert_eq!(act(p, &mia, "unban", &sid, "cli_a").0, 403, "another moderator's");
    let (st, v) = act(p, &mo, "unban", &sid, "cli_a");
    assert_eq!((st, v.str_of("code")), (200, None), "their own, and no join code to a moderator: {v:?}");
    assert_eq!(code_of(try_in(far(p, "198.51.100.20"), &join(&sid, "cli_a", ""))), "in");
}

/// Nobody is in the session and the server has restarted since: the ban is still listed, and
/// lifting it works. One of the bans is as 0.7.0 wrote it, without who made it.
#[test]
fn a_ban_on_a_session_not_in_memory_is_listed_and_lifted() {
    let srv = start("bans-disk", &[], ENV);
    let p = srv.port;
    let (mut host, sid) = public_by(p, "198.51.100.1", "cli_host", "");
    let _a = try_in(far(p, "198.51.100.41"), &join(&sid, "cli_old", "")).unwrap_or_else(|e| panic!("{e:?}"));
    let _b = try_in(far(p, "198.51.100.42"), &join(&sid, "cli_new", "")).unwrap_or_else(|e| panic!("{e:?}"));
    for t in ["cli_old", "cli_new"] {
        frame_as(&mut host.w, &format!(r#"{{"v":1,"kind":"lobby.kick","sessionId":"{sid}","clientId":"{t}"}}"#));
    }
    std::thread::sleep(Duration::from_millis(500));
    drop(host.w);
    let dir = stop_keep(srv);
    let mut edited = 0;
    for f in files_under(&dir) {
        let Ok(raw) = std::fs::read_to_string(&f) else { continue };
        let Ok(mut v) = common::json::parse(&raw) else { continue };
        let Some(Value::Arr(bs)) = v.as_obj_mut().and_then(|o| o.get_mut("bans")) else { continue };
        for b in bs.iter_mut().filter(|b| b.str_of("clientId") == Some("cli_old")) {
            let o = b.as_obj_mut().unwrap();
            for k in ["byName", "byRole", "byAccount", "code"] {
                o.remove(k);
            }
            edited += 1;
        }
        std::fs::write(&f, common::json::stringify(&v)).unwrap();
    }
    assert!(edited > 0, "no stored ban found under {dir:?}");
    let srv = start_in(dir, "bans-disk2", &[], ENV);
    let p = srv.port;
    let mo = account(p, "Mo", "moderator");
    let mut ids: Vec<String> = bans(p, &mo).iter().map(|b| format!("{} in {} by {}", b.str_of("clientId").unwrap(), b.str_of("sessionId").unwrap() == sid, b.str_of("byRole").unwrap())).collect();
    ids.sort();
    assert_eq!(ids, ["cli_new in true by host", "cli_old in true by "]);
    assert_eq!(act(p, &mo, "unban", &sid, "cli_old").0, 403, "nobody knows whose it was: not a moderator's");
    assert_eq!(act(p, TOK, "unban", &sid, "cli_old").0, 200);
    assert_eq!(code_of(try_in(far(p, "198.51.100.41"), &join(&sid, "cli_old", ""))), "in");
    assert_eq!(bans(p, TOK).len(), 1);
    // The list follows the session out of the server.
    assert_eq!(act(p, TOK, "close", &sid, "").0, 200);
    assert_eq!(bans(p, TOK).len(), 0, "a closed session keeps nobody out");
}

fn files_under(d: &std::path::Path) -> Vec<std::path::PathBuf> {
    let mut v = Vec::new();
    for e in std::fs::read_dir(d).into_iter().flatten().flatten() {
        if e.path().is_dir() { v.extend(files_under(&e.path())) } else { v.push(e.path()) }
    }
    v
}

/// "Who removed whom, when, and why was I refused", from the console's two lists alone.
#[test]
fn the_logs_say_who_removed_whom_and_why_somebody_was_refused() {
    let srv = start("bans-logs", &[], ENV);
    let p = srv.port;
    let mo = account(p, "Mo", "moderator");
    let (mut host, sid) = public_by(p, "198.51.100.1", "cli_host", "");
    let mut ed = try_in(far(p, "198.51.100.51"), &join(&sid, "cli_ed", "")).unwrap_or_else(|e| panic!("{e:?}"));
    let _x = try_in(far(p, "198.51.100.52"), &join(&sid, "cli_x", "")).unwrap_or_else(|e| panic!("{e:?}"));
    let _y = try_in(far(p, "198.51.100.53"), &join(&sid, "cli_y", "")).unwrap_or_else(|e| panic!("{e:?}"));
    for _ in 0..3 {
        frame_as(&mut ed.w, &format!(r#"{{"v":1,"kind":"lobby.kick","sessionId":"{sid}","clientId":"cli_x"}}"#));
    }
    frame_as(&mut host.w, &format!(r#"{{"v":1,"kind":"lobby.kick","sessionId":"{sid}","clientId":"cli_x"}}"#));
    act(p, &mo, "kick", &sid, "cli_host");
    act(p, &mo, "kick", &sid, "cli_y");
    for _ in 0..3 {
        assert_eq!(code_of(try_in(far(p, "198.51.100.52"), &join(&sid, "cli_x", ""))), "banned");
    }
    act(p, TOK, "unban", &sid, "cli_y");
    frame_as(&mut host.w, &format!(r#"{{"v":1,"kind":"lobby.unban","sessionId":"{sid}","clientId":"cli_x"}}"#));
    let (_, l) = api(p, "GET", "/admin/api/log", Some(TOK), "");
    let ev = common::json::stringify(&l);
    let mut wrong = Vec::new();
    for (n, want) in [
        (1, "cli_ed: only the host or a session admin removes somebody"),
        (1, "cli_host (host) removed cli_x (cli_x)"),
        (1, "Mo (moderator) removed cli_y (cli_y)"),
        (1, "banned: cli_x (removed by cli_host (host), ends in 24 h)"),
        (1, "the server's owner let cli_y (cli_y) back in"),
        (1, "cli_host (host) let cli_x (cli_x) back in"),
        (1, "this person is the host"),
    ] {
        let got = ev.matches(want).count();
        if got != n {
            wrong.push(format!("events: {got} of {n} \"{want}\""));
        }
    }
    let (_, a) = api(p, "GET", "/admin/api/audit", Some(TOK), "");
    let au = common::json::stringify(&a);
    for (action, who, whom) in [("kick", "Mo", "cli_y"), ("unban", "", "cli_y"), ("kick", "cli_host (host, in the game)", "cli_x"), ("unban", "cli_host (host, in the game)", "cli_x")] {
        let lines = |v: &Value| v.as_arr().map(|x| x.to_vec()).unwrap_or_default();
        let all: Vec<Value> = a.as_obj().unwrap().keys().flat_map(|k| lines(a.get(k))).collect();
        if !all.iter().any(|l| l.str_of("action") == Some(action) && l.str_of("who").unwrap_or("").contains(who) && l.str_of("target").unwrap_or("").contains(whom) && l.str_of("target").unwrap_or("").contains(&sid)) {
            wrong.push(format!("audit: no {action} of {whom} by {who}"));
        }
    }
    if ev.contains("198.51.100.5") || au.contains("198.51.100.") {
        wrong.push("an address in the logs".into());
    }
    assert!(wrong.is_empty(), "\n{}\n{ev}\n{au}", wrong.join("\n"));
}
