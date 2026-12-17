//! The harness shared by the integration tests: a real eem-server on an OS-chosen port, raw
//! HTTP and websocket helpers. Each test file uses part of it. The server's stderr is thrown
//! away; set WIRE_STDERR (any value) to see it when a test fails for no visible reason.
#![allow(dead_code)]

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};
pub struct Server {
    pub child: Child,
    pub stdin: Option<ChildStdin>,
    pub port: u16,
    pub dirs: Vec<std::path::PathBuf>,
    /// Every line the server printed so far, for the tests that read the console.
    #[allow(dead_code)]
    pub out: std::sync::Arc<std::sync::Mutex<Vec<String>>>,
}

impl Drop for Server {
    // Closing stdin is the clean stop (EEM_SHUTDOWN_ON_STDIN: EOF ends the server). It gets 5 s
    // before the kill, so a test that panics still leaves no server and no temp folders behind.
    fn drop(&mut self) {
        drop(self.stdin.take());
        let t0 = Instant::now();
        while t0.elapsed() < Duration::from_secs(5) {
            if let Ok(Some(_)) = self.child.try_wait() {
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
        for d in &self.dirs {
            let _ = std::fs::remove_dir_all(d);
        }
    }
}

pub fn tmp_dir(tag: &str) -> std::path::PathBuf {
    let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let d = std::env::temp_dir().join(format!("eem-rs-{tag}-{}-{n}", std::process::id()));
    std::fs::create_dir_all(&d).unwrap();
    d
}

pub fn start(tag: &str, args: &[&str], env: &[(&str, &str)]) -> Server {
    start_in(tmp_dir(&format!("{tag}-data")), tag, args, env)
}

pub fn start_in(data: std::path::PathBuf, tag: &str, args: &[&str], env: &[(&str, &str)]) -> Server {
    let home = tmp_dir(&format!("{tag}-home"));
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_eem-server"));
    if args.iter().any(|a| *a == "--port") {
        panic!("start_in picks the port itself");
    }
    // Port 0: the server binds and prints the port it got (no pick-then-bind race).
    cmd.args(["--port", "0", "--data"]).arg(&data).args(args);
    // The developer's own EEM_* variables (an admin token, EEM_LOOPBACK, a log level) must not
    // reach the server under test. EEM_HOME goes to a temp folder for the same reason: the server
    // creates or reads admin.token there, and the real one is not the tests' business.
    for (k, _) in std::env::vars() {
        if k.starts_with("EEM_") {
            cmd.env_remove(k);
        }
    }
    // The suites play the tunnel the app starts (cf-* headers believed); a test of the opposite
    // passes EEM_TUNNEL="" itself.
    cmd.env("EEM_HOME", &home).env("EEM_SHUTDOWN_ON_STDIN", "1").env("EEM_TUNNEL", "cloudflared");
    for (k, v) in env {
        cmd.env(k, v);
    }
    let mut child = cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(if std::env::var("WIRE_STDERR").is_ok() { Stdio::inherit() } else { Stdio::null() }).spawn().expect("spawn eem-server");
    let stdin = child.stdin.take();
    let out = child.stdout.take().unwrap();
    let (tx, rx) = mpsc::channel();
    let printed = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
    let keep = printed.clone();
    std::thread::spawn(move || {
        for line in BufReader::new(out).lines() {
            let Ok(l) = line else { break };
            keep.lock().unwrap().push(l.clone());
            if let Some(rest) = l.strip_prefix("[EEM] listening on ") {
                let addr = rest.split(' ').next().unwrap_or("");
                if let Some(p) = addr.rsplit(':').next().and_then(|p| p.parse::<u16>().ok()) {
                    let _ = tx.send(p);
                }
            }
        }
    });
    let port = rx.recv_timeout(Duration::from_secs(15)).expect("listening line");
    Server { child, stdin, port, dirs: vec![data, home], out: printed }
}

pub fn connect(addr: SocketAddr) -> TcpStream {
    let s = TcpStream::connect_timeout(&addr, Duration::from_secs(3)).expect("connect");
    s.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
    s
}

pub fn v4(port: u16) -> SocketAddr {
    SocketAddr::from(([127, 0, 0, 1], port))
}

pub fn v6(port: u16) -> SocketAddr {
    "[::1]:0".parse::<SocketAddr>().map(|mut a| {
        a.set_port(port);
        a
    }).unwrap()
}

/// Everything the server sends until it closes (or the read timeout).
pub fn read_all(s: &mut TcpStream) -> Vec<u8> {
    let mut out = Vec::new();
    let mut b = [0u8; 4096];
    loop {
        match s.read(&mut b) {
            Ok(0) | Err(_) => break,
            Ok(n) => out.extend_from_slice(&b[..n]),
        }
    }
    out
}

pub fn status_of(raw: &[u8]) -> u16 {
    let t = String::from_utf8_lossy(raw);
    t.split(' ').nth(1).and_then(|c| c.parse().ok()).unwrap_or(0)
}

pub fn get(addr: SocketAddr, host: &str, path: &str, extra: &str) -> (u16, String) {
    let mut s = connect(addr);
    write!(s, "GET {path} HTTP/1.1\r\nHost: {host}\r\n{extra}Connection: close\r\n\r\n").unwrap();
    let raw = read_all(&mut s);
    (status_of(&raw), String::from_utf8_lossy(&raw).into_owned())
}

pub fn upgrade(addr: SocketAddr, host: &str, origin: Option<&str>) -> (TcpStream, u16) {
    let mut s = connect(addr);
    let o = origin.map(|o| format!("Origin: {o}\r\n")).unwrap_or_default();
    write!(
        s,
        "GET / HTTP/1.1\r\nHost: {host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n{o}\r\n"
    )
    .unwrap();
    // One byte at a time up to the blank line, so a first frame sent right behind the 101 is not
    // swallowed with the headers. The key and accept pair is the sample from RFC 6455.
    let mut head = Vec::new();
    let mut b = [0u8; 1];
    while !head.ends_with(b"\r\n\r\n") {
        match s.read(&mut b) {
            Ok(1) => head.push(b[0]),
            _ => break,
        }
    }
    let st = status_of(&head);
    if st == 101 {
        assert!(String::from_utf8_lossy(&head).contains("Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo="));
    }
    (s, st)
}

pub fn frame(op: u8, fin: bool, masked: bool, payload: &[u8]) -> Vec<u8> {
    let m = [0x11u8, 0x22, 0x33, 0x44];
    let mut out = vec![(if fin { 0x80 } else { 0 }) | op];
    let mb = if masked { 0x80 } else { 0 };
    let len = payload.len();
    if len < 126 {
        out.push(mb | len as u8);
    } else if len < 65536 {
        out.push(mb | 126);
        out.extend_from_slice(&(len as u16).to_be_bytes());
    } else {
        out.push(mb | 127);
        out.extend_from_slice(&(len as u64).to_be_bytes());
    }
    if masked {
        out.extend_from_slice(&m);
        out.extend(payload.iter().enumerate().map(|(i, b)| b ^ m[i % 4]));
    } else {
        out.extend_from_slice(payload);
    }
    out
}

/// One server frame: (opcode, payload); None on close of the socket.
pub fn read_frame(s: &mut TcpStream) -> Option<(u8, Vec<u8>)> {
    let mut h = [0u8; 2];
    s.read_exact(&mut h).ok()?;
    let mut len = (h[1] & 0x7f) as u64;
    if len == 126 {
        let mut b = [0u8; 2];
        s.read_exact(&mut b).ok()?;
        len = u16::from_be_bytes(b) as u64;
    } else if len == 127 {
        let mut b = [0u8; 8];
        s.read_exact(&mut b).ok()?;
        len = u64::from_be_bytes(b);
    }
    let mut p = vec![0u8; len as usize];
    s.read_exact(&mut p).ok()?;
    Some((h[0] & 0x0f, p))
}

/// What one read of a server frame gave: a frame, the socket's end, or nothing within the
/// socket's read timeout (no byte of a frame read yet, so the stream is still in step).
pub enum Got {
    Frame(u8, Vec<u8>),
    Closed,
    Quiet,
}

/// The most a Ws::wait spends on a busy server (one whose /v1/health is slow to answer too).
pub const BUSY_LIMIT: Duration = Duration::from_secs(180);

pub fn read_frame_quiet(s: &mut TcpStream) -> Got {
    let mut first = [0u8; 1];
    match s.read(&mut first) {
        Ok(0) => return Got::Closed,
        Ok(_) => {}
        Err(e) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) => return Got::Quiet,
        Err(_) => return Got::Closed,
    }
    // The frame has begun: the rest is on its way, so a timeout here is waited out, not judged.
    let mut rest = |buf: &mut [u8]| -> bool {
        let mut got = 0;
        let t0 = Instant::now();
        while got < buf.len() {
            match s.read(&mut buf[got..]) {
                Ok(0) => return false,
                Ok(n) => got += n,
                Err(e) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) && t0.elapsed() < BUSY_LIMIT => {}
                Err(_) => return false,
            }
        }
        true
    };
    let mut h1 = [0u8; 1];
    if !rest(&mut h1) {
        return Got::Closed;
    }
    let mut len = (h1[0] & 0x7f) as u64;
    if len == 126 {
        let mut b = [0u8; 2];
        if !rest(&mut b) {
            return Got::Closed;
        }
        len = u16::from_be_bytes(b) as u64;
    } else if len == 127 {
        let mut b = [0u8; 8];
        if !rest(&mut b) {
            return Got::Closed;
        }
        len = u64::from_be_bytes(b);
    }
    let mut p = vec![0u8; len as usize];
    if !rest(&mut p) {
        return Got::Closed;
    }
    Got::Frame(first[0] & 0x0f, p)
}

