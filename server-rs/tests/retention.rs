//! `retentionDays` on 0.7 data: idle projects go to the trash (kept 7 days), busy ones stay.

mod common;
use common::*;
use std::time::{Duration, SystemTime};

/// Ages every file retention looks at in a project folder by `days`.
fn age_project(dir: &std::path::Path, days: u64) {
    let then = SystemTime::now() - Duration::from_secs(days * 86_400);
    let mut files: Vec<std::path::PathBuf> = std::fs::read_dir(dir).unwrap().flatten().map(|e| e.path()).filter(|p| p.is_file()).collect();
    files.push(dir.join("mfiles").join("index.json"));
    for f in files.into_iter().filter(|f| f.is_file()) {
        std::fs::OpenOptions::new().write(true).open(&f).unwrap().set_modified(then).unwrap();
    }
}

fn trashed(data: &std::path::Path, project: &str) -> bool {
    std::fs::read_dir(data.join("trash")).map(|rd| rd.flatten().any(|e| e.file_name().to_string_lossy().starts_with(&format!("{project}-")))).unwrap_or(false)
}

/// Retention works on 0.7 data, where every session is a project folder: a rule that saw only
/// 0.6 flat files would delete nothing at all.
#[test]
fn idle_projects_go_to_the_trash_and_busy_ones_stay() {
    let srv = start("ret-make", &[], &[]);
    for sid in ["ret_old", "ret_new"] {
        let mut a = Ws::join(srv.port, sid, "cli_h");
        a.send(&opj(sid, "cli_h", "op_r1", "ent_r1", "entity.create", r#"{"class":"Land_CamoBox","position":[1,0,1]}"#));
        a.wait(|t| t.contains("op_r1") && t.contains("op.ack"), "ack");
    }
    let data = stop_keep(srv);
    let (old, new) = (project_dir(&data, "ret_old"), project_dir(&data, "ret_new"));
    let name = |d: &std::path::Path| d.file_name().unwrap().to_string_lossy().into_owned();
    age_project(&old, 10);
    age_project(&new, 2);

    // 30 days: both are younger, nothing moves.
    let srv = start_in(data, "ret-30", &["--retention-days", "30"], &[]);
    assert!(healthy(srv.port));
    let data = stop_keep(srv);
    assert!(old.exists() && new.exists(), "nothing idle for 30 days");

    // 5 days: the 10-day-old project goes to the trash, the 2-day-old one stays and still opens.
    let srv = start_in(data, "ret-5", &["--retention-days", "5"], &[]);
    let t0 = std::time::Instant::now();
    while old.exists() && t0.elapsed() < Duration::from_secs(10) {
        std::thread::sleep(Duration::from_millis(50));
    }
    assert!(!old.exists() && trashed(&srv.dirs[0], &name(&old)), "the idle project is in the trash");
    assert!(new.exists() && !trashed(&srv.dirs[0], &name(&new)));
    // The console names what moved and how to turn it off: the kits default to 90 days, so the
    // first start after an upgrade must not put projects away without saying which.
    let said = srv.out.lock().unwrap().join("\n");
    assert!(said.contains(&name(&old)) && !said.contains(&name(&new)), "{said}");
    assert!(said.contains("retentionDays 0"), "{said}");
    let mut a = Ws::join(srv.port, "ret_new", "cli_late");
    a.send(r#"{"v":1,"kind":"snapshot.list","sessionId":"ret_new"}"#);
    let l = a.wait(|t| t.contains(r#""kind":"snapshot.list""#), "snapshot.list");
    assert!(l.contains(r#""head":1"#), "the kept project still has its op: {l}");
}
