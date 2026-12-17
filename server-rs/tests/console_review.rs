//! The second look at the console's access rules: each test here is one way a player (anyone can
//! create a session, become its host and ask for a pass) or an account went further than the rules
//! say, run against a real server. They failed before the fixes in consoleh.rs, accounts.rs and
//! admin.rs, and must keep failing loudly if any of those comes back.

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

fn ok(v: &Value) -> bool {
    v.get("ok").as_bool() == Some(true)
}

/// Joins with extra fields: the socket, the session.state text, an identity.state seen before it.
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
    let i = ident.into_inner();
    (w, state, i)
}

fn resume_of(state: &str) -> String {
    jparse(state).get("you").str_of("resumeToken").unwrap_or("").to_string()
}

fn pass_of(w: &mut Ws) -> String {
    w.send(r#"{"v":1,"kind":"console.pass","reqId":"cp1"}"#);
    let a = jparse(&w.wait(|t| t.contains(r#""kind":"console.pass.state""#), "console.pass.state"));
    assert_eq!(a.get("ok").as_bool(), Some(true), "{a:?}");
    a.str_of("token").unwrap().to_string()
}

fn account(p: u16, name: &str, role: &str) -> String {
    let (st, a) = api(p, "POST", "/admin/api/accounts", Some(TOK), &format!(r#"{{"action":"create","name":"{name}","role":"{role}"}}"#));
    assert_eq!(st, 200, "{a:?}");
    let inv = a.str_of("invite").expect("an invite").to_string();
    let (st, r) = api(p, "POST", "/admin/api/accounts/redeem", None, &format!(r#"{{"invite":"{inv}"}}"#));
    assert_eq!(st, 200, "{r:?}");
    r.str_of("token").unwrap().to_string()
}

/// The status the owner's console shows for `cid` in `sid`.
fn status_in(p: u16, sid: &str, cid: &str) -> String {
    let (_, v) = api(p, "GET", &format!("/admin/api/people?sessionId={sid}"), Some(TOK), "");
    v.get("people").as_arr().and_then(|a| a.iter().find(|x| x.str_of("clientId") == Some(cid)).and_then(|x| x.str_of("status").map(String::from))).unwrap_or_default()
}

/// The newest person record that joined with `cid` (people are keyed by their own id, not the client id).
fn person(p: u16, cid: &str) -> Value {
    let (_, v) = api(p, "GET", "/admin/api/people", Some(TOK), "");
    let needle = format!("\"{cid}\"");
    v.get("people").as_arr().and_then(|a| a.iter().find(|x| common::json::stringify(x.get("clientIds")).contains(&needle)).cloned()).unwrap_or(Value::Null)
}

fn person_by_id(p: u16, id: &str) -> Value {
    let (_, v) = api(p, "GET", "/admin/api/people", Some(TOK), "");
    v.get("people").as_arr().and_then(|a| a.iter().find(|x| x.str_of("id") == Some(id)).cloned()).unwrap_or(Value::Null)
}

fn role(p: u16, sid: &str, cid: &str, r: &str) {
    let (st, v) = api(p, "POST", "/admin/api/role", Some(TOK), &format!(r#"{{"sessionId":"{sid}","clientId":"{cid}","role":"{r}"}}"#));
    assert!(st == 200 && ok(&v), "{st} {v:?}");
}

// ---- 1. the audit list ------------------------------------------------------------------------

#[test]
fn audit_lines_stay_short_and_never_swell_the_accounts_file() {
    let srv = start("rv-audit", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let sid = "sess_bloat";
    let mut host = Ws::join(p, sid, "cli_bloat");
    let pass = pass_of(&mut host);
    // Every field the old audit line copied from the body, at 300 KB each.
    let big = "x".repeat(300_000);
    for i in 0..3 {
        let (st, v) = api(p, "POST", "/admin/api/session/settings", Some(&pass), &format!(r#"{{"sessionId":"{sid}","clientId":"{big}","name":"{big}","settings":{{"title":"T{i}"}}}}"#));
        assert!(st == 200 && ok(&v), "{st} {v:?}");
    }
    let (st, au) = api(p, "GET", "/admin/api/audit", Some(TOK), "");
    assert_eq!(st, 200);
    // A pass's lines are listed apart from the owner's (passAudit).
    let mut lines = au.get("audit").as_arr().unwrap().clone();
    lines.extend(au.get("passAudit").as_arr().unwrap().iter().cloned());
    assert!(lines.iter().any(|l| l.str_of("action") == Some("session/settings")), "the change is in the list: {au:?}");
    for l in &lines {
        let n = common::json::stringify(l).len();
        assert!(n <= 256, "an audit line of {n} bytes");
    }
    let data = stop_keep(srv);
    let acc = std::fs::metadata(data.join("console").join("accounts.json")).map(|m| m.len()).unwrap_or(0);
    assert!(acc < 8 * 1024, "accounts.json is {acc} bytes: audit lines do not belong in it");
    let log = std::fs::read_to_string(data.join("console").join("audit-pass.log")).expect("the passes' audit has its own file");
    assert!(log.contains("session/settings") && log.len() < 16 * 1024 && !log.contains("xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"), "{} bytes", log.len());
    let _ = std::fs::remove_dir_all(&data);
}

// ---- 2. other sessions' ids -------------------------------------------------------------------

#[test]
fn a_pass_never_learns_which_other_sessions_its_members_were_in() {
    let srv = start("rv-ids", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    // A traveller who made a private room, then comes to the host's session with its secret.
    let (t1, _, ident) = join_with(p, "sess_hidden_room", "cli_trav", "Trav", r#","idToken":"","visibility":"private""#);
    let secret = jparse(&ident).str_of("idToken").expect("a secret at the first join").to_string();
    drop(t1);
    let mut host = Ws::join(p, "sess_hostroom", "cli_hroom");
    let (_t2, _, _) = join_with(p, "sess_hostroom", "cli_trav", "Trav", &format!(r#","idToken":"{secret}""#));
    let pass = pass_of(&mut host);
    for path in ["/admin/api/people?sessionId=sess_hostroom", "/admin/api/me"] {
        let (st, raw) = http(p, "GET", path, &[("x-eem-admin", &pass)], "");
        assert_eq!(st, 200, "{path}: {raw}");
        assert!(!raw.contains("sess_hidden_room"), "{path} names another session: {raw}");
    }
    let (_, raw) = http(p, "GET", "/admin/api/people?sessionId=sess_hostroom", &[("x-eem-admin", &pass)], "");
    assert!(raw.contains("cli_trav") && raw.contains(r#""status":"verified""#), "{raw}");
}

// ---- 3. who is who ----------------------------------------------------------------------------

#[test]
fn a_borrowed_id_never_gets_the_persons_secret_name_or_verified_mark() {
    let srv = start("rv-borrow", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    // A player on an older client (no idToken): known to the server by client id, without a secret.
    let (v1, _, _) = join_with(p, "sess_vroom", "cli_victim", "Victim", "");
    drop(v1);
    let victim = person(p, "cli_victim");
    let vid = victim.str_of("id").unwrap().to_string();
    // Someone else takes that id in a session of their own and asks for a secret: they get one,
    // for a new person of their own. The older record gets no secret and none of their name.
    let (m1, mst, ident) = join_with(p, "sess_mal", "cli_victim", "Mallory", r#","idToken":"""#);
    let msecret = jparse(&ident).str_of("idToken").expect("a new person's secret").to_string();
    let rec = person_by_id(p, &vid);
    assert_eq!(rec.get("protected").as_bool(), Some(false), "a secret was bound to an existing record: {rec:?}");
    assert!(!common::json::stringify(rec.get("names")).contains("Mallory"), "{rec:?}");
    // Reconnecting to the slot they made themselves, with an older client's join: nothing merged.
    let mtok = resume_of(&mst);
    assert!(!mtok.is_empty(), "{mst}");
    drop(m1);
    let (_m2, _, _) = join_with(p, "sess_mal", "cli_victim", "Mallory", &format!(r#","resumeToken":"{mtok}""#));
    assert!(!common::json::stringify(person_by_id(p, &vid).get("names")).contains("Mallory"));
    assert_ne!(status_in(p, "sess_mal", "cli_victim"), "verified");
    // Mallory's own secret makes Mallory verified, never the victim.
    let _h = Ws::join(p, "sess_third", "cli_h3");
    let (_m3, _, _) = join_with(p, "sess_third", "cli_other", "Mallory", &format!(r#","idToken":"{msecret}""#));
    assert_eq!(status_in(p, "sess_third", "cli_other"), "verified");
    assert!(!common::json::stringify(person_by_id(p, &vid).get("names")).contains("Mallory"));
    // The real older client comes back, in a session of its own, with nothing to prove it: it had the
    // id first, so it is `known`, never flagged by the borrower who asked for a secret.
    let _h4 = Ws::join(p, "sess_vback", "cli_h4");
    let (_v3, _, _) = join_with(p, "sess_vback", "cli_victim", "Victim", "");
    assert_eq!(status_in(p, "sess_vback", "cli_victim"), "known");

    // A protected player: someone with the id and no secret is unverified, and stays so after a
    // reconnect to the slot they made in someone else's session; they get no secret either.
    let (_a1, _, ia) = join_with(p, "sess_aroom", "cli_alice", "Alice", r#","idToken":"""#);
    assert!(ia.contains("eemid_"));
    let _h = Ws::join(p, "sess_mal2", "cli_h");
    let (m3, m3st, ident) = join_with(p, "sess_mal2", "cli_alice", "Mallory", r#","idToken":"""#);
    assert!(ident.is_empty(), "a protected person's client id was handed a secret: {ident}");
    assert_eq!(status_in(p, "sess_mal2", "cli_alice"), "unverified");
    let tok = resume_of(&m3st);
    drop(m3);
    let (_m4, _, _) = join_with(p, "sess_mal2", "cli_alice", "Mallory", &format!(r#","resumeToken":"{tok}""#));
    assert_eq!(status_in(p, "sess_mal2", "cli_alice"), "unverified", "a resume token of a slot the borrower made is not the person's proof");
    assert!(!common::json::stringify(person(p, "cli_alice").get("names")).contains("Mallory"));
}

#[test]
fn the_secret_finds_the_person_after_a_game_restart_and_features_say_so() {
    let srv = start("rv-ident", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let mut host = Ws::join(p, "sess_ia", "cli_host");
    // Both additions are announced, where the game reads them.
    let (_w, st, ident) = join_with(p, "sess_ia", "cli_run1", "Ann", r#","idToken":"""#);
    let feats = common::json::stringify(jparse(&st).get("features"));
    assert!(feats.contains("\"consolePass\"") && feats.contains("\"identity\""), "{feats}");
    let secret = jparse(&ident).str_of("idToken").expect("a secret for a new person").to_string();
    // The game restarts: a new client id, the same secret. The same person, verified.
    drop(_w);
    let (_w2, _, ident2) = join_with(p, "sess_ia", "cli_run2", "Ann", &format!(r#","idToken":"{secret}""#));
    assert!(ident2.is_empty(), "no second secret");
    host.wait(|t| t.contains(r#""kind":"lobby.state""#) && t.contains(r#""cli_run2":{"status":"verified""#), "verified under its new client id");
    let (_, v) = api(p, "GET", "/admin/api/people", Some(TOK), "");
    let rows = v.get("people").as_arr().unwrap();
    let ann: Vec<&Value> = rows.iter().filter(|r| common::json::stringify(r.get("names")).contains("Ann")).collect();
    assert_eq!(ann.len(), 1, "one person, not one per run: {v:?}");
    let ids = common::json::stringify(ann[0].get("clientIds"));
    assert!(ids.contains("cli_run1") && ids.contains("cli_run2"), "{ids}");
    assert_eq!(ann[0].get("visits").as_f64(), Some(2.0));
}

#[test]
fn new_people_from_one_address_are_braked_and_still_join() {
    let srv = start("rv-flood", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let (s, st) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
    assert_eq!(st, 101);
    let mut w = Ws(s);
    for i in 0..40 {
        w.send(&format!(r#"{{"v":1,"kind":"session.join","sessionId":"sess_fl{}","clientId":"cli_f{i}","name":"f{i}"}}"#, i % 4));
        w.wait(|t| t.contains(r#""kind":"session.state""#), "every join is still answered");
    }
    let (_, v) = api(p, "GET", "/admin/api/people", Some(TOK), "");
    let n = v.get("people").as_arr().map(|a| a.len()).unwrap_or(0);
    assert!(n > 0 && n <= 20, "{n} new people from one address in a few seconds");
}

// ---- 4. what a pass reads ---------------------------------------------------------------------

#[test]
fn a_pass_reads_its_members_and_versions_and_nothing_else() {
    let srv = start("rv-read", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let sid = "sess_code";
    let mut host = Ws::join(p, sid, "cli_ch");
    host.send(&opj(sid, "cli_ch", "op_c1", "ent_code", "entity.create", r#"{"class":"Land_CamoBox","position":[1,0,1],"attrs":{"init":"hint 'CODE_ENT'","name":"box"}}"#));
    host.wait(|t| t.contains(r#""kind":"op.ack""#), "op.ack");
    let (st, v) = api(p, "POST", "/admin/api/session/settings", Some(TOK), &format!(r#"{{"sessionId":"{sid}","settings":{{"allowInit":false}}}}"#));
    assert!(st == 200 && ok(&v), "{v:?}");
    let mut adm = Ws::join(p, sid, "cli_cadm");
    role(p, sid, "cli_cadm", "admin");
    adm.wait(|t| t.contains(r#""kind":"lobby.state""#) && obj_at(t, r#""clientId":"cli_cadm""#).contains(r#""role":"admin""#), "admin");
    let pass = pass_of(&mut adm);
    for path in ["export", "mfiles", "mfile", "git", "activity", "presence", "commits", "unsynced"] {
        let (st, raw) = http(p, "GET", &format!("/admin/api/{path}?sessionId={sid}&path=x.sqf"), &[("x-eem-admin", &pass)], "");
        assert!(!raw.contains("CODE_ENT"), "{path} handed code to an admin's pass: {raw}");
        assert!(st == 403 && raw.contains("not-allowed"), "{path} as a pass: {st} {raw}");
    }
    // What it is for: the members and the versions list, from /me.
    let (st, me) = api(p, "GET", "/admin/api/me", Some(&pass), "");
    assert_eq!(st, 200);
    assert!(me.get("players").as_arr().map(|a| a.len() >= 2).unwrap_or(false), "{me:?}");
    assert!(me.get("snapshots").as_arr().is_some(), "{me:?}");
    assert!(!common::json::stringify(&me).contains("CODE_ENT"));
}

// ---- 5 and 9. the guessing brake --------------------------------------------------------------

#[test]
fn a_valid_credential_never_lifts_the_guessing_brake_and_the_owner_is_never_locked_out() {
    let srv = start("rv-brake", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let mut host = Ws::join(p, "sess_bo", "cli_bo");
    let pass = pass_of(&mut host);
    let wrong = format!("eema_{}", "1".repeat(64));
    let mut braked = 0;
    for i in 0..60 {
        if api(p, "GET", "/admin/api/me", Some(&wrong), "").0 == 429 {
            braked += 1;
        }
        if i % 4 == 3 {
            assert_eq!(api(p, "GET", "/admin/api/me", Some(&pass), "").0, 200, "a valid pass always passes");
        }
    }
    assert!(braked > 0, "60 wrong keys, one valid pass every 4: never braked");
    // The owner, from the same address, is not kept out by those misses.
    assert_eq!(api(p, "GET", "/admin/api/me", Some(TOK), "").0, 200, "the owner key while the address is braked");
    // Join codes, with a valid pass beside the guesses: braked too, under their own count.
    let mut braked = 0;
    for i in 0..60 {
        let code = format!("ZZZZ{}", i % 10);
        let (st, _) = http(p, "GET", "/admin/api/session", &[("x-eem-code", &code)], "");
        if st == 429 {
            braked += 1;
        }
        if i % 10 == 9 {
            // The pass itself still works, and riding a guess along with it does not dodge the wait.
            assert_eq!(api(p, "GET", "/admin/api/me", Some(&pass), "").0, 200);
        }
    }
    assert!(braked > 0, "60 wrong join codes: never braked");
    let (st, _) = http(p, "GET", "/admin/api/session", &[("x-eem-code", "ZZZZZZ"), ("x-eem-admin", &pass)], "");
    assert_eq!(st, 429, "a guess beside a valid pass still waits");
}

// ---- 6. a moderator ---------------------------------------------------------------------------

#[test]
fn a_moderator_runs_members_and_names_and_not_the_data() {
    let srv = start("rv-mod", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let sid = "sess_modt";
    let _host = Ws::join(p, sid, "cli_modh");
    let _ed = Ws::join(p, sid, "cli_ed");
    let _ed2 = Ws::join(p, sid, "cli_ed2");
    let m = account(p, "Mo", "moderator");
    let post = |path: &str, body: &str| api(p, "POST", path, Some(&m), body);
    for k in [r#""allowInit":false"#, r#""compatCode":"all""#, r#""strictLocks":false"#, r#""maxPlayers":3"#] {
        let (st, v) = post("/admin/api/session/settings", &format!(r#"{{"sessionId":"{sid}","settings":{{{k}}}}}"#));
        assert!(st == 403, "a moderator changed {k}: {st} {v:?}");
    }
    let (st, v) = post("/admin/api/session/settings", &format!(r#"{{"sessionId":"{sid}","settings":{{"title":"Calm","visibility":"private","password":"pw-123","requiredMods":[]}}}}"#));
    assert!(st == 200 && ok(&v), "{st} {v:?}");
    for (m_, path, body) in [
        ("GET", format!("/admin/api/export?sessionId={sid}"), String::new()),
        ("GET", format!("/admin/api/mfile?sessionId={sid}&path=x.sqf"), String::new()),
        ("POST", "/admin/api/snapshot".to_string(), format!(r#"{{"sessionId":"{sid}","label":"x"}}"#)),
        ("POST", "/admin/api/snapshot/restore".to_string(), format!(r#"{{"sessionId":"{sid}","id":"x"}}"#)),
        ("POST", "/admin/api/branch".to_string(), format!(r#"{{"sessionId":"{sid}","action":"create","name":"b1"}}"#)),
        ("POST", "/admin/api/close".to_string(), format!(r#"{{"sessionId":"{sid}"}}"#)),
        ("GET", "/admin/api/trash".to_string(), String::new()),
        ("POST", "/admin/api/trash/restore".to_string(), r#"{"name":"x"}"#.to_string()),
    ] {
        let (st, v) = api(p, m_, &path, Some(&m), &body);
        assert!(st == 403 && err(&v) == "not-allowed", "a moderator reached {m_} {path}: {st} {v:?}");
    }
    // Members: roles up to editor, never admin nor host; kicks, never the host.
    let (st, v) = post("/admin/api/role", &format!(r#"{{"sessionId":"{sid}","clientId":"cli_ed","role":"host"}}"#));
    assert_eq!(st, 403, "a moderator crowned a host: {v:?}");
    let (st, v) = post("/admin/api/role", &format!(r#"{{"sessionId":"{sid}","clientId":"cli_ed","role":"admin"}}"#));
    assert_eq!(st, 403, "a moderator made a session admin: {v:?}");
    let (st, v) = post("/admin/api/role", &format!(r#"{{"sessionId":"{sid}","clientId":"cli_ed","role":"viewer"}}"#));
    assert!(st == 200 && ok(&v), "{st} {v:?}");
    let (st, v) = post("/admin/api/kick", &format!(r#"{{"sessionId":"{sid}","clientId":"cli_modh"}}"#));
    assert_eq!(st, 403, "a moderator kicked the host: {v:?}");
    let (st, v) = post("/admin/api/kick", &format!(r#"{{"sessionId":"{sid}","clientId":"cli_ed2"}}"#));
    assert!(st == 200 && ok(&v), "{st} {v:?}");
    // The session list, without the join codes (a code reads a session's data).
    let (st, ov) = api(p, "GET", "/admin/api/overview", Some(&m), "");
    assert_eq!(st, 200);
    for s in ov.get("sessions").as_arr().unwrap() {
        assert!(s.str_of("code").unwrap_or("").is_empty(), "a moderator read a join code: {s:?}");
    }
}

// ---- 7. notes ---------------------------------------------------------------------------------

#[test]
fn notes_stay_where_they_were_written() {
    let srv = start("rv-notes", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let sid = "sess_pp";
    let mut host = Ws::join(p, sid, "cli_pph");
    let _x = Ws::join(p, sid, "cli_v2");
    let pid = person(p, "cli_v2").str_of("id").expect("a record for the member").to_string();
    let (st, v) = api(p, "POST", "/admin/api/people", Some(TOK), &format!(r#"{{"action":"note","id":"{pid}","note":"owner says trusted"}}"#));
    assert!(st == 200 && ok(&v), "{v:?}");
    let pass = pass_of(&mut host);
    let (st, v) = api(p, "POST", "/admin/api/people", Some(&pass), &format!(r#"{{"sessionId":"{sid}","action":"note","id":"{pid}","note":"host says builds bridges"}}"#));
    assert!(st == 200 && ok(&v), "{st} {v:?}");
    // The server's note is the server's.
    assert_eq!(person(p, "cli_v2").str_of("note"), Some("owner says trusted"));
    let (_, raw) = http(p, "GET", "/admin/api/people", &[("x-eem-admin", TOK)], "");
    assert!(!raw.contains("builds bridges"), "{raw}");
    // The host's note is the host's, in its session.
    let (_, raw) = http(p, "GET", &format!("/admin/api/people?sessionId={sid}"), &[("x-eem-admin", &pass)], "");
    assert!(raw.contains("host says builds bridges") && !raw.contains("owner says trusted"), "{raw}");
    // The game's lobby carries no note at all.
    host.send(r#"{"v":1,"kind":"lobby.update","name":"cli_pph"}"#);
    let lob = host.wait(|t| t.contains(r#""kind":"lobby.state""#) && t.contains(r#""people""#), "lobby.state with people");
    assert!(!lob.contains("owner says") && !lob.contains("host says"), "{lob}");
}

// ---- 8. a pass that comes back ----------------------------------------------------------------

#[test]
fn a_pass_ends_for_good_when_its_holder_loses_the_role_or_the_session() {
    let srv = start("rv-res", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let sid = "sess_res";
    let _h = Ws::join(p, sid, "cli_resh");
    let mut a = Ws::join(p, sid, "cli_resa");
    role(p, sid, "cli_resa", "admin");
    a.wait(|t| t.contains(r#""kind":"lobby.state""#) && obj_at(t, r#""clientId":"cli_resa""#).contains(r#""role":"admin""#), "admin");
    let pass = pass_of(&mut a);
    role(p, sid, "cli_resa", "editor");
    role(p, sid, "cli_resa", "admin");
    assert_eq!(api(p, "GET", "/admin/api/me", Some(&pass), "").0, 403, "demoted then promoted again, without using the pass: it must stay dead");
    // A session closed and made again under the same id, by the same client id.
    let mut h2 = Ws::join(p, "sess_rc", "cli_h2");
    let pass2 = pass_of(&mut h2);
    assert_eq!(api(p, "POST", "/admin/api/close", Some(TOK), r#"{"sessionId":"sess_rc"}"#).0, 200);
    drop(h2);
    let _h3 = Ws::join(p, "sess_rc", "cli_h2");
    assert_eq!(api(p, "GET", "/admin/api/me", Some(&pass2), "").0, 403, "a pass of a closed session opened its namesake");
}

// ---- 13. an admin account's import ------------------------------------------------------------

#[test]
fn an_admin_account_imports_over_http() {
    let srv = start("rv-imp", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let adm = account(p, "Imp", "admin");
    let (_, owner) = api(p, "POST", "/admin/api/import/inspect", Some(TOK), r#"{"archive":{"kind":"eem.history"}}"#);
    let (_, mine) = api(p, "POST", "/admin/api/import/inspect", Some(&adm), r#"{"archive":{"kind":"eem.history"}}"#);
    assert_ne!(err(&mine), "bad-json", "the body was never read for an admin account: {mine:?}");
    assert_eq!(err(&mine), err(&owner), "the same answer as the owner's: {mine:?} {owner:?}");
    // A moderator's import is refused before its body is read.
    let m = account(p, "Mo", "moderator");
    let (st, v) = api(p, "POST", "/admin/api/import/inspect", Some(&m), r#"{"archive":{"kind":"eem.history"}}"#);
    assert!(st == 403, "{st} {v:?}");
}

// ---- 14. what a new key says about itself -----------------------------------------------------

#[test]
fn a_key_from_the_environment_is_not_said_to_survive_a_restart() {
    let home = tmp_dir("rv-key-home");
    std::fs::write(home.join("admin.token"), format!("{TOK}\n")).unwrap();
    let srv = start("rv-key", &[], &[("EEM_ADMIN_TOKEN", TOK), ("EEM_HOME", home.to_str().unwrap())]);
    let (st, v) = api(srv.port, "POST", "/admin/api/admin-key", Some(TOK), r#"{"confirm":true}"#);
    assert!(st == 200 && ok(&v), "{v:?}");
    assert_eq!(v.get("survivesRestart").as_bool(), Some(false), "the environment brings the old key back: {v:?}");
    assert_eq!(v.str_of("keySource"), Some("environment"), "{v:?}");
    // The per-user file held the same key, so it got the new one: said by name, never with the key.
    assert_eq!(common::json::stringify(v.get("filesRewritten")), r#"["admin.token"]"#, "{v:?}");
    let new = v.str_of("adminKey").unwrap().to_string();
    assert_eq!(std::fs::read_to_string(home.join("admin.token")).unwrap().trim(), new);
    drop(srv);
    let _ = std::fs::remove_dir_all(&home);
}

#[test]
fn zero_sessions_means_no_limit_wherever_it_is_reported() {
    // 0 from the console: no limit, reported so by GET and /v1/info, and sessions are made.
    let srv = start("rv-zero", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let (_, v) = api(p, "POST", "/admin/api/server/settings", Some(TOK), r#"{"settings":{"maxSessions":0}}"#);
    assert!(ok(&v), "0 is taken: {v:?}");
    let (_, info) = http(p, "GET", "/v1/info", &[], "");
    assert_eq!(jbody(&info).get("maxSessions"), &Value::Null, "{info}");
    let (_, d) = api(p, "GET", "/admin/api/server/settings", Some(TOK), "");
    assert_eq!(d.get("settings").get("maxSessions").as_f64(), Some(0.0), "{d:?}");
    let _a = Ws::join(p, "sess_z1", "cli_z1");
    let _b = Ws::join(p, "sess_z2", "cli_z2");
    // 1 caps, 0 lifts the cap again.
    let (_, v) = api(p, "POST", "/admin/api/server/settings", Some(TOK), r#"{"settings":{"maxSessions":1}}"#);
    assert!(ok(&v), "{v:?}");
    let (s, st) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
    assert_eq!(st, 101);
    let mut w = Ws(s);
    w.send(r#"{"v":1,"kind":"session.join","sessionId":"sess_z3","clientId":"cli_z3","name":"Z"}"#);
    let t = w.wait(|t| t.contains(r#""kind":"error""#) || t.contains(r#""kind":"session.state""#), "an answer");
    assert!(t.contains(r#""kind":"error""#), "capped at 1: {t}");
    let (_, v) = api(p, "POST", "/admin/api/server/settings", Some(TOK), r#"{"settings":{"maxSessions":0}}"#);
    assert!(ok(&v), "0 is taken: {v:?}");
    let _c = Ws::join(p, "sess_z4", "cli_z4");
    // A negative count is still refused.
    let (_, v) = api(p, "POST", "/admin/api/server/settings", Some(TOK), r#"{"settings":{"maxSessions":-1}}"#);
    assert_eq!(v.str_of("error"), Some("bad-settings"));
}

#[test]
fn a_second_reset_says_it_replaced_the_first_backup() {
    let srv = start("rv-reset", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    for (i, n) in [(0, 5), (1, 7)] {
        let (_, v) = api(p, "POST", "/admin/api/server/settings", Some(TOK), &format!(r#"{{"settings":{{"maxSessions":{n}}}}}"#));
        assert!(ok(&v));
        let (_, v) = api(p, "POST", "/admin/api/server/reset", Some(TOK), r#"{"confirm":true}"#);
        assert!(ok(&v), "{v:?}");
        assert_eq!(v.get("backupReplaced").as_bool(), Some(i == 1), "{v:?}");
    }
}
