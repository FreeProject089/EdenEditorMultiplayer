//! %LOCALAPPDATA%\EEM\hosting.json: one EEM server and one tunnel per PC, shared with the game's extension.
//! Format and rules: extension/EEM_EXTENSION_SPEC.md "Hosting"; same writer rules as launcher/src/hosting.ts.
use super::paths;
use eem_common::json::{self, Obj, Value};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

#[derive(Clone, Debug, PartialEq, Default)]
pub struct Server {
    pub state: String,
    pub port: u16,
    pub lan_addrs: Vec<String>,
    pub token_file: String,
}
#[derive(Clone, Debug, PartialEq, Default)]
pub struct Tunnel {
    pub state: String,
    pub url: String,
    pub error: String,
}
#[derive(Clone, Debug, PartialEq, Default)]
pub struct Session {
    pub id: String,
    pub code: String,
    pub title: String,
}
#[derive(Clone, Debug, PartialEq)]
pub struct Hosting {
    pub owner: String,
    pub pid: u32,
    pub server: Server,
    pub tunnel: Tunnel,
    pub shared_url: String,
    pub mode: String,
    pub session: Session,
    pub updated_at: f64,
}

impl Default for Hosting {
    fn default() -> Self {
        Hosting {
            owner: String::new(),
            pid: 0,
            server: Server {
                state: "stopped".into(),
                ..Default::default()
            },
            tunnel: Tunnel {
                state: "stopped".into(),
                ..Default::default()
            },
            shared_url: String::new(),
            mode: String::new(),
            session: Session::default(),
            updated_at: 0.0,
        }
    }
}

const FILE: &str = "hosting.json";
const LOCK: &str = "hosting.lock";
const LOCK_STALE_MS: i64 = 5000;

// Length in UTF-16 units, as JS `.length` counts, so the limits match launcher/src/hosting.ts.
fn s_of(v: &Value, max: usize, ok: impl Fn(&str) -> bool) -> String {
    match v.as_str() {
        Some(s) if s.encode_utf16().count() <= max && ok(s) => s.to_string(),
        _ => String::new(),
    }
}

pub fn is_tunnel_url(s: &str) -> bool {
    let Some(rest) = s.strip_prefix("wss://") else {
        return false;
    };
    let Some(name) = rest.strip_suffix(".trycloudflare.com") else {
        return false;
    };
    let parts: Vec<&str> = name.split('-').collect();
    parts.len() >= 2
        && parts.iter().all(|p| {
            !p.is_empty()
                && p.bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        })
}

fn is_ipv4(s: &str) -> bool {
    let p: Vec<&str> = s.split('.').collect();
    p.len() == 4
        && p.iter().all(|x| {
            !x.is_empty()
                && x.len() <= 3
                && x.bytes().all(|b| b.is_ascii_digit())
                && x.parse::<u32>().map(|n| n <= 255).unwrap_or(false)
        })
}

/// A ws:// or wss:// address without credentials, or "".
pub fn clean_ws_url(v: &Value) -> String {
    let s = s_of(v, 200, |_| true);
    if s.is_empty() {
        return String::new();
    }
    match super::url::Url::parse(&s) {
        Some(u) if u.scheme == "ws" || u.scheme == "wss" => u.base(),
        _ => String::new(),
    }
}

fn int_in(v: &Value, lo: i64, hi: i64) -> Option<i64> {
    v.as_int().filter(|n| *n >= lo && *n <= hi)
}

