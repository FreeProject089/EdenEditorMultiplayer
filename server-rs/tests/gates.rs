//! Who may rewrite a session, and what an upload does when its steps cross: gates that held with
//! nothing to prove they would keep holding.

mod common;
use common::json::{self, Value};
use common::*;

#[path = "../src/crypto.rs"]
#[allow(dead_code)]
mod crypto;

fn kind_is(k: &str) -> impl Fn(&str) -> bool + '_ {
    move |t: &str| t.contains(&format!(r#""kind":"{k}""#))
}

/// The next error, replica.error or one of `kinds`.
fn answer(a: &mut Ws, kinds: &[&str]) -> Value {
    let t = a.wait(|t| t.contains(r#""kind":"error""#) || t.contains(r#""kind":"replica.error""#) || kinds.iter().any(|k| t.contains(&format!(r#""kind":"{k}""#))), "an answer");
    jparse(&t)
}

fn member(p: u16, sid: &str, cid: &str, role: &str) -> Ws {
    let (s, st) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
    assert_eq!(st, 101);
    let mut w = Ws(s);
    w.send(&format!(r#"{{"v":1,"kind":"session.join","sessionId":"{sid}","clientId":"{cid}","name":"{cid}","role":"{role}","caps":["mfile","projects"]}}"#));
    let st = jparse(&w.wait(kind_is("session.state"), "the member's state"));
    assert_eq!(st.get("you").str_of("role"), Some(role), "{st:?}");
    w
}

/// The host's revision, read through a fresh op: anything a refused rewrite slipped in shows here.
fn revision_after_one_op(h: &mut Ws, sid: &str, n: u32) -> f64 {
    h.send(&opj(sid, "cli_h", &format!("op_probe{n}"), &format!("probe{n}"), "entity.create", r#"{"class":"Land_CamoBox","position":[9,0,9]}"#));
    jparse(&h.wait(|t| t.contains(&format!("op_probe{n}")) && t.contains("op.ack"), "the probe's ack")).get("revision").as_f64().unwrap_or(-1.0)
}

/// With "restore" switched off by the host (editors have it by default since 0.7.1), restore, revert
/// and merge into main are the host's; a project push needs edit. An editor and a viewer asking get a
/// refusal and change nothing.
#[test]
fn history_rewrites_are_refused_to_editors_and_viewers() {
    let srv = start("gate-history", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let sid = "sess_gate";
    let mut h = Ws::join(p, sid, "cli_h");
    h.send(&opj(sid, "cli_h", "op_g1", "box", "entity.create", r#"{"class":"Land_CamoBox","position":[1,0,1]}"#));
    h.wait(|t| t.contains("op_g1") && t.contains("op.ack"), "ack");
    h.send(&format!(r#"{{"v":1,"kind":"snapshot.create","sessionId":"{sid}","label":"before"}}"#));
    let snap = jparse(&h.wait(|t| t.contains("snapshot.") && t.contains("before"), "the snapshot"));
    let snap_id = snap.str_of("id").or(snap.get("snapshot").str_of("id")).expect("a snapshot id").to_string();
    h.send(&format!(r#"{{"v":1,"kind":"branch.create","sessionId":"{sid}","name":"side"}}"#));
    h.wait(|t| t.contains("branch.state") && t.contains("side"), "the branch");
    std::thread::sleep(std::time::Duration::from_millis(2_100)); // one commit (or snapshot) every 2 s
    h.send(&format!(r#"{{"v":1,"kind":"commit.create","sessionId":"{sid}","message":"base"}}"#));
    let base = jparse(&h.wait(kind_is("commit.created"), "commit")).get("commit").clone();
    let r0 = revision_after_one_op(&mut h, sid, 0);
    // The default opens it to editors, never to a viewer.
    let mut vw = member(p, sid, "cli_vw", "viewer");
    vw.send(&format!(r#"{{"v":1,"kind":"snapshot.restore","sessionId":"{sid}","id":"{snap_id}"}}"#));
    let f = answer(&mut vw, &["snapshot.restored"]);
    assert_eq!((f.str_of("kind"), f.str_of("code")), (Some("error"), Some("op-denied")), "{f:?}");
    h.send(&format!(r#"{{"v":1,"kind":"lobby.settings","sessionId":"{sid}","settings":{{"permissions":{{"restore":false}}}}}}"#));
    h.wait(|t| t.contains("lobby.state") && t.contains(r#""restore":false"#), "the permission switched off");

    let mut ed = member(p, sid, "cli_ed", "editor");
    for (w, who) in [(&mut ed, "editor"), (&mut vw, "viewer")] {
        for (frame, refusals) in [
            (format!(r#"{{"v":1,"kind":"snapshot.restore","sessionId":"{sid}","id":"{snap_id}"}}"#), &["op-denied", "role-denied"][..]),
            (format!(r#"{{"v":1,"kind":"session.revert","sessionId":"{sid}","to":0}}"#), &["op-denied", "role-denied"][..]),
            (format!(r#"{{"v":1,"kind":"branch.merge","sessionId":"{sid}","from":"side","into":"main"}}"#), &["role-denied", "op-denied"][..]),
        ] {
            w.send(&frame);
            let f = answer(w, &["snapshot.restored", "session.reverted", "branch.merged", "merge.result"]);
            let code = f.str_of("code").unwrap_or("");
            assert!(f.str_of("kind") == Some("error") && refusals.contains(&code), "{who} sent {frame}: {f:?}");
        }
    }
    // A push from a viewer: refused, whatever it carries.
    let mut c = json::Obj::new();
    for k in ["author", "authorName", "branch", "chain", "files", "kind", "message", "mission", "parents", "project", "revision", "time", "tree", "v", "world"] {
        let v = match k {
            "parents" => Value::Arr(vec![base.get("id").clone()]),
            "message" => "a viewer's work".into(),
            "branch" => "viewer".into(),
            _ => base.get(k).clone(),
        };
        c.set(k, v);
    }
    let id = crypto::sha256_hex(json::stringify(&Value::Obj(c.clone())).as_bytes());
    c.set("id", id.as_str().into());
    vw.send(&format!(r#"{{"v":1,"kind":"project.push","sessionId":"{sid}","branch":"viewer","commits":[{}]}}"#, json::stringify(&Value::Obj(c))));
    let f = answer(&mut vw, &["project.pushed"]);
    assert_eq!((f.str_of("kind"), f.str_of("code")), (Some("error"), Some("push-denied")), "{f:?}");
    assert_eq!(revision_after_one_op(&mut h, sid, 1), r0 + 1.0, "a refused rewrite moved the session");
}

/// A replica is for members: a stranger asking for a private session's data hears the same
/// "unknown-session" as for one that does not exist.
#[test]
fn a_replica_of_a_private_session_is_for_its_members() {
    let srv = start("gate-replica", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let sid = "sess_rep";
    let _h = Ws::join(p, sid, "cli_h");
    let (_, raw) = http(p, "POST", "/admin/api/session/settings", ADM, &format!(r#"{{"sessionId":"{sid}","settings":{{"visibility":"private"}}}}"#));
    assert!(body_of(&raw).contains(r#""ok":true"#), "{raw}");
    let (s, _) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
    let mut stranger = Ws(s);
    for want in [sid, "sess_nowhere"] {
        for frame in [
            format!(r#"{{"v":1,"kind":"replica.pull","sessionId":"{want}"}}"#),
            format!(r#"{{"v":1,"kind":"replica.meta.get","sessionId":"{want}","part":"session","i":0}}"#),
            format!(r#"{{"v":1,"kind":"replica.blob.get","sessionId":"{want}","sha256":"{}","i":0}}"#, "0".repeat(64)),
        ] {
            stranger.send(&frame);
            let f = answer(&mut stranger, &["replica.state", "replica.meta", "replica.blob"]);
            assert!(f.str_of("kind") != Some("replica.meta") && f.str_of("kind") != Some("replica.state") && f.str_of("kind") != Some("replica.blob"), "a stranger got {f:?} for {frame}");
            assert_eq!(f.str_of("code"), Some("unknown-session"), "{frame}: {f:?}");
        }
    }
}

fn archive(n: usize) -> String {
    let ops: Vec<String> = (1..=n)
        .map(|i| format!(r#"{{"revision":{i},"type":"entity.create","entityId":"race_{i}","author":"a1","timestamp":{},"payload":{{"kind":"Object","class":"Land_CamoBox","position":[{i},0,0],"rotation":[0,0,0]}}}}"#, 1_700_000_000_000u64 + i as u64 * 1000))
        .collect();
    format!(
        r#"{{"v":1,"kind":"eem.history","format":1,"exportedAt":"2026-12-14T10:00:00.000Z","generator":"eem-server test","session":{{"id":"src","title":"Race","world":"Altis","map":"Altis","visibility":"public","createdAt":1700000000000,"revision":{n},"compactedBefore":0}},"authors":[{{"key":"a1","name":"A"}}],"branches":[],"snapshots":[],"ops":[{}]}}"#,
        ops.join(",")
    )
}

fn put_frames(text: &str, chunk: usize) -> Vec<String> {
    let sha = crypto::sha256_hex(text.as_bytes());
    let parts: Vec<&str> = text.as_bytes().chunks(chunk).map(|c| std::str::from_utf8(c).unwrap()).collect();
    let n = parts.len();
    parts
        .iter()
        .enumerate()
        .map(|(i, part)| format!(r#"{{"v":1,"kind":"session.import","action":"put","i":{i},"n":{n},"size":{},"sha256":"{sha}","data":{}}}"#, text.len(), json::stringify(&Value::from(*part))))
        .collect()
}

fn sessions(p: u16) -> usize {
    let (_, raw) = http(p, "GET", "/admin/api/overview", ADM, "");
    jbody(&raw).get("sessions").as_arr().map(|a| a.len()).unwrap_or(0)
}

/// put, commit and cancel sent without waiting for each other: a cancel in the middle ends the
/// upload (the rest is refused, a commit finds nothing), and two commits of one upload make one
/// session, not two.
#[test]
fn crossed_put_commit_and_cancel_make_at_most_one_session() {
    let srv = start("gate-race", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let mut w = Ws::join(p, "sess_race_home", "cli_h");
    let before = sessions(p);
    let text = archive(40);
    let frames = put_frames(&text, 1024);
    assert!(frames.len() >= 3);

    // Cancel in the middle, all of it sent at once.
    w.send(&frames[0]);
    w.send(r#"{"v":1,"kind":"session.import","action":"cancel"}"#);
    for f in &frames[1..] {
        w.send(f);
    }
    w.send(r#"{"v":1,"kind":"session.import","action":"commit","mode":"new"}"#);
    let mut imported = Vec::new();
    loop {
        let t = w.wait(|t| t.contains("session.import") || t.contains("session.imported"), "the answers");
        if t.contains(r#""kind":"session.imported""#) {
            imported.push(jparse(&t));
            break;
        }
    }
    assert_eq!(imported[0].str_of("error"), Some("nothing-staged"), "a cancelled upload was committed: {:?}", imported[0]);
    assert_eq!(sessions(p), before);

    // A whole upload, then two commits back to back.
    std::thread::sleep(std::time::Duration::from_millis(3_100)); // one upload every 3 s
    for f in &frames {
        w.send(f);
    }
    w.wait(kind_is("session.import.inspect"), "the inspection");
    w.send(r#"{"v":1,"kind":"session.import","action":"commit","mode":"new"}"#);
    w.send(r#"{"v":1,"kind":"session.import","action":"commit","mode":"new"}"#);
    w.send(r#"{"v":1,"kind":"session.import","action":"cancel"}"#);
    let a = jparse(&w.wait(kind_is("session.imported"), "the first commit"));
    let b = jparse(&w.wait(kind_is("session.imported"), "the second commit"));
    // The commit is read off the state lock. So the second commit's refusal may arrive before the
    // first one's answer, and the cancel sent right behind may catch the first one while it is
    // still being read: then nothing is made. Whatever the order, one upload makes at most one
    // session, and the server made exactly as many as it said it did.
    let made = [&a, &b].iter().filter(|m| m.get("ok").as_bool() == Some(true)).count();
    assert!(made <= 1, "one upload, two sessions: {a:?} {b:?}");
    for m in [&a, &b] {
        if m.get("ok").as_bool() != Some(true) {
            let why = m.str_of("error");
            assert!(why == Some("import-busy") || why == Some("nothing-staged"), "an odd refusal: {m:?}");
        }
    }
    assert_eq!(sessions(p), before + made);

    // Without a cancel behind it, the same upload is committed once: the first commit wins.
    std::thread::sleep(std::time::Duration::from_millis(3_100));
    let before = sessions(p);
    for f in &frames {
        w.send(f);
    }
    w.wait(kind_is("session.import.inspect"), "the second inspection");
    w.send(r#"{"v":1,"kind":"session.import","action":"commit","mode":"new"}"#);
    w.send(r#"{"v":1,"kind":"session.import","action":"commit","mode":"new"}"#);
    let a = jparse(&w.wait(kind_is("session.imported"), "the first answer"));
    let b = jparse(&w.wait(kind_is("session.imported"), "the second answer"));
    let made = [&a, &b].iter().filter(|m| m.get("ok").as_bool() == Some(true)).count();
    assert_eq!(made, 1, "two commits of one upload must make exactly one session: {a:?} {b:?}");
    assert_eq!(sessions(p), before + 1);
    assert!(healthy(p));
}
