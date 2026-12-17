//! The versions a built server reports come from version.json, the one file every EEM version is
//! written in (tools/gen_version.cjs stamps src/version.rs and Cargo.toml from it).

mod common;
use common::*;

fn version_json() -> json::Value {
    let raw = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../version.json")).expect("version.json at the repository root");
    json::parse(&raw).unwrap()
}

#[test]
fn the_server_reports_the_versions_of_version_json() {
    let v = version_json();
    let srv = start("version", &[], &[]);
    let (st, raw) = http(srv.port, "GET", "/v1/version", &[], "");
    assert_eq!(st, 200, "{raw}");
    let got = jparse(body_of(&raw));
    assert_eq!(got.str_of("eem"), v.str_of("addon"), "/v1/version eem is version.json addon: {raw}");
    assert_eq!(got.str_of("server"), v.str_of("server"), "/v1/version server is version.json server: {raw}");
    assert_eq!(got.get("protocol").as_f64(), v.get("protocol").as_f64(), "{raw}");
    // The package version (what `eem --version` and the boot line print) is the server's too.
    assert_eq!(Some(env!("CARGO_PKG_VERSION")), v.str_of("server"), "server-rs/Cargo.toml is behind version.json: node tools/gen_version.cjs");
}

/// Runs the server binary with `args` in a scratch home (every variable the server reads a folder
/// from points into it) and a timeout: (exit code, stdout, stderr, whether the scratch stayed empty).
fn server_args(args: &[&str]) -> (Option<i32>, String, String, bool) {
    use std::process::{Command, Stdio};
    let home = tmp_dir("args-home");
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_eem-server"));
    for (k, _) in std::env::vars() {
        if k.starts_with("EEM_") {
            cmd.env_remove(k);
        }
    }
    for k in ["EEM_HOME", "LOCALAPPDATA", "APPDATA", "HOME", "USERPROFILE", "XDG_CONFIG_HOME", "XDG_DATA_HOME"] {
        cmd.env(k, &home);
    }
    let mut child = cmd.current_dir(&home).args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
    let t0 = std::time::Instant::now();
    let code = loop {
        if let Some(st) = child.try_wait().unwrap() {
            break st.code();
        }
        if t0.elapsed() > std::time::Duration::from_secs(10) {
            let _ = child.kill();
            let _ = child.wait();
            break None; // still running: it started a server
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    };
    let out = child.wait_with_output().unwrap();
    let empty = std::fs::read_dir(&home).unwrap().next().is_none();
    let _ = std::fs::remove_dir_all(&home);
    (code, String::from_utf8_lossy(&out.stdout).into_owned(), String::from_utf8_lossy(&out.stderr).into_owned(), empty)
}

/// `--help` and `--version` answer and exit without reading settings, creating a folder or
/// starting a server. An unknown argument is refused (exit 2) instead of being ignored.
#[test]
fn help_version_and_unknown_arguments() {
    let v = version_json();
    for a in ["--help", "-h"] {
        let (code, out, _, empty) = server_args(&[a]);
        assert_eq!(code, Some(0), "{a}: {out}");
        assert!(out.contains("Usage: eem-server") && out.contains("--retention-days"), "{out}");
        assert!(empty, "{a} touched no folder");
    }
    for a in ["--version", "-V"] {
        let (code, out, _, empty) = server_args(&[a]);
        assert_eq!(code, Some(0), "{a}");
        assert!(out.starts_with(&format!("eem-server {}", v.str_of("server").unwrap())), "{out}");
        assert!(empty);
    }
    for args in [&["--prot", "9000"][..], &["--port=9000"], &["stray"], &["--lan", "--bogus"]] {
        let (code, _, err, empty) = server_args(args);
        assert_eq!(code, Some(2), "{args:?}: {err}");
        assert!(err.contains("unknown argument"), "{err}");
        assert!(empty, "{args:?} touched no folder");
    }
}

/// A server whose stdout reader is gone (`eem-server | head`, a killed supervisor) stops cleanly:
/// its shutdown lines must not panic on the broken pipe and leave a crash dump behind.
#[test]
fn a_closed_stdout_leaves_no_crash_dump() {
    use std::io::{BufRead, BufReader};
    use std::process::{Command, Stdio};
    let home = tmp_dir("pipe-home");
    let data = tmp_dir("pipe-data");
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_eem-server"));
    for (k, _) in std::env::vars() {
        if k.starts_with("EEM_") {
            cmd.env_remove(k);
        }
    }
    let mut child = cmd
        .env("EEM_HOME", &home)
        .env("EEM_SHUTDOWN_ON_STDIN", "1")
        .args(["--port", "0", "--data"])
        .arg(&data)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let mut out = BufReader::new(child.stdout.take().unwrap());
    let mut line = String::new();
    while out.read_line(&mut line).unwrap_or(0) > 0 && !line.contains("listening on") {
        line.clear();
    }
    drop(out); // the reader goes away
    drop(child.stdin.take()); // stdin closed: the server shuts down, printing as it goes
    let t0 = std::time::Instant::now();
    let st = loop {
        if let Some(st) = child.try_wait().unwrap() {
            break st;
        }
        assert!(t0.elapsed() < std::time::Duration::from_secs(15), "the server did not stop");
        std::thread::sleep(std::time::Duration::from_millis(50));
    };
    let dumps: Vec<_> = std::fs::read_dir(data.join("crash")).map(|rd| rd.flatten().map(|e| e.file_name()).collect()).unwrap_or_default();
    let _ = std::fs::remove_dir_all(&home);
    let _ = std::fs::remove_dir_all(&data);
    assert!(dumps.is_empty(), "crash dumps: {dumps:?}");
    assert_eq!(st.code(), Some(0));
}
