//! The internet address: cloudflared's quick tunnel (wss://<name>.trycloudflare.com) to the local server.
//! Port of launcher/src/tunnel.ts. cloudflared runs only when its SHA-256 equals the pin; the hash cache
//! (tools\cloudflared.sha256.json) is shared with the game's extension and stores hashes, never verdicts.
use super::paths;
use eem_common::crypto;
use eem_common::json::{self, Obj, Value};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::time::Duration;

pub const EXE: &str = "cloudflared.exe";
pub const ALLOWED_HOSTS: [&str; 3] = [
    "github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
];
const START_TIMEOUT: Duration = Duration::from_secs(45);

#[derive(Clone, Debug, PartialEq)]
pub struct Pin {
    pub version: String,
    pub url: String,
    pub sha256: String,
    pub approx_mb: f64,
}

fn version_ok(v: &str) -> bool {
    let parts: Vec<&str> = v.split('.').collect();
    (2..=4).contains(&parts.len())
        && parts
            .iter()
            .all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
}

/// The pin, strictly validated: anything not shaped like an official Windows release is refused.
pub fn parse_pin(text: &str) -> Option<Pin> {
    let j = json::parse(text.trim_start_matches('\u{feff}')).ok()?;
    let version = j.str_of("version")?.to_string();
    let url = j.str_of("url")?.to_string();
    let sha = j.str_of("sha256")?.to_lowercase();
    if !version_ok(&version) || url != format!("https://github.com/cloudflare/cloudflared/releases/download/{}/cloudflared-windows-amd64.exe", version) {
        return None;
    }
    if sha.len() != 64 || !sha.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let mb = j
        .get("approxSizeMB")
        .as_f64()
        .filter(|m| *m > 0.0 && *m < 500.0)
        .unwrap_or(60.0);
    Some(Pin {
        version,
        url,
        sha256: sha,
        approx_mb: mb,
    })
}

/// Where the pin is read, first hit wins. A package puts ONE copy in `setup\` next to EEM.exe: that is
/// also where the game's extension reads it (`<mod>\bin\setup\` and `<app>\setup\`), so the two never
/// disagree. A development checkout falls back to the installer's own file.
pub fn pin_files() -> Vec<PathBuf> {
    pin_files_in(&paths::exe_dir())
}

fn pin_files_in(exe_dir: &Path) -> Vec<PathBuf> {
    let mut v = vec![exe_dir.join("setup").join("cloudflared.json")];
    if let Some(r) = paths::repo_root() {
        v.push(
            r.join("installer")
                .join("bi")
                .join("setup")
                .join("cloudflared.json"),
        );
    }
    v
}

/// The pin names the Windows build of cloudflared, so off Windows there is none: the tunnel reports
/// itself unavailable (app.tunnel.noPin) instead of fetching a program this system cannot run.
pub fn load_pin() -> Option<Pin> {
    if !cfg!(windows) {
        return None;
    }
    pin_files()
        .iter()
        .find_map(|f| paths::read_text(f).and_then(|t| parse_pin(&t)))
}

pub fn tools_dir() -> PathBuf {
    paths::eem_home().join("tools")
}

pub fn cache_file() -> PathBuf {
    tools_dir().join("cloudflared.sha256.json")
}

#[derive(Clone, Debug, PartialEq)]
pub struct HashEntry {
    pub path: String,
    pub size: u64,
    pub mtime: i64,
    pub sha: String,
}

fn abs(p: &str) -> bool {
    Path::new(p).is_absolute()
}

pub fn read_cache(file: &Path) -> Vec<HashEntry> {
    let Some(j) = paths::read_text(file).and_then(|t| json::parse(&t).ok()) else {
        return Vec::new();
    };
    if j.get("v").as_f64() != Some(1.0) {
        return Vec::new();
    }
    let mut out = Vec::new();
    for e in j
        .get("entries")
        .as_arr()
        .map(|a| a.iter().take(8).collect::<Vec<_>>())
        .unwrap_or_default()
    {
        let (Some(p), Some(size), Some(mt), Some(sha)) = (
            e.str_of("path"),
            e.get("size").as_int(),
            e.get("mtimeMs").as_int(),
            e.str_of("sha256"),
        ) else {
            continue;
        };
        if !abs(p)
            || p.len() > 400
            || size < 0
            || !e.get("size").is_int()
            || !e.get("mtimeMs").is_int()
            || sha.len() != 64
            || !sha
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        {
            continue;
        }
        out.push(HashEntry {
            path: p.to_string(),
            size: size as u64,
            mtime: mt,
            sha: sha.to_string(),
        });
    }
    out
}

