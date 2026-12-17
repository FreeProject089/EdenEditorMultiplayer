//! Who may supersede a server that itself took a project over (docs/PROJECTS.md section 10).
//! The successor list travels in project.json, so it starts with its predecessor's: knowing no
//! successor until its first roster, it would take the claim of any admin or editor it knew.

mod common;
use common::*;

const LAN: &str = r#"["192.168.77.2"]"#;

struct Member {
    w: Ws,
    tok: String,
}

fn join(p: u16, sid: &str, cid: &str, extra: &str) -> (Ws, json::Value) {
    let (s, st) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
    assert_eq!(st, 101);
    let mut w = Ws(s);
    w.send(&format!(r#"{{"v":1,"kind":"session.join","sessionId":"{sid}","clientId":"{cid}","name":"{cid}","caps":["projects"]{extra}}}"#));
    let f = jparse(&w.wait(|t| t.contains(r#""kind":"session.state""#) || t.contains(r#""kind":"error""#), "the join answer"));
    (w, f)
}

fn member(p: u16, sid: &str, cid: &str) -> Member {
    let (w, f) = join(p, sid, cid, "");
    assert_eq!(f.str_of("kind"), Some("session.state"), "{f:?}");
    Member { w, tok: f.get("you").str_of("resumeToken").unwrap().to_string() }
}

/// A claim from a member, with its resume token: the server's answer.
fn claim(p: u16, sid: &str, who: &Member, cid: &str, pid: &str, epoch: i64, claimant: &str, rank: i64) -> json::Value {
    let (_w, f) = join(p, sid, cid, &format!(r#","resumeToken":"{}","projectId":"{pid}","epoch":{epoch},"claimant":"{claimant}","claimRank":{rank}"#, who.tok));
    f
}

fn ready(m: &mut Member, sid: &str) {
    m.w.send(&format!(r#"{{"v":1,"kind":"project.ready","sessionId":"{sid}","canHost":true,"addrs":{LAN},"port":47100}}"#));
}

/// Waits for a roster naming exactly these successors, in this order.
fn roster(w: &mut Ws, ids: &[&str]) {
    let want: Vec<String> = ids.iter().map(|s| s.to_string()).collect();
    w.wait(
        |t| {
            let v = jparse(t);
            v.str_of("kind") == Some("project.roster") && v.get("successors").as_arr().map(|a| a.iter().filter_map(|r| r.str_of("clientId").map(String::from)).collect::<Vec<_>>() == want).unwrap_or(false)
        },
        &format!("a roster of {ids:?}"),
    );
}

fn copy_tree(from: &std::path::Path, to: &std::path::Path) {
    std::fs::create_dir_all(to).unwrap();
    for e in std::fs::read_dir(from).unwrap().flatten() {
        let t = to.join(e.file_name());
        if e.path().is_dir() {
            copy_tree(&e.path(), &t);
        } else {
            std::fs::copy(e.path(), t).unwrap();
        }
    }
}

/// A member's copy of the project as it is now, in a data folder of its own.
fn replica(data: &std::path::Path, sid: &str, tag: &str) -> std::path::PathBuf {
    let src = project_dir(data, sid);
    let root = tmp_dir(tag);
    copy_tree(&src, &root.join("projects").join(src.file_name().unwrap()));
    root
}

fn adopt_env(pid: &str, epoch: i64, claimant: &str, rank: i64, genesis: &str) -> Vec<(String, String)> {
    vec![
        ("EEM_PROJECT_ID".into(), pid.into()),
        ("EEM_ADOPT_EPOCH".into(), epoch.to_string()),
        ("EEM_ADOPT_CLAIMANT".into(), claimant.into()),
        ("EEM_ADOPT_RANK".into(), rank.to_string()),
        ("EEM_ADOPT_AGREED".into(), format!("0:{genesis}")),
        ("EEM_ADMIN_TOKEN".into(), TOK.into()),
    ]
}

fn start_adopted(root: std::path::PathBuf, tag: &str, env: &[(String, String)]) -> Server {
    let e: Vec<(&str, &str)> = env.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect();
    start_in(root, tag, &[], &e)
}

fn superseded(f: &json::Value) -> bool {
    f.str_of("code") == Some("project-superseded")
}

#[test]
fn a_takeover_server_knows_its_predecessors_successors() {
    let sid = "sess_takeover";
    let srv = start("to-s1", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let mut host = member(p, sid, "cli_h");
    // Join order gives the ranks once both are ready: Cleo 0, Ann 1. Bob is never ready.
    let mut cleo = member(p, sid, "cli_c");
    let mut ann = member(p, sid, "cli_a");
    let bob = member(p, sid, "cli_b");
    let pid = project_dir(&srv.dirs[0], sid).file_name().unwrap().to_string_lossy().into_owned();
    ready(&mut ann, sid);
    roster(&mut host.w, &["cli_a"]);
    // Ann's copy is taken now: its list knows Ann only.
    let stale = replica(&srv.dirs[0], sid, "to-stale");
    ready(&mut cleo, sid);
    roster(&mut host.w, &["cli_c", "cli_a"]);
    let fresh = replica(&srv.dirs[0], sid, "to-fresh");
    let genesis = jparse(&std::fs::read_to_string(project_dir(&srv.dirs[0], sid).join("project.json")).unwrap()).str_of("genesis").unwrap().to_string();
    drop((host, cleo, ann));
    drop(srv);

    // Ann takes over on her stale copy, at the rank her last roster gave her.
    let s2 = start_adopted(stale, "to-s2", &adopt_env(&pid, 2, "cli_a", 1, &genesis));
    // The hole: Bob, an editor no roster ever listed, names himself one epoch on. Refused, before
    // this server has sent a roster of its own.
    let f = claim(s2.port, sid, &bob, "cli_b", &pid, 3, "cli_b", 0);
    assert!(!superseded(&f), "an editor never listed cannot supersede: {f:?}");
    assert_eq!(f.get("project").get("epoch").as_f64(), Some(2.0), "{f:?}");

    // Cleo was rank 0 in the last roster, but Ann's copy predates it: her claim is refused here.
    let f = claim(s2.port, sid, &bob, "cli_b", &pid, 2, "cli_c", 0);
    assert!(!superseded(&f), "the stale list does not know Cleo: {f:?}");

    // Cleo's server, on a fresh copy, has the better claim; the two would stay split. The way out
    // is the host's: the reclaim route lifts Ann's server one epoch past the split...
    let sc = start_adopted(fresh, "to-sc", &adopt_env(&pid, 2, "cli_c", 0, &genesis));
    let (_, raw) = http(s2.port, "POST", "/admin/api/project/reclaim", ADM, &format!(r#"{{"sessionId":"{sid}"}}"#));
    assert!(body_of(&raw).contains(r#""ok":true"#) && body_of(&raw).contains(r#""epoch":3"#) && body_of(&raw).contains(r#""claimant":"cli_a""#), "{raw}");
    // ...and Cleo's server, whose list names Ann, follows that claim.
    let f = claim(sc.port, sid, &bob, "cli_b", &pid, 3, "cli_a", 0);
    assert!(superseded(&f), "the reclaimed claim supersedes the rival: {f:?}");
    // Bob, still unlisted, gets nowhere on Ann's server either.
    let f = claim(s2.port, sid, &bob, "cli_b", &pid, 4, "cli_b", 0);
    assert!(!superseded(&f), "{f:?}");
}

/// project.json from before the field: it loads, and the server then knows no successor until
/// its first roster (it obeys no claim meanwhile), instead of taking any editor's.
#[test]
fn a_project_json_without_successors_still_loads() {
    let sid = "sess_to_old";
    let srv = start("to-old", &[], &[]);
    let host = member(srv.port, sid, "cli_h");
    let ed = member(srv.port, sid, "cli_e");
    drop(host);
    let data = stop_keep(srv);
    let pj = project_dir(&data, sid).join("project.json");
    let mut meta = jparse(&std::fs::read_to_string(&pj).unwrap());
    if let json::Value::Obj(o) = &mut meta {
        o.remove("successors");
        o.set("epoch", 2.0.into());
        o.set("claimant", "cli_h".into());
    }
    std::fs::write(&pj, json::stringify(&meta)).unwrap();
    let srv = start_in(data, "to-old2", &[], &[]);
    let pid = project_dir(&srv.dirs[0], sid).file_name().unwrap().to_string_lossy().into_owned();
    let f = claim(srv.port, sid, &ed, "cli_e", &pid, 3, "cli_e", 0);
    assert_eq!(f.str_of("kind"), Some("session.state"), "the old file opens: {f:?}");
    assert_eq!(f.get("project").get("epoch").as_f64(), Some(2.0), "and the claim is not obeyed: {f:?}");
}
