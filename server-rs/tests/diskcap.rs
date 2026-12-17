//! `maxDataMb`: a cap on the size of the data folder's projects. Off by default. Reached, it
//! refuses new sessions and every new write to the ones already there (a cap that let them keep
//! writing would hold nothing back); reads and joins go on, and room made lifts it.

mod common;
use common::*;

fn create(p: u16, sid: &str) -> json::Value {
    let (s, st) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
    assert_eq!(st, 101);
    let mut w = Ws(s);
    w.send(&format!(r#"{{"v":1,"kind":"session.create","sessionId":"{sid}","clientId":"cli_new","name":"N"}}"#));
    jparse(&w.wait(|t| t.contains(r#""kind":"session.created""#) || t.contains(r#""kind":"error""#), "the create answer"))
}

/// One object of `mb` MiB of noise into the session's project.
fn fill(a: &mut Ws, sid: &str, mb: usize) {
    let bytes: Vec<u8> = (0..(mb * 1024 * 1024) as u32).map(|i| (i.wrapping_mul(2654435761) >> 11) as u8).collect();
    let h = crypto::sha256_hex(&bytes);
    let chunk = 512 * 1024;
    let n = bytes.len().div_ceil(chunk);
    for (i, c) in bytes.chunks(chunk).enumerate() {
        a.send(&format!(r#"{{"v":1,"kind":"object.put","sessionId":"{sid}","sha256":"{h}","size":{},"i":{i},"n":{n},"data":"{}"}}"#, bytes.len(), crypto::base64(c)));
        let f = a.wait(|t| t.contains(r#""kind":"object.ack""#) || t.contains(r#""kind":"error""#), "object.ack");
        assert!(f.contains("object.ack"), "{f}");
    }
}

#[path = "../src/crypto.rs"]
#[allow(dead_code)]
mod crypto;

#[test]
fn the_cap_refuses_new_sessions_and_new_writes() {
    let srv = start("cap-on", &["--max-data-mb", "2"], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    // Under the cap: a create passes.
    let mut a = Ws::join(p, "cap_big", "cli_a");
    // A second member, whose resume token speaks for it over HTTP (/v1/send).
    let (bs, _) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
    let mut b = Ws(bs);
    b.send(r#"{"v":1,"kind":"session.join","sessionId":"cap_big","clientId":"cli_b","name":"B"}"#);
    let b_tok = jparse(&b.wait(|t| t.contains(r#""kind":"session.state""#), "session.state")).get("you").str_of("resumeToken").unwrap().to_string();
    assert_eq!(create(p, "cap_small").str_of("kind"), Some("session.created"));
    // Over it: a new session is refused with the code, the figures in the detail.
    fill(&mut a, "cap_big", 3);
    let f = create(p, "cap_third");
    assert_eq!(f.str_of("code"), Some("storage-full"), "{f:?}");
    assert!(f.str_of("detail").unwrap_or("").contains("2 MB"), "{f:?}");
    let (st, raw) = http(p, "POST", "/v1/session", ADM, r#"{"sessionId":"sess_cap_http"}"#);
    assert_eq!(st, 507, "{raw}");
    assert!(body_of(&raw).contains("storage-full"), "{raw}");
    // The existing session takes no more writes: an op and a save are refused, with the code.
    a.send(&opj("cap_big", "cli_a", "op_c1", "ent_c1", "entity.create", r#"{"class":"Land_CamoBox","position":[1,0,1]}"#));
    let r = a.wait(|t| t.contains("op_c1") && (t.contains("op.ack") || t.contains("op.rejected")), "the op's answer");
    assert!(r.contains("op.rejected") && r.contains("storage-full"), "{r}");
    a.send(r#"{"v":1,"kind":"commit.create","sessionId":"cap_big","message":"still saving"}"#);
    let c = a.wait(|t| t.contains(r#""kind":"commit.created""#) || t.contains(r#""kind":"error""#), "the save");
    assert!(c.contains("storage-full"), "{c}");
    // Nor over HTTP: the console's "Save version" (the admin's own snapshot, written without a
    // socket kind), and a host's snapshot and branch through the console.
    for (path, body) in [
        ("/admin/api/snapshot", r#"{"sessionId":"cap_big","label":"at the cap"}"#),
        ("/admin/api/snapshot", r#"{"sessionId":"cap_big","clientId":"cli_a","label":"as the host"}"#),
        ("/admin/api/branch", r#"{"sessionId":"cap_big","action":"create","name":"capped"}"#),
    ] {
        let (_, raw) = http(p, "POST", path, ADM, body);
        assert!(body_of(&raw).contains("storage-full"), "{path} {body}: {raw}");
    }
    // A member's op through /v1/send, with its resume token: refused the same way.
    let op = opj("cap_big", "cli_b", "op_c2", "ent_c2", "entity.create", r#"{"class":"Land_CamoBox","position":[2,0,1]}"#).replacen(r#"{"v":1,"#, &format!(r#"{{"v":1,"sessionId":"cap_big","clientId":"cli_b","resumeToken":"{b_tok}","#), 1);
    let (_, raw) = http(p, "POST", "/v1/send", &[], &op);
    assert!(body_of(&raw).contains("op.rejected") && body_of(&raw).contains("storage-full"), "{raw}");
    drop(b);
    // The big project leaves (to the trash, which does not count): creating works again.
    drop(a);
    let (_, raw) = http(p, "POST", "/admin/api/close", ADM, r#"{"sessionId":"cap_big"}"#);
    assert!(body_of(&raw).contains(r#""ok":true"#), "{raw}");
    let t0 = std::time::Instant::now();
    let mut last = json::Value::Null;
    while t0.elapsed() < std::time::Duration::from_secs(10) {
        last = create(p, &format!("cap_after_{}", t0.elapsed().as_millis()));
        if last.str_of("kind") == Some("session.created") {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    assert_eq!(last.str_of("kind"), Some("session.created"), "the figure follows the delete: {last:?}");
}

#[test]
fn no_cap_never_refuses() {
    let srv = start("cap-off", &[], &[]);
    let p = srv.port;
    let mut a = Ws::join(p, "cap_off_big", "cli_a");
    fill(&mut a, "cap_off_big", 3);
    assert_eq!(create(p, "cap_off_new").str_of("kind"), Some("session.created"));
}

#[test]
fn the_cap_is_read_from_the_env_and_the_config() {
    // EEM_MAX_DATA_MB, as the kits set it; the figure includes what is on disk at the start.
    let srv = start("cap-env", &[], &[("EEM_MAX_DATA_MB", "1")]);
    let mut a = Ws::join(srv.port, "cap_env_big", "cli_a");
    fill(&mut a, "cap_env_big", 2);
    let data = stop_keep(srv);
    let srv = start_in(data, "cap-env2", &[], &[("EEM_MAX_DATA_MB", "1")]);
    assert_eq!(create(srv.port, "cap_env_new").str_of("code"), Some("storage-full"), "counted by the walk at the start");
    let data = stop_keep(srv);
    let cfg = data.join("cap.json");
    std::fs::write(&cfg, r#"{"maxDataMb":1}"#).unwrap();
    let srv = start_in(data, "cap-env3", &["--config", cfg.to_str().unwrap()], &[]);
    assert_eq!(create(srv.port, "cap_cfg_new").str_of("code"), Some("storage-full"), "the config key");
}

#[test]
fn a_project_put_away_by_retention_makes_room() {
    let srv = start("cap-ret", &[], &[]);
    let mut a = Ws::join(srv.port, "cap_ret_big", "cli_a");
    fill(&mut a, "cap_ret_big", 3);
    drop(a);
    let data = stop_keep(srv);
    // Ten days idle: every file retention looks at, dated back.
    let dir = project_dir(&data, "cap_ret_big");
    let then = std::time::SystemTime::now() - std::time::Duration::from_secs(10 * 86_400);
    let mut files: Vec<std::path::PathBuf> = std::fs::read_dir(&dir).unwrap().flatten().map(|e| e.path()).filter(|p| p.is_file()).collect();
    files.push(dir.join("mfiles").join("index.json"));
    for f in files.into_iter().filter(|f| f.is_file()) {
        std::fs::OpenOptions::new().write(true).open(&f).unwrap().set_modified(then).unwrap();
    }
    // Without retention the cap holds the new session back.
    let srv = start_in(data, "cap-ret2", &["--max-data-mb", "2"], &[]);
    assert_eq!(create(srv.port, "cap_ret_no").str_of("code"), Some("storage-full"));
    let data = stop_keep(srv);
    // With it, the idle project leaves for the trash and the figure follows.
    let srv = start_in(data, "cap-ret3", &["--max-data-mb", "2", "--retention-days", "5"], &[]);
    let t0 = std::time::Instant::now();
    let mut last = json::Value::Null;
    while t0.elapsed() < std::time::Duration::from_secs(10) {
        last = create(srv.port, &format!("cap_ret_{}", t0.elapsed().as_millis()));
        if last.str_of("kind") == Some("session.created") {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    assert_eq!(last.str_of("kind"), Some("session.created"), "the trash does not count: {last:?}");
}