pub fn write_cache(file: &Path, entries: &[HashEntry]) {
    let start = entries.len().saturating_sub(8);
    let list: Vec<Value> = entries[start..]
        .iter()
        .map(|e| {
            Value::Obj(
                Obj::new()
                    .with("path", e.path.as_str())
                    .with("size", e.size as f64)
                    .with("mtimeMs", e.mtime as f64)
                    .with("sha256", e.sha.as_str()),
            )
        })
        .collect();
    let v = Value::Obj(Obj::new().with("v", 1).with("entries", Value::Arr(list)));
    if let Some(d) = file.parent() {
        let _ = std::fs::create_dir_all(d);
    }
    let tmp = file.with_file_name(format!(
        "{}.{}.tmp",
        file.file_name().unwrap_or_default().to_string_lossy(),
        std::process::id()
    ));
    if std::fs::write(&tmp, json::stringify_pretty(&v)).is_ok()
        && std::fs::rename(&tmp, file).is_err()
    {
        let _ = std::fs::remove_file(&tmp);
    }
}

fn key(p: &Path) -> String {
    paths::lower(p)
}

pub fn sha256_file(p: &Path) -> Option<String> {
    let b = std::fs::read(p).ok()?;
    Some(crypto::sha256_hex(&b))
}

/// The first candidate whose SHA-256 is the pinned one. An unchanged file (same size and integer mtime) reuses
/// its recorded hash; a changed one is hashed again and recorded. (file, a copy with another hash exists)
pub fn find_verified(pin: &Pin, dirs: &[PathBuf], cache: &Path) -> (Option<PathBuf>, bool) {
    let mut entries = read_cache(cache);
    let mut mismatch = false;
    let mut dirty = false;
    let mut found = None;
    for d in dirs {
        let f = d.join(EXE);
        let Ok(m) = std::fs::metadata(&f) else {
            continue;
        };
        if !m.is_file() {
            continue;
        }
        let mt = paths::mtime_ms(&f);
        let k = key(&f);
        let sha = match entries
            .iter()
            .find(|e| key(Path::new(&e.path)) == k && e.size == m.len() && e.mtime == mt)
        {
            Some(e) => e.sha.clone(),
            None => {
                let Some(s) = sha256_file(&f) else { continue };
                entries.retain(|e| key(Path::new(&e.path)) != k);
                entries.push(HashEntry {
                    path: f.to_string_lossy().to_string(),
                    size: m.len(),
                    mtime: mt,
                    sha: s.clone(),
                });
                dirty = true;
                s
            }
        };
        if sha == pin.sha256 {
            found = Some(f);
            break;
        }
        mismatch = true;
    }
    if dirty {
        write_cache(cache, &entries);
    }
    let mismatch = mismatch && found.is_none();
    (found, mismatch)
}

/// What starting a tunnel does with the copies on disk: start the first one matching the pin, else
/// download it, warning first when a copy was found that does not match (a swapped or damaged file).
#[derive(Debug, PartialEq)]
pub enum Next {
    Start(PathBuf),
    Download { mismatch: bool },
}

pub fn next(pin: &Pin, dirs: &[PathBuf], cache: &Path) -> Next {
    match find_verified(pin, dirs, cache) {
        (Some(f), _) => Next::Start(f),
        (None, mismatch) => Next::Download { mismatch },
    }
}

pub fn search_dirs() -> Vec<PathBuf> {
    let mut v = vec![tools_dir(), paths::exe_dir().join("tools")];
    if let Some(d) = std::env::var_os("EEM_TUNNEL_TEST_DIR") {
        v.insert(0, PathBuf::from(d));
    }
    v
}

