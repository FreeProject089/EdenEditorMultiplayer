//! Attacks on the server's rules (the code-off class first): each test is the attack.

mod common;
use common::*;

/// A code-off session whose stored data still holds code: an object with an init line and a
/// mission expression, made while code was on, then allowInit turned off. Returns the host socket
/// and its resume token.
fn code_off_session(p: u16, sid: &str) -> (Ws, String) {
    code_off_session_with(p, sid, false)
}

/// The same, with a version saved at revision 0 first (`snap_first`), to diff against.
fn code_off_session_with(p: u16, sid: &str, snap_first: bool) -> (Ws, String) {
    let (s, st) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
    assert_eq!(st, 101);
    let mut a = Ws(s);
    a.send(&format!(r#"{{"v":1,"kind":"session.join","sessionId":"{sid}","clientId":"cli_host","name":"Host","allowInit":true}}"#));
    let state = a.wait(|t| t.contains(r#""kind":"session.state""#), "session.state");
    let tok = jparse(&state).get("you").str_of("resumeToken").expect("a resume token").to_string();
    let set = |on: bool| {
        let (_, raw) = http(p, "POST", "/admin/api/session/settings", ADM, &format!(r#"{{"sessionId":"{sid}","settings":{{"allowInit":{on}}}}}"#));
        assert!(body_of(&raw).contains(r#""ok":true"#), "{raw}");
    };
    set(true);
    if snap_first {
        a.send(&format!(r#"{{"v":1,"kind":"snapshot.create","sessionId":"{sid}","label":"empty"}}"#));
        a.wait(|t| t.contains("snapshot.saved"), "the empty version");
    }
    a.send(&opj(sid, "cli_host", "op_c1", "ent_code", "entity.create", r#"{"class":"Land_CamoBox","position":[1,0,1],"attrs":{"init":"hint 'CODE_ENT'","name":"box_code"}}"#));
    a.wait(|t| t.contains("op_c1") && t.contains("op.ack"), "code entity");
    a.send(&opj(sid, "cli_host", "op_c2", "mission", "mission.attribute", r#"{"section":"Scenario","key":"EEMtestM","value":"<execute expression='CODE_MIS'>x</execute>"}"#));
    a.wait(|t| t.contains("op_c2") && t.contains("op.ack"), "code mission");
    set(false);
    (a, tok)
}

fn no_code(what: &str, text: &str) {
    for c in ["CODE_ENT", "CODE_MIS"] {
        if let Some(i) = text.find(c) {
            panic!("{what} leaks {c}: ...{}...", &text[i.saturating_sub(300)..(i + 100).min(text.len())]);
        }
    }
}

/// F2: a member's token exported the whole archive, code included, whatever allowInit said.
#[test]
fn http_export_code_off_refused() {
    let srv = start("sec-export", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let (p, sid) = (srv.port, "sec_export");
    let (_a, tok) = code_off_session(p, sid);
    let (st, raw) = http(p, "GET", &format!("/v1/session/{sid}/export"), &[("x-eem-client", "cli_host"), ("x-eem-token", &tok)], "");
    assert_eq!(st, 403, "{}", &raw[..raw.len().min(400)]);
    assert!(body_of(&raw).contains("code-withheld"), "{raw}");
    no_code("the member export", &raw);
    std::thread::sleep(std::time::Duration::from_millis(1100));
    let (st, raw) = http(p, "GET", &format!("/v1/session/{sid}/export"), ADM, "");
    assert_eq!(st, 200);
    assert!(raw.contains("CODE_ENT"), "the admin token reads stored data as it is");
}

/// F3 and F4: the HTTP fallback (/v1/send) and /v1/poll answered a code-off session's ops raw;
/// only websocket peers were masked.
#[test]
fn http_send_and_poll_mask_code() {
    let srv = start("sec-http", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let (p, sid) = (srv.port, "sec_http");
    let (_a, tok) = code_off_session(p, sid);
    let (st, raw) = http(p, "POST", "/v1/send", &[("content-type", "application/json")], &format!(r#"{{"v":1,"kind":"sync.full","sessionId":"{sid}","clientId":"cli_host","resumeToken":"{tok}"}}"#));
    assert_eq!(st, 200, "{raw}");
    assert!(raw.contains("ent_code"), "the state came back: {}", &raw[..raw.len().min(600)]);
    no_code("/v1/send sync.full", &raw);
    let (st, raw) = http(p, "GET", &format!("/v1/poll?sessionId={sid}&since=0&clientId=cli_host&token={tok}"), &[], "");
    assert_eq!(st, 200, "{raw}");
    assert!(raw.contains("ent_code"), "the ops came back: {}", &raw[..raw.len().min(600)]);
    no_code("/v1/poll", &raw);
}

/// F5: a member acting through the admin API with its own token ran as a local, unmasked peer.
#[test]
fn admin_member_diff_masks_code() {
    let srv = start("sec-adm", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let (p, sid) = (srv.port, "sec_adm");
    let (_a, tok) = code_off_session_with(p, sid, true);
    let (_, raw) = http(p, "POST", "/admin/api/snapshot/diff", &[("content-type", "application/json")], &format!(r#"{{"sessionId":"{sid}","clientId":"cli_host","resumeToken":"{tok}","revision":0}}"#));
    assert!(body_of(&raw).contains(r#""ok":true"#) && raw.contains("ent_code"), "{}", &raw[..raw.len().min(600)]);
    no_code("a member's diff over the admin API", &raw);
}

/// F11: the activity feed quoted 28 characters of every value, an init line included.
#[test]
fn activity_hides_code_values() {
    let srv = start("sec-act", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let (p, sid) = (srv.port, "sec_act");
    let (_a, _) = code_off_session(p, sid);
    let (_, raw) = http(p, "GET", &format!("/admin/api/activity?sessionId={sid}"), ADM, "");
    assert!(raw.contains("EEMtestM to (code)"), "{}", &raw[..raw.len().min(800)]);
    no_code("the activity feed", &raw);
}

/// The write gate on ops the server rebuilds: a restore in a code-off session brought the old
/// code back into the log (a member's own op with code is refused there).
#[test]
fn restore_in_code_off_writes_no_code() {
    let srv = start("sec-restore", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let (p, sid) = (srv.port, "sec_restore");
    let (mut a, _) = code_off_session(p, sid);
    let export = || http(p, "GET", &format!("/admin/api/export?sessionId={sid}"), ADM, "").1;
    a.send(&format!(r#"{{"v":1,"kind":"snapshot.create","sessionId":"{sid}","label":"v1"}}"#));
    let f = a.wait(|t| t.contains("snapshot.saved"), "snapshot");
    let snap = jparse(&f).get("snapshot").str_of("id").map(String::from).or_else(|| jparse(&f).str_of("id").map(String::from)).expect("snapshot id");
    a.send(&opj(sid, "cli_host", "op_d1", "ent_code", "entity.delete", "{}"));
    a.wait(|t| t.contains("op_d1") && t.contains("op.ack"), "delete");
    let before = export().matches("CODE_ENT").count();
    a.send(&format!(r#"{{"v":1,"kind":"snapshot.restore","sessionId":"{sid}","id":"{snap}","confirm":true}}"#));
    let done = a.wait(|t| t.contains("snapshot.restored") || t.contains(r#""kind":"error""#), "restore");
    // The actor is told: the answer says how many rebuilt ops went in without their code.
    assert!(done.contains(r#""codeWithheld":1"#), "{done}");
    std::thread::sleep(std::time::Duration::from_millis(300));
    let after = export();
    assert!(after.matches("ent_code").count() > 0 && after.contains("box_code"), "the object is back: {}", &after[..after.len().min(600)]);
    assert_eq!(after.matches("CODE_ENT").count(), before, "the restore wrote the init line back");
}

/// F6: any editor could name itself claimant with a higher epoch and freeze the server for good
/// (the epoch is saved). Only a member a roster listed as successor may claim, one epoch on.
#[test]
fn editor_cannot_supersede() {
    let srv = start("sec-claim", &[], &[]);
    let (p, sid) = (srv.port, "sec_claim");
    let _host = Ws::join(p, sid, "cli_host");
    let join = |extra: &str, tok: Option<&str>| {
        let (s, st) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
        assert_eq!(st, 101);
        let mut w = Ws(s);
        let t = tok.map(|t| format!(r#","resumeToken":"{t}""#)).unwrap_or_default();
        w.send(&format!(r#"{{"v":1,"kind":"session.join","sessionId":"{sid}","clientId":"cli_ed","name":"Ed","caps":["projects"]{t}{extra}}}"#));
        let f = w.wait(|t| t.contains(r#""kind":"session.state""#) || t.contains(r#""kind":"error""#), "the join answer");
        (w, jparse(&f))
    };
    let (w, st) = join("", None);
    let tok = st.get("you").str_of("resumeToken").unwrap().to_string();
    let pid = st.get("project").str_of("id").expect("a project").to_string();
    assert_eq!(st.get("project").get("epoch").as_f64(), Some(1.0));
    drop(w);
    std::thread::sleep(std::time::Duration::from_millis(200));
    for epoch in [2, 99] {
        let (w, f) = join(&format!(r#","projectId":"{pid}","epoch":{epoch},"claimant":"cli_ed","claimRank":0"#), Some(&tok));
        assert_eq!(f.str_of("kind"), Some("session.state"), "epoch {epoch}: {f:?}");
        assert_eq!(f.get("project").get("epoch").as_f64(), Some(1.0), "the server's claim stands");
        drop(w);
        std::thread::sleep(std::time::Duration::from_millis(200));
    }
}

/// F6, the host's way back: a server frozen by a claim (saved, so it survives a restart) is
/// taken back with the admin token. It claims one epoch past the claim that froze it, so a
/// member still holding that claim is accepted, not refused as stale.
#[test]
fn the_host_takes_a_frozen_project_back() {
    let srv = start("sec-reclaim", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let (p, sid) = (srv.port, "sec_reclaim");
    drop(Ws::join(p, sid, "cli_host"));
    let data = stop_keep(srv);
    let pj = project_dir(&data, sid).join("project.json");
    let mut meta = jparse(&std::fs::read_to_string(&pj).unwrap());
    if let common::json::Value::Obj(o) = &mut meta {
        o.set("epoch", 2.0.into());
        o.set("claimant", "cli_ed".into());
        o.set("moved", common::json::Value::Obj(common::json::Obj::new()));
    }
    std::fs::write(&pj, common::json::stringify(&meta)).unwrap();
    let srv = start_in(data, "sec-reclaim2", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let join = |extra: &str| {
        let (s, _) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
        let mut w = Ws(s);
        w.send(&format!(r#"{{"v":1,"kind":"session.join","sessionId":"{sid}","clientId":"cli_m","name":"M","caps":["projects"]{extra}}}"#));
        jparse(&w.wait(|t| t.contains(r#""kind":"session.state""#) || t.contains(r#""kind":"error""#), "the join answer"))
    };
    assert_eq!(join("").str_of("code"), Some("stale-epoch"), "frozen");
    let (_, raw) = http(p, "POST", "/admin/api/project/reclaim", &[("content-type", "application/json")], &format!(r#"{{"sessionId":"{sid}"}}"#));
    assert!(!body_of(&raw).contains(r#""ok":true"#), "the admin token is needed: {raw}");
    let (_, raw) = http(p, "POST", "/admin/api/project/reclaim", ADM, &format!(r#"{{"sessionId":"{sid}"}}"#));
    assert!(body_of(&raw).contains(r#""ok":true"#) && body_of(&raw).contains(r#""epoch":3"#), "{raw}");
    let f = join(r#","epoch":2,"claimant":"cli_ed","claimRank":0"#);
    assert_eq!(f.str_of("kind"), Some("session.state"), "{f:?}");
    assert_eq!(f.get("project").get("epoch").as_f64(), Some(3.0));
}

/// F8: a private session without a password admitted anyone who knew its id. Over the network
/// (here: a tunnel, a proxy header) joining by id takes a member's resume token; the code works.
/// The refusal is the one an unknown id gets (tests/private.rs), not `code-required`.
#[test]
fn private_join_by_id_refused() {
    let srv = start("sec-priv", &[], &[]);
    let (p, sid) = (srv.port, "sec_priv");
    let (hs, _) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
    let mut h = Ws(hs);
    h.send(&format!(r#"{{"v":1,"kind":"session.create","sessionId":"{sid}","clientId":"cli_host","name":"H","visibility":"private"}}"#));
    let created = jparse(&h.wait(|t| t.contains(r#""kind":"session.created""#) || t.contains(r#""kind":"error""#), "created"));
    assert_eq!(created.get("settings").str_of("visibility"), Some("private"), "{created:?}");
    let code = created.str_of("code").map(String::from);
    let remote = |frame: &str| {
        // A loopback socket with a proxy header is a tunnelled client, not this machine.
        let (s, stc) = upgrade(v4(p), &format!("127.0.0.1:{p}\r\nX-Forwarded-For: 203.0.113.7"), None);
        assert_eq!(stc, 101);
        let mut w = Ws(s);
        w.send(frame);
        let f = w.wait(|t| t.contains(r#""kind":"session.state""#) || t.contains(r#""kind":"error""#), "the join answer");
        (w, jparse(&f))
    };
    let (_w, f) = remote(&format!(r#"{{"v":1,"kind":"session.join","sessionId":"{sid}","clientId":"cli_x","name":"X"}}"#));
    assert_eq!(f.str_of("code"), Some("unknown-session"), "{f:?}");
    // The host's own resume token still brings it back by id.
    let (s, _) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
    let mut lw = Ws(s);
    lw.send(&format!(r#"{{"v":1,"kind":"session.join","sessionId":"{sid}","clientId":"cli_y","name":"Y"}}"#));
    let f = jparse(&lw.wait(|t| t.contains(r#""kind":"session.state""#) || t.contains(r#""kind":"error""#), "local join"));
    assert_eq!(f.str_of("kind"), Some("session.state"), "this machine's own tools are not held to it");
    let tok = f.get("you").str_of("resumeToken").unwrap().to_string();
    drop(lw);
    std::thread::sleep(std::time::Duration::from_millis(200));
    let (_w, f) = remote(&format!(r#"{{"v":1,"kind":"session.join","sessionId":"{sid}","clientId":"cli_y","name":"Y","resumeToken":"{tok}"}}"#));
    assert_eq!(f.str_of("kind"), Some("session.state"), "a member's token resumes by id: {f:?}");
    if let Some(c) = code.filter(|c| !c.is_empty()) {
        let (_w, f) = remote(&format!(r#"{{"v":1,"kind":"session.join","code":"{c}","clientId":"cli_z","name":"Z"}}"#));
        assert_eq!(f.str_of("kind"), Some("session.state"), "the code still works: {f:?}");
    }
}

/// F8: two ways to learn session ids without asking. `/v1/poll` answered an unknown id with a
/// resync and a private one with 403, so ids could be tested for existence; `/v1/ui` handed
/// every caller the ids behind the Eden button.
#[test]
fn session_ids_do_not_leak() {
    let srv = start("sec-ids", &[], &[]);
    let (p, sid) = (srv.port, "sec_ids_priv");
    let (hs, _) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
    let mut h = Ws(hs);
    h.send(&format!(r#"{{"v":1,"kind":"session.create","sessionId":"{sid}","clientId":"cli_host","name":"H","visibility":"private"}}"#));
    h.wait(|t| t.contains(r#""kind":"session.created""#), "created");
    let poll = |id: &str, ip: &str| {
        let (st, raw) = http(p, "GET", &format!("/v1/poll?sessionId={id}&since=0"), &[("cf-ray", "1-AMS"), ("cf-connecting-ip", ip)], "");
        (st, body_of(&raw).to_string())
    };
    assert_eq!(poll(sid, "198.51.100.3"), poll("sec_ids_nobody", "198.51.100.4"), "a private id and an unknown one answer alike");
    h.send(&format!(r#"{{"v":1,"kind":"ui.open","view":"git","sessionId":"{sid}"}}"#));
    h.wait(|t| t.contains("ui.opened"), "ui.opened");
    let (_, raw) = http(p, "GET", "/v1/ui?since=0", &[("x-forwarded-for", "203.0.113.7")], "");
    assert!(body_of(&raw).contains(r#""view":"git""#) && !body_of(&raw).contains(sid), "{raw}");
    let (_, raw) = http(p, "GET", "/v1/ui?since=0", &[], "");
    assert!(body_of(&raw).contains(sid), "this machine's app still gets it: {raw}");
    // Nor does the log, below debug level: a fingerprint stands in for the id.
    let log = std::fs::read_to_string(srv.dirs[0].join("eem-server.log")).unwrap_or_default();
    assert!(log.contains("session.event") && !log.contains(sid), "{log}");
}

/// F8: a client could name a new session "lobby" and anyone could join it by that name. From
/// another machine a create now always gets a server id (a weak one was guessable; keeping a
/// strong one told which ids exist, tests/private.rs), and a join from there never creates a
/// session at all (it answers unknown-session, as a private session does). Loopback tools still
/// name sessions freely.
#[test]
fn weak_session_ids_from_afar() {
    let srv = start("sec-weak", &[], &[]);
    let p = srv.port;
    let ask = |frame: &str, remote: bool| {
        let host = if remote { format!("127.0.0.1:{p}\r\nX-Forwarded-For: 203.0.113.8") } else { format!("127.0.0.1:{p}") };
        let (s, st) = upgrade(v4(p), &host, None);
        assert_eq!(st, 101);
        let mut w = Ws(s);
        w.send(frame);
        jparse(&w.wait(|t| t.contains(r#""kind":"session.state""#) || t.contains(r#""kind":"session.created""#) || t.contains(r#""kind":"error""#), "the answer"))
    };
    let f = ask(r#"{"v":1,"kind":"session.create","sessionId":"lobby","clientId":"cli_a","name":"A"}"#, true);
    let got = f.str_of("sessionId").unwrap_or("").to_string();
    assert!(got.starts_with("sess_") && got != "lobby", "a server id instead: {f:?}");
    let f = ask(r#"{"v":1,"kind":"session.join","sessionId":"lobby2","clientId":"cli_b","name":"B"}"#, true);
    assert_eq!(f.str_of("code"), Some("unknown-session"), "{f:?}");
    let strong = "sess_0123456789abcdef01";
    let f = ask(&format!(r#"{{"v":1,"kind":"session.create","sessionId":"{strong}","clientId":"cli_c","name":"C"}}"#), true);
    let got = f.str_of("sessionId").unwrap_or("").to_string();
    assert!(got.starts_with("sess_") && got != strong, "a strong id is replaced too: {f:?}");
    let f = ask(r#"{"v":1,"kind":"session.create","sessionId":"lobby3","clientId":"cli_d","name":"D"}"#, false);
    assert_eq!(f.str_of("sessionId"), Some("lobby3"), "this machine names its own: {f:?}");
}

/// Every test.propose saves a version and a checkpoint, so it costs a full state on disk. It now
/// takes one per member per commit gap (2 s), like commit.create; a burst is refused.
#[test]
fn test_propose_is_throttled() {
    let srv = start("sec-propose", &[], &[]);
    let (p, sid) = (srv.port, "sec_propose");
    let mut a = Ws::join(p, sid, "cli_host");
    let propose = |a: &mut Ws| {
        a.send(&format!(r#"{{"v":1,"kind":"test.propose","sessionId":"{sid}"}}"#));
        jparse(&a.wait(|t| t.contains(r#""kind":"test.proposal""#) || t.contains(r#""kind":"error""#), "the answer"))
    };
    assert_eq!(propose(&mut a).str_of("kind"), Some("test.proposal"));
    for _ in 0..5 {
        assert_eq!(propose(&mut a).str_of("code"), Some("rate-limited"));
    }
    std::thread::sleep(std::time::Duration::from_millis(2100));
    assert_eq!(propose(&mut a).str_of("kind"), Some("test.proposal"), "the gap has passed");
}

/// The session meta files under `dir` (any depth) that contain `needle`.
fn meta_with(dir: &std::path::Path, needle: &str) -> usize {
    let mut n = 0;
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let p = e.path();
        if p.is_dir() {
            n += meta_with(&p, needle);
        } else if p.file_name().map(|f| f.to_string_lossy().ends_with(".meta.json") || f == "session.json").unwrap_or(false) {
            n += std::fs::read_to_string(&p).map(|t| t.contains(needle) as usize).unwrap_or(0);
        }
    }
    n
}

/// A name or colour change as a durable write under the server's lock on every frame is a lever
/// any member, a viewer too, can pull as fast as the frame budget allows. The meta file is
/// written within a second of the last change, and at the stop.
#[test]
fn renames_reach_the_disk_without_a_write_each() {
    let srv = start("sec-rename", &[], &[]);
    let (p, sid) = (srv.port, "sec_rename");
    let mut a = Ws::join(p, sid, "cli_host");
    for i in 0..40 {
        a.send(&format!(r#"{{"v":1,"kind":"lobby.update","sessionId":"{sid}","name":"Name{i}"}}"#));
    }
    a.send(&format!(r#"{{"v":1,"kind":"lobby.update","sessionId":"{sid}","name":"Zed-final"}}"#));
    a.wait(|t| t.contains("Zed-final"), "the last name relayed");
    let t0 = std::time::Instant::now();
    while meta_with(&srv.dirs[0], "Zed-final") == 0 && t0.elapsed() < std::time::Duration::from_secs(5) {
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
    assert!(meta_with(&srv.dirs[0], "Zed-final") > 0, "written by the flush");
    a.send(&format!(r#"{{"v":1,"kind":"lobby.update","sessionId":"{sid}","name":"At-the-stop"}}"#));
    a.wait(|t| t.contains("At-the-stop"), "relayed");
    let data = stop_keep(srv);
    assert!(meta_with(&data, "At-the-stop") > 0, "written at the stop");
}

/// F1: frames were parsed under the server's one lock, so a client sending big objects (here 80
/// frames of 30 000 keys each, under the key cap, with a budget that lets every one through) held
/// every other client back for as long as the parsing took. Parsing now happens on the sender's
/// own reader thread (and an object past the key cap is refused there, json.rs tests): B's ping
/// is answered within a bound while A's frames are being read.
#[test]
fn big_object_frame_does_not_stall_others() {
    let srv = start("sec-stall", &[], &[("EEM_SERVER_OPTS", r#"{"msgPerSec":1000,"msgBurst":1000}"#)]);
    let p = srv.port;
    let mut b = Ws::join(p, "sec_stall", "cli_b");
    let (s, st) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
    assert_eq!(st, 101);
    let mut a = Ws(s);
    let mut big = String::from(r#"{"v":1,"kind":"nope","x":{"#);
    for i in 0..30000 {
        if i > 0 {
            big.push(',');
        }
        big.push_str(&format!(r#""{}":0"#, 30000 - i));
    }
    big.push_str("}}");
    assert!(big.len() < 1024 * 1024, "{}", big.len());
    let sender = std::thread::spawn(move || {
        for _ in 0..80 {
            a.send(&big);
        }
        a
    });
    std::thread::sleep(std::time::Duration::from_millis(150));
    let mut worst = std::time::Duration::ZERO;
    for _ in 0..5 {
        let t0 = std::time::Instant::now();
        b.send(r#"{"v":1,"kind":"ping"}"#);
        b.wait(|t| t.contains(r#""kind":"pong""#), "pong");
        worst = worst.max(t0.elapsed());
        std::thread::sleep(std::time::Duration::from_millis(40));
    }
    let _a = sender.join().unwrap();
    assert!(worst < std::time::Duration::from_millis(400), "B waited {worst:?} for a pong");
}

/// F9: `/v1/session/members?code=` never counted a miss, so it walked the code space with no wall
/// (a wrong code at join is limited to 30 a minute per address).
#[test]
fn members_code_miss_counts() {
    let srv = start("sec-members", &[], &[]);
    let p = srv.port;
    let mut statuses = Vec::new();
    for i in 0..32u8 {
        let (st, _) = http(p, "GET", &format!("/v1/session/members?code=ZZZZ{}{}", (b'A' + i / 26) as char, (b'A' + i % 26) as char), &[], "");
        statuses.push(st);
    }
    assert!(statuses[..30].iter().all(|s| *s == 200), "{statuses:?}");
    assert_eq!(statuses[31], 429, "past 30 misses a minute the address waits: {statuses:?}");
}

/// F12: a frame that is not JSON was answered `bad-json` without spending a token, so garbage
/// flowed at any rate. With a budget of 20 (burst) and 1 a second, 200 junk frames get about 20
/// answers, and a join right behind them finds the budget spent (a limited join is answered).
#[test]
fn bad_json_spends_token() {
    let srv = start("sec-junk", &[], &[("EEM_SERVER_OPTS", r#"{"msgPerSec":1,"msgBurst":20}"#)]);
    let p = srv.port;
    let mut a = Ws::join(p, "sec_junk", "cli_j");
    for _ in 0..200 {
        a.send("this is not json");
    }
    a.send(r#"{"v":1,"kind":"session.join","sessionId":"sec_junk","clientId":"cli_j","name":"J","reqId":"last"}"#);
    let bad = std::cell::Cell::new(0);
    let t = a.wait(
        |t| {
            if t.contains("bad-json") {
                bad.set(bad.get() + 1);
            }
            t.contains(r#""reqId":"last""#)
        },
        "the answer to the join",
    );
    assert!(t.contains("rate-limited"), "the budget was spent by the junk: {t}");
    assert!(bad.get() <= 25, "{} junk frames answered", bad.get());
}

/// F10: the ticket table (256) evicted its oldest entry for anyone, so one caller asking in a
/// loop pushed out every other player's ticket. One address now holds 8 and loses its own oldest.
#[test]
fn ticket_flood_does_not_evict_others() {
    let srv = start("sec-ticket", &[], &[]);
    let p = srv.port;
    let sid = "sec_ticket";
    let (hs, _) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
    let mut h = Ws(hs);
    h.send(&format!(r#"{{"v":1,"kind":"session.create","sessionId":"{sid}","clientId":"cli_host","name":"H","settings":{{"password":"pw-secret-1"}}}}"#));
    h.wait(|t| t.contains(r#""kind":"session.created""#), "created");
    let ticket = |ip: &str| {
        let (st, raw) = http(p, "POST", "/v1/ticket", &[("content-type", "application/json"), ("cf-ray", "1-AMS"), ("cf-connecting-ip", ip)], r#"{"password":"pw-secret-1"}"#);
        (st, jbody(&raw).str_of("ticket").unwrap_or("").to_string())
    };
    let (st, mine) = ticket("198.51.100.1");
    assert_eq!(st, 200);
    // The flood: past its eight live tickets every mint counts as a failure, so the address is
    // soon turned away (429) instead of minting on.
    let codes: Vec<u16> = (0..300).map(|_| ticket("203.0.113.9").0).collect();
    assert!(codes[..8].iter().all(|c| *c == 200), "{codes:?}");
    assert!(codes.iter().filter(|c| **c == 429).count() > 200, "{codes:?}");
    // Malformed requests count as well.
    for _ in 0..40 {
        http(p, "POST", "/v1/ticket", &[("content-type", "application/json"), ("cf-ray", "1-AMS"), ("cf-connecting-ip", "192.0.2.44")], r#"{"password":""}"#);
    }
    assert_eq!(ticket("192.0.2.44").0, 429, "empty passwords were counted");
    let (s, _) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
    let mut w = Ws(s);
    w.send(&format!(r#"{{"v":1,"kind":"session.join","sessionId":"{sid}","clientId":"cli_v","name":"V","password":"{mine}"}}"#));
    let f = w.wait(|t| t.contains(r#""kind":"session.state""#) || t.contains(r#""kind":"error""#), "the join answer");
    assert!(f.contains(r#""kind":"session.state""#), "the ticket survived the flood: {f}");
}