/// A file written by the other side or by hand: every field validated, unknown ones dropped.
pub fn sanitize(j: &Value) -> Hosting {
    let mut out = Hosting::default();
    if !j.is_obj() {
        return out;
    }
    let s = j.get("server");
    let t = j.get("tunnel");
    let se = j.get("session");
    out.owner = match j.str_of("owner") {
        Some(o @ ("app" | "game")) => o.into(),
        _ => String::new(),
    };
    out.pid = int_in(j.get("pid"), 1, u32::MAX as i64).unwrap_or(0) as u32;
    out.server.state = match s.str_of("state") {
        Some(x @ ("starting" | "running")) => x.into(),
        _ => "stopped".into(),
    };
    out.server.port = int_in(s.get("port"), 1, 65535).unwrap_or(0) as u16;
    out.server.lan_addrs = s
        .get("lanAddrs")
        .as_arr()
        .map(|a| {
            a.iter()
                .map(|x| s_of(x, 15, is_ipv4))
                .filter(|x| !x.is_empty())
                .take(8)
                .collect()
        })
        .unwrap_or_default();
    out.server.token_file = s_of(s.get("tokenFile"), 400, |_| true);
    out.tunnel.state = match t.str_of("state") {
        Some(x @ ("starting" | "up" | "failed")) => x.into(),
        _ => "stopped".into(),
    };
    out.tunnel.url = t
        .str_of("url")
        .filter(|u| is_tunnel_url(u))
        .unwrap_or("")
        .to_string();
    out.tunnel.error = s_of(t.get("error"), 40, |x| {
        x.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
    });
    out.shared_url = clean_ws_url(j.get("shared").get("url"));
    out.mode = match j.str_of("mode") {
        Some(m @ ("lan" | "tunnel" | "shared")) => m.into(),
        _ => String::new(),
    };
    out.session.id = s_of(se.get("id"), 64, |x| {
        x.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    });
    out.session.code = s_of(se.get("code"), 16, |x| {
        x.bytes().all(|b| b.is_ascii_alphanumeric())
    });
    out.session.title = s_of(se.get("title"), 80, |_| true)
        .chars()
        .map(|c| if (c as u32) < 0x20 { ' ' } else { c })
        .collect();
    out.updated_at = j
        .get("updatedAt")
        .as_f64()
        .filter(|n| n.is_finite())
        .unwrap_or(0.0);
    out
}

impl Hosting {
    /// Field order as JSON.stringify writes the Node object (and the extension expects).
    pub fn to_value(&self) -> Value {
        let server = Obj::new()
            .with("state", self.server.state.as_str())
            .with("port", self.server.port as u32)
            .with(
                "lanAddrs",
                Value::Arr(
                    self.server
                        .lan_addrs
                        .iter()
                        .map(|a| Value::from(a.as_str()))
                        .collect(),
                ),
            )
            .with("tokenFile", self.server.token_file.as_str());
        let tunnel = Obj::new()
            .with("state", self.tunnel.state.as_str())
            .with("url", self.tunnel.url.as_str())
            .with("error", self.tunnel.error.as_str());
        let session = Obj::new()
            .with("id", self.session.id.as_str())
            .with("code", self.session.code.as_str())
            .with("title", self.session.title.as_str());
        Value::Obj(
            Obj::new()
                .with("v", 1)
                .with("owner", self.owner.as_str())
                .with("pid", self.pid)
                .with("server", server)
                .with("tunnel", tunnel)
                .with("shared", Obj::new().with("url", self.shared_url.as_str()))
                .with("mode", self.mode.as_str())
                .with("session", session)
                .with("updatedAt", self.updated_at),
        )
    }

    /// The share addresses, best first: tunnel, shared server, then each LAN address (as hosting.invite).
    pub fn invite(&self) -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        if self.tunnel.state == "up" && !self.tunnel.url.is_empty() {
            out.push(self.tunnel.url.clone());
        }
        if !self.shared_url.is_empty() {
            out.push(self.shared_url.clone());
        }
        if self.server.state == "running" && self.server.port != 0 {
            for a in &self.server.lan_addrs {
                out.push(format!("ws://{}:{}", a, self.server.port));
            }
        }
        let mut seen = Vec::new();
        out.retain(|x| {
            if seen.contains(x) {
                false
            } else {
                seen.push(x.clone());
                true
            }
        });
        out
    }

    fn clear_running(&mut self) {
        self.owner.clear();
        self.pid = 0;
        self.server = Server {
            state: "stopped".into(),
            ..Default::default()
        };
        self.tunnel = Tunnel {
            state: "stopped".into(),
            ..Default::default()
        };
    }
}