/// Fetch the pinned release into tools\ (a .part file, hashed, renamed only when it matches). Never executed here.
pub fn download(pin: &Pin, progress: &mut dyn FnMut(u64)) -> Result<PathBuf, String> {
    let dir = tools_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let part = dir.join(format!("{}.{}.part", EXE, super::sys::random_hex(6)));
    // A ceiling against an endless response, not a size check: the hash is what decides.
    let max = ((pin.approx_mb * 1048576.0 * 2.0) as u64).max(128 * 1048576);
    let r = super::net::download(&pin.url, &part, max, &ALLOWED_HOSTS, progress);
    if let Err(e) = r {
        let _ = std::fs::remove_file(&part);
        return Err(e);
    }
    let sha = sha256_file(&part).unwrap_or_default();
    if sha != pin.sha256 {
        let _ = std::fs::remove_file(&part);
        return Err("hash-mismatch".into());
    }
    let dst = dir.join(EXE);
    std::fs::rename(&part, &dst).map_err(|e| {
        let _ = std::fs::remove_file(&part);
        e.to_string()
    })?;
    let m = std::fs::metadata(&dst).map_err(|e| e.to_string())?;
    let mut entries = read_cache(&cache_file());
    let k = key(&dst);
    entries.retain(|e| key(Path::new(&e.path)) != k);
    entries.push(HashEntry {
        path: dst.to_string_lossy().to_string(),
        size: m.len(),
        mtime: paths::mtime_ms(&dst),
        sha,
    });
    write_cache(&cache_file(), &entries);
    Ok(dst)
}

/// The quick-tunnel name in one line of cloudflared's output, as wss://. A quick-tunnel name is
/// two or more words joined by `-`, so `api.trycloudflare.com` and other single words are not one.
pub fn tunnel_url_in(line: &str) -> Option<String> {
    let mut from = 0;
    while let Some(i) = line[from..].find("https://") {
        let start = from + i + 8;
        let rest = &line[start..];
        let name: String = rest
            .chars()
            .take_while(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == '-')
            .collect();
        let after = &rest[name.len()..];
        if let Some(tail) = after.strip_prefix(".trycloudflare.com") {
            let ok_tail =
                !tail.starts_with(|c: char| c.is_ascii_alphanumeric() || c == '.' || c == '-');
            let parts: Vec<&str> = name.split('-').collect();
            if ok_tail && parts.len() >= 2 && parts.iter().all(|p| !p.is_empty()) {
                return Some(format!("wss://{}.trycloudflare.com", name));
            }
        }
        from = start;
    }
    None
}

pub struct Running {
    pub child: Child,
    pub url: String,
}

/// May this server go on the internet? A tunnel reaches it from 127.0.0.1, and a server with no
/// admin token takes a local caller for its operator. So: never without a token. (The 0.6 launcher's rule.)
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Exposure {
    Allowed,
    /// /v1/info says `auth: false`.
    NoToken,
    /// /v1/info did not answer, or said nothing about auth: refused too, we do not guess.
    Unknown,
}

/// `ours`: the app started this server, and it always gives its own server a token (server::Lan::start).
/// Anything else (the game's server, another app's, a hand-started one) is asked through GET /v1/info.
pub fn exposure(ours: bool, port: u16) -> Exposure {
    if ours {
        return Exposure::Allowed;
    }
    let url = format!("http://127.0.0.1:{}/v1/info", port);
    match super::net::get_json(&url, Duration::from_secs(3)) {
        Ok((200, j)) => match j.get("auth").as_bool() {
            Some(true) => Exposure::Allowed,
            Some(false) => Exposure::NoToken,
            None => Exposure::Unknown,
        },
        _ => Exposure::Unknown,
    }
}

