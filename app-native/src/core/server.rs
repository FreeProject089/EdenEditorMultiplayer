//! The session server (eem-server, built from server-rs/): finding it, running one per PC, recording it in hosting.json.
//! Same rules as startLan in launcher/src/index.ts.
use super::hosting::{self, Store};
use super::{net, paths, sys};
use eem_common::json::{Obj, Value};
use std::collections::VecDeque;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub fn exe_name() -> &'static str {
    if cfg!(windows) {
        "eem-server.exe"
    } else {
        "eem-server"
    }
}

/// EEM_SERVER_BIN when it names a file, else next to this exe, in its bin\ folder, or
/// (development) server-rs/target/release.
pub fn find_binary() -> Option<PathBuf> {
    if let Some(p) = std::env::var_os("EEM_SERVER_BIN")
        .map(PathBuf::from)
        .filter(|p| p.is_file())
    {
        return Some(p);
    }
    let here = paths::exe_dir();
    let mut c = vec![here.join(exe_name()), here.join("bin").join(exe_name())];
    if let Some(r) = paths::repo_root() {
        c.push(
            r.join("server-rs")
                .join("target")
                .join("release")
                .join(exe_name()),
        );
    }
    c.into_iter().find(|p| p.is_file())
}

/// `EEM.exe --eem-server <args>`: the game's extension uses this when its mod has no bin\eem-server.exe.
/// The server runs as a child in this process's kill-on-close job, with the same arguments and environment.
pub fn passthrough(args: &[String]) -> i32 {
    let Some(bin) = find_binary() else {
        eprintln!("eem-server not found next to this program");
        return 2;
    };
    let mut c = Command::new(bin);
    c.args(args);
    match sys::spawn_owned(c) {
        Ok(mut ch) => ch.wait().ok().and_then(|s| s.code()).unwrap_or(1),
        Err(e) => {
            eprintln!("eem-server: {}", e);
            1
        }
    }
}

/// An EEM server process. When EEM.exe --eem-server runs one for the game, the listener is still its
/// eem-server child, so the app's own exe is never a match.
pub fn is_server_image(image: &str) -> bool {
    let i = image.to_ascii_lowercase();
    i == exe_name() || i == "eem-server" || i == "eem-server.exe"
}

pub fn token_file() -> PathBuf {
    paths::eem_home().join("admin.token")
}

/// The per-user admin token (envfile.ts ensureTokenFile): read it, or create 48 hex characters, mode 600.
pub fn ensure_token() -> std::io::Result<String> {
    let f = token_file();
    if let Ok(t) = std::fs::read_to_string(&f) {
        let t = t.trim().to_string();
        if t.len() >= 12 {
            return Ok(t);
        }
    }
    let t = sys::random_hex(24);
    if let Some(d) = f.parent() {
        std::fs::create_dir_all(d)?;
    }
    let mut o = std::fs::OpenOptions::new();
    o.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.mode(0o600);
    }
    std::io::Write::write_all(&mut o.open(&f)?, format!("{}\n", t).as_bytes())?;
    Ok(t)
}

/// Which admin token opens the server on this PC. The app's own child: the token it was started with.
/// A server another program owns (the game's, recorded in hosting.json): the token in the file its owner
/// names, `local-server.token` for the game, and nothing else. Using the app's own `admin.token` there
/// was the "The server refused this token" of a server started from the game. No owner on record (a
/// hand-started server): the per-user `admin.token`, which a plain local eem-server reads too.
pub fn pick_token(
    own: Option<String>,
    live: Option<&hosting::Hosting>,
    me: u32,
    fallback: impl FnOnce() -> Option<String>,
) -> Option<String> {
    if own.is_some() {
        return own;
    }
    match live {
        Some(h) if !h.owner.is_empty() && h.server.state == "running" => {
            if h.owner == "app" && h.pid == me {
                return None;
            }
            hosting::adopt_token(&h.server.token_file)
        }
        _ => fallback(),
    }
}

pub type Log = Arc<Mutex<VecDeque<String>>>;

