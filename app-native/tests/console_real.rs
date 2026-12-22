//! The Server and Sessions pages' console calls against the real eem-server built from server-rs/
//! (EEM_SERVER_BIN, else server-rs/target/release; skipped when it is not built): a new admin key the
//! app keeps working through, the live limits and their reset, accounts and invites, a session's new
//! name and the server's people record. Each test starts its own server: the server makes at most one
//! new admin key a minute.
use eem_app::core::admin::{self, Auth, Conn};
use eem_app::core::{console, hosting, net, server};
use eem_common::json::{Obj, Value};
use std::path::PathBuf;
use std::time::Duration;

/// EEM_HOME and LOCALAPPDATA are process-wide: each test holds this while they point at its folder,
/// so no key is ever read from or written to the real ones.
static HOME: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn server_bin() -> PathBuf {
    match std::env::var("EEM_SERVER_BIN") {
        Ok(p) if !p.is_empty() => PathBuf::from(p),
        _ => PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("server-rs").join("target").join("release").join(server::exe_name()),
    }
}

fn os_port() -> u16 {
    std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap().local_addr().unwrap().port()
}

const SLOW: Duration = Duration::from_secs(60);

struct Run {
    dir: PathBuf,
    lan: server::Lan,
    port: u16,
}

impl Run {
    /// A server of the app's own, as the Server page starts it, with hosting.json where the app
    /// reads it (LOCALAPPDATA\EEM) and admin.token in EEM_HOME: both in a scratch folder.
    fn start(tag: &str) -> Option<Run> {
        Run::start_with(tag, false)
    }

    /// `tunnel`: the server is told a cloudflared tunnel stands in front of it (EEM_TUNNEL, as the
    /// app sets for its tunnel), so a request carrying the tunnel's headers comes from another machine.
    fn start_with(tag: &str, tunnel: bool) -> Option<Run> {
        let bin = server_bin();
        if !bin.is_file() {
            eprintln!("skipped: {} not built", bin.display());
            return None;
        }
        let dir = std::env::temp_dir().join(format!("eem-native-console-{}-{}", tag, eem_app::core::sys::random_hex(4)));
        std::env::set_var("EEM_HOME", dir.join("home"));
        std::env::set_var("LOCALAPPDATA", dir.join("lad"));
        let mut lan = server::Lan::new(hosting::Store::default_store(), dir.join("data"));
        lan.tunnel = tunnel;
        let port = os_port();
        lan.start(port, Some(&bin), Duration::from_secs(20)).expect("starts");
        assert!(net::local_health(port));
        Some(Run { dir, lan, port })
    }

    fn base(&self) -> String {
        format!("http://127.0.0.1:{}", self.port)
    }

    fn conn(&self, key: &str) -> Conn {
        Conn { base: self.base(), auth: Auth::Token(key.to_string()) }
    }

    fn key_file(&self) -> String {
        std::fs::read_to_string(self.dir.join("home").join("admin.token")).unwrap().trim().to_string()
    }