/// How long the server at `port` takes to answer GET /v1/health (None: no answer in BUSY_LIMIT).
/// It answers under the state lock, so a slow answer means the lock was held.
pub fn server_busy_for(port: u16) -> Option<Duration> {
    let t0 = Instant::now();
    let mut s = TcpStream::connect_timeout(&v4(port), Duration::from_secs(10)).ok()?;
    s.set_read_timeout(Some(BUSY_LIMIT)).ok()?;
    write!(s, "GET /v1/health HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n").ok()?;
    let raw = read_all(&mut s);
    (status_of(&raw) == 200).then(|| t0.elapsed())
}

/// The close code the server ends with, skipping text frames before it.
pub fn close_code(s: &mut TcpStream) -> Option<u16> {
    while let Some((op, p)) = read_frame(s) {
        if op == 0x8 {
            return if p.len() >= 2 { Some(u16::from_be_bytes([p[0], p[1]])) } else { Some(1005) };
        }
    }
    None
}

pub fn healthy(port: u16) -> bool {
    get(v4(port), &format!("127.0.0.1:{port}"), "/v1/health", "").0 == 200
}

pub fn has_v6_loopback() -> bool {
    std::net::TcpListener::bind("[::1]:0").is_ok()
}


pub fn http(p: u16, method: &str, path: &str, headers: &[(&str, &str)], body: &str) -> (u16, String) {
    let mut s = connect(v4(p));
    let mut h = String::new();
    if !headers.iter().any(|(k, _)| k.eq_ignore_ascii_case("host")) {
        h.push_str(&format!("Host: 127.0.0.1:{p}\r\n"));
    }
    for (k, v) in headers {
        h.push_str(&format!("{k}: {v}\r\n"));
    }
    if !body.is_empty() {
        h.push_str(&format!("Content-Type: application/json\r\nContent-Length: {}\r\n", body.len()));
    }
    write!(s, "{method} {path} HTTP/1.1\r\n{h}Connection: close\r\n\r\n{body}").unwrap();
    let raw = read_all(&mut s);
    (status_of(&raw), String::from_utf8_lossy(&raw).into_owned())
}

