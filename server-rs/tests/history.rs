//! Project history (docs/PROJECTS.md): actions that rewrite the state leave a commit behind.

mod common;
use common::*;

#[test]
fn a_revert_leaves_a_revert_commit() {
    let srv = start("hist-revert", &[], &[]);
    let p = srv.port;
    let sid = "hist_r";
    let mut a = Ws::join(p, sid, "cli_h");
    for i in 0..3 {
        a.send(&opj(sid, "cli_h", &format!("op_h{i}"), &format!("ent_h{i}"), "entity.create", r#"{"class":"Land_CamoBox","position":[1,0,1]}"#));
        a.wait(|t| t.contains(&format!("op_h{i}")) && t.contains("op.ack"), "ack");
    }
    a.send(&format!(r#"{{"v":1,"kind":"session.revert","sessionId":"{sid}","to":1}}"#));
    let done = a.wait(|t| t.contains("revert.done"), "revert");
    assert!(done.contains(r#""applied":2"#), "{done}");
    a.send(&format!(r#"{{"v":1,"kind":"commit.list","sessionId":"{sid}","all":true}}"#));
    let cl = a.wait(|t| t.contains("commit.list.state"), "commits");
    let row = obj_at(&cl, r#""message":"revert to revision 1""#);
    assert!(row.contains(r#""kind":"revert""#), "{row}");

    // Reverting to where it already is changes nothing and adds no commit. Revision 5 is the head:
    // three creates, then the two ops the revert applied.
    let n = cl.matches(r#""kind":"revert""#).count();
    a.send(&format!(r#"{{"v":1,"kind":"session.revert","sessionId":"{sid}","to":{}}}"#, 5));
    a.wait(|t| t.contains("revert.done") || t.contains(r#""kind":"error""#), "second revert");
    a.send(&format!(r#"{{"v":1,"kind":"commit.list","sessionId":"{sid}","all":true}}"#));
    let cl2 = a.wait(|t| t.contains("commit.list.state"), "commits again");
    assert_eq!(cl2.matches(r#""kind":"revert""#).count(), n, "{cl2}");
}

fn kind_is(k: &str) -> impl Fn(&str) -> bool + '_ {
    move |t: &str| t.contains(&format!(r#""kind":"{k}""#))
}

/// A multiplayer test start keeps the state before the test as a `test-start` checkpoint (the proposal
/// a `test-autosave` one), both listed in snapshot.list, and restoring it undoes what the test changed.
#[test]
fn a_test_start_leaves_a_checkpoint_that_restores_the_state_before_the_test() {
    let srv = start("hist-test", &[], &[]);
    let p = srv.port;
    let sid = "hist_t";
    let mut a = Ws::join(p, sid, "cli_h");
    let create = |a: &mut Ws, n: u32| {
        a.send(&opj(sid, "cli_h", &format!("op_t{n}"), &format!("ent_t{n}"), "entity.create", r#"{"class":"Land_CamoBox","position":[1,0,1]}"#));
        a.wait(|t| t.contains(&format!("op_t{n}")) && t.contains("op.ack"), "ack");
    };
    create(&mut a, 1);
    a.send(&format!(r#"{{"v":1,"kind":"test.propose","sessionId":"{sid}","mode":"mp-preview"}}"#));
    let prop = jparse(&a.wait(kind_is("test.proposal"), "test.proposal"));
    let autosave = prop.str_of("checkpoint").expect("the proposal names its checkpoint").to_string();
    create(&mut a, 2);
    a.send(&format!(r#"{{"v":1,"kind":"test.start","sessionId":"{sid}","proposalId":"{}"}}"#, prop.str_of("proposalId").unwrap()));
    let started = jparse(&a.wait(kind_is("test.started"), "test.started"));
    let cp = started.str_of("checkpoint").expect("test.started names its checkpoint").to_string();
    assert!(cp.starts_with("cp_") && cp != autosave, "{cp} {autosave}");
    // What the test changed.
    create(&mut a, 3);

    a.send(&format!(r#"{{"v":1,"kind":"checkpoint.list","sessionId":"{sid}"}}"#));
    let cl = jparse(&a.wait(kind_is("checkpoint.list.state"), "checkpoints"));
    let rows = cl.get("checkpoints").as_arr().unwrap().clone();
    let row = |id: &str| rows.iter().find(|r| r.str_of("id") == Some(id)).cloned().unwrap_or_else(|| panic!("{id} in {rows:?}"));
    assert_eq!(row(&cp).str_of("label"), Some("test-start"));
    assert_eq!(row(&cp).str_of("by"), Some("cli_h"));
    assert_eq!(row(&cp).str_of("branch"), Some("main"));
    assert_eq!(row(&autosave).str_of("label"), Some("test-autosave"));

    // snapshot.list carries the same checkpoints and the branch's commits, next to the old rows.
    a.send(&format!(r#"{{"v":1,"kind":"commit.create","sessionId":"{sid}","message":"after the test"}}"#));
    a.wait(kind_is("commit.created"), "commit");
    a.send(&format!(r#"{{"v":1,"kind":"snapshot.list","sessionId":"{sid}"}}"#));
    let sl = jparse(&a.wait(kind_is("snapshot.list"), "snapshot.list"));
    assert!(sl.get("snapshots").as_arr().is_some(), "the 0.6 rows stay");
    let ids: Vec<&str> = sl.get("checkpoints").as_arr().unwrap().iter().filter_map(|c| c.str_of("id")).collect();
    assert!(ids.contains(&cp.as_str()) && ids.contains(&autosave.as_str()), "{ids:?}");
    let commits = sl.get("commits").as_arr().unwrap();
    assert_eq!(commits.first().and_then(|c| c.str_of("message")), Some("after the test"), "newest commit first");
    assert_eq!((sl.str_of("branch"), sl.get("commitsMore").as_bool()), (Some("main"), Some(false)));

    // Restoring the test-start checkpoint brings back the state before the test.
    a.send(&format!(r#"{{"v":1,"kind":"snapshot.restore","sessionId":"{sid}","id":"{cp}"}}"#));
    let r = a.wait(|t| t.contains("snapshot.restored") || t.contains(r#""kind":"error""#), "restore");
    assert!(r.contains("snapshot.restored") && r.contains(r#""applied":1"#), "{r}");
    a.send(&format!(r#"{{"v":1,"kind":"sync.full","sessionId":"{sid}"}}"#));
    let full = a.wait(kind_is("sync.full.state"), "sync.full");
    let ents = jparse(&full);
    let live = |e: &str| ents.get("state").get("entities").get(e).as_obj().map(|o| !o.get("deleted").map(|d| d.truthy()).unwrap_or(false)).unwrap_or(false);
    assert!(live("ent_t1") && live("ent_t2") && !live("ent_t3"), "{full}");
}

/// What a member's branch holds now: live entities, links as `type|from|to`, and the mission
/// values, each sorted, so two states compare as plain lists. Read as the diff from revision 0 to
/// the head (`diff.get`), which is the whole state and, unlike sync.full, is not rate limited.
fn scene(a: &mut Ws, sid: &str) -> (Vec<String>, Vec<String>, String) {
    a.send(&format!(r#"{{"v":1,"kind":"diff.get","sessionId":"{sid}","from":0}}"#));
    let d = jparse(&a.wait(|t| t.contains(r#""kind":"diff.state""#) || t.contains(r#""kind":"error""#), "diff.state"));
    let d = d.get("diff");
    let mut live: Vec<String> = d.get("entities").as_arr().unwrap().iter().filter(|e| e.str_of("change") == Some("created")).map(|e| e.str_of("entityId").unwrap().to_string()).collect();
    live.sort();
    let mut links: Vec<String> = d
        .get("connections")
        .as_arr()
        .unwrap()
        .iter()
        .map(|c| format!("{}|{}|{}", c.str_of("connection").unwrap_or(""), c.str_of("from").unwrap_or(""), c.str_of("to").unwrap_or("")))
        .collect();
    links.sort();
    let mut mission: Vec<String> = d.get("mission").as_arr().unwrap().iter().map(|m| format!("{}={}", m.str_of("key").unwrap(), json::stringify(m.get("after")))).collect();
    mission.sort();
    (live, links, mission.join(","))
}

/// Restore, revert and merge all replay "the ops that turn the head into that state". For links
/// the easy mistake is the opposite: removing a link only the target has, adding one only the
/// head has (Node made exactly that one). Each path is checked against the state it must reach,
/// entities, links and mission values alike.
#[test]
fn restore_revert_and_merge_bring_links_back_exactly() {
    let srv = start("hist-links", &[], &[]);
    let p = srv.port;
    let sid = "hist_l";
    let mut a = Ws::join(p, sid, "cli_h");
    let mut n = 0;
    let mut op = |a: &mut Ws, ent: &str, typ: &str, payload: &str| {
        n += 1;
        a.send(&opj(sid, "cli_h", &format!("op_l{n}"), ent, typ, payload));
        let f = a.wait(|t| t.contains(&format!(r#""op_l{n}""#)) && (t.contains("op.ack") || t.contains("op.rejected")), "ack");
        assert!(f.contains("op.ack"), "{f}");
    };
    let link = |typ: &str, from: &str, to: &str| format!(r#"{{"connection":"{typ}","from":"{from}","to":"{to}"}}"#);
    for e in ["ent_a", "ent_b", "ent_c", "ent_d"] {
        op(&mut a, e, "entity.create", r#"{"class":"Land_CamoBox","position":[1,0,1]}"#);
    }
    op(&mut a, "connection", "connection.add", &link("Sync", "ent_a", "ent_b"));
    op(&mut a, "connection", "connection.add", &link("Group", "ent_b", "ent_c"));
    op(&mut a, "mission", "mission.attribute", r#"{"section":"Scenario","key":"Title","value":"one"}"#);
    a.send(&format!(r#"{{"v":1,"kind":"snapshot.create","sessionId":"{sid}","label":"v1"}}"#));
    let saved = a.wait(|t| t.contains("snapshot.saved") && t.contains("v1"), "snapshot");
    let v1 = saved.split(r#""id":""#).nth(1).and_then(|r| r.split('"').next()).unwrap().to_string();
    let rev_v1 = 7;
    let want_v1 = (
        vec!["ent_a".to_string(), "ent_b".into(), "ent_c".into(), "ent_d".into()],
        vec!["Group|ent_b|ent_c".to_string(), "Sync|ent_a|ent_b".into()],
        r#"Scenario.Title="one""#.to_string(),
    );
    assert_eq!(scene(&mut a, sid), want_v1);

    // Move away from v1: a link removed, two added (one to a new entity), an entity gone, the
    // mission title changed and a key added.
    let away = |a: &mut Ws, op: &mut dyn FnMut(&mut Ws, &str, &str, &str)| {
        op(a, "connection", "connection.remove", &link("Sync", "ent_a", "ent_b"));
        op(a, "connection", "connection.add", &link("Sync", "ent_c", "ent_d"));
        op(a, "ent_e", "entity.create", r#"{"class":"Land_CamoBox","position":[2,0,2]}"#);
        op(a, "connection", "connection.add", &link("Sync", "ent_d", "ent_e"));
        op(a, "ent_a", "entity.delete", "{}");
        op(a, "mission", "mission.attribute", r#"{"section":"Scenario","key":"Title","value":"two"}"#);
        op(a, "mission", "mission.attribute", r#"{"section":"Scenario","key":"Author","value":"me"}"#);
    };
    away(&mut a, &mut op);
    let moved = scene(&mut a, sid);
    assert_eq!(moved.1, ["Group|ent_b|ent_c", "Sync|ent_c|ent_d", "Sync|ent_d|ent_e"]);

    // 1. snapshot.restore of v1. The restore leaves a commit of the restored state: its tree id is
    // the v1 commit's, and a tree holds every field of every entity, link and mission value.
    a.send(&format!(r#"{{"v":1,"kind":"snapshot.restore","sessionId":"{sid}","id":"{v1}","confirm":true}}"#));
    let r = a.wait(|t| t.contains("snapshot.restored") || t.contains(r#""kind":"error""#), "restore");
    assert!(r.contains("snapshot.restored"), "{r}");
    assert_eq!(scene(&mut a, sid), want_v1, "after snapshot.restore");
    a.send(&format!(r#"{{"v":1,"kind":"commit.list","sessionId":"{sid}","all":true}}"#));
    let cl = jparse(&a.wait(kind_is("commit.list.state"), "commits"));
    let tree_where = |kind: &str| -> Option<String> {
        cl.get("commits").as_arr().unwrap().iter().find(|c| c.str_of("kind") == Some(kind)).and_then(|c| c.str_of("tree")).map(String::from)
    };
    let (restored, saved) = (tree_where("restore"), tree_where("manual"));
    assert!(restored.is_some() && restored == saved, "the restore commit has v1's tree, byte for byte: {cl:?}");

    // 2. session.revert to v1's revision, from the same kind of distance.
    away(&mut a, &mut op);
    assert_eq!(scene(&mut a, sid).1, moved.1);
    a.send(&format!(r#"{{"v":1,"kind":"session.revert","sessionId":"{sid}","to":{rev_v1}}}"#));
    let done = a.wait(|t| t.contains("revert.done") || t.contains(r#""kind":"error""#), "revert");
    assert!(done.contains("revert.done"), "{done}");
    assert_eq!(scene(&mut a, sid), want_v1, "after session.revert");

    // 3. A merge: a branch removes one link and adds another; main takes both.
    a.send(&format!(r#"{{"v":1,"kind":"branch.create","sessionId":"{sid}","name":"feat"}}"#));
    a.wait(|t| t.contains(r#""created":true"#), "feat created");
    a.send(&format!(r#"{{"v":1,"kind":"branch.switch","sessionId":"{sid}","name":"feat"}}"#));
    a.wait(|t| t.contains(r#""switched":true"#), "on feat");
    op(&mut a, "connection", "connection.remove", &link("Group", "ent_b", "ent_c"));
    op(&mut a, "connection", "connection.add", &link("Sync", "ent_a", "ent_c"));
    let feat = scene(&mut a, sid);
    assert_eq!(feat.1, ["Sync|ent_a|ent_b", "Sync|ent_a|ent_c"]);
    a.send(&format!(r#"{{"v":1,"kind":"branch.switch","sessionId":"{sid}","name":"main"}}"#));
    a.wait(|t| t.contains(r#""switched":true"#), "on main");
    // main moves too (a mission value), so the merge is a real one and not a fast-forward.
    op(&mut a, "mission", "mission.attribute", r#"{"section":"Scenario","key":"Title","value":"main"}"#);
    a.send(&format!(r#"{{"v":1,"kind":"branch.merge","sessionId":"{sid}","from":"feat","into":"main"}}"#));
    let m = a.wait(|t| t.contains("branch.merged") || t.contains("branch.mergeFailed") || t.contains(r#""kind":"error""#), "merge");
    assert!(m.contains(r#""kind":"branch.merged""#), "{m}");
    let after = scene(&mut a, sid);
    assert_eq!((after.0, after.1), (feat.0, feat.1), "main has the branch's links after the merge");
    assert_eq!(after.2, r#"Scenario.Title="main""#);
}