/// Start cloudflared for http://127.0.0.1:<port> (fixed argv, no shell, no window) and wait for its address.
pub fn start(exe: &Path, port: u16) -> Result<Running, (String, String)> {
    let mut c = Command::new(exe);
    c.args([
        "tunnel",
        "--no-autoupdate",
        "--url",
        &format!("http://127.0.0.1:{}", port),
    ])
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());
    let mut child =
        super::sys::spawn_owned(c).map_err(|e| ("spawn-failed".to_string(), e.to_string()))?;
    let (tx, rx) = mpsc::channel::<Result<String, String>>();
    for stream in [
        child
            .stderr
            .take()
            .map(|s| Box::new(s) as Box<dyn std::io::Read + Send>),
        child
            .stdout
            .take()
            .map(|s| Box::new(s) as Box<dyn std::io::Read + Send>),
    ]
    .into_iter()
    .flatten()
    {
        let tx = tx.clone();
        std::thread::spawn(move || {
            for line in BufReader::new(stream).lines() {
                let Ok(line) = line else { break };
                let clean: String = line
                    .chars()
                    .map(|c| {
                        if (c as u32) < 0x20 || c == '\u{7f}' {
                            ' '
                        } else {
                            c
                        }
                    })
                    .collect::<String>()
                    .trim()
                    .chars()
                    .take(300)
                    .collect();
                match tunnel_url_in(&clean) {
                    Some(u) => {
                        let _ = tx.send(Ok(u));
                    }
                    None if !clean.is_empty() => {
                        let _ = tx.send(Err(clean));
                    }
                    None => {}
                }
            }
        });
    }
    drop(tx);
    let deadline = std::time::Instant::now() + START_TIMEOUT;
    // The last line that was not the address: the only clue we can show if the address never comes.
    let mut last = String::new();
    loop {
        let left = deadline.saturating_duration_since(std::time::Instant::now());
        if left.is_zero() {
            let _ = child.kill();
            return Err(("tunnel-timeout".into(), last));
        }
        match rx.recv_timeout(left.min(Duration::from_millis(500))) {
            Ok(Ok(url)) => return Ok(Running { child, url }),
            Ok(Err(l)) => last = l,
            Err(mpsc::RecvTimeoutError::Timeout) => {
                if let Ok(Some(_)) = child.try_wait() {
                    return Err(("tunnel-exited".into(), last));
                }
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                let _ = child.wait();
                return Err(("tunnel-exited".into(), last));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A one-trick HTTP server on 127.0.0.1: every request gets `status` and `body`. Returns its port.
    pub(crate) fn fake_http(status: u16, body: &'static str) -> u16 {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for mut s in l.incoming().flatten() {
                let mut b = [0u8; 2048];
                let _ = std::io::Read::read(&mut s, &mut b);
                let r = format!(
                    "HTTP/1.1 {} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    status,
                    body.len(),
                    body
                );
                let _ = std::io::Write::write_all(&mut s, r.as_bytes());
            }
        });
        port
    }

    // The 0.6 launcher refused to tunnel a server with no admin token (server-no-admin-token).
    // Same rule here, asked of the server itself, and stricter: no answer is a no.
    #[test]
    fn a_server_without_a_token_is_never_tunnelled() {
        let with = fake_http(200, r#"{"ok":true,"v":1,"serverVersion":"0.7.0","auth":true}"#);
        let without = fake_http(200, r#"{"ok":true,"v":1,"serverVersion":"0.7.0","auth":false}"#);
        let silent = fake_http(200, r#"{"ok":true,"v":1}"#);
        let broken = fake_http(404, r#"{"error":"not-found"}"#);
        assert_eq!(exposure(false, with), Exposure::Allowed);
        assert_eq!(exposure(false, without), Exposure::NoToken);
        assert_eq!(exposure(false, silent), Exposure::Unknown);
        assert_eq!(exposure(false, broken), Exposure::Unknown);
        // Nothing listening at all: a closed port right after we let go of it.
        let gone = std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        assert_eq!(exposure(false, gone), Exposure::Unknown);
        // Our own server was started with a token: no need to ask, even of a port that lies.
        assert_eq!(exposure(true, without), Exposure::Allowed);
    }

    #[test]
    fn pin_is_strict() {
        let good = r#"{"version":"2026.10.2","url":"https://github.com/cloudflare/cloudflared/releases/download/2026.10.2/cloudflared-windows-amd64.exe","sha256":"AB0000000000000000000000000000000000000000000000000000000000000c","approxSizeMB":53}"#;
        let p = parse_pin(good).unwrap();
        assert_eq!(
            p.sha256,
            "ab0000000000000000000000000000000000000000000000000000000000000c"
        );
        assert!(
            parse_pin(&good.replace("github.com/cloudflare", "evil.example/cloudflare")).is_none()
        );
        assert!(
            parse_pin(&good.replace("2026.10.2/cloudflared", "2026.10.3/cloudflared")).is_none(),
            "url must match the version"
        );
        assert!(parse_pin(&good.replace("\"AB00", "\"ZZ00")).is_none());
        let real = paths::repo_root()
            .map(|r| r.join("installer/bi/setup/cloudflared.json"))
            .and_then(|f| paths::read_text(&f));
        if let Some(t) = real {
            assert!(parse_pin(&t).is_some(), "the shipped pin parses");
        }
    }

    #[test]
    fn pin_is_read_from_setup_next_to_the_exe() {
        // The packages (tools/lib/rust_bins.cjs) put the pin in setup\ beside EEM.exe, the folder the
        // extension reads too. A pin anywhere else next to the exe is not looked at.
        let d = std::env::temp_dir().join(format!("eem-pin-{}", std::process::id()));
        let v = pin_files_in(&d);
        assert_eq!(v[0], d.join("setup").join("cloudflared.json"));
        assert!(!v.contains(&d.join("cloudflared.json")));
        assert!(!v.contains(&d.join("tools").join("cloudflared.json")));
    }

    #[test]
    fn address_from_output() {
        assert_eq!(
            tunnel_url_in(
                "2026-12-08T10:00:00Z INF |  https://quiet-river-sun-42.trycloudflare.com  |"
            )
            .as_deref(),
            Some("wss://quiet-river-sun-42.trycloudflare.com")
        );
        assert_eq!(
            tunnel_url_in("https://api.trycloudflare.com"),
            None,
            "one word is not a quick-tunnel name"
        );
        assert_eq!(
            tunnel_url_in("https://a-b.trycloudflare.com.evil.example"),
            None
        );
    }

    // Intent of tests/launcher_hashcache.test.ts: a file is hashed once per (size, mtime), a changed file is
    // hashed again, a wrong hash never passes, the cache stores hashes (a new pin needs no rehash).
    #[test]
    fn hash_cache() {
        let dir =
            std::env::temp_dir().join(format!("eem-native-hc-{}", crate::core::sys::random_hex(4)));
        std::fs::create_dir_all(&dir).unwrap();
        let exe = dir.join(EXE);
        std::fs::write(&exe, b"fake cloudflared").unwrap();
        let sha = crypto::sha256_hex(b"fake cloudflared");
        let cache = dir.join("cloudflared.sha256.json");
        let pin = Pin {
            version: "1.2".into(),
            url: String::new(),
            sha256: sha.clone(),
            approx_mb: 1.0,
        };
        let (f, mm) = find_verified(&pin, &[dir.clone()], &cache);
        assert_eq!(f.as_deref(), Some(exe.as_path()));
        assert!(!mm);
        let e = read_cache(&cache);
        assert_eq!(e.len(), 1);
        assert_eq!(e[0].sha, sha);
        assert_eq!(e[0].mtime, paths::mtime_ms(&exe));
        let text = std::fs::read_to_string(&cache).unwrap();
        assert!(
            text.starts_with("{\n  \"v\": 1,\n  \"entries\": ["),
            "same layout as JSON.stringify(x, null, 2)"
        );
        // A recorded hash is trusted while size and mtime are unchanged: poison it and see it used.
        let mut poisoned = e.clone();
        poisoned[0].sha = "0".repeat(64);
        write_cache(&cache, &poisoned);
        assert_eq!(find_verified(&pin, &[dir.clone()], &cache), (None, true));
        // Another pin compares against the stored hash, no verdict carried over.
        let pin0 = Pin {
            sha256: "0".repeat(64),
            ..pin.clone()
        };
        assert!(find_verified(&pin0, &[dir.clone()], &cache).0.is_some());
        // A changed file is hashed again.
        std::thread::sleep(Duration::from_millis(20));
        std::fs::write(&exe, b"another binary!!").unwrap();
        assert_eq!(find_verified(&pin, &[dir.clone()], &cache), (None, true));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn start_or_download_is_decided_by_the_pin() {
        let root = std::env::temp_dir().join(format!("eem-native-tn-{}", crate::core::sys::random_hex(4)));
        let (bad, good, none) = (root.join("bad"), root.join("good"), root.join("none"));
        for d in [&bad, &good, &none] {
            std::fs::create_dir_all(d).unwrap();
        }
        std::fs::write(bad.join(EXE), b"tampered").unwrap();
        std::fs::write(good.join(EXE), b"the pinned build").unwrap();
        let pin = Pin { version: "1.2".into(), url: String::new(), sha256: crypto::sha256_hex(b"the pinned build"), approx_mb: 1.0 };
        let cache = root.join("cache.json");
        // Nothing on disk: download, no warning.
        assert_eq!(next(&pin, &[none.clone()], &cache), Next::Download { mismatch: false });
        // Only a copy that does not match: download, and say a copy was refused.
        assert_eq!(next(&pin, &[none.clone(), bad.clone()], &cache), Next::Download { mismatch: true });
        // A matching copy anywhere in the list wins and nothing is downloaded, whatever came before it.
        assert_eq!(next(&pin, &[bad.clone(), good.clone()], &cache), Next::Start(good.join(EXE)));
        let _ = std::fs::remove_dir_all(&root);
    }
}