fn push_log(log: &Log, line: &str, token: &str) {
    let mut l = line.to_string();
    if !token.is_empty() && l.contains(token) {
        l = l.replace(token, "***");
    }
    if l.chars().count() > 400 {
        l = l.chars().take(400).collect::<String>() + "...";
    }
    if let Ok(mut g) = log.lock() {
        g.push_back(l);
        while g.len() > 300 {
            g.pop_front();
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Outcome {
    Started { port: u16, moved_from: Option<u16> },
    Attached { owner: String, port: u16 },
}

pub struct Lan {
    pub store: Store,
    pub data: PathBuf,
    child: Option<Child>,
    port: u16,
    attached: Option<(String, u16)>,
    token: String,
    token_for_others: String,
    pub log: Log,
    /// The server is started for a cloudflared tunnel of this app: it is told so (EEM_TUNNEL), and
    /// only then believes cloudflared's cf-* headers (server-rs limits.rs `tunnel_declared`). The
    /// server reads it once at start: a tunnel opened later on a server started without it works,
    /// but every tunnel client shares one limiter key until the server restarts.
    pub tunnel: bool,
}

/// The environment of a server the app starts: its admin key and port, and the tunnel declaration
/// when a cloudflared tunnel of this app will point at it.
pub fn server_env(token: &str, port: u16, tunnel: bool) -> Vec<(&'static str, String)> {
    let mut e = vec![("EEM_ADMIN_TOKEN", token.to_string()), ("EEM_PORT", port.to_string())];
    if tunnel {
        e.push(("EEM_TUNNEL", "cloudflared".to_string()));
    }
    e
}

impl Lan {
    pub fn new(store: Store, data: PathBuf) -> Lan {
        Lan {
            store,
            data,
            child: None,
            port: 0,
            attached: None,
            token: String::new(),
            token_for_others: String::new(),
            log: Arc::new(Mutex::new(VecDeque::new())),
            tunnel: false,
        }
    }

    pub fn ours(&mut self) -> bool {
        self.alive()
    }

    fn alive(&mut self) -> bool {
        match self.child.as_mut().map(|c| c.try_wait()) {
            Some(Ok(None)) => true,
            Some(_) => {
                self.child = None;
                self.port = 0;
                self.publish(None);
                false
            }
            None => false,
        }
    }

    /// The port of the server this app uses: its own child, or the one it attached to.
    pub fn port(&mut self) -> Option<u16> {
        if self.alive() {
            return Some(self.port);
        }
        self.attached.as_ref().map(|a| a.1)
    }

    /// The admin token for the server in use (ours, or adopted from the file its owner names).
    pub fn token(&self) -> Option<String> {
        (!self.token.is_empty()).then(|| self.token.clone())
    }

    /// The admin token of the server running on this PC, whoever started it. See pick_token.
    pub fn admin_token(&mut self) -> Option<String> {
        let own = if self.alive() { self.token() } else { None };
        let (h, stale) = self.store.live(sys::pid_alive, net::local_health);
        // After a new admin key (from this app or a key file read again), the newest one.
        pick_token(
            own,
            if stale { None } else { Some(&h) },
            std::process::id(),
            || hosting::adopt_token(&token_file().to_string_lossy()),
        )
        .map(|t| super::admin::key_now(&t))
    }

    pub fn log_lines(&self) -> Vec<String> {
        self.log
            .lock()
            .map(|g| g.iter().cloned().collect())
            .unwrap_or_default()
    }

    fn publish(&self, state: Option<&str>) {
        let pid = std::process::id();
        let port = self.port;
        let tf = self.token_for_others.clone();
        let _ = self.store.update(|h| match state {
            Some(st) => {
                h.owner = "app".into();
                h.pid = pid;
                h.server = hosting::Server {
                    state: st.into(),
                    port,
                    lan_addrs: net::lan_ips(),
                    token_file: tf,
                };
                if h.mode.is_empty() {
                    h.mode = "lan".into();
                }
            }
            None => {
                if h.owner == "app" && h.pid == pid {
                    h.owner.clear();
                    h.pid = 0;
                    h.server = hosting::Server {
                        state: "stopped".into(),
                        ..Default::default()
                    };
                    h.tunnel = hosting::Tunnel {
                        state: "stopped".into(),
                        ..Default::default()
                    };
                }
            }
        });
    }

    /// Tell the server in use where else it is reached (`slot`: "tunnel" or "public", "" takes it
    /// back), so that a member coming back through that address keeps the seat they had
    /// (docs/dev/protocol.md, `seat.prove`). Only addresses that lead to this very server: members
    /// are sent there with what opens their seat. False when it took nothing (an older server: a
    /// member back through a new address joins as a new one, as before).
    pub fn tell_address(&mut self, slot: &str, url: &str) -> bool {
        let (Some(port), Some(key)) = (self.port(), self.admin_token()) else { return false };
        let body = Value::Obj(Obj::new().with("slot", slot).with("url", url));
        net::post_json(&format!("http://127.0.0.1:{}/admin/api/address", port), &body, Some(&key), Duration::from_secs(3))
            .map(|(status, _)| status == 200)
            .unwrap_or(false)
    }

    pub fn set_tunnel(&self, state: &str, url: &str, error: &str) {
        let pid = std::process::id();
        let _ = self.store.update(|h| {
            if (h.owner == "app" && h.pid == pid) || state == "stopped" {
                h.tunnel = hosting::Tunnel {
                    state: state.into(),
                    url: url.into(),
                    error: error.into(),
                };
                if state == "up" {
                    h.mode = "tunnel".into();
                } else if h.mode == "tunnel" {
                    h.mode = "lan".into();
                }
            }
        });
    }

    /// One server per PC: attach to a live one (the game's, another app's, or an unrecorded EEM on the port),
    /// else start ours on the wanted port, or on the next free one up to +10 when a non-EEM program holds it.
    pub fn start(
        &mut self,
        wanted: u16,
        bin: Option<&Path>,
        ready: Duration,
    ) -> Result<Outcome, (String, String)> {
        if self.alive() {
            // Kept after a firewall-prompt timeout: it may answer now.
            if !net::local_health(self.port) {
                return Err((
                    "lan-firewall".into(),
                    format!("no answer on port {} yet", self.port),
                ));
            }
            if self.store.read().server.state != "running" {
                self.publish(Some("running"));
            }
            return Ok(Outcome::Started {
                port: self.port,
                moved_from: None,
            });
        }
        let (h, stale) = self.store.live(sys::pid_alive, net::local_health);
        let me = std::process::id();
        if !h.owner.is_empty()
            && !(h.owner == "app" && h.pid == me)
            && h.server.state == "running"
            && h.server.port != 0
        {
            self.attached = Some((h.owner.clone(), h.server.port));
            if let Some(t) = hosting::adopt_token(&h.server.token_file) {
                self.token = t;
            }
            return Ok(Outcome::Attached {
                owner: h.owner,
                port: h.server.port,
            });
        }
        if stale {
            self.store.clear_stale();
        }
        let mut port = wanted;
        let mut moved = None;
        if !net::port_free(port) {
            if net::local_health(port) {
                self.attached = Some(("other".into(), port));
                return Ok(Outcome::Attached {
                    owner: "other".into(),
                    port,
                });
            }
            let next =
                (port.saturating_add(1)..=port.saturating_add(10)).find(|p| net::port_free(*p));
            match next {
                Some(n) => {
                    moved = Some(port);
                    port = n;
                }
                None => {
                    return Err((
                        "lan-no-free-port".into(),
                        format!(
                            "ports {}-{} are all used by other programs",
                            port,
                            port.saturating_add(10)
                        ),
                    ))
                }
            }
        }
        let bin = bin
            .map(Path::to_path_buf)
            .or_else(find_binary)
            .ok_or_else(|| ("no-server-binary".to_string(), exe_name().to_string()))?;
        match ensure_token() {
            Ok(t) => {
                self.token = t;
                self.token_for_others = token_file().to_string_lossy().to_string();
            }
            // The token file cannot be written: run with a token only this process knows. The
            // server still starts, but nobody else can adopt it for admin calls.
            Err(_) => {
                self.token = sys::random_hex(18);
                self.token_for_others.clear();
            }
        }
        let data = self.data.join("lan-server");
        let _ = std::fs::create_dir_all(&data);
        let mut c = Command::new(&bin);
        c.args([
            "--lan",
            "--port",
            &port.to_string(),
            "--data",
            &data.to_string_lossy(),
        ])
        .envs(server_env(&self.token, port, self.tunnel))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
        if let Some(d) = bin.parent() {
            c.current_dir(d);
        }
        let mut child =
            sys::spawn_owned(c).map_err(|e| ("lan-spawn-failed".to_string(), e.to_string()))?;
        if let Ok(mut g) = self.log.lock() {
            g.clear();
        }
        for s in [
            child
                .stdout
                .take()
                .map(|s| Box::new(s) as Box<dyn std::io::Read + Send>),
            child
                .stderr
                .take()
                .map(|s| Box::new(s) as Box<dyn std::io::Read + Send>),
        ]
        .into_iter()
        .flatten()
        {
            let log = self.log.clone();
            let tok = self.token.clone();
            std::thread::spawn(move || {
                for line in BufReader::new(s).lines() {
                    match line {
                        Ok(l) if !l.is_empty() => push_log(&log, &l, &tok),
                        Ok(_) => {}
                        Err(_) => break,
                    }
                }
            });
        }
        self.child = Some(child);
        self.port = port;
        self.attached = None;
        self.publish(Some("starting"));
        let t0 = Instant::now();
        loop {
            if net::local_health(port) {
                // The answer may come from another server that won the port race. Ours then
                // exits on the bind error, so give it a moment and check it is still alive.
                std::thread::sleep(Duration::from_millis(400));
                if !self.alive() {
                    return Err((
                        "lan-exited".into(),
                        format!(
                            "the server process exited: port {} is probably used by another server",
                            port
                        ),
                    ));
                }
                self.publish(Some("running"));
                return Ok(Outcome::Started {
                    port,
                    moved_from: moved,
                });
            }
            if !self.alive() {
                return Err((
                    "lan-exited".into(),
                    format!(
                        "the server process exited (is port {} already in use?)",
                        port
                    ),
                ));
            }
            if t0.elapsed() > ready {
                // Alive but silent: on Windows almost always the firewall prompt. The child is kept.
                return Err(("lan-firewall".into(), format!("no answer on port {} yet: if Windows asks, allow eem-server on private networks", port)));
            }
            std::thread::sleep(Duration::from_millis(250));
        }
    }

    /// Stop the EEM server another program started on this PC (the game's, usually), at the user's
    /// request: the process listening on its port is ended, but only when it is an eem-server. The
    /// game then finds its server gone and its record stale, as after a crash. Err(code):
    /// "not-running", "unknown-process" (cannot tell what listens), "not-eem:<image>", "refused".
    pub fn stop_foreign(&mut self) -> Result<u16, String> {
        let (h, stale) = self.store.live(sys::pid_alive, net::local_health);
        let port = self
            .attached
            .as_ref()
            .map(|a| a.1)
            .or((!stale && h.server.state == "running" && h.server.port > 0).then_some(h.server.port))
            .ok_or_else(|| "not-running".to_string())?;
        let pid = sys::listener_pid(port).ok_or_else(|| "unknown-process".to_string())?;
        let image = sys::process_image(pid).unwrap_or_default();
        if !is_server_image(&image) {
            return Err(format!("not-eem:{}", image));
        }
        if !sys::terminate(pid) {
            return Err("refused".into());
        }
        self.attached = None;
        hosting::wait_until(Duration::from_secs(5), || !net::local_health(port));
        self.store.clear_stale();
        Ok(port)
    }

    /// Who holds `port`, for a message when it is taken: (pid, program), when Windows says.
    pub fn port_holder(port: u16) -> Option<(u32, String)> {
        let pid = sys::listener_pid(port)?;
        Some((pid, sys::process_image(pid).unwrap_or_default()))
    }

    /// Stop our child (an attached server is someone else's: detach only). True when something was running.
    pub fn stop(&mut self) -> bool {
        let was_attached = self.attached.take().is_some();
        let Some(mut c) = self.child.take() else {
            return was_attached;
        };
        let _ = c.kill();
        let _ = c.wait();
        self.port = 0;
        self.publish(None);
        true
    }
}

impl Drop for Lan {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_server_started_for_the_tunnel_is_told_so() {
        let plain = server_env("k", 8090, false);
        assert!(plain.iter().all(|(k, _)| *k != "EEM_TUNNEL"), "no tunnel: cf-* headers are not believed");
        let t = server_env("k", 8090, true);
        assert!(t.contains(&("EEM_TUNNEL", "cloudflared".to_string())));
        assert!(t.contains(&("EEM_ADMIN_TOKEN", "k".to_string())) && t.contains(&("EEM_PORT", "8090".to_string())));
    }

    use super::*;

    // Intent of the launcher's startLan tests: attach to a live owner instead of starting a second server,
    // and never kill a server that is not ours.
    #[test]
    fn attaches_to_a_live_owner_and_never_stops_it() {
        let dir = std::env::temp_dir().join(format!("eem-native-lan-{}", sys::random_hex(4)));
        let store = Store::new(&dir);
        // A server that answers /v1/health, recorded as the game's, with this test's own pid (alive).
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for s in l.incoming().flatten() {
                let mut s = s;
                let mut b = [0u8; 1024];
                let _ = std::io::Read::read(&mut s, &mut b);
                let _ = std::io::Write::write_all(
                    &mut s,
                    b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}",
                );
            }
        });
        store
            .update(|h| {
                h.owner = "game".into();
                h.pid = std::process::id();
                h.server = hosting::Server {
                    state: "running".into(),
                    port,
                    lan_addrs: vec![],
                    token_file: String::new(),
                };
            })
            .unwrap();
        let mut lan = Lan::new(Store::new(&dir), dir.clone());
        let r = lan
            .start(
                8090,
                Some(Path::new("does-not-exist.exe")),
                Duration::from_secs(1),
            )
            .unwrap();
        assert_eq!(
            r,
            Outcome::Attached {
                owner: "game".into(),
                port
            }
        );
        assert_eq!(lan.port(), Some(port));
        assert!(lan.stop(), "detaches");
        assert_eq!(
            Store::new(&dir).read().owner,
            "game",
            "the game's record is left alone"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn missing_binary_is_reported() {
        let dir = std::env::temp_dir().join(format!("eem-native-lan-{}", sys::random_hex(4)));
        let mut lan = Lan::new(Store::new(&dir), dir.clone());
        let free = (40000..40100).find(|p| net::port_free(*p)).unwrap();
        std::env::set_var("EEM_SERVER_BIN", dir.join("nope.exe"));
        let e = lan
            .start(free, Some(&dir.join("nope.exe")), Duration::from_secs(1))
            .unwrap_err();
        std::env::remove_var("EEM_SERVER_BIN");
        assert_eq!(e.0, "lan-spawn-failed");
        let _ = std::fs::remove_dir_all(&dir);
    }
    /// One healthy fake server on 127.0.0.1: answers /v1/health. Returns its port.
    fn healthy() -> u16 {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for mut s in l.incoming().flatten() {
                let mut b = [0u8; 1024];
                let _ = std::io::Read::read(&mut s, &mut b);
                let _ = std::io::Write::write_all(&mut s, b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}");
            }
        });
        port
    }

    // The contract with the extension (AGENTS.md 4.25): a hosting.json exactly as eem_extension.cpp
    // hostJson() writes it for a server the game started, with its tokenFile. The app must open that
    // server with the game's local-server.token, never with its own admin.token, without starting
    // or attaching anything first (the Sessions page's Connect).
    #[test]
    fn a_server_the_game_started_is_opened_with_the_games_token() {
        let dir = std::env::temp_dir().join(format!("eem-native-door-{}", sys::random_hex(4)));
        std::fs::create_dir_all(&dir).unwrap();
        let port = healthy();
        let game_tok = dir.join("local-server.token");
        std::fs::write(&game_tok, "0123456789abcdef0123456789abcdef\r\n").unwrap();
        let tf = game_tok.to_string_lossy().replace('\\', "\\\\");
        let text = format!(
            "{{\n  \"v\": 1,\n  \"owner\": \"game\",\n  \"pid\": {},\n  \"server\": {{\"state\": \"running\", \"port\": {}, \"lanAddrs\": [\"192.168.1.20\"], \"tokenFile\": \"{}\"}},\n  \"tunnel\": {{\"state\": \"stopped\", \"url\": \"\", \"error\": \"\"}},\n  \"shared\": {{\"url\": \"\"}},\n  \"mode\": \"lan\",\n  \"session\": {{\"id\": \"\", \"code\": \"\", \"title\": \"\"}},\n  \"updatedAt\": 1797267619638\n}}\n",
            std::process::id(),
            port,
            tf
        );
        std::fs::write(dir.join("hosting.json"), text).unwrap();
        let store = Store::new(&dir);
        let (h, stale) = store.live(sys::pid_alive, net::local_health);
        assert!(!stale);
        assert_eq!((h.owner.as_str(), h.server.port), ("game", port));
        let app_tok = || Some("the-apps-own-admin-token".to_string());
        assert_eq!(
            pick_token(None, Some(&h), 1, app_tok).as_deref(),
            Some("0123456789abcdef0123456789abcdef"),
            "the game's token, read from the file it names"
        );
        let mut lan = Lan::new(Store::new(&dir), dir.clone());
        assert_eq!(lan.admin_token().as_deref(), Some("0123456789abcdef0123456789abcdef"));
        // A token file with another name is never read, even if hosting.json points at it.
        let mut odd = h.clone();
        odd.server.token_file = dir.join("secrets.txt").to_string_lossy().to_string();
        assert_eq!(pick_token(None, Some(&odd), 1, app_tok), None);
        // Our own running child wins; our own stale record gives nothing; nobody on record: admin.token.
        assert_eq!(pick_token(Some("mine-123456789".into()), Some(&h), 1, app_tok).as_deref(), Some("mine-123456789"));
        let mut ours = h.clone();
        ours.owner = "app".into();
        ours.pid = 7;
        assert_eq!(pick_token(None, Some(&ours), 7, app_tok), None);
        assert_eq!(pick_token(None, None, 7, app_tok).as_deref(), Some("the-apps-own-admin-token"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
