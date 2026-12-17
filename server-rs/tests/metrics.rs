//! Server metrics: the per-window `[EEM] perf server ...` lines (read back with the game's own
//! reader, tools/report_read.cjs), refusals by code, the admin endpoint and the capture mode.

mod common;
use common::*;
use std::time::{Duration, Instant};

const TOK: &str = "tok-metrics-admin-0123456789";
const ADM: &[(&str, &str)] = &[("x-eem-admin", TOK)];

fn metrics(p: u16) -> json::Value {
    let (c, raw) = http(p, "GET", "/admin/api/metrics", ADM, "");
    assert_eq!(c, 200, "{raw}");
    jbody(&raw)
}

/// The `[EEM] perf server` lines of the log file, once `pred` holds for them (10 s at most).
fn perf_lines(log: &std::path::Path, pred: impl Fn(&[String]) -> bool) -> Vec<String> {
    let t0 = Instant::now();
    loop {
        let lines: Vec<String> = std::fs::read_to_string(log).unwrap_or_default().lines().filter(|l| l.starts_with("[EEM] perf server")).map(String::from).collect();
        if pred(&lines) {
            return lines;
        }
        assert!(t0.elapsed() < Duration::from_secs(10), "perf lines never came: {lines:?}");
        std::thread::sleep(Duration::from_millis(50));
    }
}

/// Each line through `parseLine` of tools/report_read.cjs: [{level, comp, msg, kv}].
fn parse_with_reader(lines: &[String]) -> Vec<json::Value> {
    let reader = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("tools").join("report_read.cjs");
    let input = tmp_dir("metrics-lines").join("lines.json");
    std::fs::write(&input, format!("[{}]", lines.iter().map(|l| json::quote(l)).collect::<Vec<_>>().join(","))).unwrap();
    let script = "const r=require(process.argv[1]);const ls=JSON.parse(require('fs').readFileSync(process.argv[2],'utf8'));process.stdout.write(JSON.stringify(ls.map(l=>r.parseLine(l))))";
    let out = std::process::Command::new("node").args(["-e", script]).arg(&reader).arg(&input).output().expect("node, to run tools/report_read.cjs");
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
    jparse(&String::from_utf8_lossy(&out.stdout)).as_arr().unwrap().clone()
}

const WINDOW_KEYS: [&str; 16] = ["dur", "sessions", "clients", "opsIn", "opsOut", "framesIn", "framesOut", "bytesIn", "bytesOut", "maxOpMs", "avgOpMs", "snapshotMs", "mergeMs", "hashMs", "queueMax", "refusals"];

