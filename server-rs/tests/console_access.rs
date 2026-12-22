//! Who may do what in the console (consoleh.rs): every admin route walked as every kind of caller
//! (the route table comes from the server, so a new route is walked too), host passes and how they
//! end, accounts and their tokens on disk, the known-people record against someone borrowing an id,
//! a new admin key, live server settings and their reset, and a session renamed by its host.

mod common;
use common::json::Value;
use common::*;
use std::cell::RefCell;

fn api(p: u16, method: &str, path: &str, cred: Option<&str>, body: &str) -> (u16, Value) {
    let h: Vec<(&str, &str)> = cred.map(|c| vec![("x-eem-admin", c)]).unwrap_or_default();
    let (st, raw) = http(p, method, path, &h, body);
    (st, common::json::parse(body_of(&raw)).unwrap_or(Value::Null))
}

fn err(v: &Value) -> String {
    v.str_of("error").unwrap_or("").to_string()
}

/// A websocket client that joins with extra fields; the session.state text, and an identity.state
/// that came before it.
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
            t.contains(r#""kind":"session.state""#)
        },
        "session.state",
    );
    let i = ident.into_inner();
    (w, state, i)
}

fn ask_pass(w: &mut Ws) -> Value {
    w.send(r#"{"v":1,"kind":"console.pass","reqId":"cp1"}"#);
    jparse(&w.wait(|t| t.contains(r#""kind":"console.pass.state""#), "console.pass.state"))
}

fn pass_of(w: &mut Ws) -> String {
    let a = ask_pass(w);
    assert_eq!(a.get("ok").as_bool(), Some(true), "{a:?}");
    a.str_of("token").unwrap().to_string()
}

/// An account made by the owner and redeemed: its token.
fn account(p: u16, name: &str, role: &str) -> String {
    let (st, a) = api(p, "POST", "/admin/api/accounts", Some(TOK), &format!(r#"{{"action":"create","name":"{name}","role":"{role}"}}"#));
    assert_eq!(st, 200, "{a:?}");
    let inv = a.str_of("invite").expect("an invite").to_string();
    let (st, r) = api(p, "POST", "/admin/api/accounts/redeem", None, &format!(r#"{{"invite":"{inv}"}}"#));
    assert_eq!(st, 200, "{r:?}");
    r.str_of("token").unwrap().to_string()
}

/// Let in: not refused for who the caller is. The route may still say no to what it was given
/// (an unknown session or file), which is the handler speaking, not the access check.
fn let_in(st: u16, v: &Value) -> bool {
    let e = err(v);
    !(st == 403 && (e == "not-allowed" || e == "admin-denied")) && !(st == 404 && e == "not-found") && st != 405
}

/// Who may call what, written out by hand: one row per route, one letter per caller, in this
/// order: no credential, a wrong key, a host pass on its own session, the same pass on another
/// session, a moderator account, an admin account, the owner's key. `y`: let in; `-`: refused
/// before the handler runs. Public routes need nothing and let everyone in; the handler then
/// checks what it was given (an invite, a join code).
const MATRIX: &[(&str, &str, &str)] = &[
    ("GET", "/admin/api/capabilities", "--yyyyy"),
    ("GET", "/admin/api/me", "--yyyyy"),
    ("POST", "/admin/api/me", "--yyyyy"),
    ("GET", "/admin/api/routes", "------y"),
    ("GET", "/admin/api/server", "----yyy"),
    ("GET", "/admin/api/server/settings", "----yyy"),
    ("POST", "/admin/api/server/settings", "-----yy"),
    ("GET", "/admin/api/server/allow", "----yyy"),
    ("POST", "/admin/api/server/allow", "-----yy"),
    ("POST", "/admin/api/server/reset", "------y"),
    ("POST", "/admin/api/admin-key", "------y"),
    // And from this machine only, key or not: tests/seat_proof.test.ts.
    ("POST", "/admin/api/address", "------y"),
    ("GET", "/admin/api/accounts", "------y"),
    ("POST", "/admin/api/accounts", "------y"),
    ("POST", "/admin/api/accounts/redeem", "yyyyyyy"),
    ("GET", "/admin/api/audit", "-----yy"),
    ("GET", "/admin/api/people", "--y-yyy"),
    ("POST", "/admin/api/people", "--y-yyy"),
    ("GET", "/admin/api/session/settings", "--y-yyy"),
    // A moderator's "y" is for a stricter change only (private, a first password, more required
    // mods): loosening is 403, review2.rs a_moderator_only_makes_a_session_stricter.
    ("POST", "/admin/api/session/settings", "--y-yyy"),
    ("GET", "/admin/api/session/allow", "--y-yyy"),
    // A moderator's "y" is remove and revoke only: add and invite are 403,
    // access.rs a_moderator_and_a_pass_are_held_to_their_half_of_the_list.
    ("POST", "/admin/api/session/allow", "--y-yyy"),
    ("GET", "/admin/api/trash", "-----yy"),
    ("POST", "/admin/api/trash/restore", "-----yy"),
    ("POST", "/admin/api/project/reclaim", "-----yy"),
    // A moderator's "y" is editor and viewer only: admin and host are 403,
    // access.rs a_moderator_makes_no_session_admin.
    ("POST", "/admin/api/role", "--y-yyy"),
    ("GET", "/admin/api/mfiles", "----yyy"),
    ("GET", "/admin/api/mfile", "-----yy"),
    ("GET", "/admin/api/metrics", "-----yy"),
    ("POST", "/admin/api/metrics/capture", "-----yy"),
    ("GET", "/admin/api/commits", "----yyy"),
    ("GET", "/admin/api/overview", "----yyy"),
    ("GET", "/admin/api/git", "----yyy"),
    ("GET", "/admin/api/activity", "----yyy"),
    ("GET", "/admin/api/presence", "----yyy"),
    ("GET", "/admin/api/export", "-----yy"),
    ("POST", "/admin/api/import", "-----yy"),
    ("POST", "/admin/api/import/inspect", "-----yy"),
    ("GET", "/admin/api/clients", "----yyy"),
    ("GET", "/admin/api/unsynced", "----yyy"),
    // Public, and only a join code opens it (checked after the walk): no key, account or pass does.
    ("GET", "/admin/api/session", "-------"),
    ("GET", "/admin/api/log", "-----yy"),
    ("POST", "/admin/api/branch", "-----yy"),
    ("POST", "/admin/api/snapshot", "-----yy"),
    ("POST", "/admin/api/snapshot/diff", "-----yy"),
    ("POST", "/admin/api/snapshot/restore", "-----yy"),
    ("POST", "/admin/api/close", "-----yy"),
    ("POST", "/admin/api/kick", "--y-yyy"),
    // A moderator's "y" is a ban they made themselves: anybody else's is 403,
    // access.rs a_moderator_makes_no_session_admin_and_lifts_no_other_ban, and bans.rs.
    ("POST", "/admin/api/unban", "--y-yyy"),
    ("GET", "/admin/api/bans", "----yyy"),
];

#[test]
fn every_route_is_checked_for_every_kind_of_caller() {
    let srv = start("acc-walk", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let mut host = Ws::join(p, "sess_walk", "cli_host");
    let _other = Ws::join(p, "sess_other", "cli_other");
    let pass = pass_of(&mut host);
    let moder = account(p, "Mona", "moderator");
    let admin = account(p, "Adam", "admin");
    let (st, t) = api(p, "GET", "/admin/api/routes", Some(TOK), "");
    assert_eq!(st, 200);
    let routes: Vec<(String, String)> = t.get("routes").as_arr().unwrap().iter().map(|r| (r.str_of("method").unwrap().to_string(), r.str_of("path").unwrap().to_string())).collect();
    // The matrix is the table: a route added on the server without a row here fails, and so does a
    // row for a route the server no longer has.
    let mut listed: Vec<(String, String)> = MATRIX.iter().map(|(m, p, _)| (m.to_string(), p.to_string())).collect();
    let mut served = routes.clone();
    listed.sort();
    served.sort();
    assert_eq!(listed, served, "the matrix and /admin/api/routes list the same routes");
    let fake = "W".repeat(TOK.len());
    let callers: [(&str, &str, Option<&str>); 7] = [
        ("no credential", "sess_walk", None),
        ("a wrong key", "sess_walk", Some(&fake)),
        ("a host pass on its session", "sess_walk", Some(&pass)),
        ("a host pass on another session", "sess_other", Some(&pass)),
        ("a moderator", "sess_nope", Some(&moder)),
        ("an admin account", "sess_nope", Some(&admin)),
        ("the owner", "sess_nope", Some(TOK)),
    ];
    let mut wrong: Vec<String> = vec![];
    for (n, (m, path, row)) in MATRIX.iter().enumerate() {
        for (i, (who, sid, cred)) in callers.iter().enumerate() {
            // POST /me as a pass ends that pass: walked last, below.
            if *m == "POST" && *path == "/admin/api/me" && (i == 2 || i == 3) {
                continue;
            }
            let mut h: Vec<(&str, &str)> = cred.map(|c| vec![("x-eem-admin", c)]).unwrap_or_default();
            // Each wrong key from an address of its own (through the local tunnel), so the
            // guessing brake, tested elsewhere, does not turn this walk into a wall of 429.
            let ip = format!("198.51.100.{}", n + 1);
            if i == 1 {
                h.extend([("cf-ray", "1-AMS"), ("cf-connecting-ip", ip.as_str())]);
            }
            let (st, raw) = if *m == "GET" { http(p, m, &format!("{path}?sessionId={sid}"), &h, "") } else { http(p, m, path, &h, &format!(r#"{{"sessionId":"{sid}"}}"#)) };
            let v = common::json::parse(body_of(&raw)).unwrap_or(Value::Null);
            let got = let_in(st, &v) && st != 429;
            let want = row.as_bytes()[i] == b'y';
            if got != want {
                wrong.push(format!("{m} {path} as {who}: want {} got {st} {v:?}", if want { "in" } else { "refused" }));
            }
        }
    }
    assert!(wrong.is_empty(), "{} cells differ from the matrix:\n{}", wrong.len(), wrong.join("\n"));
    let (_, ov) = api(p, "GET", "/admin/api/overview", Some(TOK), "");
    let code = ov.get("sessions").as_arr().unwrap().iter().find(|s| s.str_of("sessionId") == Some("sess_walk")).and_then(|s| s.str_of("code")).unwrap().to_string();
    let (st, raw) = http(p, "GET", "/admin/api/session?sessionId=sess_walk", &[("x-eem-code", &code)], "");
    assert_eq!(st, 200, "the join code opens its session: {raw}");
    // A route the table does not list is not reachable at all.
    let (st, _) = api(p, "GET", "/admin/api/no-such-route", Some(TOK), "");
    assert_eq!(st, 404);
    // POST /me as a pass ends that pass, on the server.
    let (st, v) = api(p, "POST", "/admin/api/me", Some(&pass), r#"{"action":"end"}"#);
    assert_eq!((st, v.get("ended").as_bool()), (200, Some(true)));
    assert_eq!(api(p, "GET", "/admin/api/me", Some(&pass), "").0, 403, "the ended pass opens nothing");
}

#[test]
fn a_host_pass_manages_its_session_and_ends_with_the_hosts_rights() {
    let srv = start("acc-pass", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let sid = "sess_pass";
    let mut host = Ws::join(p, sid, "cli_host");
    let mut b = Ws::join(p, sid, "cli_b");
    let mut c = Ws::join(p, sid, "cli_c");
    // A member who is not host or admin gets no pass.
    let a = ask_pass(&mut b);
    assert_eq!(a.str_of("error"), Some("not-host"), "{a:?}");
    let a = ask_pass(&mut host);
    let pass = a.str_of("token").unwrap().to_string();
    assert!(pass.starts_with("eemp_") && pass.len() == 69);
    assert_eq!(a.str_of("path").unwrap(), format!("/admin/#pass={pass}"), "the token rides after # (never sent to a server)");
    let left = a.get("expiresAt").as_f64().unwrap() - now();
    assert!(left > 11.9 * 3_600_000.0 && left <= 12.0 * 3_600_000.0, "12 hours: {left}");

    let (st, me) = api(p, "GET", "/admin/api/me", Some(&pass), "");
    assert_eq!(st, 200);
    assert_eq!(me.get("who").str_of("kind"), Some("pass"));
    assert_eq!(me.get("who").str_of("sessionId"), Some(sid));
    assert!(me.get("session").get("players").as_arr().is_some(), "{me:?}");
    // Rename: the members' panels get the new title, so does the list.
    let (st, r) = api(p, "POST", "/admin/api/session/settings", Some(&pass), &format!(r#"{{"sessionId":"{sid}","settings":{{"title":"Harbor night"}}}}"#));
    assert_eq!((st, r.get("ok").as_bool()), (200, Some(true)), "{r:?}");
    b.wait(|t| t.contains(r#""kind":"lobby.state""#) && t.contains(r#""title":"Harbor night""#), "the new title in lobby.state");
    let (_, raw) = http(p, "GET", "/v1/sessions?all=1", &[], "");
    assert!(raw.contains("Harbor night"), "{raw}");
    // A role, then a kick: as the host would.
    let (st, r) = api(p, "POST", "/admin/api/role", Some(&pass), &format!(r#"{{"sessionId":"{sid}","clientId":"cli_b","role":"admin"}}"#));
    assert_eq!((st, r.get("ok").as_bool()), (200, Some(true)), "{r:?}");
    let (st, r) = api(p, "POST", "/admin/api/kick", Some(&pass), &format!(r#"{{"sessionId":"{sid}","clientId":"cli_c"}}"#));
    assert_eq!((st, r.get("ok").as_bool()), (200, Some(true)), "{r:?}");
    c.wait(|t| t.contains("kick"), "the kick");
    // Not the server.
    for (m, path) in [("GET", "/admin/api/overview"), ("GET", "/admin/api/log"), ("GET", "/admin/api/server/settings"), ("GET", "/admin/api/accounts")] {
        let (st, v) = api(p, m, path, Some(&pass), "");
        assert!(st == 403 && err(&v) == "not-allowed", "{path}: {st} {v:?}");
    }
    let (st, v) = api(p, "POST", "/admin/api/close", Some(&pass), &format!(r#"{{"sessionId":"{sid}"}}"#));
    assert!(st == 403 && err(&v) == "not-allowed", "close: {st} {v:?}");

    // cli_b (an admin now) asks for its own pass; the host gives host to cli_b and cli_b makes the
    // old host an editor. A handoff changes both roles, so both passes end; the new host asks again
    // for one that goes with its new role.
    let pass_b = pass_of(&mut b);
    host.send(&format!(r#"{{"v":1,"kind":"lobby.role","sessionId":"{sid}","clientId":"cli_b","role":"host"}}"#));
    b.wait(|t| t.contains(r#""kind":"lobby.state""#) && t.contains(r#""hostId":"cli_b""#), "cli_b is host");
    b.send(&format!(r#"{{"v":1,"kind":"lobby.role","sessionId":"{sid}","clientId":"cli_host","role":"editor"}}"#));
    b.wait(|t| t.contains(r#""kind":"lobby.state""#) && obj_at(t, r#""clientId":"cli_host""#).contains(r#""role":"editor""#), "the old host is an editor");
    let (st, v) = api(p, "GET", "/admin/api/me", Some(&pass), "");
    assert_eq!((st, err(&v).as_str()), (403, "admin-denied"), "a pass ends with its holder's rights: {v:?}");
    assert_eq!(api(p, "GET", "/admin/api/me", Some(&pass_b), "").0, 403, "an admin's pass ends when its holder becomes host");
    std::thread::sleep(std::time::Duration::from_millis(5100));
    let pass_b2 = pass_of(&mut b);
    assert_eq!(api(p, "GET", "/admin/api/me", Some(&pass_b2), "").0, 200);
    // Revoked by its holder.
    b.send(r#"{"v":1,"kind":"console.pass","revoke":true}"#);
    b.wait(|t| t.contains(r#""revoked":true"#), "revoked");
    assert_eq!(api(p, "GET", "/admin/api/me", Some(&pass_b2), "").0, 403);
    // A session that closes takes its passes with it.
    let mut z = Ws::join(p, "sess_pass_z", "cli_z");
    let pass_z = pass_of(&mut z);
    assert_eq!(api(p, "GET", "/admin/api/me", Some(&pass_z), "").0, 200);
    let (st, _) = api(p, "POST", "/admin/api/close", Some(TOK), r#"{"sessionId":"sess_pass_z"}"#);
    assert_eq!(st, 200);
    assert_eq!(api(p, "GET", "/admin/api/me", Some(&pass_z), "").0, 403, "the session closed");
}

fn now() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as f64
}

#[test]
fn accounts_keep_only_hashes_on_disk_and_survive_a_restart() {
    let srv = start("acc-disk", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let (st, a) = api(p, "POST", "/admin/api/accounts", Some(TOK), r#"{"action":"create","name":"Mona","role":"moderator"}"#);
    assert_eq!(st, 200);
    let id = a.get("account").str_of("id").unwrap().to_string();
    let invite = a.str_of("invite").unwrap().to_string();
    assert!(invite.starts_with("eemi_") && invite.len() == 69);
    let (st, r) = api(p, "POST", "/admin/api/accounts/redeem", None, &format!(r#"{{"invite":"{invite}"}}"#));
    assert_eq!(st, 200);
    let token = r.str_of("token").unwrap().to_string();
    // An invite is used once.
    let (st, r) = api(p, "POST", "/admin/api/accounts/redeem", None, &format!(r#"{{"invite":"{invite}"}}"#));
    assert_eq!((st, err(&r).as_str()), (403, "bad-invite"));
    // A moderator: sessions yes, settings and accounts no.
    assert_eq!(api(p, "GET", "/admin/api/overview", Some(&token), "").0, 200);
    let (st, v) = api(p, "POST", "/admin/api/server/settings", Some(&token), r#"{"settings":{"maxSessions":3}}"#);
    assert!(st == 403 && err(&v) == "not-allowed");
    let (st, v) = api(p, "GET", "/admin/api/accounts", Some(&token), "");
    assert!(st == 403 && err(&v) == "not-allowed");
    // On disk: the hash, never the token or the invite.
    let data = stop_keep(srv);
    let text = std::fs::read_to_string(data.join("console").join("accounts.json")).unwrap();
    assert!(!text.contains(&token[5..]) && !text.contains(&invite[5..]), "no secret on disk: {text}");
    assert!(text.contains("tokenHash") && text.contains("Mona"));
    // The audit list names who did what, never a secret, in a file of its own.
    assert!(!text.contains("account-create"), "audit lines stay out of accounts.json");
    let audit = std::fs::read_to_string(data.join("console").join("audit.log")).unwrap();
    assert!(audit.contains("account-create") && audit.contains("account-redeem") && !audit.contains(&token[5..]) && !audit.contains(&invite[5..]), "{audit}");
    // After a restart the token still opens the console; disabled, it does not.
    let srv = start_in(data, "acc-disk2", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let (st, me) = api(p, "GET", "/admin/api/me", Some(&token), "");
    assert_eq!(st, 200);
    assert_eq!(me.get("who").str_of("role"), Some("moderator"));
    let (st, _) = api(p, "POST", "/admin/api/accounts", Some(TOK), &format!(r#"{{"action":"disable","id":"{id}"}}"#));
    assert_eq!(st, 200);
    assert_eq!(api(p, "GET", "/admin/api/me", Some(&token), "").0, 403);
    // Re-issued: the old token is gone for good, the new invite gives a new one.
    let (_, a) = api(p, "POST", "/admin/api/accounts", Some(TOK), &format!(r#"{{"action":"enable","id":"{id}"}}"#));
    assert_eq!(a.get("ok").as_bool(), Some(true));
    let (_, a) = api(p, "POST", "/admin/api/accounts", Some(TOK), &format!(r#"{{"action":"reissue","id":"{id}"}}"#));
    let inv2 = a.str_of("invite").unwrap().to_string();
    assert_eq!(api(p, "GET", "/admin/api/me", Some(&token), "").0, 403, "the old token stopped");
    let (_, r) = api(p, "POST", "/admin/api/accounts/redeem", None, &format!(r#"{{"invite":"{inv2}"}}"#));
    let t2 = r.str_of("token").unwrap().to_string();
    assert_eq!(api(p, "GET", "/admin/api/me", Some(&t2), "").0, 200);
    let (st, au) = api(p, "GET", "/admin/api/audit", Some(TOK), "");
    assert_eq!(st, 200);
    let audit = common::json::stringify(&au);
    assert!(audit.contains("account-disable") && audit.contains("account-reissue") && !audit.contains(&t2[5..]), "{audit}");
}

#[test]
fn a_borrowed_client_id_is_never_taken_for_the_person() {
    let srv = start("acc-people", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    // A new client asks for its secret at its first join.
    let (mut host, _, _) = join_with(p, "sess_pa", "cli_host", "Host", "");
    let (_alice, _, ident) = join_with(p, "sess_pa", "cli_alice", "Alice", r#","idToken":"""#);
    let id = jparse(&ident);
    let secret = id.str_of("idToken").expect("a secret for the first join").to_string();
    assert!(secret.starts_with("eemid_"));
    host.wait(|t| t.contains(r#""kind":"lobby.state""#) && t.contains(r#""cli_alice":{"status":"new""#), "Alice is new to the host");
    // In another session, with the secret: verified, and the record grows.
    let (mut h2, _, _) = join_with(p, "sess_pb", "cli_h2", "H2", "");
    let (_a2, _, ident) = join_with(p, "sess_pb", "cli_alice", "Alice", &format!(r#","idToken":"{secret}""#));
    assert!(ident.is_empty(), "no second secret");
    h2.wait(|t| t.contains(r#""kind":"lobby.state""#) && t.contains(r#""cli_alice":{"status":"verified""#), "Alice verified");
    // Someone else with Alice's id (ids are public in lobby.state) and no secret: unverified, not merged.
    let (mut h3, _, _) = join_with(p, "sess_pc", "cli_h3", "H3", "");
    let (mut m3, _, ident) = join_with(p, "sess_pc", "cli_alice", "Mallory", r#","idToken":"""#);
    assert!(ident.is_empty(), "no secret handed to a borrowed id");
    let lob = h3.wait(|t| t.contains(r#""kind":"lobby.state""#) && t.contains(r#""cli_alice":{"status":"unverified""#), "unverified");
    assert!(!obj_at(&lob, r#""cli_alice":{"status""#).contains("Mallory"), "the record keeps Alice's names: {lob}");
    // A member who is not the host gets lobby.state without the people.
    m3.send(r#"{"v":1,"kind":"lobby.update","name":"Mallory"}"#);
    let plain = m3.wait(|t| t.contains(r#""kind":"lobby.state""#), "lobby.state");
    assert!(!plain.contains(r#""people""#), "{plain}");
    // An older client (no idToken): new, then known, never unverified.
    let (_o1, _, i1) = join_with(p, "sess_pa", "cli_old", "Old", "");
    assert!(i1.is_empty());
    host.wait(|t| t.contains(r#""kind":"lobby.state""#) && t.contains(r#""cli_old":{"status":"new""#), "old client new");
    let (_o2, _, _) = join_with(p, "sess_pb", "cli_old", "Old", "");
    h2.wait(|t| t.contains(r#""kind":"lobby.state""#) && t.contains(r#""cli_old":{"status":"known""#), "old client known");
    // The console's list, a note, and forgetting (admin role and up).
    let (st, v) = api(p, "GET", "/admin/api/people", Some(TOK), "");
    assert_eq!(st, 200);
    // A person is listed under an id of their own; the client ids they came with are attributes.
    let alice = v.get("people").as_arr().unwrap().iter().find(|x| x.get("protected").as_bool() == Some(true) && common::json::stringify(x.get("clientIds")).contains("\"cli_alice\"")).cloned().unwrap();
    let aid = alice.str_of("id").unwrap().to_string();
    assert!(aid.starts_with("per_"), "{aid}");
    assert!(!common::json::stringify(&v).contains(&secret[6..]), "no secret in the list");
    let moder = account(p, "Mo", "moderator");
    let (st, v) = api(p, "POST", "/admin/api/people", Some(&moder), &format!(r#"{{"action":"forget","id":"{aid}"}}"#));
    assert!(st == 403 && err(&v) == "not-allowed");
    let (st, v) = api(p, "POST", "/admin/api/people", Some(&moder), &format!(r#"{{"action":"note","id":"{aid}","note":"map maker"}}"#));
    assert_eq!((st, v.get("ok").as_bool()), (200, Some(true)));
    let (st, v) = api(p, "POST", "/admin/api/people", Some(TOK), &format!(r#"{{"action":"forget","id":"{aid}"}}"#));
    assert_eq!((st, v.get("ok").as_bool()), (200, Some(true)));
    // Kept across a restart: the server writes what it holds in memory on the way out.
    let data = stop_keep(srv);
    let text = std::fs::read_to_string(data.join("console").join("people.json")).unwrap();
    assert!(text.contains("cli_old") && !text.contains("cli_alice") && !text.contains("eemid_"), "{text}");
    let srv = start_in(data, "acc-people2", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let (_, v) = api(srv.port, "GET", "/admin/api/people", Some(TOK), "");
    assert!(common::json::stringify(&v).contains("cli_old"));
}

#[test]
fn a_new_admin_key_replaces_the_old_one_at_once_and_on_disk() {
    let home = tmp_dir("acc-key-home");
    std::fs::write(home.join("admin.token"), format!("{TOK}\n")).unwrap();
    // The key read from the per-user token file (no EEM_ADMIN_TOKEN): a new one replaces it there.
    let srv = start("acc-key", &[], &[("EEM_HOME", home.to_str().unwrap())]);
    let p = srv.port;
    // An admin account is not the owner.
    let admin = account(p, "Adam", "admin");
    let (st, v) = api(p, "POST", "/admin/api/admin-key", Some(&admin), r#"{"confirm":true}"#);
    assert!(st == 403 && err(&v) == "not-allowed");
    // Nothing happens without the confirmation.
    let (_, v) = api(p, "POST", "/admin/api/admin-key", Some(TOK), "{}");
    assert_eq!(err(&v), "confirm-needed");
    let (st, v) = api(p, "POST", "/admin/api/admin-key", Some(TOK), r#"{"confirm":true}"#);
    assert_eq!((st, v.get("ok").as_bool()), (200, Some(true)), "{v:?}");
    let key = v.str_of("adminKey").unwrap().to_string();
    assert!(key.len() == 48 && key != TOK);
    assert_eq!(v.get("survivesRestart").as_bool(), Some(true));
    assert_eq!(v.str_of("keySource"), Some("file"));
    assert_eq!(std::fs::read_to_string(home.join("admin.token")).unwrap().trim(), key, "the app's and the game's file has the new key");
    assert_eq!(api(p, "GET", "/admin/api/overview", Some(TOK), "").0, 403, "the old key is refused at once");
    assert_eq!(api(p, "GET", "/admin/api/overview", Some(&key), "").0, 200);
    assert_eq!(api(p, "GET", "/admin/api/me", Some(&admin), "").0, 200, "accounts are not signed out");
    // One a minute.
    let (_, v) = api(p, "POST", "/admin/api/admin-key", Some(&key), r#"{"confirm":true}"#);
    assert_eq!(err(&v), "rate-limited");
    // The log says it happened, never the key.
    let (_, log) = api(p, "GET", "/admin/api/log", Some(&key), "");
    let l = common::json::stringify(&log);
    assert!(l.contains("admin-key-rotated") && !l.contains(&key), "{l}");
    let _ = std::fs::remove_dir_all(&home);
}

#[test]
fn live_settings_change_reset_and_survive_a_restart() {
    let srv = start("acc-set", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let (_, d) = api(p, "GET", "/admin/api/server/settings", Some(TOK), "");
    let max0 = d.get("settings").get("maxSessions").as_f64().unwrap();
    let (st, v) = api(p, "POST", "/admin/api/server/settings", Some(TOK), r#"{"settings":{"maxSessions":2,"requirePassword":true}}"#);
    assert_eq!((st, v.get("ok").as_bool()), (200, Some(true)), "{v:?}");
    assert_eq!(v.get("restartNeeded").as_bool(), Some(false));
    // The other places that report them say the same at once.
    let (_, info) = http(p, "GET", "/v1/info", &[], "");
    let info = jbody(&info);
    assert_eq!((info.get("maxSessions").as_f64(), info.get("requirePassword").as_bool()), (Some(2.0), Some(true)), "/v1/info");
    let (_, srvj) = api(p, "GET", "/admin/api/server", Some(TOK), "");
    assert_eq!(srvj.get("requirePassword").as_bool(), Some(true), "/admin/api/server");
    assert_eq!(srvj.get("limits").get("maxSessions").as_f64(), Some(2.0), "/admin/api/server limits");
    let (_, v) = api(p, "POST", "/admin/api/server/settings", Some(TOK), r#"{"settings":{"port":1}}"#);
    assert_eq!(err(&v), "bad-settings", "a start-only setting is refused");
    // In force at once: a session without a password is refused now.
    let (s, stt) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
    assert_eq!(stt, 101);
    let mut w = Ws(s);
    w.send(r#"{"v":1,"kind":"session.create","sessionId":"sess_set","clientId":"cli_h","name":"H","world":"Altis"}"#);
    let t = w.wait(|t| t.contains(r#""kind":"error""#) || t.contains("session.created"), "an answer");
    assert!(t.contains("error"), "requirePassword is live: {t}");
    // Kept across a restart.
    let data = stop_keep(srv);
    let srv = start_in(data, "acc-set2", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let (_, d) = api(p, "GET", "/admin/api/server/settings", Some(TOK), "");
    assert_eq!(d.get("settings").get("maxSessions").as_f64(), Some(2.0));
    // Reset: confirmation first, then back to the launch values, the old file kept beside.
    let (_, v) = api(p, "POST", "/admin/api/server/reset", Some(TOK), "{}");
    assert_eq!(err(&v), "confirm-needed");
    let moder = account(p, "Mo", "moderator");
    let admin = account(p, "Ad", "admin");
    assert_eq!(api(p, "POST", "/admin/api/server/reset", Some(&admin), r#"{"confirm":true}"#).0, 403, "owner only");
    let (st, v) = api(p, "POST", "/admin/api/server/reset", Some(TOK), r#"{"confirm":true}"#);
    assert_eq!((st, v.get("ok").as_bool()), (200, Some(true)), "{v:?}");
    let reset = common::json::stringify(v.get("reset"));
    assert!(reset.contains("maxSessions") && reset.contains("requirePassword"), "{reset}");
    assert_eq!(v.get("settings").get("maxSessions").as_f64(), Some(max0));
    assert_eq!(v.get("restartNeeded").as_bool(), Some(false));
    let backup = v.str_of("backup").unwrap().to_string();
    assert!(std::fs::read_to_string(&backup).unwrap().contains("maxSessions"));
    // Accounts were not touched.
    assert_eq!(api(p, "GET", "/admin/api/me", Some(&moder), "").0, 200);
}

#[test]
fn the_host_renames_the_session_over_the_socket() {
    let srv = start("acc-rename", &[], &[]);
    let p = srv.port;
    let sid = "sess_rn";
    let mut host = Ws::join(p, sid, "cli_host");
    let mut b = Ws::join(p, sid, "cli_b");
    host.send(&format!(r#"{{"v":1,"kind":"lobby.settings","sessionId":"{sid}","settings":{{"title":"Op Dawn"}}}}"#));
    b.wait(|t| t.contains(r#""kind":"lobby.state""#) && t.contains(r#""title":"Op Dawn""#), "the new title for the member");
    let (_, raw) = http(p, "GET", "/v1/sessions?all=1", &[], "");
    assert!(raw.contains("Op Dawn"), "{raw}");
    // An editor may not.
    b.send(&format!(r#"{{"v":1,"kind":"lobby.settings","sessionId":"{sid}","settings":{{"title":"Mine"}}}}"#));
    b.wait(|t| t.contains(r#""kind":"error""#), "refused");
    let (_, raw) = http(p, "GET", "/v1/sessions?all=1", &[], "");
    assert!(!raw.contains("Mine"), "{raw}");
}

#[test]
fn a_pass_cannot_name_its_session_in_one_place_and_act_on_another() {
    let srv = start("acc-mix", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let mut host = Ws::join(p, "sess_mine", "cli_host");
    let mut victim = Ws::join(p, "sess_theirs", "cli_victim");
    let pass = pass_of(&mut host);
    // The query says mine, the body says theirs: the handler reads the body, so this must not pass.
    let (st, v) = api(p, "POST", "/admin/api/kick?sessionId=sess_mine", Some(&pass), r#"{"sessionId":"sess_theirs","clientId":"cli_victim"}"#);
    assert!(st == 403 && err(&v) == "not-allowed", "{st} {v:?}");
    let (st, v) = api(p, "POST", "/admin/api/session/settings?sessionId=sess_mine", Some(&pass), r#"{"sessionId":"sess_theirs","settings":{"title":"pwned"}}"#);
    assert!(st == 403 && err(&v) == "not-allowed", "{st} {v:?}");
    // No session named at all: refused too (a handler's default must not become someone else's session).
    let (st, v) = api(p, "POST", "/admin/api/kick", Some(&pass), r#"{"clientId":"cli_victim"}"#);
    assert!(st == 403 && err(&v) == "not-allowed", "{st} {v:?}");
    // The victim is still there and the title unchanged.
    victim.send(r#"{"v":1,"kind":"ping","t":1}"#);
    victim.wait(|t| t.contains("pong"), "still connected");
    let (_, raw) = http(p, "GET", "/v1/sessions?all=1", &[], "");
    assert!(!raw.contains("pwned"));
    // A token of another kind in the admin header opens nothing: an invite, an identity secret.
    for cred in [format!("eemi_{}", "a".repeat(64)), format!("eemid_{}", "b".repeat(64)), "x".repeat(5000)] {
        let (st, _) = api(p, "GET", "/admin/api/me", Some(&cred), "");
        assert!(st == 403 || st == 429 || st == 431 || st == 400, "{st}");
    }
}

#[test]
fn a_pass_does_what_its_holder_could_do_from_the_game_and_no_more() {
    let srv = start("acc-clamp", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let sid = "sess_clamp";
    let mut host = Ws::join(p, sid, "cli_host");
    let mut adm = Ws::join(p, sid, "cli_adm");
    let _ed = Ws::join(p, sid, "cli_ed");
    let _ed2 = Ws::join(p, sid, "cli_ed2");
    let _other = Ws::join(p, "sess_else", "cli_else");
    host.send(&format!(r#"{{"v":1,"kind":"lobby.role","sessionId":"{sid}","clientId":"cli_adm","role":"admin"}}"#));
    adm.wait(|t| t.contains(r#""kind":"lobby.state""#) && obj_at(t, r#""clientId":"cli_adm""#).contains(r#""role":"admin""#), "cli_adm is admin");
    let pass = pass_of(&mut adm);
    let init0 = api(p, "GET", &format!("/admin/api/session/settings?sessionId={sid}"), Some(TOK), "").1.get("settings").get("allowInit").as_bool();
    let post = |path: &str, body: &str| api(p, "POST", path, Some(&pass), body);
    // Settings the game keeps for the host: refused, whoever holds the pass.
    for k in [r#""allowInit":true"#, r#""strictLocks":true"#, r#""compatCode":"all""#, r#""maxPlayers":3"#] {
        let (st, v) = post("/admin/api/session/settings", &format!(r#"{{"sessionId":"{sid}","settings":{{{k}}}}}"#));
        assert!(st == 403 && err(&v) == "lobby-denied", "{k}: {st} {v:?}");
    }
    let (_, set) = api(p, "GET", &format!("/admin/api/session/settings?sessionId={sid}"), Some(TOK), "");
    assert_eq!(set.get("settings").get("allowInit").as_bool(), init0, "allowInit untouched");
    // The four it may change.
    let (st, v) = post("/admin/api/session/settings", &format!(r#"{{"sessionId":"{sid}","settings":{{"title":"T","visibility":"private","password":"pw-123","requiredMods":[{{"name":"CBA_A3"}}]}}}}"#));
    assert_eq!((st, v.get("ok").as_bool()), (200, Some(true)), "{v:?}");
    // An admin's pass cannot crown itself, demote the host or remove the host.
    let (st, v) = post("/admin/api/role", &format!(r#"{{"sessionId":"{sid}","clientId":"cli_adm","role":"host"}}"#));
    assert!(st == 403 && err(&v) == "lobby-denied", "self-crowning: {st} {v:?}");
    let (st, v) = post("/admin/api/role", &format!(r#"{{"sessionId":"{sid}","clientId":"cli_host","role":"viewer"}}"#));
    assert!(st == 403 && err(&v) == "lobby-denied", "demoting the host: {st} {v:?}");
    let (st, v) = post("/admin/api/kick", &format!(r#"{{"sessionId":"{sid}","clientId":"cli_host"}}"#));
    assert!(st == 403 && err(&v) == "lobby-denied", "kicking the host: {st} {v:?}");
    // What an admin may do from the game, it may do here.
    let (st, v) = post("/admin/api/role", &format!(r#"{{"sessionId":"{sid}","clientId":"cli_ed","role":"viewer"}}"#));
    assert_eq!((st, v.get("ok").as_bool()), (200, Some(true)), "{v:?}");
    let (st, v) = post("/admin/api/kick", &format!(r#"{{"sessionId":"{sid}","clientId":"cli_ed2"}}"#));
    assert_eq!((st, v.get("ok").as_bool()), (200, Some(true)), "{v:?}");
    // A join code of another session beside the pass opens nothing more.
    let (_, ov) = api(p, "GET", "/admin/api/overview", Some(TOK), "");
    let code = ov.get("sessions").as_arr().unwrap().iter().find(|s| s.str_of("sessionId") == Some("sess_else")).and_then(|s| s.str_of("code")).unwrap_or("").to_string();
    assert!(!code.is_empty());
    let (st, raw) = http(p, "GET", "/admin/api/git?sessionId=sess_else", &[("x-eem-admin", &pass), ("x-eem-code", &code)], "");
    assert_eq!(st, 403, "{raw}");
    // A script behind a pass is braked: 30 changes in 10 s, then 429.
    let mut codes = vec![];
    for i in 0..30 {
        codes.push(post("/admin/api/session/settings", &format!(r#"{{"sessionId":"{sid}","settings":{{"title":"T{i}"}}}}"#)).0);
    }
    assert!(codes.contains(&429), "{codes:?}");
}