pub struct Store {
    pub dir: PathBuf,
}

impl Store {
    pub fn new(dir: impl Into<PathBuf>) -> Store {
        Store { dir: dir.into() }
    }
    pub fn default_store() -> Store {
        Store::new(paths::local_app_data().join("EEM"))
    }
    pub fn file(&self) -> PathBuf {
        self.dir.join(FILE)
    }

    pub fn read(&self) -> Hosting {
        match paths::read_text(&self.file()).and_then(|t| json::parse(&t).ok()) {
            Some(v) => sanitize(&v),
            None => Hosting::default(),
        }
    }

    fn with_lock<T>(&self, f: impl FnOnce() -> T) -> T {
        let _ = std::fs::create_dir_all(&self.dir);
        let lock = self.dir.join(LOCK);
        let mut held = false;
        for _ in 0..50 {
            match std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&lock)
            {
                Ok(_) => {
                    held = true;
                    break;
                }
                Err(_) => {
                    let age = paths::now_ms() - paths::mtime_ms(&lock);
                    if lock.exists() && age > LOCK_STALE_MS {
                        let _ = std::fs::remove_file(&lock);
                        continue;
                    }
                    std::thread::sleep(Duration::from_millis(20));
                }
            }
        }
        // After about a second without the lock, `f` runs anyway, unlocked. A lock only counts as
        // stale after LOCK_STALE_MS (5 s), so for 5 s after a writer crashes, the others write without it.
        let r = f();
        if held {
            let _ = std::fs::remove_file(&lock);
        }
        r
    }

    /// Read, change, write under the lock, so the app and the game never lose each other's fields.
    pub fn update(&self, f: impl FnOnce(&mut Hosting)) -> std::io::Result<Hosting> {
        self.with_lock(|| {
            let mut h = self.read();
            f(&mut h);
            h.updated_at = paths::now_ms() as f64;
            // Through sanitize on the way out too: the file never holds what a reader would drop.
            let clean = sanitize(&h.to_value());
            let text = json::stringify_pretty(&clean.to_value());
            paths::write_atomic(&self.file(), text.as_bytes())?;
            Ok(clean)
        })
    }

    /// The file as it really is: an owner whose pid is dead, or whose running server is silent, is stale.
    pub fn live(
        &self,
        alive: impl Fn(u32) -> bool,
        answers: impl Fn(u16) -> bool,
    ) -> (Hosting, bool) {
        let mut h = self.read();
        let mut stale = false;
        if !h.owner.is_empty() {
            if !alive(h.pid) {
                stale = true;
            } else if h.server.state == "running" && !answers(h.server.port) {
                stale = true;
            }
        }
        if stale {
            h.clear_running();
        }
        (h, stale)
    }

    /// Clear a stale owner on disk (the next writer would do it anyway).
    pub fn clear_stale(&self) {
        let _ = self.update(|h| h.clear_running());
    }
}

/// The token of a server we attach to, read from the file its owner names (never from hosting.json).
pub fn adopt_token(file: &str) -> Option<String> {
    let p = Path::new(file);
    let name = p.file_name()?.to_string_lossy().to_lowercase();
    if name != "admin.token" && name != "local-server.token" {
        return None;
    }
    let t = std::fs::read_to_string(p).ok()?.trim().to_string();
    let ok = (12..=128).contains(&t.len())
        && t.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
    ok.then_some(t)
}

