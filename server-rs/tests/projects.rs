//! Project frames over the wire (docs/PROJECTS.md): replica.blob.get and who may fetch what,
//! object.put buffers and their caps, and code in pushed trees of a code-off session.

mod common;
use common::*;

#[path = "../src/crypto.rs"]
#[allow(dead_code)]
mod crypto;

fn sha(b: &[u8]) -> String {
    crypto::sha256_hex(b)
}

fn kind_is(k: &str) -> impl Fn(&str) -> bool + '_ {
    move |t: &str| t.contains(&format!(r#""kind":"{k}""#))
}

/// The next frame that is one of `kinds` (or an error).
fn answer(a: &mut Ws, kinds: &[&str]) -> json::Value {
    let t = a.wait(|t| t.contains(r#""kind":"error""#) || t.contains(r#""kind":"replica.error""#) || kinds.iter().any(|k| t.contains(&format!(r#""kind":"{k}""#))), "an answer");
    jparse(&t)
}

fn code_of(v: &json::Value) -> String {
    format!("{}:{}", v.str_of("kind").unwrap_or(""), v.str_of("code").unwrap_or(""))
}

fn put_file(a: &mut Ws, sid: &str, path: &str, body: &str) -> String {
    let h = sha(body.as_bytes());
    a.send(&format!(r#"{{"v":1,"kind":"mfile.put","sessionId":"{sid}","path":"{path}","sha256":"{h}","size":{},"baseSha":"","i":0,"n":1,"enc":"utf8","data":{}}}"#, body.len(), json::quote(body)));
    let f = a.wait(|t| (t.contains("mfile.ack") && t.contains(r#""done":true"#)) || t.contains("mfile.refused") || t.contains(r#""kind":"error""#), "the put");
    assert!(f.contains("mfile.ack"), "{f}");
    h
}

/// object.put of `bytes` in one chunk, announcing `size` (the real length unless given).
fn put_object(a: &mut Ws, sid: &str, bytes: &[u8], size: Option<usize>, n: usize) -> json::Value {
    let h = sha(bytes);
    a.send(&format!(
        r#"{{"v":1,"kind":"object.put","sessionId":"{sid}","sha256":"{h}","size":{},"i":0,"n":{n},"data":"{}"}}"#,
        size.unwrap_or(bytes.len()),
        crypto::base64(bytes)
    ));
    answer(a, &["object.ack"])
}

fn set_code(p: u16, sid: &str, on: bool) {
    let (_, raw) = http(p, "POST", "/admin/api/session/settings", ADM, &format!(r#"{{"sessionId":"{sid}","settings":{{"allowInit":{on}}}}}"#));
    assert!(body_of(&raw).contains(r#""ok":true"#), "{raw}");
}

/// replica.meta.get "session" is what a replica opens as a server with, so it carries the
/// password hash and every member's token hash. Only someone who could take the session over
/// (host, admin, editor) needs that; a viewer gets the file without the password hash and with
/// no token hash but its own.
#[test]
fn a_viewer_replica_holds_no_hashes() {
    let srv = start("prj-hashes", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let sid = "prj_hashes";
    let mut host = Ws::join(p, sid, "cli_h");
    let (s, _) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
    let mut v = Ws(s);
    v.send(&format!(r#"{{"v":1,"kind":"session.join","sessionId":"{sid}","clientId":"cli_v","name":"V","role":"viewer","caps":["mfile","projects"]}}"#));
    let st = jparse(&v.wait(|t| t.contains(r#""kind":"session.state""#), "the viewer's state"));
    assert_eq!(st.get("you").str_of("role"), Some("viewer"), "{st:?}");
    let (_, raw) = http(p, "POST", "/admin/api/session/settings", ADM, &format!(r#"{{"sessionId":"{sid}","settings":{{"password":"pw-hashes-1"}}}}"#));
    assert!(body_of(&raw).contains(r#""ok":true"#), "{raw}");
    let meta = |w: &mut Ws| {
        w.send(&format!(r#"{{"v":1,"kind":"replica.meta.get","sessionId":"{sid}","part":"session","i":0}}"#));
        let f = answer(w, &["replica.meta"]);
        assert_eq!(f.get("n").as_f64(), Some(1.0), "{f:?}");
        String::from_utf8(crypto::base64_decode_lenient(f.str_of("data").unwrap())).unwrap()
    };
    let full = meta(&mut host);
    assert!(full.contains(r#""hash":""#) && full.matches("tokenHash").count() == 2, "the host's replica can open as a server: {full}");
    let seen = json::parse(&meta(&mut v)).unwrap();
    assert!(!seen.get("settings").get("password").get("hash").truthy(), "{seen:?}");
    for c in seen.get("clients").as_arr().unwrap() {
        let mine = c.str_of("clientId") == Some("cli_v");
        assert_eq!(c.get("tokenHash").as_str().map(|t| !t.is_empty()).unwrap_or(false), mine, "{c:?}");
    }
}

/// Re-reading and re-hashing the whole object under the server's lock at every object.get chunk
/// would stall everyone. A member pulling a 20 MB object as fast as it can must leave another member's ping
/// answered promptly (the object is read and verified once, project.rs object_get_verifies_once).
#[test]
fn ping_answered_during_a_big_object_get() {
    let srv = start("prj-bigget", &[], &[("EEM_SERVER_OPTS", r#"{"msgPerSec":1000,"msgBurst":1000}"#)]);
    let p = srv.port;
    let sid = "prj_bigget";
    let mut a = Ws::join(p, sid, "cli_a");
    let mut b = Ws::join(p, sid, "cli_b");
    let bytes: Vec<u8> = (0..20 * 1024 * 1024u32).map(|i| (i.wrapping_mul(2654435761) >> 13) as u8).collect();
    let h = sha(&bytes);
    let chunk = 512 * 1024;
    let n = bytes.len().div_ceil(chunk);
    for (i, c) in bytes.chunks(chunk).enumerate() {
        a.send(&format!(r#"{{"v":1,"kind":"object.put","sessionId":"{sid}","sha256":"{h}","size":{},"i":{i},"n":{n},"data":"{}"}}"#, bytes.len(), crypto::base64(c)));
        let f = answer(&mut a, &["object.ack"]);
        assert_eq!(f.str_of("kind"), Some("object.ack"), "{f:?}");
    }
    let chunks = bytes.len().div_ceil(256 * 1024);
    let puller = std::thread::spawn(move || {
        for round in 0..3 {
            // Four requests in flight: a client that asks for everything at once and reads
            // nothing is cut as a slow reader, which is another test.
            for i in 0..chunks + 4 {
                if i < chunks {
                    a.send(&format!(r#"{{"v":1,"kind":"object.get","sessionId":"{sid}","sha256":"{h}","i":{i}}}"#));
                }
                if i >= 4 {
                    let f = a.wait(|t| t.contains(r#""kind":"object.data""#) || t.contains(r#""kind":"error""#), &format!("round {round}"));
                    assert!(f.contains("object.data"), "{}", &f[..f.len().min(200)]);
                }
            }
        }
    });
    std::thread::sleep(std::time::Duration::from_millis(100));
    let mut waits = Vec::new();
    for _ in 0..8 {
        let t0 = std::time::Instant::now();
        b.send(r#"{"v":1,"kind":"ping"}"#);
        b.wait(|t| t.contains(r#""kind":"pong""#), "pong");
        waits.push(t0.elapsed());
        std::thread::sleep(std::time::Duration::from_millis(30));
    }
    puller.join().unwrap();
    // A server that holds its lock during the download makes every ping slow; a busy build machine
    // makes one of them slow. The median tells the two apart, the last one only has a loose bound.
    waits.sort();
    assert!(waits[4] < std::time::Duration::from_millis(400), "B usually waited {:?} for a pong", waits[4]);
    assert!(waits[7] < std::time::Duration::from_secs(3), "B once waited {:?} for a pong", waits[7]);
}

/// The code verdict object.get caches for a blob follows the file tables: a blob first named
/// only as notes.txt, then also as init.sqf (while code was on), is withheld once code is off
/// again: a cached "no code" must not outlive the table that changed it.
#[test]
fn a_cached_code_verdict_follows_the_file_tables() {
    let srv = start("prj-verdict", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let sid = "prj_verdict";
    let mut a = Ws::join(p, sid, "cli_h");
    set_code(p, sid, false);
    let body = "same bytes, two names";
    let h = put_file(&mut a, sid, "notes.txt", body);
    let get = |a: &mut Ws| {
        a.send(&format!(r#"{{"v":1,"kind":"object.get","sessionId":"{sid}","sha256":"{h}","i":0}}"#));
        code_of(&answer(a, &["object.data"]))
    };
    assert_eq!(get(&mut a), "object.data:", "a text file: served");
    set_code(p, sid, true);
    put_file(&mut a, sid, "init.sqf", body);
    set_code(p, sid, false);
    assert_eq!(get(&mut a), "error:code-withheld", "now also a code file: withheld");
}

/// A member fetches the mission-file blobs a file table names, and nothing else from the shared
/// objects/ folder: not a tree, not an upload waiting for its push, not a code file of a code-off
/// session. The kind was listed in the protocol and answered `projects-off`.
#[test]
fn replica_blob_get_serves_named_blobs_only() {
    let srv = start("prj-blob", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let sid = "prj_blob";
    let mut a = Ws::join(p, sid, "cli_h");
    let mut b = Ws::join(p, sid, "cli_b");
    let notes = put_file(&mut a, sid, "notes.txt", "abc");
    let code = put_file(&mut a, sid, "init.sqf", "hint 'x';");
    a.send(&format!(r#"{{"v":1,"kind":"commit.create","sessionId":"{sid}","message":"files"}}"#));
    let c = jparse(&a.wait(kind_is("commit.created"), "commit"));
    let tree = c.get("commit").str_of("tree").unwrap().to_string();
    let pending = put_object(&mut a, sid, b"an upload no push names yet", None, 1);
    assert_eq!(pending.get("done").as_bool(), Some(true), "{pending:?}");

    // Shares replica.pull's budget (8 a second): a replica.wait means ask again a moment later.
    let get = |b: &mut Ws, h: &str, i: i64| loop {
        b.send(&format!(r#"{{"v":1,"kind":"replica.blob.get","sessionId":"{sid}","sha256":"{h}","i":{i}}}"#));
        let f = answer(b, &["replica.blob", "replica.wait"]);
        if f.str_of("kind") != Some("replica.wait") {
            break f;
        }
        std::thread::sleep(std::time::Duration::from_millis(200));
    };
    let f = get(&mut b, &notes, 0);
    assert_eq!((f.str_of("kind"), f.get("size").as_f64(), f.get("n").as_f64(), f.str_of("data")), (Some("replica.blob"), Some(3.0), Some(1.0), Some("YWJj")), "{f:?}");
    assert_eq!(code_of(&get(&mut b, &notes, 1)), "replica.error:bad-chunk");
    assert_eq!(get(&mut b, &code, 0).str_of("kind"), Some("replica.blob"), "code is shared while allowInit is on");
    for (what, h) in [("a tree", tree.as_str()), ("an unpushed upload", &sha(b"an upload no push names yet")), ("an unknown sha", &"a".repeat(64)), ("junk", "../x")] {
        assert_eq!(code_of(&get(&mut b, h, 0)), "replica.error:blob-unknown", "{what}");
    }
    set_code(p, sid, false);
    assert_eq!(code_of(&get(&mut b, &code, 0)), "replica.error:code-withheld");
    assert_eq!(get(&mut b, &notes, 0).str_of("kind"), Some("replica.blob"), "plain files still come");
}

/// object.put buffers sit in memory until the last chunk: the bytes announced by a project's
/// uploads in flight are capped, a connection that leaves takes its buffer with it, and an upload
/// idle past its time is dropped, not kept until the project unloads.
#[test]
fn object_put_buffers_are_capped_and_freed() {
    let srv = start("prj-up", &[], &[("EEM_SERVER_OPTS", r#"{"uploadIdleMs":700}"#)]);
    let p = srv.port;
    let sid = "prj_up";
    let mib = 1024 * 1024;
    let mut m: Vec<Ws> = (0..4).map(|i| Ws::join(p, sid, &format!("cli_{i}"))).collect();
    // Each announces 24 MiB (the tree cap) and sends one small chunk of two.
    let start_upload = |w: &mut Ws, tag: &str| put_object(w, sid, tag.as_bytes(), Some(24 * mib), 2);
    for i in 0..2 {
        let f = start_upload(&mut m[i], &format!("upload {i}"));
        assert_eq!(f.str_of("kind"), Some("object.ack"), "upload {i}: {f:?}");
    }
    // 48 MiB in flight: a third would make 72 MiB, past the 64 MiB a project may buffer.
    assert_eq!(code_of(&start_upload(&mut m[2], "upload 2")), "error:upload-busy");
    // Member 0 leaves: its buffer goes, and there is room again.
    let gone = m.remove(0);
    drop(gone);
    let t0 = std::time::Instant::now();
    loop {
        let f = start_upload(&mut m[1], "upload 2 again");
        if f.str_of("kind") == Some("object.ack") {
            break;
        }
        assert!(t0.elapsed() < std::time::Duration::from_secs(5), "the closed connection's buffer was never freed: {f:?}");
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
    // Both open uploads (members 1 and 2) go idle past 700 ms: a new one fits again.
    assert_eq!(code_of(&start_upload(&mut m[2], "upload 3")), "error:upload-busy");
    std::thread::sleep(std::time::Duration::from_millis(900));
    assert_eq!(start_upload(&mut m[2], "upload 3 later").str_of("kind"), Some("object.ack"));
}

/// A code-off session never stores or takes code from a replica (PROJECTS.md section 16): a tree
/// or file table with code is refused at upload, and a push whose tree has code (uploaded while
/// code was on) is refused at the push: masking only on the way out would still store it.
#[test]
fn a_code_off_session_takes_no_code_from_a_replica() {
    let srv = start("prj-code", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let sid = "prj_code";
    let mut a = Ws::join(p, sid, "cli_h");
    a.send(&opj(sid, "cli_h", "op_c1", "box", "entity.create", r#"{"class":"Land_CamoBox","position":[1,0,1]}"#));
    a.wait(|t| t.contains("op_c1") && t.contains("op.ack"), "ack");
    a.send(&format!(r#"{{"v":1,"kind":"commit.create","sessionId":"{sid}","message":"base"}}"#));
    let base = jparse(&a.wait(kind_is("commit.created"), "commit")).get("commit").clone();
    let world = base.str_of("world").unwrap_or("").to_string();
    let tree = |attrs: &str| format!(r#"{{"v":1,"world":{},"entities":{{"box":{{"kind":"Object","class":"Land_CamoBox","position":[1,0,1],"rotation":[0,0,0],"attrs":{attrs}}}}},"connections":[],"mission":{{}}}}"#, json::quote(&world));
    let code_tree = tree(r#"{"init":"hint 'pushed'"}"#);
    // Uploaded while code is on: stored.
    assert_eq!(put_object(&mut a, sid, code_tree.as_bytes(), None, 1).get("done").as_bool(), Some(true));
    set_code(p, sid, false);

    // A commit on that tree, pushed now: refused, nothing created.
    let mut c = json::Obj::new();
    for k in ["author", "authorName", "branch", "chain", "files", "kind", "message", "mission", "parents", "project", "revision", "time", "tree", "v", "world"] {
        let v = match k {
            "tree" => json::Value::from(sha(code_tree.as_bytes()).as_str()),
            "parents" => json::Value::Arr(vec![base.get("id").clone()]),
            "message" => "offline work".into(),
            "branch" => "offline".into(),
            _ => base.get(k).clone(),
        };
        c.set(k, v);
    }
    let id = sha(json::stringify(&json::Value::Obj(c.clone())).as_bytes());
    c.set("id", id.as_str().into());
    a.send(&format!(r#"{{"v":1,"kind":"project.push","sessionId":"{sid}","branch":"offline","commits":[{}]}}"#, json::stringify(&json::Value::Obj(c))));
    let f = answer(&mut a, &["project.pushed"]);
    assert_eq!(code_of(&f), "error:code-disabled", "{f:?}");

    // Uploads with code are not stored at all now: a tree, a file table naming a code file.
    let other = tree(r#"{"init":"hint 'other'"}"#);
    assert_eq!(code_of(&put_object(&mut a, sid, other.as_bytes(), None, 1)), "error:code-disabled");
    let table = format!(r#"{{"v":1,"files":{{"init.sqf":{{"path":"init.sqf","sha256":"{}","size":1}}}}}}"#, "b".repeat(64));
    assert_eq!(code_of(&put_object(&mut a, sid, table.as_bytes(), None, 1)), "error:code-disabled");
    // The same shapes without code still go in.
    assert_eq!(put_object(&mut a, sid, tree(r#"{"name":"crate"}"#).as_bytes(), None, 1).get("done").as_bool(), Some(true));
    let plain = format!(r#"{{"v":1,"files":{{"notes.txt":{{"path":"notes.txt","sha256":"{}","size":1}}}}}}"#, "b".repeat(64));
    assert_eq!(put_object(&mut a, sid, plain.as_bytes(), None, 1).get("done").as_bool(), Some(true));

    // The reference mission.sqm is judged by its content: a push whose table names one with an
    // init line is refused, as a tree with that line would be.
    let sqm = "class Mission\n{\n\tclass Item0\n\t{\n\t\tinit=\"hint 'from the sqm'\";\n\t};\n};\n";
    assert_eq!(put_object(&mut a, sid, sqm.as_bytes(), None, 1).get("done").as_bool(), Some(true));
    let rtable = format!(r#"{{"v":1,"files":{{"eem_reference/mission_reference.sqm":{{"path":"eem_reference/mission_reference.sqm","sha256":"{}","size":{}}}}}}}"#, sha(sqm.as_bytes()), sqm.len());
    assert_eq!(put_object(&mut a, sid, rtable.as_bytes(), None, 1).get("done").as_bool(), Some(true));
    let mut c = json::Obj::new();
    for k in ["author", "authorName", "branch", "chain", "files", "kind", "message", "mission", "parents", "project", "revision", "time", "tree", "v", "world"] {
        let v = match k {
            "files" => json::Value::from(sha(rtable.as_bytes()).as_str()),
            "parents" => json::Value::Arr(vec![base.get("id").clone()]),
            "message" => "a reference copy".into(),
            "branch" => "offline2".into(),
            _ => base.get(k).clone(),
        };
        c.set(k, v);
    }
    let id = sha(json::stringify(&json::Value::Obj(c.clone())).as_bytes());
    c.set("id", id.as_str().into());
    a.send(&format!(r#"{{"v":1,"kind":"project.push","sessionId":"{sid}","branch":"offline2","commits":[{}]}}"#, json::stringify(&json::Value::Obj(c))));
    let f = answer(&mut a, &["project.pushed"]);
    assert_eq!(code_of(&f), "error:code-disabled", "{f:?}");
}

/// The allow-list (people and invite hashes) and the bans (with the addresses they hold) are the
/// host's and the admins' business: an editor's and a viewer's replica of the session file carry
/// neither, the host's carries both.
#[test]
fn only_the_host_and_admins_replicas_carry_the_list_and_the_bans() {
    let srv = start("prj-allow", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let sid = "prj_allow";
    let mut host = Ws::join(p, sid, "cli_h");
    let side = |cid: &str, role: &str| {
        let (s, _) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
        let mut w = Ws(s);
        w.send(&format!(r#"{{"v":1,"kind":"session.join","sessionId":"{sid}","clientId":"{cid}","name":"{cid}","role":"{role}","caps":["mfile","projects"]}}"#));
        w.wait(|t| t.contains(r#""kind":"session.state""#), "a state");
        w
    };
    let mut ed = side("cli_e", "editor");
    let mut v = side("cli_v", "viewer");
    let _k = side("cli_k", "editor");
    host.send(&format!(r#"{{"v":1,"kind":"lobby.settings","sessionId":"{sid}","settings":{{"allowList":true}}}}"#));
    host.send(&format!(r#"{{"v":1,"kind":"allow.invite","sessionId":"{sid}"}}"#));
    answer(&mut host, &["allow.invite"]);
    let (_, raw) = http(p, "POST", "/admin/api/kick", ADM, &format!(r#"{{"sessionId":"{sid}","clientId":"cli_k"}}"#));
    assert!(raw.starts_with("HTTP/1.1 200"), "{raw}");
    let meta = |w: &mut Ws| {
        w.send(&format!(r#"{{"v":1,"kind":"replica.meta.get","sessionId":"{sid}","part":"session","i":0}}"#));
        let f = answer(w, &["replica.meta"]);
        json::parse(&String::from_utf8(crypto::base64_decode_lenient(f.str_of("data").unwrap())).unwrap()).unwrap()
    };
    let h = meta(&mut host);
    assert!(h.get("allow").get("invites").as_arr().map(|a| a.len() == 1).unwrap_or(false) && h.get("bans").as_arr().is_some(), "the host's copy has both: {h:?}");
    for (who, w) in [("editor", &mut ed), ("viewer", &mut v)] {
        let m = meta(w);
        assert!(m.get_opt("allow").is_none() && m.get_opt("bans").is_none() && m.get_opt("creatorSpent").is_none(), "the {who}'s copy has neither: {m:?}");
        for c in m.get("clients").as_arr().unwrap() {
            assert!(c.get_opt("person").is_none(), "the {who}'s copy names no person: {c:?}");
        }
    }

    // The editor's copy, opened as a server (what a takeover does), keeps the doors shut: the lock
    // and the list come back from its settings, and the list is empty, so nobody new comes in.
    host.send(&format!(r#"{{"v":1,"kind":"lobby.settings","sessionId":"{sid}","settings":{{"locked":true}}}}"#));
    std::thread::sleep(std::time::Duration::from_millis(200));
    let copy = json::stringify(&meta(&mut ed));
    drop((host, ed, v));
    let data = stop_keep(srv);
    std::fs::write(project_dir(&data, sid).join("session.json"), copy).unwrap();
    let srv = start_in(data, "prj-allow-2", &[], &[("EEM_ADMIN_TOKEN", TOK), ("EEM_TUNNEL", "cloudflared")]);
    let p = srv.port;
    let stranger = |cid: &str| {
        let (s, _) = upgrade(v4(p), &format!("127.0.0.1:{p}\r\ncf-ray: 1-AMS\r\ncf-connecting-ip: 198.51.100.9"), None);
        let mut w = Ws(s);
        w.send(&format!(r#"{{"v":1,"kind":"session.join","sessionId":"{sid}","clientId":"{cid}","name":"X"}}"#));
        jparse(&w.wait(|t| t.contains(r#""kind":"session.state""#) || t.contains(r#""kind":"error""#), "an answer"))
    };
    assert_eq!(stranger("cli_x1").str_of("code"), Some("session-locked"), "the copy's lock holds");
    let (_, raw) = http(p, "POST", "/admin/api/session/settings", ADM, &format!(r#"{{"sessionId":"{sid}","settings":{{"locked":false}}}}"#));
    assert!(body_of(&raw).contains(r#""ok":true"#), "{raw}");
    assert_eq!(stranger("cli_x2").str_of("code"), Some("not-listed"), "the copy's list is on, and empty");
}

/// Automatic checkpoints are asked for every 100 ops and made once per gap. Inside the gap nothing is
/// written: a tree of the whole mission used to be stored each time and then left unused.
#[test]
fn an_automatic_checkpoint_inside_the_gap_writes_nothing() {
    let data = tmp_dir("prj-gap-data");
    let srv = start_in(data.clone(), "prj-gap", &[], &[]);
    let sid = "prj_gap";
    let mut a = Ws::join(srv.port, sid, "cli_g");
    let mut ops = |from: usize, to: usize| {
        for i in from..to {
            a.send(&opj(sid, "cli_g", &format!("op_{i}"), &format!("e{i}"), "entity.create", r#"{"kind":"Object","class":"B_Soldier_F","position":[1,2,3]}"#));
        }
        a.wait(|t| t.contains(&format!("op_{}", to - 1)), "the last op's answer");
    };
    let objects = || {
        fn count(d: &std::path::Path) -> usize {
            std::fs::read_dir(d).map(|r| r.flatten().map(|e| if e.path().is_dir() { count(&e.path()) } else { 1 }).sum()).unwrap_or(0)
        }
        count(&project_dir(&data, sid).join("objects"))
    };
    ops(0, 100);
    let first = objects();
    assert!(first > 0, "the first automatic checkpoint stores its tree");
    ops(100, 600);
    assert_eq!(objects(), first, "five more were due inside the gap");
}
