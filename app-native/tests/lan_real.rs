//! Start, query and stop the real eem-server built from server-rs/ (skipped when it is not built).
use eem_app::core::{hosting, net, server};
use eem_common::json::{Obj, Value};
use std::path::PathBuf;
use std::time::Duration;

/// EEM_HOME is process-wide and the tests run in parallel: each one that starts a server holds this
/// while it points EEM_HOME at its own folder, so no token is ever written to the real home.
static HOME: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[test]
fn real_server_start_admin_ticket_stop() {
    let bin = server_bin();

    if !bin.is_file() {
        eprintln!("skipped: {} not built", bin.display());
        return;
    }
    let dir = std::env::temp_dir().join(format!(
        "eem-native-real-{}",
        eem_app::core::sys::random_hex(4)
    ));
    let _home = HOME.lock().unwrap_or_else(|e| e.into_inner());
    std::env::set_var("EEM_HOME", dir.join("home"));
    let store = hosting::Store::new(dir.join("la"));
    let mut lan = server::Lan::new(hosting::Store::new(dir.join("la")), dir.join("data"));
    let free = os_port();
    let out = lan
        .start(free, Some(&bin), Duration::from_secs(15))
        .expect("starts");
    assert_eq!(
        out,
        server::Outcome::Started {
            port: free,
            moved_from: None
        }
    );
    assert!(net::local_health(free));
    let h = store.read();
    assert_eq!(
        (h.owner.as_str(), h.server.state.as_str(), h.server.port),
        ("app", "running", free)
    );
    assert!(h.server.token_file.ends_with("admin.token"));
    let tok = lan.token().unwrap();
    assert_eq!(tok.len(), 48);
    let raw = std::fs::read_to_string(dir.join("home").join("admin.token")).unwrap();
    assert_eq!(raw, format!("{}\n", tok));
    assert!(
        !std::fs::read_to_string(store.file())
            .unwrap()
            .contains(&tok),
        "hosting.json never holds the token"
    );

    let r = net::request(
        "GET",
        &format!("http://127.0.0.1:{}/admin/api/overview", free),
        &[("x-eem-admin", &tok)],
        None,
        Duration::from_secs(4),
    )
    .unwrap();
    assert_eq!(r.status, 200);
    assert!(r.json().get("sessions").as_arr().is_some());
    let no = net::request(
        "GET",
        &format!("http://127.0.0.1:{}/admin/api/overview", free),
        &[],
        None,
        Duration::from_secs(4),
    )
    .unwrap();
    assert_ne!(no.status, 200, "the admin API needs the token");
    let (st, j) = net::post_json(
        &format!("http://127.0.0.1:{}/v1/ticket", free),
        &Value::Obj(Obj::new().with("password", "pw-123")),
        None,
        Duration::from_secs(4),
    )
    .unwrap();
    assert_eq!(st, 200);
    assert!(j.str_of("ticket").unwrap().starts_with("tkt_"));
    assert!(
        lan.log_lines().iter().all(|l| !l.contains(&tok)),
        "the log ring never shows the token"
    );

    assert!(lan.stop());
    assert!(!net::local_health(free));
    let h = store.read();
    assert!(h.owner.is_empty() && h.server.state == "stopped");
    std::env::remove_var("EEM_HOME");
    let _ = std::fs::remove_dir_all(&dir);
}

/// A WebSocket client of a few lines: short text frames, masked with zeroes.
struct Ws(std::net::TcpStream);
impl Ws {
    fn open(port: u16) -> Ws {
        use std::io::{Read, Write};
        let mut s = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
        write!(s, "GET / HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n").unwrap();
        let (mut head, mut b) = (Vec::new(), [0u8; 1]);
        while !head.ends_with(b"\r\n\r\n") {
            s.read_exact(&mut b).unwrap();
            head.push(b[0]);
        }
        Ws(s)
    }
    fn send(&mut self, text: &str) {
        use std::io::Write;
        assert!((126..65536).contains(&text.len()) || text.len() < 126);
        let mut f = vec![0x81u8];
        if text.len() < 126 {
            f.push(0x80 | text.len() as u8);
        } else {
            f.push(0x80 | 126);
            f.extend_from_slice(&(text.len() as u16).to_be_bytes());
        }
        f.extend_from_slice(&[0; 4]);
        f.extend_from_slice(text.as_bytes());
        self.0.write_all(&f).unwrap();
    }
    fn wait(&mut self, kind: &str) -> Value {
        use std::io::Read;
        loop {
            let mut h = [0u8; 2];
            self.0.read_exact(&mut h).unwrap_or_else(|e| panic!("no {kind}: {e}"));
            let mut n = (h[1] & 0x7f) as usize;
            if n >= 126 {
                let mut x = vec![0u8; if n == 126 { 2 } else { 8 }];
                self.0.read_exact(&mut x).unwrap();
                n = x.iter().fold(0, |a, b| a << 8 | *b as usize);
            }
            let mut body = vec![0u8; n];
            self.0.read_exact(&mut body).unwrap();
            let v = eem_common::json::parse(&String::from_utf8_lossy(&body)).unwrap_or(Value::Null);
            if v.str_of("kind") == Some(kind) {
                return v;
            }
            assert_ne!(v.str_of("kind"), Some("error"), "{}", String::from_utf8_lossy(&body));
        }
    }
}

