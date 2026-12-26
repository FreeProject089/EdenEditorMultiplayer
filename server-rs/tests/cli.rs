//! The `eem` command line, the real binary against a real server: words, `--json`, exit codes,
//! confirmations, and what each word changed on the server.

mod common;
use common::*;
use std::process::{Command, Stdio};

const TOK: &str = "tok-cli-admin-0123456789";

/// (exit code, stdout, stderr) of `eem <args>` against port `p`, with `token` (or none).
fn eem_tok(p: u16, token: Option<&str>, args: &[&str]) -> (i32, String, String) {
    let home = tmp_dir("cli-home");
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_eem"));
    for (k, _) in std::env::vars() {
        if k.starts_with("EEM_") {
            cmd.env_remove(k);
        }
    }
    cmd.env("EEM_HOME", &home).env("EEM_SERVER", format!("http://127.0.0.1:{p}"));
    if let Some(t) = token {
        cmd.env("EEM_ADMIN_TOKEN", t);
    }
    let out = cmd.args(args).stdin(Stdio::null()).output().expect("run eem");
    let _ = std::fs::remove_dir_all(&home);
    (out.status.code().unwrap_or(-1), String::from_utf8_lossy(&out.stdout).into_owned(), String::from_utf8_lossy(&out.stderr).into_owned())
}

fn eem(p: u16, args: &[&str]) -> (i32, String, String) {
    eem_tok(p, Some(TOK), args)
}

/// `--json` answer: (exit, parsed object).
fn eemj(p: u16, args: &[&str]) -> (i32, json::Value) {
    let mut a = args.to_vec();
    a.push("--json");
    let (c, out, err) = eem(p, &a);
    assert!(!out.trim().is_empty(), "no JSON for {args:?}: {err}");
    (c, jparse(out.trim()))
}

fn revision(p: u16, sid: &str) -> f64 {
    let (_, raw) = http(p, "GET", "/admin/api/overview", &[("x-eem-admin", TOK)], "");
    let v = jbody(&raw);
    v.get("sessions").as_arr().unwrap().iter().find(|s| s.str_of("sessionId") == Some(sid)).unwrap().get("revision").as_f64().unwrap()
}