/// Wait until `f` is true or the time is up.
pub fn wait_until(limit: Duration, mut f: impl FnMut() -> bool) -> bool {
    let t0 = Instant::now();
    while t0.elapsed() < limit {
        if f() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(150));
    }
    f()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!(
            "eem-native-{}-{}",
            tag,
            crate::core::sys::random_hex(4)
        ));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn every_field_is_validated() {
        let v = json::parse(r#"{"owner":"evil","pid":-3,"server":{"state":"running","port":99999,"lanAddrs":["10.0.0.2","not an ip","1.2.3.4; rm","999.1.1.1"]},"tunnel":{"state":"up","url":"wss://evil.example.com"},"shared":{"url":"wss://user:pw@x.org"},"mode":"boss","session":{"code":"AB-12"}}"#).unwrap();
        let s = sanitize(&v);
        assert_eq!(s.owner, "");
        assert_eq!(s.pid, 0);
        assert_eq!(s.server.port, 0);
        assert_eq!(s.server.lan_addrs, vec!["10.0.0.2"]);
        assert_eq!(s.tunnel.url, "");
        assert_eq!(s.shared_url, "");
        assert_eq!(s.mode, "");
        assert_eq!(s.session.code, "");
    }

    #[test]
    fn invite_order_is_tunnel_shared_lan() {
        let mut h = Hosting::default();
        h.server = Server {
            state: "running".into(),
            port: 8090,
            lan_addrs: vec!["192.168.1.20".into(), "10.0.0.5".into()],
            token_file: String::new(),
        };
        h.tunnel = Tunnel {
            state: "up".into(),
            url: "wss://able-baker-charlie.trycloudflare.com".into(),
            error: String::new(),
        };
        h.shared_url = "wss://eem.example.org".into();
        assert_eq!(
            h.invite(),
            vec![
                "wss://able-baker-charlie.trycloudflare.com",
                "wss://eem.example.org",
                "ws://192.168.1.20:8090",
                "ws://10.0.0.5:8090"
            ]
        );
    }

    #[test]
    fn store_lock_stale_and_corrupt_file() {
        let dir = tmp("hosting");
        let st = Store::new(&dir);
        st.update(|h| {
            h.owner = "game".into();
            h.pid = 4242;
            h.server = Server {
                state: "running".into(),
                port: 8090,
                lan_addrs: vec!["192.168.1.20".into()],
                token_file: String::new(),
            };
        })
        .unwrap();
        st.update(|h| {
            h.session = Session {
                id: "sess_1".into(),
                code: "ABC123".into(),
                title: "Op".into(),
            }
        })
        .unwrap();
        assert_eq!(
            st.read().server.port,
            8090,
            "a second writer keeps the first one's fields"
        );
        assert!(!dir.join(LOCK).exists(), "the lock is released");
        assert!(!std::fs::read_dir(&dir).unwrap().any(|e| e
            .unwrap()
            .file_name()
            .to_string_lossy()
            .ends_with(".tmp")));
        assert!(
            !st.live(|p| p == 4242, |_| true).1,
            "live owner, answering server"
        );
        assert!(st.live(|p| p == 4242, |_| false).1, "silent server: stale");
        let (dead, stale) = st.live(|_| false, |_| true);
        assert!(
            stale
                && dead.owner.is_empty()
                && dead.server.state == "stopped"
                && dead.session.code == "ABC123"
        );
        // a lock left by a crashed writer is taken over
        std::fs::write(dir.join(LOCK), "1").unwrap();
        let old = std::time::SystemTime::now() - Duration::from_secs(60);
        std::fs::File::options()
            .write(true)
            .open(dir.join(LOCK))
            .unwrap()
            .set_modified(old)
            .unwrap();
        st.update(|h| h.mode = "lan".into()).unwrap();
        assert_eq!(st.read().mode, "lan");
        std::fs::write(st.file(), "{not json").unwrap();
        assert_eq!(st.read().owner, "", "a corrupt file reads as empty");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn written_like_node() {
        let dir = tmp("hosting-bytes");
        let st = Store::new(&dir);
        st.update(|h| {
            h.owner = "app".into();
            h.pid = 77;
            h.server = Server {
                state: "running".into(),
                port: 8090,
                lan_addrs: vec!["192.168.1.20".into()],
                token_file: "C:\\x\\admin.token".into(),
            };
            h.mode = "lan".into();
        })
        .unwrap();
        let text = std::fs::read_to_string(st.file()).unwrap();
        let mut h = st.read();
        h.updated_at = 1.0;
        let expect = "{\n  \"v\": 1,\n  \"owner\": \"app\",\n  \"pid\": 77,\n  \"server\": {\n    \"state\": \"running\",\n    \"port\": 8090,\n    \"lanAddrs\": [\n      \"192.168.1.20\"\n    ],\n    \"tokenFile\": \"C:\\\\x\\\\admin.token\"\n  },\n  \"tunnel\": {\n    \"state\": \"stopped\",\n    \"url\": \"\",\n    \"error\": \"\"\n  },\n  \"shared\": {\n    \"url\": \"\"\n  },\n  \"mode\": \"lan\",\n  \"session\": {\n    \"id\": \"\",\n    \"code\": \"\",\n    \"title\": \"\"\n  },\n  \"updatedAt\": 1\n}";
        assert_eq!(json::stringify_pretty(&h.to_value()), expect);
        assert!(text.starts_with("{\n  \"v\": 1,\n  \"owner\": \"app\""));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The hosting.json the game writes, rebuilt in the layout of the extension's hostJson()
    /// (eem_extension.cpp: key order, spacing, one-line objects) from the values of a real run as a
    /// problem report kept them (owner, pid, mode, port, two LAN addresses, a tunnel up; the report
    /// masks addresses, ids and the token path, filled here with stand-ins). The app reads every field,
    /// finds the game's token through tokenFile (never in hosting.json itself), keeps a live game
    /// owner, and offers the tunnel first, then each LAN address.
    #[test]
    fn the_app_reads_the_hosting_file_the_game_writes() {
        let dir = tmp("gamefile");
        let tok_file = dir.join("local-server.token");
        let token = "g4m3t0k3n_0123456789abcdefABCDEF";
        std::fs::write(&tok_file, format!("{}\r\n", token)).unwrap();
        let raw = include_str!("../../tests/fixtures/hosting.game.json")
            .replace("{TOKEN_FILE}", &tok_file.display().to_string().replace('\\', "\\\\"));
        std::fs::write(dir.join(FILE), &raw).unwrap();
        let st = Store::new(&dir);
        let h = st.read();
        assert_eq!((h.owner.as_str(), h.pid, h.mode.as_str()), ("game", 31096, "lan"));
        assert_eq!((h.server.state.as_str(), h.server.port), ("running", 8090));
        assert_eq!(h.server.lan_addrs, vec!["192.168.1.20", "10.0.0.5"]);
        assert_eq!(Path::new(&h.server.token_file), tok_file.as_path());
        assert_eq!((h.tunnel.state.as_str(), h.tunnel.url.as_str()), ("up", "wss://able-baker.trycloudflare.com"));
        assert_eq!(h.session, Session { id: "sess_4f2a9c".into(), code: "K7Q2MX".into(), title: "Hanna - Altis".into() });
        assert_eq!(h.updated_at, 1797267619638.0);
        assert_eq!(adopt_token(&h.server.token_file).as_deref(), Some(token));
        assert!(!raw.contains(token));
        assert_eq!(h.invite(), vec!["wss://able-baker.trycloudflare.com", "ws://192.168.1.20:8090", "ws://10.0.0.5:8090"]);
        // The game alive and its server answering: attached to, not cleared.
        let (live, stale) = st.live(|pid| pid == 31096, |port| port == 8090);
        assert!(!stale && live.owner == "game");
        // The game gone (Arma closed or crashed): stale, and nothing of it is reused.
        let (gone, stale) = st.live(|_| false, |_| true);
        assert!(stale && gone.owner.is_empty() && gone.server.state != "running");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