    /// A new key made by someone else (another console, the game): a raw request, so this
    /// process's key table knows nothing of it.
    fn rotate_behind_the_apps_back(&self, key: &str) -> String {
        let r = net::request("POST", &format!("{}/admin/api/admin-key", self.base()), &[("x-eem-admin", key)], Some(r#"{"confirm":true}"#), SLOW).expect("an answer");
        let j = r.json();
        assert_eq!(r.status, 200, "{}", eem_common::json::stringify(&j));
        j.str_of("adminKey").expect("the new key").to_string()
    }

    /// How many refused keys the server logged (its event log, read with `key`).
    fn denials(&self, key: &str) -> usize {
        let r = net::request("GET", &format!("{}/admin/api/log", self.base()), &[("x-eem-admin", key)], None, SLOW).unwrap();
        String::from_utf8_lossy(&r.body).matches("wrong admin token").count()
    }
}

impl Drop for Run {
    fn drop(&mut self) {
        self.lan.stop();
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

/// Someone makes a new admin key in the console: the server writes it into admin.token, and the app,
/// still holding the old one, keeps working. The first refused call reads the key files again, the
/// retry with the new key passes, and from then on every holder of the old key (a Conn made before,
/// the worker's Lan) sends the new one without being refused again.
#[test]
fn a_new_admin_key_made_elsewhere_keeps_the_app_working() {
    let _home = HOME.lock().unwrap_or_else(|e| e.into_inner());
    let Some(mut run) = Run::start("rotate") else { return };
    let old = run.lan.admin_token().expect("our server's key");
    let conn = run.conn(&old);
    let before = conn.get("/admin/api/overview");
    assert!(before.is_ok(), "{before:?}");

    let new = run.rotate_behind_the_apps_back(&old);
    assert_ne!(new, old);
    assert_eq!(run.key_file(), new, "the server wrote the new key into the per-user admin.token");

    // The old key is refused by the server, the app re-reads and carries on.
    let r = conn.get("/admin/api/overview");
    assert!(r.is_ok(), "the app keeps working: {r:?}");
    assert_eq!(admin::key_now(&old), new);
    assert_eq!(run.lan.admin_token().as_deref(), Some(new.as_str()), "the worker sends the new key too");
    assert_eq!(conn.key().as_deref(), Some(new.as_str()));
    // One refusal, the one that started the re-read; the next calls go out with the new key.
    let n = run.denials(&new);
    for _ in 0..3 {
        conn.get("/admin/api/server").expect("works");
        run.conn(&old).get("/admin/api/overview").expect("a Conn made with the old key works too");
    }
    assert_eq!(run.denials(&new), n, "no further refusals");
    assert_eq!(n, 1, "the old key was refused once");
}

/// The key file still holds the old key after a new one was made elsewhere (a key from the
/// environment, a file the server could not write): the app says so plainly and stops sending the
/// refused key (each refusal costs a step of the server's backoff). When the file gets the right key,
/// the next call picks it up.
#[test]
fn a_key_no_file_replaces_is_said_plainly_and_not_sent_again() {
    let _home = HOME.lock().unwrap_or_else(|e| e.into_inner());
    let Some(run) = Run::start("stale") else { return };
    let old = run.lan.token().expect("key");
    let new = run.rotate_behind_the_apps_back(&old);
    // The file loses the new key: nothing on this PC knows it.
    std::fs::write(run.dir.join("home").join("admin.token"), format!("{}\n", old)).unwrap();
    let conn = run.conn(&old);
    let e = conn.get("/admin/api/overview").unwrap_err();
    assert_eq!((e.code.as_str(), e.message.as_str()), ("admin-denied", admin::KEY_STALE));
    let n = run.denials(&new);
    for _ in 0..5 {
        let e = conn.get("/admin/api/overview").unwrap_err();
        assert_eq!(e.message, admin::KEY_STALE);
    }
    assert_eq!(run.denials(&new), n, "the stale key is not sent again");
    // The right key reaches the file (someone pastes it, the server is restarted): the app uses it.
    std::fs::write(run.dir.join("home").join("admin.token"), format!("{}\n", new)).unwrap();
    assert!(conn.get("/admin/api/overview").is_ok());
    assert_eq!(admin::key_now(&old), new);
}

/// The Server page's blocks, as the app reads each answer: who the key is, the limits (only what
/// changed is sent, the answer is what is shown), the reset and what it lists, accounts with their
/// one-time invite, and a new key made from the app itself.
#[test]
fn the_server_page_routes_answer_as_the_app_reads_them() {
    let _home = HOME.lock().unwrap_or_else(|e| e.into_inner());
    let Some(run) = Run::start("page") else { return };
    let key = run.lan.token().expect("key");
    let conn = run.conn(&key);

    let me = console::me(&conn.get("/admin/api/me").unwrap()).expect("a who");
    assert!(me.owner(), "{me:?}");

    let live = console::live(&conn.get("/admin/api/server/settings").unwrap()).expect("settings");
    let mut form = live.now.clone();
    form.max_players = 20;
    form.require_password = !live.now.require_password;
    assert_eq!(console::limits_problem(&live.now, &form), None);
    let body = console::limits_body(&live.now, &form).unwrap();
    let saved = console::live(&conn.post("/admin/api/server/settings", &body).expect("saved")).expect("its settings");
    assert_eq!(saved.now, form, "the answer holds what was asked");
    assert!(saved.changed.contains(&"maxPlayers".to_string()));
    // A refused value comes back as a refusal, never as a success.
    let e = conn.post("/admin/api/server/settings", &Value::Obj(Obj::new().with("settings", Value::Obj(Obj::new().with("maxPlayers", 0i64))))).unwrap_err();
    assert_eq!(e.code, "bad-settings");

    let r = console::reset(&conn.post("/admin/api/server/reset", &console::confirm_body()).expect("reset")).expect("its answer");
    assert!(r.reset.contains(&"maxPlayers".to_string()) && r.reset.contains(&"requirePassword".to_string()), "{:?}", r.reset);
    assert_eq!(r.live.now, live.start, "back to the start values");
    assert!(r.backup.ends_with("server-settings.json.bak"));

    // Accounts: create gives a one-time invite the app turns into a link; the list says its state.
    let reach = ("lan", "http://192.168.1.20:8090".to_string());
    let made = conn.post("/admin/api/accounts", &console::create_body("Teal", "moderator")).expect("created");
    let inv = console::invite(&made, reach.clone()).expect("an invite");
    assert!(inv.link.0.starts_with("http://192.168.1.20:8090/admin/#invite=eemi_"), "the code rides after #");
    let list = console::accounts(&conn.get("/admin/api/accounts").unwrap()).unwrap();
    let a = list.iter().find(|a| a.name == "Teal").expect("listed");
    assert_eq!(console::account_state(a), "app.acct.state.invited");
    // The invite works once: redeemed, the account is active, its token opens the console as a moderator.
    let code = inv.link.0.rsplit('=').next().unwrap().to_string();
    let red = net::post_json(&format!("{}/admin/api/accounts/redeem", run.base()), &Value::Obj(Obj::new().with("invite", code.as_str())), None, SLOW).unwrap();
    assert_eq!(red.0, 200, "{}", eem_common::json::stringify(&red.1));
    let token = red.1.str_of("token").unwrap().to_string();
    let as_mod = run.conn(&token);
    let who = console::me(&as_mod.get("/admin/api/me").unwrap()).unwrap();
    assert_eq!(who.role, "moderator");
    assert!(as_mod.get("/admin/api/accounts").is_err(), "a moderator does not list accounts");
    for (act, role) in [("disable", None), ("enable", None), ("role", Some("admin"))] {
        conn.post("/admin/api/accounts", &console::account_body(act, &a.id, role)).unwrap_or_else(|e| panic!("{act}: {e:?}"));
    }
    let list = console::accounts(&conn.get("/admin/api/accounts").unwrap()).unwrap();
    let a2 = list.iter().find(|x| x.id == a.id).unwrap();
    assert!(a2.active && !a2.disabled && a2.role == "admin", "{a2:?}");
    // A disabled account is refused, and never swapped for this PC's admin key.
    conn.post("/admin/api/accounts", &console::account_body("disable", &a.id, None)).unwrap();
    let e = as_mod.get("/admin/api/me").unwrap_err();
    assert!(e.message != admin::KEY_STALE, "{e:?}");
    let re = conn.post("/admin/api/accounts", &console::account_body("reissue", &a.id, None)).unwrap();
    assert!(console::invite(&re, reach).is_some(), "a new invite");
    conn.post("/admin/api/accounts", &console::account_body("delete", &a.id, None)).unwrap();
    assert!(console::accounts(&conn.get("/admin/api/accounts").unwrap()).unwrap().iter().all(|x| x.id != a.id));

    // A new key made from the app: this Conn and any other made with the old key carry on.
    let ans = conn.post("/admin/api/admin-key", &console::confirm_body()).unwrap();
    let (k, on_disk) = console::take_new_key(&conn, &ans).expect("a key");
    assert!(on_disk, "the server wrote it into the admin.token this app reads: {:?} vs {:?}", k.files, admin::local_key_files(run.port));
    // survivesRestart is the server's view of its own key source: the app hands its key through the
    // environment (false since the server's 2026-12-16 change) and also has the server write admin.token,
    // which the app reads at every start: on_disk is what this app relies on.
    let _ = k.survives_restart;
    assert_eq!(run.key_file(), k.key.0);
    let n = run.denials(&k.key.0);
    assert!(conn.get("/admin/api/overview").is_ok() && run.conn(&key).get("/admin/api/overview").is_ok());
    assert_eq!(run.denials(&k.key.0), n, "the old key is not even tried");
}

/// Sessions page: a new name through the session settings route, shown from the server's answer and
/// in the list; the people record of a session (and Forget, refused for nobody known).
#[test]
fn a_session_is_renamed_and_its_people_are_read() {
    let _home = HOME.lock().unwrap_or_else(|e| e.into_inner());
    let Some(run) = Run::start("rename") else { return };
    let conn = run.conn(&run.lan.token().unwrap());
    let made = conn.post("/v1/session", &Value::Obj(Obj::new().with("title", "Alpha").with("visibility", "private").with("maxPlayers", 8i64))).unwrap();
    let (sid, _) = admin::created(&made).unwrap();
    let title = console::clean_title("  Bravo company ").unwrap();
    let ans = conn.post("/admin/api/session/settings", &console::rename_body(&sid, &title)).expect("renamed");
    assert_eq!(console::renamed(&ans).as_deref(), Some("Bravo company"));
    let ov = conn.get("/admin/api/overview").unwrap();
    let lob = conn.get("/v1/sessions?all=1").unwrap();
    let row = admin::sessions(&ov, &lob).into_iter().find(|s| s.id == sid).unwrap();
    assert_eq!(row.title, "Bravo company", "the list shows the server's name");
    // Nobody joined: no marks, and the route is there.
    let people = format!("/admin/api/people?sessionId={}", admin::q(&sid));
    let marks = console::marks(&conn.get(&people).unwrap()).expect("the route answers");
    assert!(marks.is_empty());
    let e = conn.post("/admin/api/people", &console::forget_body("cli_nobody")).unwrap_err();
    assert_eq!(e.code, "unknown-person");
    // A player joins over the real wire (the frame tests/lib/wire.ts sends): the server marks them
    // new; the row carries the member list's client id, and Forget takes the person's own id.
    let _ws = ws_join(run.port, &sid, "cli_teal_42", "Teal");
    let t0 = std::time::Instant::now();
    let marks = loop {
        let m = console::marks(&conn.get(&people).unwrap()).unwrap();
        if !m.is_empty() || t0.elapsed() > Duration::from_secs(10) {
            break m;
        }
        std::thread::sleep(Duration::from_millis(100));
    };
    let mark = marks.get("cli_teal_42").unwrap_or_else(|| panic!("a mark keyed by the client id: {marks:?}"));
    assert_eq!(mark.word().0, "app.people.new");
    let g = admin::git(&conn.get(&format!("/admin/api/git?sessionId={}", admin::q(&sid))).unwrap());
    assert!(g.players.iter().any(|p| p.client_id == "cli_teal_42"), "the member list carries the same id");
    assert!(!mark.person.is_empty(), "a person id to forget: {mark:?}");
    let ans = conn.post("/admin/api/people", &console::forget_body(&mark.person)).expect("forgotten");
    assert!(ans.get("ok").as_bool() == Some(true), "{}", eem_common::json::stringify(&ans));
    let after = console::marks(&conn.get(&people).unwrap()).unwrap();
    assert!(!after.contains_key("cli_teal_42"), "no mark after Forget: {after:?}");
    assert!(console::console_session_url(&conn.base, &sid).unwrap().ends_with(&format!("/admin/#sessions/{}/members", sid)));
}

/// A kick from the Sessions page, the list of who is kept out, and "Let back in": against the real
/// server, with the kicked player on another machine (this PC's own address is never banned).
#[test]
fn a_removed_player_is_listed_and_let_back_in() {
    let _home = HOME.lock().unwrap_or_else(|e| e.into_inner());
    let Some(run) = Run::start_with("unban", true) else { return };
    let conn = run.conn(&run.lan.token().unwrap());
    let made = conn.post("/v1/session", &Value::Obj(Obj::new().with("title", "Alpha").with("visibility", "public").with("maxPlayers", 8i64))).unwrap();
    let (sid, _) = admin::created(&made).unwrap();
    let _host = ws_join(run.port, &sid, "cli_host", "Host");
    std::thread::sleep(Duration::from_millis(300));
    far_join(run.port, "198.51.100.9", &sid, "cli_teal", &[]).expect("in");
    let bans = || console::bans(&conn.get("/admin/api/bans").unwrap(), &sid).expect("the route answers");
    assert!(bans().is_empty());
    conn.post("/admin/api/kick", &console::unban_body(&sid, "cli_teal")).expect("removed");
    let b = bans();
    assert_eq!(b.len(), 1);
    assert_eq!((b[0].client_id.as_str(), b[0].name.as_str(), b[0].by_role.as_str(), b[0].can_lift), ("cli_teal", "cli_teal", "owner", true));
    assert_eq!(far_join(run.port, "198.51.100.9", &sid, "cli_teal", &[]).unwrap_err(), "banned");
    let ans = conn.post("/admin/api/unban", &console::unban_body(&sid, "cli_teal")).expect("let back in");
    assert!(ans.str_of("code").map(|c| !c.is_empty()).unwrap_or(false), "the code to give them: {}", eem_common::json::stringify(&ans));
    assert!(bans().is_empty());
    far_join(run.port, "198.51.100.9", &sid, "cli_teal", &[]).expect("in again at once");
}

/// A player in a session over the real websocket: the upgrade, then one `session.join` text frame
/// (masked with a zero key, which leaves the bytes as they are). Held open while the caller needs it.
fn ws_join(port: u16, sid: &str, cid: &str, name: &str) -> std::net::TcpStream {
    use std::io::{Read, Write};
    let mut s = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
    s.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
    write!(s, "GET / HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n").unwrap();
    let mut head = Vec::new();
    let mut b = [0u8; 1];
    while !head.ends_with(b"\r\n\r\n") {
        s.read_exact(&mut b).expect("the upgrade answer");
        head.push(b[0]);
    }
    assert!(head.starts_with(b"HTTP/1.1 101"), "{}", String::from_utf8_lossy(&head));
    let msg = eem_common::json::stringify(&Value::Obj(Obj::new().with("v", 1i64).with("kind", "session.join").with("sessionId", sid).with("clientId", cid).with("name", name).with("since", 0i64)));
    let p = msg.as_bytes();
    let mut f = vec![0x81u8];
    if p.len() < 126 {
        f.push(0x80 | p.len() as u8);
    } else {
        f.push(0x80 | 126);
        f.extend_from_slice(&(p.len() as u16).to_be_bytes());
    }
    f.extend_from_slice(&[0, 0, 0, 0]);
    f.extend_from_slice(p);
    s.write_all(&f).unwrap();
    s
}

/// The data cap reached: a new session is refused with `storage-full`, and the app reads
/// that refusal as the data cap, not as a generic failure.
#[test]
fn the_data_cap_is_named_when_the_server_refuses_a_write() {
    let _home = HOME.lock().unwrap_or_else(|e| e.into_inner());
    let Some(run) = Run::start("cap") else { return };
    let conn = run.conn(&run.lan.token().unwrap());
    // About 1.5 MB of history, so a 1 MB cap is reached.
    let pad = "x".repeat(200);
    let ops: Vec<String> = (1..=6000)
        .map(|i| format!(r#"{{"revision":{i},"type":"entity.create","entityId":"box_{i}","author":"a1","timestamp":{},"payload":{{"kind":"Object","class":"Land_CamoBox","position":[{i},0,0],"rotation":[0,0,0],"attrs":{{"pad":"{pad}"}}}}}}"#, 1_797_319_800_000u64 + i as u64))
        .collect();
    let arch = format!(
        r#"{{"v":1,"kind":"eem.history","format":1,"exportedAt":"2026-12-16T10:00:00.000Z","generator":"eem-app test","session":{{"id":"cap_src","title":"Big","topic":"","world":"Altis","map":"Altis","visibility":"public","createdAt":1797319800000,"revision":6000,"compactedBefore":0}},"authors":[{{"key":"a1","name":"Archivist"}}],"branches":[],"snapshots":[],"ops":[{}]}}"#,
        ops.join(",")
    );
    let body = Value::Obj(Obj::new().with("archive", eem_common::json::parse(&arch).unwrap()).with("sessionId", "cap_src").with("clientId", "ent_5eed000000000000").with("name", "Src"));
    let (st, j) = conn.call_for("POST", "/v1/session/import", Some(&body), SLOW).expect("an answer");
    assert!(st == 200 && j.str_of("error").is_none(), "import: {st} {}", eem_common::json::stringify(&j));
    let set = |mb: i64| conn.post("/admin/api/server/settings", &Value::Obj(Obj::new().with("settings", Value::Obj(Obj::new().with("maxDataMb", mb)))));
    set(1).expect("a 1 MB cap");
    let e = conn.post("/v1/session", &Value::Obj(Obj::new().with("title", "One more").with("visibility", "private").with("maxPlayers", 8i64))).unwrap_err();
    assert_eq!((e.code.as_str(), admin::limit_key(&e)), ("storage-full", Some("app.limit.dataCap")), "{e:?}");
    // Reads keep working. (A write to the session already open over HTTP, such as the console's
    // save version, is not refused by this server: only its websocket writes are. Not pinned here.)
    assert!(conn.get("/admin/api/overview").is_ok());
    set(0).expect("no cap");
    assert!(conn.post("/v1/session", &Value::Obj(Obj::new().with("title", "One more").with("visibility", "private").with("maxPlayers", 8i64))).is_ok(), "room again");
}

// ---- who may come in ------------------------------------------------------------------------------

/// A player from another machine (through the tunnel, from `ip`) sends one `session.join` with
/// `extra` fields: Ok(the kind of the answer that let them in) or Err(the refusal's code).
fn far_join(port: u16, ip: &str, sid: &str, cid: &str, extra: &[(&str, Value)]) -> Result<String, String> {
    use std::io::{Read, Write};
    let mut s = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
    s.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
    write!(s, "GET / HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\ncf-ray: 1-AMS\r\ncf-connecting-ip: {ip}\r\n\r\n").unwrap();
    let mut head = Vec::new();
    let mut b = [0u8; 1];
    while !head.ends_with(b"\r\n\r\n") {
        s.read_exact(&mut b).expect("the upgrade answer");
        head.push(b[0]);
    }
    assert!(head.starts_with(b"HTTP/1.1 101"), "{}", String::from_utf8_lossy(&head));
    let mut o = Obj::new().with("v", 1i64).with("kind", "session.join").with("sessionId", sid).with("clientId", cid).with("name", cid);
    for (k, v) in extra {
        o.set(k, v.clone());
    }
    let msg = eem_common::json::stringify(&Value::Obj(o));
    let p = msg.as_bytes();
    let mut f = vec![0x81u8];
    if p.len() < 126 {
        f.push(0x80 | p.len() as u8);
    } else {
        f.push(0x80 | 126);
        f.extend_from_slice(&(p.len() as u16).to_be_bytes());
    }
    f.extend_from_slice(&[0, 0, 0, 0]);
    f.extend_from_slice(p);
    s.write_all(&f).unwrap();
    // Server frames are not masked: opcode, length (7, 16 or 64 bits), payload.
    loop {
        let mut h = [0u8; 2];
        s.read_exact(&mut h).expect("a frame");
        let mut n = (h[1] & 0x7f) as u64;
        if n == 126 {
            let mut x = [0u8; 2];
            s.read_exact(&mut x).unwrap();
            n = u16::from_be_bytes(x) as u64;
        } else if n == 127 {
            let mut x = [0u8; 8];
            s.read_exact(&mut x).unwrap();
            n = u64::from_be_bytes(x);
        }
        let mut body = vec![0u8; n as usize];
        s.read_exact(&mut body).unwrap();
        if h[0] & 0x0f == 0x8 {
            return Err("closed".into());
        }
        if h[0] & 0x0f != 0x1 {
            continue;
        }
        let v = eem_common::json::parse(&String::from_utf8_lossy(&body)).unwrap_or(Value::Null);
        match v.str_of("kind") {
            Some("error") => return Err(v.str_of("code").unwrap_or("?").to_string()),
            Some("session.state") => return Ok("session.state".into()),
            _ => {}
        }
    }
}

/// The server's lock and list as the Server page turns them, against the real server: a stranger
/// from another machine is turned away with the code the app has words for, the pre-join check says
/// so before Arma starts, a new session from another machine is refused with words that say where
/// one can be made, and an invite made once lets one person in, once.
#[test]
fn the_servers_lock_and_list_keep_strangers_out_and_an_invite_lets_one_in() {
    use eem_app::core::access::{self, Switch};
    let _home = HOME.lock().unwrap_or_else(|e| e.into_inner());
    let Some(run) = Run::start_with("gate", true) else { return };
    let conn = run.conn(&run.lan.token().unwrap());
    let feats = admin::features(&conn.get("/v1/health").unwrap());
    assert!(access::supported(&feats), "the server announces lock and allowList: {feats:?}");
    let made = conn.post("/v1/session", &Value::Obj(Obj::new().with("title", "Gate").with("visibility", "public").with("maxPlayers", 8i64))).unwrap();
    let (sid, code) = admin::created(&made).unwrap();
    assert!(far_join(run.port, "198.51.100.20", &sid, "cli_first", &[]).is_ok(), "open: a stranger comes in");

    // Locked: a stranger is refused, and the app's words for it are the lock's.
    conn.post("/admin/api/server/settings", &access::server_switch_body(Switch::Lock, true)).expect("locked");
    let g = access::gate(&conn.get("/admin/api/server/allow").unwrap()).unwrap();
    assert!(g.locked && !g.allow_list);
    let e = far_join(run.port, "198.51.100.21", &sid, "cli_stranger", &[]).unwrap_err();
    assert_eq!(e, "server-locked");
    let ae = admin::ApiErr { code: e, message: String::new(), data: Value::Null };
    assert_eq!(admin::limit_key(&ae), Some("app.access.err.serverLocked"));
    assert_eq!(conn.get("/v1/info").unwrap().get("locked").as_bool(), Some(true), "/v1/info carries it");
    // The pre-join check the app makes before Arma starts: the question, not a refusal.
    let r = net::request("POST", &format!("{}/v1/join", run.base()), &[], Some(&format!(r#"{{"code":"{code}"}}"#)), SLOW).unwrap();
    let gates = access::join_gates(&r.json());
    assert!(gates.server_locked, "{}", String::from_utf8_lossy(&r.body));
    assert_eq!(access::join_warning(gates, false, false), Some("app.access.join.serverLocked"));
    // A new session from another machine without the admin key: refused, in words that say where.
    let far = net::request("POST", &format!("{}/v1/session", run.base()), &[("cf-ray", "1-AMS"), ("cf-connecting-ip", "198.51.100.22")], Some(r#"{"title":"Far","visibility":"public","maxPlayers":8}"#), SLOW).unwrap();
    let fe = admin::outcome(far.status, &far.json()).unwrap_err();
    assert_eq!((fe.code.as_str(), access::create_err_key(&fe)), ("server-locked", Some("app.access.err.newLocked")), "{}", far.status);

    // Unlocked, the list on with nobody on it: the app asks first (empty_list_warning), and the
    // server turns every stranger away.
    conn.post("/admin/api/server/settings", &access::server_switch_body(Switch::Lock, false)).unwrap();
    let g = access::gate(&conn.get("/admin/api/server/allow").unwrap()).unwrap();
    assert!(access::empty_list_warning(Switch::List, true, &g));
    conn.post("/admin/api/server/settings", &access::server_switch_body(Switch::List, true)).unwrap();
    assert_eq!(far_join(run.port, "198.51.100.23", &sid, "cli_stranger2", &[("idToken", "".into())]).unwrap_err(), "not-listed");

    // An invite, made once: its text is in that answer only, never in the list read afterwards.
    let ans = conn.post("/admin/api/server/allow", &access::allow_body("", "invite", None, None)).expect("an invite");
    let (inv, until) = access::made_invite(&ans).expect("eeml_ + 64 hex");
    assert!(until > eem_app::core::paths::now_ms());
    let list = conn.get("/admin/api/server/allow").unwrap();
    assert!(!eem_common::json::stringify(&list).contains(&inv.0), "the list never shows an invite's text");
    assert_eq!(access::gate(&list).unwrap().invites, 1);
    // Pasted with the address, the app finds it and hands it to the game, which joins with it.
    let pasted = format!("ws://203.0.113.9:8090/{code} {}", inv.0);
    let found = access::invite_in(&pasted).expect("found in the pasted text");
    assert!(far_join(run.port, "198.51.100.24", &sid, "cli_guest", &[("idToken", "".into()), ("invite", found.as_str().into())]).is_ok(), "the invite lets one person in");
    let g = access::gate(&conn.get("/admin/api/server/allow").unwrap()).unwrap();
    assert_eq!((g.people.len(), g.invites), (1, 0), "the guest is on the list; the invite is spent");
    assert_eq!(far_join(run.port, "198.51.100.25", &sid, "cli_other", &[("idToken", "".into()), ("invite", found.as_str().into())]).unwrap_err(), "not-listed", "an invite works once");
    // Taken off, and the invites withdrawn: what the Server page sends.
    let person = g.people[0].person.clone();
    let g = access::gate(&conn.post("/admin/api/server/allow", &access::allow_body("", "remove", None, Some(&person))).unwrap()).unwrap();
    assert!(g.people.is_empty());
    let e = conn.post("/admin/api/server/allow", &access::allow_body("", "remove", None, Some(&person))).unwrap_err();
    assert_eq!(access::list_err_key(&e), Some("app.access.err.unknownPerson"));
}

/// A session's lock as the Sessions page turns it, and what a moderator is offered: they lock it,
/// never unlock it, and are never offered Add or Invite (the server refuses both with not-allowed,
/// which the app says in plain words).
#[test]
fn a_session_lock_keeps_strangers_out_and_a_moderator_only_closes() {
    use eem_app::core::access::{self, Switch};
    let _home = HOME.lock().unwrap_or_else(|e| e.into_inner());
    let Some(run) = Run::start_with("sgate", true) else { return };
    let conn = run.conn(&run.lan.token().unwrap());
    let made = conn.post("/v1/session", &Value::Obj(Obj::new().with("title", "Inner").with("visibility", "public").with("maxPlayers", 8i64))).unwrap();
    let (sid, _) = admin::created(&made).unwrap();
    let _host = ws_join(run.port, &sid, "cli_host_1", "Host");
    // A moderator account, invited and redeemed as the console does.
    let a = conn.post("/admin/api/accounts", &console::create_body("Pat", "moderator")).unwrap();
    let inv = a.str_of("invite").unwrap().to_string();
    let r = net::request("POST", &format!("{}/admin/api/accounts/redeem", run.base()), &[], Some(&format!(r#"{{"invite":"{inv}"}}"#)), SLOW).unwrap();
    let mkey = r.json().str_of("token").unwrap().to_string();
    let modc = run.conn(&mkey);
    let me = console::me(&modc.get("/admin/api/me").unwrap()).unwrap();
    assert_eq!(me.role, "moderator");
    let offers = access::offers(&me.role, false);
    assert!(offers.see && offers.tighten && !offers.loosen, "add and invite are not offered: {offers:?}");
    assert!(!access::offers(&me.role, true).tighten, "the server's list: read only");
    let path = access::session_allow_path(&sid);
    assert!(access::gate(&modc.get(&path).unwrap()).is_some(), "a moderator reads the list");
    let e = modc.post("/admin/api/session/allow", &access::allow_body(&sid, "invite", None, None)).unwrap_err();
    assert_eq!(access::list_err_key(&e), Some("app.access.err.notAllowed"), "{e:?}");
    // The moderator locks it; a stranger is turned away; unlocking is not theirs.
    modc.post("/admin/api/session/settings", &access::session_switch_body(&sid, Switch::Lock, true)).expect("a moderator locks");
    assert!(access::gate(&conn.get(&path).unwrap()).unwrap().locked);
    // The sessions list carries it in its rows: the mark shows before the session is opened.
    let row = |c: &admin::Conn| admin::sessions(&c.get("/admin/api/overview").unwrap(), &c.get("/v1/sessions?all=1").unwrap()).into_iter().find(|r| r.id == sid).unwrap();
    let r = row(&conn);
    assert!(r.locked && !r.allow_list, "{r:?}");
    assert_eq!(access::mark(r.locked, r.allow_list), Some("app.access.mark.locked"));
    let e = far_join(run.port, "198.51.100.30", &sid, "cli_new", &[]).unwrap_err();
    assert_eq!(e, "session-locked");
    assert_eq!(admin::limit_key(&admin::ApiErr { code: e, message: String::new(), data: Value::Null }), Some("app.access.err.sessionLocked"));
    let e = modc.post("/admin/api/session/settings", &access::session_switch_body(&sid, Switch::Lock, false)).unwrap_err();
    assert_eq!(access::list_err_key(&e), Some("app.access.err.notAllowed"));
    // The owner's key opens it again, and an invite made for the session is shown once.
    conn.post("/admin/api/session/settings", &access::session_switch_body(&sid, Switch::Lock, false)).expect("the owner unlocks");
    let ans = conn.post("/admin/api/session/allow", &access::allow_body(&sid, "invite", None, None)).unwrap();
    assert!(access::made_invite(&ans).is_some());
    assert!(far_join(run.port, "198.51.100.31", &sid, "cli_new", &[]).is_ok(), "unlocked: in");

    // A private session, reached the way its players do (by its code): the lock is what answers,
    // not "unknown session". (By id alone a private session stays hidden from another machine.)
    let made = conn.post("/v1/session", &Value::Obj(Obj::new().with("title", "Back room").with("visibility", "private").with("maxPlayers", 8i64))).unwrap();
    let (psid, pcode) = admin::created(&made).unwrap();
    conn.post("/admin/api/session/settings", &access::session_switch_body(&psid, Switch::Lock, true)).expect("locked");
    let e = far_join(run.port, "198.51.100.32", "", "cli_code", &[("code", pcode.as_str().into())]).unwrap_err();
    assert_eq!(e, "session-locked", "a stranger with the code meets the lock");
}

/// The content gate, from another machine: once a session is locked, its join code alone reads
/// nothing of it (403, said as the lock, never as a failure), the code beside the seat this app
/// reserved at its import reads as before, and the pre-join check hands the code out only to whoever
/// would get in (empty otherwise; the app keeps the code it was given).
#[test]
fn a_locked_sessions_code_reads_only_beside_the_apps_seat() {
    use eem_app::core::access::{self, Switch};
    use eem_app::core::{intent, session_file};
    let _home = HOME.lock().unwrap_or_else(|e| e.into_inner());
    let Some(run) = Run::start_with("cgate", true) else { return };
    let conn = run.conn(&run.lan.token().unwrap());
    // A session imported as new with a seat, as the Sessions page does: its client id and resume token.
    let arch = r#"{"v":1,"kind":"eem.history","format":1,"exportedAt":"2026-12-16T10:00:00.000Z","generator":"eem-app test","session":{"id":"gate_src","title":"Kept","topic":"","world":"Altis","map":"Altis","visibility":"public","createdAt":1797319800000,"revision":1,"compactedBefore":0},"authors":[{"key":"a1","name":"Archivist"}],"branches":[],"snapshots":[],"ops":[{"revision":1,"type":"entity.create","entityId":"box_1","author":"a1","timestamp":1797319800001,"payload":{"kind":"Object","class":"Land_CamoBox","position":[1,0,0],"rotation":[0,0,0],"attrs":{}}}]}"#;
    let client = intent::new_seat_client();
    let body = Value::Obj(Obj::new().with("archive", eem_common::json::parse(arch).unwrap()).with("sessionId", "gate_src").with("clientId", client.as_str()).with("name", "Me"));
    let r = net::request("POST", &format!("{}/v1/session/import", run.base()), &[("content-type", "application/json")], Some(&eem_common::json::stringify(&body)), SLOW).unwrap();
    let imp = session_file::imported(r.status, &r.json()).unwrap_or_else(|e| panic!("import: {} {e:?}", r.status));
    assert!(!imp.resume_token.is_empty() && !imp.code.is_empty(), "a reserved seat and a code");
    let seat = intent::Seat { session_id: imp.session_id.clone(), client_id: client.clone(), resume_token: imp.resume_token.clone(), creator_token: String::new(), code: imp.code.clone() };
    let far = |auth: &Auth, path: &str| {
        let c = Conn { base: run.base(), auth: auth.clone() };
        let mut h = c.headers();
        h.push(("cf-ray", "1-AMS"));
        h.push(("cf-connecting-ip", "198.51.100.40"));
        let r = net::request("GET", &format!("{}{}", run.base(), path), &h, None, SLOW).unwrap();
        admin::outcome(r.status, &r.json())
    };
    let alone = Auth::Code(imp.code.clone());
    let member = Auth::code_with(&imp.code.to_ascii_lowercase(), Some(&seat));
    assert!(matches!(member, Auth::Member { .. }), "the seat is found for its own code, whatever its case");
    let s = far(&alone, "/admin/api/session").expect("open: the code alone reads");
    assert_eq!(s.get("session").str_of("sessionId"), Some(imp.session_id.as_str()));

    conn.post("/admin/api/session/settings", &access::session_switch_body(&imp.session_id, Switch::Lock, true)).expect("locked");
    for path in ["/admin/api/session".to_string(), format!("/admin/api/presence?sessionId={}", imp.session_id)] {
        let e = far(&alone, &path).unwrap_err();
        assert_eq!((e.code.as_str(), access::read_err_key(&e)), ("session-locked", Some("app.access.err.readLocked")), "{path}");
    }
    let s = far(&member, "/admin/api/session").expect("the seat opens it");
    assert_eq!(s.get("session").str_of("sessionId"), Some(imp.session_id.as_str()));
    let r = {
        let c = Conn { base: run.base(), auth: member.clone() };
        let mut h = c.headers();
        h.push(("cf-ray", "1-AMS"));
        h.push(("cf-connecting-ip", "198.51.100.40"));
        net::request("GET", &format!("{}{}", run.base(), admin::Export::Backup.path(&imp.session_id)), &h, None, SLOW).unwrap()
    };
    assert_eq!(r.status, 200, "the export beside the seat: {}", String::from_utf8_lossy(&r.body[..r.body.len().min(200)]));

    // The pre-join check from another machine: no code for a caller the lock keeps out, the code
    // for the seat. The app then keeps the code it was given (jobs::join).
    let join = |extra: &str| {
        let r = net::request("POST", &format!("{}/v1/join", run.base()), &[("cf-ray", "1-AMS"), ("cf-connecting-ip", "198.51.100.41")], Some(&format!(r#"{{"code":"{}"{extra}}}"#, imp.code)), SLOW).unwrap();
        r.json()
    };
    let j = join("");
    assert_eq!((j.str_of("sessionId"), j.str_of("code")), (Some(imp.session_id.as_str()), Some("")), "{}", eem_common::json::stringify(&j));
    assert_eq!(access::join_warning(access::join_gates(&j), false, false), Some("app.access.join.locked"));
    assert_eq!(access::join_warning(access::join_gates(&j), false, true), None, "the app's own seat passes");
    let j = join(&format!(r#","clientId":"{}","resumeToken":"{}""#, client, imp.resume_token));
    assert_eq!(j.str_of("code"), Some(imp.code.as_str()), "the seat gets the code");
}