#[test]
fn exit_codes_and_help() {
    let srv = start("cli-codes", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    assert_eq!(eem(p, &["health"]).0, 0);
    let dead = eem_tok(1, Some(TOK), &["health"]);
    assert_eq!(dead.0, 3, "nothing listening: {dead:?}");
    assert_eq!(eem(p, &["frobnicate"]).0, 2, "an unknown word");
    assert_eq!(eem(p, &["branch", "sideways"]).0, 2, "an unknown branch word");
    assert_eq!(eem(p, &["sessions", "--bogus"]).0, 2, "an unknown option");
    assert_eq!(eem(p, &["--server", "https://example.org", "sessions"]).0, 2, "https is refused, not tried");
    let (c, out, _) = eem(p, &["branch", "--help"]);
    assert_eq!(c, 0);
    assert!(out.starts_with("usage: eem branch list"), "{out}");
    let (c, out, _) = eem(p, &["help"]);
    assert!(c == 0 && out.contains("eem restore") && out.contains("Exit codes"), "{out}");
    // A wrong token: refused, exit 1, on stderr only.
    let _a = Ws::join(p, "cli_tok", "cli_host");
    let (c, out, err) = eem_tok(p, Some("wrong-token-0123456789"), &["members", "--session", "cli_tok"]);
    assert_eq!((c, out.as_str()), (1, ""), "{err}");
    assert!(err.contains("admin token"), "{err}");
}

#[test]
fn the_words_change_the_server() {
    let srv = start("cli-flow", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let sid = "cli_s";
    let mut a = Ws::join(p, sid, "cli_host");
    a.send(&opj(sid, "cli_host", "op_1", "ent_1", "entity.create", r#"{"class":"Land_CamoBox","position":[1,0,1]}"#));
    a.wait(|t| t.contains("op_1") && t.contains("op.ack"), "op 1");

    // sessions, members: the only session is picked without --session.
    let (c, v) = eemj(p, &["sessions"]);
    assert_eq!(c, 0);
    let row = v.get("data").get("sessions").as_arr().unwrap().iter().find(|s| s.str_of("sessionId") == Some(sid)).cloned().unwrap();
    assert_eq!(row.str_of("code").map(|c| c.len() >= 4), Some(true), "the admin sees the join code: {row:?}");
    let (c, out, _) = eem(p, &["members"]);
    assert!(c == 0 && out.contains("cli_host") && out.contains("host"), "{out}");

    // A copy, an op on it, a trial merge that applies nothing, then the merge.
    assert_eq!(eem(p, &["branch", "new", "feat"]).0, 0);
    let (_, out, _) = eem(p, &["branch", "list"]);
    assert!(out.lines().any(|l| l.starts_with("feat ")), "{out}");
    a.send(&format!(r#"{{"v":1,"kind":"branch.switch","sessionId":"{sid}","name":"feat"}}"#));
    a.wait(|t| t.contains(r#""switched":true"#), "on feat");
    a.send(&opj(sid, "cli_host", "op_2", "ent_2", "entity.create", r#"{"class":"Land_CamoBox","position":[2,0,2]}"#));
    a.wait(|t| t.contains("op_2") && t.contains("op.ack"), "op 2");
    // ent_1 moved on both sides: a conflict the merge settles with --all.
    a.send(&opj(sid, "cli_host", "op_f9", "ent_1", "entity.transform", r#"{"position":[9,0,9]}"#));
    a.wait(|t| t.contains("op_f9") && t.contains("op.ack"), "move on feat");
    a.send(&format!(r#"{{"v":1,"kind":"branch.switch","sessionId":"{sid}","name":"main"}}"#));
    a.wait(|t| t.contains(r#""switched":true"#), "on main");
    a.send(&opj(sid, "cli_host", "op_m7", "ent_1", "entity.transform", r#"{"position":[7,0,7]}"#));
    a.wait(|t| t.contains("op_m7") && t.contains("op.ack"), "move on main");
    let before = revision(p, sid);
    let (c, out, err) = eem(p, &["branch", "merge", "feat", "--dry-run"]);
    assert_eq!(c, 0, "{err}");
    assert!(out.starts_with("Trial merge, nothing applied: feat into main: 1 created"), "{out}");
    assert_eq!(revision(p, sid), before, "the trial applied nothing");
    let (c, v) = eemj(p, &["branch", "merge", "feat"]);
    assert_eq!((c, v.str_of("code")), (1, Some("merge-conflict")), "no side picked: {v:?}");
    let (c, v) = eemj(p, &["branch", "merge", "feat", "main", "--all", "target"]);
    assert_eq!((c, v.get("ok").as_bool()), (0, Some(true)), "{v:?}");
    assert!(revision(p, sid) > before, "the merge applied its op");
    let (_, raw) = http(p, "GET", &format!("/v1/local/sessions/{sid}/entities"), &[("x-eem-admin", TOK)], "");
    let ents = jbody(&raw);
    let e1 = ents.get("entities").as_arr().unwrap().iter().find(|e| e.str_of("id") == Some("ent_1")).cloned().unwrap();
    assert_eq!(e1.get("position").as_arr().unwrap()[0].as_f64(), Some(7.0), "--all target keeps main's side");
    assert_eq!(ents.get("total").as_f64(), Some(2.0), "and feat's new box came in");
    assert_eq!(eem(p, &["branch", "merge", "feat", "--all", "sideways"]).0, 2);

    // Delete asks: no --yes and no terminal is a refusal that changes nothing.
    let (c, v) = eemj(p, &["branch", "delete", "feat"]);
    assert_eq!((c, v.str_of("code")), (1, Some("confirm")));
    assert!(eem(p, &["branch", "list"]).1.contains("feat"), "still there");
    let (c, v) = eemj(p, &["branch", "delete", "nope", "--yes"]);
    assert_eq!((c, v.get("ok").as_bool()), (1, Some(false)), "{v:?}");

    // save, versions, then a restore that shrinks the mission: named, and done only with --yes.
    let (c, out, err) = eem(p, &["save", "before", "the", "assault"]);
    assert_eq!(c, 0, "{err}{out}");
    let (_, v) = eemj(p, &["versions"]);
    let vers = v.get("data").get("versions").as_arr().unwrap().clone();
    let id = vers.iter().find(|s| s.str_of("label") == Some("before the assault")).and_then(|s| s.str_of("id")).expect("the version").to_string();
    for i in 3..6 {
        a.send(&opj(sid, "cli_host", &format!("op_{i}"), &format!("ent_{i}"), "entity.create", r#"{"class":"Land_CamoBox","position":[3,0,3]}"#));
        a.wait(|t| t.contains(&format!("op_{i}")) && t.contains("op.ack"), "op");
    }
    let r0 = revision(p, sid);
    assert_eq!(eemj(p, &["restore", &id]).1.str_of("code"), Some("confirm"));
    assert_eq!(revision(p, sid), r0, "a refused restore changes nothing");
    let (c, out, err) = eem(p, &["restore", &id, "--yes"]);
    assert_eq!(c, 0, "{err}");
    assert!(out.contains("This restore goes from 5 to 2 entities."), "the shrink is named: {out}");
    assert!(revision(p, sid) > r0);

    // The commit log.
    let (c, v) = eemj(p, &["log", "--all"]);
    assert_eq!(c, 0, "{v:?}");
    assert!(!v.get("data").get("commits").as_arr().unwrap().is_empty(), "{v:?}");

    // export: to a file, never over one without --yes, or to stdout.
    let dir = tmp_dir("cli-export");
    let f = dir.join("h.json");
    let fs = f.to_string_lossy().to_string();
    let (c, _, err) = eem(p, &["export", sid, &fs]);
    assert_eq!(c, 0, "{err}");
    let arch = jparse(&std::fs::read_to_string(&f).unwrap());
    assert!(arch.get("ops").as_arr().map(|o| !o.is_empty()).unwrap_or(false) || std::fs::read_to_string(&f).unwrap().contains("op_1"), "the archive holds the ops");
    assert_eq!(eemj(p, &["export", sid, &fs]).1.str_of("code"), Some("exists"));
    let (c, out, _) = eem(p, &["export", sid, "-"]);
    assert!(c == 0 && out.contains("op_1"), "to stdout");
    let _ = std::fs::remove_dir_all(dir);

    // host: a new empty session with its join code; the creator token is not printed.
    let (c, v) = eemj(p, &["host", "Night", "op", "--private", "--id", "cli_new"]);
    assert_eq!(c, 0, "{v:?}");
    assert_eq!(v.get("data").str_of("sessionId"), Some("cli_new"));
    assert!(v.get("data").get("creatorToken").as_str().is_none());
    let (_, raw) = http(p, "GET", "/v1/local/sessions", &[("x-eem-admin", TOK)], "");
    let row = jbody(&raw).get("sessions").as_arr().unwrap().iter().find(|s| s.str_of("sessionId") == Some("cli_new")).cloned().unwrap();
    assert_eq!((row.str_of("title"), row.str_of("visibility")), (Some("Night op"), Some("private")));
    // Two sessions now: a word that needs one says which.
    assert_eq!(eem(p, &["versions"]).0, 2);
    // The server binary answers the same words.
    let out = Command::new(env!("CARGO_BIN_EXE_eem-server")).args(["health", "--server", &format!("http://127.0.0.1:{p}")]).output().unwrap();
    assert_eq!(out.status.code(), Some(0), "{}", String::from_utf8_lossy(&out.stderr));
}

/// `eem --version` and `--help` answer and exit 0 (`--version` was refused as an unknown option,
/// exit 2), and `eem status` prints the uptime (it printed "up - s": the admin answer had none).
#[test]
fn version_help_and_status_uptime() {
    let srv = start("cli-ver", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    for a in ["--version", "-V"] {
        let (c, out, err) = eem(p, &[a]);
        assert_eq!(c, 0, "{a}: {err}");
        assert!(out.starts_with("eem (command line) "), "{out}");
    }
    let (c, out, _) = eem(p, &["--help"]);
    assert_eq!(c, 0);
    assert!(out.contains("status"), "{out}");
    let (c, out, err) = eem(p, &["status"]);
    assert_eq!(c, 0, "{err}");
    let first = out.lines().next().unwrap_or("");
    assert!(first.contains(" up ") && !first.contains("up - s") && !first.contains("()"), "{first}");
}

/// A version's label is whatever an editor typed: printed raw, it drove the terminal of the
/// person who runs the server (window title, screen cleared, lines hidden).
#[test]
fn players_text_cannot_drive_the_terminal() {
    let srv = start("cli-esc", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let mut a = Ws::join(p, "cli_esc", "cli_a");
    a.send("{\"v\":1,\"kind\":\"snapshot.create\",\"sessionId\":\"cli_esc\",\"label\":\"night\\u001b]0;owned\\u0007\\u001b[2J\\u009b31m\"}");
    a.wait(|t| t.contains("snapshot.saved"), "the version");
    let (c, out, err) = eem(p, &["versions", "--session", "cli_esc"]);
    assert_eq!(c, 0, "{err}");
    assert!(out.contains("night"), "{out:?}");
    assert!(!out.chars().any(|c| c.is_control() && !matches!(c, '\n' | '\r')), "{out:?}");
}