// metricsWindowMs goes through EEM_SERVER_OPTS, which the server reads only on the test control
// channel (EEM_SHUTDOWN_ON_STDIN, set by the harness). Outside a test the window stays 60 s.
#[test]
fn the_window_line_reads_like_the_game_and_names_nobody() {
    let srv = start("metrics-win", &[], &[("EEM_ADMIN_TOKEN", TOK), ("EEM_SERVER_OPTS", r#"{"metricsWindowMs":700}"#)]);
    let p = srv.port;
    let log = srv.dirs[0].join("eem-server.log");
    let sid = "met_s";
    let (s, _) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
    let mut a = Ws(s);
    a.send(&format!(r#"{{"v":1,"kind":"session.join","sessionId":"{sid}","clientId":"cli_m1","name":"Hanna Secretname","allowInit":true}}"#));
    a.wait(|t| t.contains(r#""kind":"session.state""#), "state");
    let mut b = Ws::join(p, sid, "cli_m2");
    for i in 0..3 {
        a.send(&opj(sid, "cli_m1", &format!("op_m{i}"), &format!("ent_m{i}"), "entity.create", r#"{"class":"Land_CamoBox","position":[1,0,1]}"#));
        a.wait(|t| t.contains(&format!("op_m{i}")) && t.contains("op.ack"), "ack");
        b.wait(|t| t.contains(&format!("op_m{i}")), "broadcast");
    }
    // Two refusals with an error frame each.
    a.send(&format!(r#"{{"v":1,"kind":"branch.switch","sessionId":"{sid}","name":"nope"}}"#));
    a.wait(|t| t.contains(r#""kind":"error""#), "refusal 1");
    a.send(&format!(r#"{{"v":1,"kind":"branch.switch","sessionId":"{sid}","name":"nope2"}}"#));
    a.wait(|t| t.contains(r#""kind":"error""#), "refusal 2");
    let code = jbody(&http(p, "GET", "/admin/api/overview", ADM, "").1).get("sessions").as_arr().unwrap()[0].str_of("code").unwrap().to_string();

    let has_window = |ls: &[String]| ls.iter().any(|l| l.contains(" window ") && l.contains(" opsIn=3 "));
    let lines = perf_lines(&log, |ls| has_window(ls) && ls.iter().any(|l| l.contains(" refusals ")));
    for l in &lines {
        assert!(!l.contains("Hanna") && !l.contains("Secretname") && !l.contains("127.0.0.1") && !l.contains(&code), "no name, address or join code: {l}");
    }
    let parsed = parse_with_reader(&lines);
    let w = parsed.iter().zip(&lines).find(|(_, l)| has_window(std::slice::from_ref(l))).map(|(p, _)| p).unwrap();
    assert_eq!((w.str_of("level"), w.str_of("comp"), w.str_of("msg")), (Some("perf"), Some("server"), Some("window")), "{w:?}");
    let kv = w.get("kv");
    for k in WINDOW_KEYS {
        let v = kv.str_of(k).unwrap_or_else(|| panic!("{k} in {kv:?}"));
        assert!(v.parse::<f64>().is_ok(), "{k}={v} is a number");
    }
    assert_eq!((kv.str_of("opsIn"), kv.str_of("opsOut"), kv.str_of("sessions"), kv.str_of("clients")), (Some("3"), Some("6"), Some("1"), Some("2")), "op frames delivered, both members: {kv:?}");
    assert!(kv.str_of("framesIn").unwrap().parse::<f64>().unwrap() >= 5.0 && kv.str_of("bytesOut").unwrap().parse::<f64>().unwrap() > 0.0, "{kv:?}");
    let r = parsed.iter().find(|p| p.str_of("msg") == Some("refusals")).unwrap();
    assert_eq!(r.get("kv").str_of("unknown_branch"), Some("2"), "refusals by code: {r:?}");
    let s = parsed.iter().find(|p| p.str_of("msg") == Some("session") && p.get("kv").str_of("opsPerSec") != Some("0")).unwrap();
    assert_eq!((s.get("kv").str_of("sid"), s.get("kv").str_of("slowOp")), (Some(sid), Some("entity.create")), "{s:?}");

    // The endpoint: the same figures, admin token only.
    let m = metrics(p);
    assert_eq!(m.get("refusalsTotal").get("unknown-branch").as_f64(), Some(2.0), "{m:?}");
    assert!(m.get("clientsDetail").as_arr().unwrap().iter().any(|c| c.str_of("clientId") == Some("cli_m2") && c.str_of("sessionId") == Some(sid)));
    assert!(m.get("last").get("dur").as_f64().is_some(), "a whole window: {m:?}");
    assert_eq!(http(p, "GET", "/admin/api/metrics", &[], "").0, 403, "no token");
    assert_eq!(http(p, "GET", "/admin/api/metrics", &[("x-eem-code", &code)], "").0, 403, "a join code does not open it");
}

#[test]
fn a_capture_writes_one_row_a_second() {
    let srv = start("metrics-cap", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let log = srv.dirs[0].join("eem-server.log");
    let mut a = Ws::join(p, "met_c", "cli_c");
    let (c, raw) = http(p, "POST", "/admin/api/metrics/capture", ADM, r#"{"seconds":2}"#);
    assert_eq!(c, 200);
    assert_eq!(jbody(&raw).get("seconds").as_f64(), Some(5.0), "clamped to 5 to 60 s");
    a.send(&opj("met_c", "cli_c", "op_c0", "ent_c0", "entity.create", r#"{"class":"Land_CamoBox","position":[1,0,1]}"#));
    a.wait(|t| t.contains("op_c0") && t.contains("op.ack"), "ack");
    let lines = perf_lines(&log, |ls| ls.iter().filter(|l| l.contains(" capture t=")).count() >= 2);
    let parsed = parse_with_reader(&lines);
    let rows: Vec<&json::Value> = parsed.iter().filter(|p| p.str_of("msg") == Some("capture") && p.get("kv").str_of("t").is_some()).collect();
    assert_eq!((rows[0].get("kv").str_of("t"), rows[1].get("kv").str_of("t")), (Some("1"), Some("2")));
    let ops: f64 = rows.iter().map(|r| r.get("kv").str_of("opsIn").unwrap().parse::<f64>().unwrap()).sum();
    assert_eq!(ops, 1.0, "the op counted once, in the second it came");
    let m = metrics(p);
    assert_eq!(m.get("capture").get("running").as_bool(), Some(true));
    assert!(m.get("capture").get("rows").as_arr().unwrap().len() >= 2);
    let (_, raw) = http(p, "POST", "/admin/api/metrics/capture", ADM, r#"{"stop":true}"#);
    assert_eq!(jbody(&raw).get("stopped").as_bool(), Some(true));
    assert_eq!(metrics(p).get("capture").get("running").as_bool(), Some(false));
}