pub fn header<'a>(raw: &'a str, name: &str) -> Option<&'a str> {
    let head = raw.split("\r\n\r\n").next().unwrap_or("");
    head.lines().skip(1).find_map(|l| {
        let (k, v) = l.split_once(':')?;
        k.trim().eq_ignore_ascii_case(name).then(|| v.trim())
    })
}

pub fn body_of(raw: &str) -> &str {
    raw.split_once("\r\n\r\n").map(|(_, b)| b).unwrap_or("")
}

/// A websocket member: join, then send and read text frames.
pub struct Ws(pub TcpStream);

impl Ws {
    pub fn join(p: u16, sid: &str, cid: &str) -> Ws {
        let (s, st) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
        assert_eq!(st, 101);
        let mut w = Ws(s);
        w.send(&format!(r#"{{"v":1,"kind":"session.join","sessionId":"{sid}","clientId":"{cid}","name":"{cid}","allowInit":true,"caps":["mfile"]}}"#));
        w.wait(|t| t.contains(r#""kind":"session.state""#), "session.state");
        w
    }
    pub fn send(&mut self, text: &str) {
        self.0.write_all(&frame(0x1, true, true, text.as_bytes())).unwrap();
    }
    /// Text frames until one matches. A quiet read period (the socket's read timeout) alone is no
    /// verdict: the server takes its state lock over durable writes, and on a loaded disk a merge
    /// or an import held it past 10 s while every request waited (the 10 s read then failed tests
    /// that were only slow). So a quiet socket asks the server for /v1/health on a connection of
    /// its own: an answer that comes at once means the server is free and our frame is not coming
    /// (panic); one that comes late means it was busy, and the wait goes on. A closed socket, a
    /// server that answers nothing in BUSY_LIMIT, or BUSY_LIMIT spent in all, panics.
    pub fn wait(&mut self, want: impl Fn(&str) -> bool, what: &str) -> String {
        let t0 = Instant::now();
        // Quiet periods in a row with a server that answered health at once in between: the
        // first may only mean the lock came free just before the probe (the frame then comes in
        // the next period), the second is the verdict.
        let mut free_quiet = 0;
        loop {
            let (op, p) = match read_frame_quiet(&mut self.0) {
                Got::Frame(op, p) => (op, p),
                Got::Closed => panic!("socket closed while waiting for {what} (after {:?})", t0.elapsed()),
                Got::Quiet => {
                    let port = self.0.peer_addr().map(|a| a.port()).unwrap_or(0);
                    match server_busy_for(port) {
                        None => panic!("no {what} after {:?}, and the server answers nothing", t0.elapsed()),
                        Some(_) if t0.elapsed() > BUSY_LIMIT => panic!("no {what} after {:?}", t0.elapsed()),
                        Some(d) if d < Duration::from_secs(1) => {
                            free_quiet += 1;
                            if free_quiet >= 2 {
                                panic!("no {what} after {:?}; the server answers /v1/health in {:?}, so it is not busy", t0.elapsed(), d);
                            }
                        }
                        Some(_) => free_quiet = 0,
                    }
                    continue;
                }
            };
            if op == 0x8 {
                panic!("closed {:?} while waiting for {what}", String::from_utf8_lossy(&p));
            }
            if op == 0x1 {
                let t = String::from_utf8_lossy(&p).into_owned();
                if want(&t) {
                    return t;
                }
            }
        }
    }
}

pub const TOK: &str = "tok-wire-admin-0123456789";
pub const ADM: &[(&str, &str)] = &[("x-eem-admin", TOK)];

pub fn opj(sid: &str, cid: &str, id: &str, ent: &str, typ: &str, payload: &str) -> String {
    format!(r#"{{"v":1,"kind":"op.submit","op":{{"operationId":"{id}","clientId":"{cid}","sessionId":"{sid}","revision":0,"entityId":"{ent}","baseRevision":0,"type":"{typ}","payload":{payload},"timestamp":1}}}}"#)
}

/// The text of the JSON object that starts at `pat`, up to its closing brace.
pub fn obj_at<'a>(text: &'a str, pat: &str) -> &'a str {
    let i = text.find(pat).unwrap_or_else(|| panic!("{pat} in {text}"));
    let start = text[..i].rfind('{').unwrap();
    let mut depth = 0;
    for (j, c) in text[start..].char_indices() {
        match c {
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return &text[start..start + j + 1];
                }
            }
            _ => {}
        }
    }
    &text[start..]
}


/// The project folder a session lives in (docs/PROJECTS.md section 3). The folder is named after
/// the project id, not the session, so it is found through `project.json`.
pub fn project_dir(data: &std::path::Path, sid: &str) -> std::path::PathBuf {
    for e in std::fs::read_dir(data.join("projects")).expect("projects folder").flatten() {
        if let Ok(m) = std::fs::read_to_string(e.path().join("project.json")) {
            if m.contains(&format!(r#""sessionId":"{sid}""#)) {
                return e.path();
            }
        }
    }
    panic!("no project folder for {sid}");
}

/// Stops the server but keeps its data folder (the home folder still goes), for a test that
/// restarts on the same data with `start_in`. The caller now owns the folder.
pub fn stop_keep(mut srv: Server) -> std::path::PathBuf {
    let data = srv.dirs.remove(0);
    drop(srv);
    data
}

/// Parsed JSON body of an HTTP answer (the server's own parser, compiled in by path).
pub fn jbody(raw: &str) -> json::Value {
    json::parse(body_of(raw)).unwrap_or_else(|e| panic!("not JSON ({e:?}): {raw}"))
}

pub fn jparse(text: &str) -> json::Value {
    json::parse(text).unwrap_or_else(|e| panic!("not JSON ({e:?}): {text}"))
}

#[path = "../../src/json.rs"]
#[allow(dead_code, clippy::all)]
pub mod json;