/// The address of a tunnel (or a forwarded port) reaches the server the app runs: a member's question
/// about their seat (`seat.prove`) is answered for that address, and no more once it is taken back.
#[test]
fn a_tunnel_address_is_told_to_the_server_and_taken_back() {
    use eem_common::crypto::{hex, hmac_sha256, sha256_hex};
    let bin = server_bin();
    if !bin.is_file() {
        eprintln!("skipped: {} not built", bin.display());
        return;
    }
    let dir = std::env::temp_dir().join(format!("eem-native-address-{}", eem_app::core::sys::random_hex(4)));
    let _home = HOME.lock().unwrap_or_else(|e| e.into_inner());
    std::env::set_var("EEM_HOME", dir.join("home"));
    let mut lan = server::Lan::new(hosting::Store::new(dir.join("la")), dir.join("data"));
    assert!(!lan.tell_address("tunnel", "wss://a-b.trycloudflare.com"), "no server, nobody told");
    let port = os_port();
    lan.start(port, Some(&bin), Duration::from_secs(15)).expect("starts");

    let mut ws = Ws::open(port);
    ws.send(r#"{"v":1,"kind":"session.create","sessionId":"sess_addr","clientId":"cli_ann","name":"Ann","eemVersion":"0.7.1"}"#);
    let token = ws.wait("session.created").str_of("resumeToken").unwrap().to_string();
    let nonce = "ab".repeat(32);
    let url = "wss://a-b.trycloudflare.com";
    let proven = |ws: &mut Ws, url: &str| {
        ws.send(&format!(r#"{{"v":1,"kind":"seat.prove","sessionId":"sess_addr","clientId":"cli_ann","url":"{url}","nonce":"{nonce}"}}"#));
        let a = ws.wait("seat.proof");
        let mut m = String::from("eem-seat-proof-v1\n");
        for f in [url, "sess_addr", "cli_ann", &nonce, a.str_of("serverNonce").unwrap()] {
            m.push_str(&format!("{}:{}\n", f.len(), f));
        }
        let key = sha256_hex(format!("eem-seat-proof::{token}").as_bytes());
        hex(&hmac_sha256(key.as_bytes(), m.as_bytes())) == a.str_of("proof").unwrap()
    };
    assert!(!proven(&mut ws, url), "nobody said this address is ours yet");
    assert!(lan.tell_address("tunnel", url));
    assert!(proven(&mut ws, url));
    // The address of Settings goes beside the tunnel's, not in its place.
    assert!(lan.tell_address("public", "http://203.0.113.7:8090/"));
    assert!(proven(&mut ws, url) && proven(&mut ws, "ws://203.0.113.7:8090"));
    assert!(lan.tell_address("tunnel", ""));
    assert!(!proven(&mut ws, url) && proven(&mut ws, "ws://203.0.113.7:8090"));

    lan.stop();
    std::env::remove_var("EEM_HOME");
    let _ = std::fs::remove_dir_all(&dir);
}

/// The version the app shows is the one version.json gives the launcher, so a release bump reaches it.
#[test]
fn shown_version_comes_from_version_json() {
    let text = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../version.json")).unwrap();
    let want = text.split("\"launcher\"").nth(1).and_then(|r| r.split('"').nth(1)).unwrap();
    assert_eq!(eem_app::ui::model::Model::default().version, want);
}

/// A port held by a program that is not EEM: the server starts on the next free port, says which one
/// it left, names who holds it, and never touches that program (no stop: it is not an eem-server).
#[test]
fn a_port_held_by_another_program_moves_the_server_and_leaves_that_program_alone() {
    let bin = server_bin();

    if !bin.is_file() {
        eprintln!("skipped: {} not built", bin.display());
        return;
    }
    let dir = std::env::temp_dir().join(format!("eem-native-busy-{}", eem_app::core::sys::random_hex(4)));
    let _home = HOME.lock().unwrap_or_else(|e| e.into_inner());
    std::env::set_var("EEM_HOME", dir.join("home"));
    let mut lan = server::Lan::new(hosting::Store::new(dir.join("la")), dir.join("data"));
    // This test plays the foreign program: it listens and never answers /v1/health.
    let busy = (41200..41400).find(|p| net::port_free(*p) && net::port_free(*p + 1)).unwrap();
    let foreign = std::net::TcpListener::bind(("0.0.0.0", busy)).unwrap();
    assert!(!net::port_free(busy));
    let out = lan.start(busy, Some(&bin), Duration::from_secs(15)).expect("starts elsewhere");
    let server::Outcome::Started { port, moved_from } = out else {
        panic!("attached to a program that is not EEM: {:?}", out)
    };
    assert_eq!(moved_from, Some(busy));
    assert!(port > busy && port <= busy + 10, "{}", port);
    assert!(net::local_health(port));
    if cfg!(windows) {
        // Windows names the holder: this test's own process, which is not an eem-server.
        let (pid, image) = server::Lan::port_holder(busy).expect("holder named");
        assert_eq!(pid, std::process::id());
        assert!(!server::is_server_image(&image), "{}", image);
    }
    assert!(lan.stop());
    // The foreign program still holds its port.
    assert!(foreign.local_addr().is_ok() && !net::port_free(busy));
    drop(foreign);
    assert!(dir.join("home").join("admin.token").is_file(), "the token went to this test's home");
    std::env::remove_var("EEM_HOME");
    let _ = std::fs::remove_dir_all(&dir);
}

/// The eem-server to run: EEM_SERVER_BIN when set (a build in a scratch target), else
/// server-rs/target/release.
fn server_bin() -> PathBuf {
    match std::env::var("EEM_SERVER_BIN") {
        Ok(p) if !p.is_empty() => PathBuf::from(p),
        _ => PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("server-rs").join("target").join("release").join(server::exe_name()),
    }
}

/// An `eem.history` file with `n` boxes, the last one stamped with a game's uptime (an older
/// server's way) and the others with real times.
fn archive(id: &str, title: &str, n: usize) -> String {
    let ops: Vec<String> = (1..=n)
        .map(|i| {
            let ts = if i == n { 754_321u64 } else { 1_797_319_800_000u64 + i as u64 * 1000 };
            format!(r#"{{"revision":{i},"type":"entity.create","entityId":"box_{i}","author":"a1","timestamp":{ts},"payload":{{"kind":"Object","class":"Land_CamoBox","position":[{i},0,0],"rotation":[0,0,0]}}}}"#)
        })
        .collect();
    format!(
        r#"{{"v":1,"kind":"eem.history","format":1,"exportedAt":"2026-12-15T10:00:00.000Z","generator":"eem-app test","session":{{"id":"{id}","title":"{title}","topic":"","world":"Altis","map":"Altis","visibility":"public","createdAt":1797319800000,"revision":{n},"compactedBefore":0}},"authors":[{{"key":"a1","name":"Archivist"}}],"branches":[],"snapshots":[],"ops":[{}]}}"#,
        ops.join(",")
    )
}

/// Export session, then Import session, against the real server, with a session that holds
/// something: objects, a saved version, a branch and required mods. The file the export writes is
/// the one the import reads; the server's own reading is the preview; "as a new session" lands with
/// the host seat reserved for the app and the mods carried over; a replace swaps the content, keeps
/// the session, and the old content is in the trash, named in the answer.
#[test]
fn a_full_session_round_trips_through_export_import_and_replace() {
    use eem_app::core::{admin, intent, session_file as sf};
    use eem_app::ui::admin_view;
    let bin = server_bin();
    if !bin.is_file() {
        eprintln!("skipped: {} not built", bin.display());
        return;
    }
    let dir = std::env::temp_dir().join(format!("eem-native-imp-{}", eem_app::core::sys::random_hex(4)));
    let _home = HOME.lock().unwrap_or_else(|e| e.into_inner());
    std::env::set_var("EEM_HOME", dir.join("home"));
    let mut lan = server::Lan::new(hosting::Store::new(dir.join("la")), dir.join("data"));
    let free = os_port();
    let out = lan.start(free, Some(&bin), Duration::from_secs(15)).expect("starts");
    assert_eq!(out, server::Outcome::Started { port: free, moved_from: None }, "our own server, on the port asked for");
    let base = format!("http://127.0.0.1:{}", free);
    let conn = admin::Conn { base: base.clone(), auth: admin::Auth::Token(lan.token().expect("our server's token")) };
    // The server on that port is ours: its admin token opens it. Another test process that picked
    // the same port (they all took the first free one of 41400-41600) answered /v1/health in our
    // child's place, and its session `harbor_src` then refused our import.
    let (st, _) = conn.call_for("GET", "/admin/api/server", None, SLOW).expect("an answer");
    assert_eq!(st, 200, "the server on port {free} does not take our admin token: it is not ours");
    let features = admin::features(&slow_get(&conn, &lan, "/v1/health"));
    assert!(features.iter().any(|f| f == sf::FEATURE), "{features:?}");

    // The source session: three boxes, then a version, a branch and two required mods.
    let src = eem_common::json::parse(&archive("harbor_src", "Harbor", 3)).unwrap();
    // With a host (an offline seat): a branch is made on behalf of the host.
    let (st, j) = setup_write(&conn, &lan, "/v1/session/import", Value::Obj(Obj::new().with("archive", src).with("sessionId", "harbor_src").with("clientId", "ent_5eed000000000000").with("name", "Src")));
    assert_eq!(st, 200, "{}", eem_common::json::stringify(&j));
    let (st, j) = setup_write(&conn, &lan, "/admin/api/snapshot", Value::Obj(Obj::new().with("sessionId", "harbor_src").with("label", "Before the convoy")));
    assert!(st == 200 && j.get("ok").as_bool() != Some(false), "a version: {st} {}", eem_common::json::stringify(&j));
    let (st, j) = setup_write(&conn, &lan, "/admin/api/branch", Value::Obj(Obj::new().with("sessionId", "harbor_src").with("action", "create").with("name", "night").with("label", "night").with("from", "main")));
    assert!(st == 200 && j.get("ok").as_bool() != Some(false), "a branch: {st} {}", eem_common::json::stringify(&j));
    let x = admin::HostExtras { allow_init: false, required: vec![("CBA_A3".into(), "450814997".into()), ("CUP Terrains - Core".into(), "583496184".into())], enforce: true };
    let (st, j) = setup_write(&conn, &lan, "/admin/api/session/settings", x.body("harbor_src"));
    assert!(st == 200 && j.get("ok").as_bool() != Some(false), "mods set: {st} {}", eem_common::json::stringify(&j));

    // Export, as the Sessions page does, to a file.
    let bytes = conn.download(&admin::Export::Backup.path("harbor_src")).expect("the export");
    let file = dir.join("Harbor EEM session.json");
    std::fs::write(&file, &bytes).unwrap();
    let local = sf::inspect(&bytes).expect("the export reads as a session file");
    assert_eq!((local.session_id.as_str(), local.versions, local.branches), ("harbor_src", 1, 2), "{local:?}");
    assert_eq!(local.required.iter().map(|r| r.workshop_id.as_str()).collect::<Vec<_>>(), vec!["450814997", "583496184"], "the file carries the required mods");
    assert!(local.enforce);

    // The preview: the server's own reading (admin and open routes alike).
    for c in [&conn, &admin::Conn { base: base.clone(), auth: admin::Auth::Code("NOPE".into()) }] {
        let (_, i) = admin_view::read_session_file(c, &features, file.clone()).expect("read");
        assert!(i.by_server, "the server read it");
        assert_eq!((i.entities, i.versions, i.branches), (3, 1, 2), "{i:?}");
        assert_eq!(i.required.len(), 2);
        assert!(i.last_at >= 978_307_200_000, "the newest real change has a date: {}", i.last_at);
    }

    // As a new session through the open route, host seat reserved for the app, private as chosen.
    let (imp, seat, public) = admin_view::send_import(&conn, &features, true, &file, sf::Mode::New, false, "Hanna", None, false).expect("imported");
    assert!(!public && !imp.replaced);
    assert_ne!(imp.session_id, "harbor_src");
    assert_eq!(imp.host, "reserved");
    let seat = seat.expect("a seat");
    assert!(intent::seat_client_ok(&seat.client_id) && seat.resume_token.len() >= 16 && !seat.creator_token.is_empty());
    assert_eq!(imp.host_id, seat.client_id);
    let lob = slow_get(&conn, &lan, "/v1/sessions?all=1");
    let row = lob.get("lobbies").as_arr().unwrap().iter().find(|l| l.str_of("sessionId") == Some(imp.session_id.as_str())).cloned().expect("listed");
    assert_eq!(row.str_of("visibility"), Some("private"));
    assert_eq!(eem_app::core::mods::parse_required(row.get("requiredMods")).len(), 2, "the mods came with it");
    let g = admin::git(&slow_get(&conn, &lan, &format!("/admin/api/git?sessionId={}", imp.session_id)));
    assert_eq!((g.snapshots.len(), g.branches.len()), (1, 2), "the version and the branch came with it");
    // The game's join order for it carries the seat, under the agreed names. Join takes the
    // session id from the server's /v1/join answer to the invite's code (jobs::join), and the seat
    // only travels when that id is the seat's own.
    let (st, jj) = eem_app::core::net::post_json(&format!("{}/v1/join", base), &Value::Obj(Obj::new().with("name", "Hanna").with("color", "#e8c547").with("code", imp.code.as_str())), None, SLOW).unwrap();
    assert_eq!(st, 200, "{}", eem_common::json::stringify(&jj));
    // The session enforces its mods and the pre-join check carries none: "missing-mods", no id.
    assert_eq!(jj.str_of("error"), Some("missing-mods"), "{}", eem_common::json::stringify(&jj));
    let joined_id = intent::join_session_id(jj.str_of("sessionId"), Some(&seat), &imp.code);
    assert_eq!(joined_id, seat.session_id, "the invite's code binds the seat");
    assert_eq!(intent::join_session_id(jj.str_of("sessionId"), Some(&seat), "ZZZ-999"), "", "another code does not");
    let spec = intent::Spec {
        role: intent::Role::Join,
        server_url: format!("ws://127.0.0.1:{}", free),
        session_id: joined_id,
        code: imp.code.clone(),
        world: "Altis".into(),
        auto_eden: true,
        second: false,
        title: String::new(),
        visibility: String::new(),
        max_players: 0,
        mission: None,
        ticket: String::new(),
        name: "Hanna".into(),
        color: "#e8c547".into(),
        lang: String::new(),
        allow_init: false,
        required_mods: Vec::new(),
        enforce_mods: false,
        seat: Some(seat.clone()),
        invite: None,
    };
    let order = intent::build(&spec, 0);
    assert_eq!(order.get("seat").str_of("clientId"), Some(seat.client_id.as_str()));
    assert_eq!(order.get("seat").str_of("resumeToken"), Some(seat.resume_token.as_str()));
    // Another session's join (the source session) with the same seat: neither field is written.
    let other = intent::build(&intent::Spec { session_id: "harbor_src".into(), ..spec.clone() }, 0);
    assert!(matches!(other.get("seat"), Value::Null) && matches!(other.get("creatorToken"), Value::Null));
    // Its activity: the real times have an age, the uptime one has none.
    let act = admin::activity(&slow_get(&conn, &lan, &format!("/admin/api/activity?sessionId={}&limit=80", imp.session_id)));
    assert!(act.iter().all(|a| a.last_at == 0 || a.last_at >= 978_307_200_000), "{act:?}");
    assert!(act.iter().any(|a| a.last_at >= 978_307_200_000), "{act:?}");

    // Replace the original with another file (admin token): same session, new content, the old
    // content in the trash.
    let other = dir.join("Other.json");
    std::fs::write(&other, archive("harbor_src", "Harbor v2", 2)).unwrap();
    let (rep, _, _) = admin_view::send_import(&conn, &features, true, &other, sf::Mode::Replace, true, "Hanna", None, false).expect("replaced");
    assert!(rep.replaced, "{rep:?}");
    assert_eq!(rep.session_id, "harbor_src");
    let prev = rep.previous.clone().expect("where the old content went");
    assert!(prev.revision >= 3 && !prev.trash.is_empty(), "{prev:?}");
    let trash = std::fs::read_dir(dir.join("data")).ok().and_then(|_| find_dir(&dir, "trash")).expect("a trash folder");
    assert!(trash.join(&prev.trash).is_dir(), "{} in {}", prev.trash, trash.display());
    let g = admin::git(&slow_get(&conn, &lan, "/admin/api/git?sessionId=harbor_src"));
    assert!(!g.snapshots.iter().any(|s| s.label == "Before the convoy"), "the old versions went with the old content: {:?}", g.snapshots);
    assert_eq!(g.revision, 2, "the new content is the file's");

    // The app's own seat replaces the session it imported, without the admin token.
    let open = admin::Conn { base: base.clone(), auth: admin::Auth::Code(imp.code.clone()) };
    let mine = dir.join("Mine.json");
    std::fs::write(&mine, archive(&imp.session_id, "Mine", 2)).unwrap();
    let (r2, _, _) = admin_view::send_import(&open, &features, false, &mine, sf::Mode::Replace, false, "Hanna", Some(seat.clone()), false).expect("the seat replaces");
    assert!(r2.replaced && r2.previous.is_some());
    // A seat that is not the host's: the server says the session is not there, in plain words.
    let mut wrong = seat.clone();
    wrong.resume_token = "0".repeat(64);
    let e = admin_view::send_import(&open, &features, false, &mine, sf::Mode::Replace, false, "Hanna", Some(wrong), false).unwrap_err();
    assert_eq!(e.code, "unknown-session");
    assert_eq!(admin_view::import_err_text(0, &e), eem_app::ui::tr::t(0, "app.import.err.unknown"));
    // Not a session file: refused before anything is sent.
    assert!(sf::inspect(b"{\"kind\":\"eem.mission\"}").is_err());

    assert!(lan.stop());
    std::env::remove_var("EEM_HOME");
    let _ = std::fs::remove_dir_all(&dir);
}

/// A port the operating system hands out (bind port 0, read it, let go). Picking the first free
/// port of a fixed range made two test processes running at once (two agents, a parallel CI job)
/// pick the same one: reproduced with 3 and 4 copies of this test at a time, the loser either saw
/// its server exit on the bind error or, under load, found the winner answering in its place
/// (Outcome::Attached, or a Started whose requests went to the other process's server). The OS
/// hands ports out in turn, so two calls do not get the same one.
fn os_port() -> u16 {
    std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap().local_addr().unwrap().port()
}

/// The time limit of every request the round-trip test makes itself: the one the app gives an
/// import (admin_view::send_import), not the 8 s of an ordinary admin call. The server writes a
/// session durably (fsync) under its state lock, and on a busy disk (other test binaries linking,
/// a virus scanner on their output) one import was measured holding that lock for 19 s, every
/// other request waiting behind it; the 8 s limit then failed this test on whichever request came
/// next, not on what it checks. That stall is a server matter, reported on its own; this test is
/// about what the files hold.
const SLOW: Duration = Duration::from_secs(120);

/// A POST of the test's own, with SLOW. A failure names the time waited and the server's log.
fn setup_write(conn: &eem_app::core::admin::Conn, lan: &server::Lan, path: &str, body: Value) -> (u16, Value) {
    let t0 = std::time::Instant::now();
    conn.call_for("POST", path, Some(&body), SLOW)
        .unwrap_or_else(|e| panic!("POST {path}: no answer after {:?}: {e:?}\nserver log:\n{}", t0.elapsed(), lan.log_lines().join("\n")))
}

/// A read with SLOW, as admin::Conn::get judges it: the body of a 200 that carries no error.
fn slow_get(conn: &eem_app::core::admin::Conn, lan: &server::Lan, path: &str) -> Value {
    let t0 = std::time::Instant::now();
    let (st, j) = conn
        .call_for("GET", path, None, SLOW)
        .unwrap_or_else(|e| panic!("GET {path}: no answer after {:?}: {e:?}\nserver log:\n{}", t0.elapsed(), lan.log_lines().join("\n")));
    assert!(st == 200 && j.str_of("error").is_none(), "GET {path}: {st} {}", eem_common::json::stringify(&j));
    j
}

fn find_dir(root: &std::path::Path, name: &str) -> Option<PathBuf> {
    for e in std::fs::read_dir(root).ok()?.flatten() {
        let p = e.path();
        if p.is_dir() {
            if p.file_name().map(|n| n == name).unwrap_or(false) {
                return Some(p);
            }
            if let Some(f) = find_dir(&p, name) {
                return Some(f);
            }
        }
    }
    None
}