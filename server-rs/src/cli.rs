//! `eem`: the EEM command line for a terminal, talking to a running server over its admin API.
//! Built as its own small binary (src/bin/eem.rs) and reachable as `eem-server <word>` too.
//!
//!   eem sessions                    eem branch merge feat --dry-run
//!   eem host "Night op" --private   eem save before the assault
//!   eem restore latest --yes        eem export S night.json
//!
//! Server: `--server http://HOST:PORT`, else EEM_SERVER, else http://127.0.0.1:8090. Plain http
//! only (no TLS in the standard library): put the command on the server's machine, or tunnel.
//! Token: EEM_ADMIN_TOKEN, else, for a server on this machine, the token file the server made
//! (`admin.token` in EEM_HOME, %LOCALAPPDATA%\EEM, or ~/.config/eem). Never on the command line,
//! never printed. Exit codes: 0 done, 1 refused or failed, 2 bad command line, 3 nothing to talk to.

use crate::json::{self, Obj, Value};
use std::io::{BufRead, IsTerminal, Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::time::Duration;

/// The shortest admin token anything here takes: the server refuses shorter ones (config.rs reads
/// this one), and the command line skips a shorter token file. It lives in this file because the
/// `eem` binary compiles only cli.rs and json.rs.
pub const MIN_TOKEN: usize = 12;

/// The words, one line each, for `eem help`.
const WORDS: &[(&str, &str, &str)] = &[
    ("status", "status", "the server: version, uptime, sessions, clients (`server status` too)"),
    ("health", "health", "is the server up (exit 0) or not (exit 3)"),
    ("sessions", "sessions", "the sessions: id, title, players, revision, terrain, join code (with the token)"),
    ("host", "host [title] [--private] [--world NAME] [--id ID]", "create an empty session and print its id and join code (`create` too)"),
    ("members", "members [--session S]", "who is in a session: id, name, role, connected"),
    ("branch", "branch list | new <name> [--from B] | delete <name> --yes | merge <from> [into] [--dry-run] [--all copy|target]", "copies of the mission"),
    ("save", "save [label]", "save a version now"),
    ("versions", "versions", "the saved versions, newest last"),
    ("restore", "restore <version id|latest> --yes", "bring a version back (a restore that removes entities asks twice)"),
    ("commits", "commits [--branch B] [--all] [--limit N]", "the commit log (`log` too)"),
    ("export", "export [session] [file|-] [--format json|md|html] [--yes]", "the whole history of a session to a file"),
    ("help", "help [word]", "this list, or one word's help"),
];

const OPTIONS: &str = "Options (before or after the words):
  --server URL      the server (default EEM_SERVER, else http://127.0.0.1:8090); http only
  --session ID      which session (default EEM_SESSION, else the only one there is)
  --yes, -y         confirm a destructive command (branch delete, restore) without being asked
  --json            print one JSON object {ok, code, lines, data} instead of text
  --timeout MS      per request, default 8000
  --help, --version";

struct Opt {
    server: String,
    session: String,
    yes: bool,
    json: bool,
    help: bool,
    timeout: u64,
    flags: Vec<(String, String)>,
    words: Vec<String>,
}

/// The result of one command: what to print, and the exit code.
struct Out {
    ok: bool,
    code: String,
    lines: Vec<String>,
    data: Value,
    exit: i32,
}

impl Out {
    fn ok(lines: Vec<String>, data: Value) -> Out {
        Out { ok: true, code: String::new(), lines, data, exit: 0 }
    }
    fn fail(exit: i32, code: &str, line: impl Into<String>) -> Out {
        Out { ok: false, code: code.into(), lines: vec![line.into()], data: Value::Null, exit }
    }
}

/// Valued options the words may carry (`--from B`), kept apart from the transport options.
const VALUED: &[&str] = &["--from", "--world", "--id", "--branch", "--limit", "--all", "--format"];

fn parse_argv(argv: &[String], env: &dyn Fn(&str) -> Option<String>) -> Result<Opt, String> {
    let mut o = Opt { server: String::new(), session: String::new(), yes: false, json: false, help: false, timeout: 8000, flags: vec![], words: vec![] };
    let mut i = 0;
    while i < argv.len() {
        let a = argv[i].as_str();
        let (name, inline) = match a.split_once('=') {
            Some((n, v)) if n.starts_with("--") => (n, Some(v.to_string())),
            _ => (a, None),
        };
        let value = |i: &mut usize| -> Result<String, String> {
            if let Some(v) = inline.clone() {
                return Ok(v);
            }
            *i += 1;
            argv.get(*i).cloned().ok_or_else(|| format!("Option {} needs a value.", name))
        };
        match name {
            "--server" => o.server = value(&mut i)?,
            "--session" => o.session = value(&mut i)?,
            "--timeout" => {
                let v = value(&mut i)?;
                o.timeout = v.parse::<u64>().ok().filter(|n| (100..=600000).contains(n)).ok_or("--timeout is a number of milliseconds (100 to 600000).")?;
            }
            "--yes" | "-y" => o.yes = true,
            "--json" => o.json = true,
            "--help" | "-h" => o.help = true,
            // Answered by run() before anything else; refused here as unknown, it exited 2.
            "--version" | "-V" => {}
            "--private" | "--dry-run" => o.flags.push((name.to_string(), String::new())),
            // `--all copy|target` for a merge; a bare `--all` (the whole commit log) otherwise.
            "--all" if inline.is_none() && !matches!(argv.get(i + 1).map(String::as_str), Some("copy") | Some("target")) => o.flags.push((name.to_string(), String::new())),
            n if VALUED.contains(&n) => {
                let v = value(&mut i)?;
                o.flags.push((n.to_string(), v));
            }
            n if n.starts_with("--") && n.len() > 2 => return Err(format!("Unknown option {}.", n)),
            _ => o.words.push(a.to_string()),
        }
        i += 1;
    }
    if o.server.is_empty() {
        o.server = env("EEM_SERVER").filter(|s| !s.is_empty()).unwrap_or_else(|| "http://127.0.0.1:8090".into());
    }
    if o.session.is_empty() {
        o.session = env("EEM_SESSION").unwrap_or_default();
    }
    Ok(o)
}

impl Opt {
    fn flag(&self, n: &str) -> Option<&str> {
        self.flags.iter().find(|(k, _)| k == n).map(|(_, v)| v.as_str())
    }
}

struct Base {
    host: String,
    port: u16,
    loopback: bool,
}

fn parse_base(raw: &str) -> Result<Base, String> {
    let rest = if let Some(r) = raw.strip_prefix("http://") {
        r
    } else if raw.starts_with("https://") || raw.starts_with("wss://") {
        return Err("This command speaks plain http only (no TLS in a std-only build). Run it on the server's machine, or through an SSH tunnel.".into());
    } else if raw.contains("://") {
        return Err(format!("--server must be http://HOST:PORT, not {}", raw));
    } else {
        raw
    };
    let auth = rest.split('/').next().unwrap_or("");
    if auth.contains('@') {
        return Err("--server must not carry credentials; the admin token comes from EEM_ADMIN_TOKEN.".into());
    }
    let (host, port) = if let Some(h) = auth.strip_prefix('[') {
        let (h, p) = h.split_once(']').ok_or("--server: bad IPv6 address")?;
        (h.to_string(), p.strip_prefix(':').unwrap_or("80").to_string())
    } else {
        match auth.rsplit_once(':') {
            Some((h, p)) => (h.to_string(), p.to_string()),
            None => (auth.to_string(), "80".into()),
        }
    };
    let port = port.parse::<u16>().map_err(|_| format!("--server: bad port in {}", raw))?;
    if host.is_empty() {
        return Err(format!("--server is not an address: {}", raw));
    }
    let loopback = matches!(host.to_ascii_lowercase().as_str(), "localhost" | "127.0.0.1" | "::1");
    Ok(Base { host, port, loopback })
}

struct Reply {
    status: u16,
    body: Vec<u8>,
}

impl Reply {
    fn json(&self) -> Value {
        json::parse(&String::from_utf8_lossy(&self.body)).unwrap_or(Value::Null)
    }
}

struct Client {
    base: Base,
    token: String,
    timeout: Duration,
}

impl Client {
    /// One request; Err is "unreachable" (exit 3) and never holds a header.
    fn call(&self, method: &str, path: &str, body: Option<&Value>) -> Result<Reply, String> {
        let host_hdr = if self.base.host.contains(':') { format!("[{}]:{}", self.base.host, self.base.port) } else { format!("{}:{}", self.base.host, self.base.port) };
        let addrs: Vec<_> = (self.base.host.as_str(), self.base.port).to_socket_addrs().map_err(|e| format!("{}: {}", host_hdr, e))?.collect();
        let mut last = String::from("no address");
        let mut stream = None;
        for a in addrs {
            match TcpStream::connect_timeout(&a, self.timeout) {
                Ok(s) => {
                    stream = Some(s);
                    break;
                }
                Err(e) => last = e.to_string(),
            }
        }
        let mut s = stream.ok_or_else(|| format!("{}: {}", host_hdr, last))?;
        let _ = s.set_read_timeout(Some(self.timeout));
        let _ = s.set_write_timeout(Some(self.timeout));
        let data = body.map(json::stringify).unwrap_or_default();
        let mut head = format!("{} {} HTTP/1.1\r\nHost: {}\r\nUser-Agent: eem-cli\r\nAccept: application/json\r\nConnection: close\r\n", method, path, host_hdr);
        if !self.token.is_empty() {
            head.push_str(&format!("x-eem-admin: {}\r\n", self.token));
        }
        if body.is_some() {
            head.push_str(&format!("Content-Type: application/json\r\nContent-Length: {}\r\n", data.len()));
        }
        head.push_str("\r\n");
        s.write_all(head.as_bytes()).and_then(|_| s.write_all(data.as_bytes())).map_err(|e| format!("{}: {}", host_hdr, e))?;
        let mut raw = Vec::new();
        s.read_to_end(&mut raw).map_err(|e| format!("{}: {}", host_hdr, e))?;
        let split = raw.windows(4).position(|w| w == b"\r\n\r\n").ok_or_else(|| format!("{}: not an HTTP answer", host_hdr))?;
        let head = String::from_utf8_lossy(&raw[..split]).to_string();
        let status = head.split(' ').nth(1).and_then(|c| c.parse().ok()).unwrap_or(0);
        Ok(Reply { status, body: raw[split + 4..].to_vec() })
    }
    fn get(&self, path: &str) -> Result<Reply, String> {
        self.call("GET", path, None)
    }
    fn post(&self, path: &str, body: Value) -> Result<Reply, String> {
        self.call("POST", path, Some(&body))
    }
}

/// The admin token file the server writes for a plain local run (config.rs, `ensure_token_file`),
/// found the same way. The caller reads it only for a loopback `--server`: sending this machine's
/// token to whatever host a typo or a script names would hand that host the admin API.
fn token_file(env: &dyn Fn(&str) -> Option<String>) -> Option<String> {
    let dir = if let Some(h) = env("EEM_HOME").filter(|h| !h.is_empty()) {
        std::path::PathBuf::from(h)
    } else if let Some(l) = env("LOCALAPPDATA").filter(|h| !h.is_empty()) {
        std::path::Path::new(&l).join("EEM")
    } else if let Some(x) = env("XDG_CONFIG_HOME").filter(|h| !h.is_empty()) {
        std::path::Path::new(&x).join("eem")
    } else {
        std::path::Path::new(&env("HOME").unwrap_or_default()).join(".config").join("eem")
    };
    std::fs::read_to_string(dir.join("admin.token")).ok().map(|t| t.trim().to_string()).filter(|t| t.len() >= MIN_TOKEN)
}

fn enc(s: &str) -> String {
    let mut o = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
            o.push(b as char);
        } else {
            o.push_str(&format!("%{:02X}", b));
        }
    }
    o
}

fn str_of(v: &Value, k: &str) -> String {
    match v.get(k) {
        Value::Null => String::new(),
        x => json::js_string(x),
    }
}

fn num(v: &Value, k: &str) -> String {
    v.get(k).as_f64().map(json::num_to_string).unwrap_or_else(|| "-".into())
}

/// An admin answer: (200, ok) to the value; a refusal to an exit-1 Out with the server's words.
fn admin_ok(r: Reply, what: &str) -> Result<Value, Out> {
    let v = r.json();
    if r.status == 403 || r.status == 401 {
        return Err(Out::fail(1, "forbidden", format!("{} refused: this needs the admin token (EEM_ADMIN_TOKEN).", what)));
    }
    let err = v.str_of("error").map(String::from);
    if r.status != 200 || v.get("ok").as_bool() == Some(false) || (err.is_some() && v.get("ok").as_bool() != Some(true)) {
        let code = err.unwrap_or_else(|| format!("http-{}", r.status));
        let msg = v.str_of("message").or_else(|| v.str_of("detail")).map(String::from).unwrap_or_else(|| code.clone());
        let mut o = Out::fail(1, &code, format!("{} refused: {}", what, msg));
        o.data = v;
        return Err(o);
    }
    Ok(v)
}

macro_rules! try_out {
    ($e:expr) => {
        match $e {
            Ok(v) => v,
            Err(o) => return o,
        }
    };
}

fn unreachable(e: String) -> Out {
    Out::fail(3, "unreachable", format!("Cannot reach the server: {}", e))
}

fn usage(word: &str) -> Out {
    let (_, u, _) = WORDS.iter().find(|w| w.0 == word).copied().unwrap_or(("", "help", ""));
    Out::fail(2, "usage", format!("usage: eem {}", u))
}

fn ask(prompt: &str) -> bool {
    if !std::io::stdin().is_terminal() {
        return false;
    }
    eprint!("{}", prompt);
    let _ = std::io::stderr().flush();
    let mut l = String::new();
    let _ = std::io::stdin().lock().read_line(&mut l);
    l.trim().eq_ignore_ascii_case("yes")
}

/// `--yes`, or "yes" typed at a terminal; otherwise refused (exit 1, code `confirm`).
fn confirmed(o: &Opt, what: &str) -> Result<(), Out> {
    if o.yes || ask(&format!("{} Type yes to confirm: ", what)) {
        Ok(())
    } else {
        Err(Out::fail(1, "confirm", format!("{} Not done: add --yes to confirm.", what)))
    }
}

fn session_of(c: &Client, o: &Opt, given: Option<&String>) -> Result<String, Out> {
    if let Some(s) = given.filter(|s| !s.is_empty()) {
        return Ok(s.clone());
    }
    if !o.session.is_empty() {
        return Ok(o.session.clone());
    }
    let r = c.get("/admin/api/overview").map_err(unreachable)?;
    let v = admin_ok(r, "Listing sessions")?;
    let ids: Vec<String> = v.get("sessions").as_arr().map(|a| a.iter().map(|s| str_of(s, "sessionId")).collect()).unwrap_or_default();
    match ids.len() {
        1 => Ok(ids[0].clone()),
        0 => Err(Out::fail(1, "no-session", "The server has no session loaded.")),
        _ => Err(Out::fail(2, "usage", format!("Which session? Add --session ID (one of: {}).", ids.join(", ")))),
    }
}

fn cmd_health(c: &Client) -> Out {
    let r = match c.get("/v1/health") {
        Ok(r) => r,
        Err(e) => return unreachable(e),
    };
    let v = r.json();
    if r.status != 200 || v.get("ok").as_bool() != Some(true) {
        return Out::fail(3, "unhealthy", format!("The server answered HTTP {}.", r.status));
    }
    Out::ok(vec![format!("ok: EEM server {}, {} session(s), mode {}", str_of(&v, "serverVersion"), num(&v, "sessions"), str_of(&v, "mode"))], v)
}

fn cmd_status(c: &Client) -> Out {
    let r = match c.get("/admin/api/server") {
        Ok(r) => r,
        Err(e) => return unreachable(e),
    };
    let v = try_out!(admin_ok(r, "Server status"));
    // `uptimeSec`; an older server sends only `startedAt` (ms), so it is worked out from that.
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as f64).unwrap_or(0.0);
    let up = v.get("uptimeSec").as_f64().or_else(|| v.get("startedAt").as_f64().map(|t| ((now - t) / 1000.0).max(0.0).floor())).map(json::num_to_string).unwrap_or_else(|| "-".into());
    let mut lines = vec![format!("EEM server {} ({}), up {} s", str_of(&v, "serverVersion"), str_of(&v, "mode"), up)];
    for k in ["sessions", "clients", "connections", "dataDir"] {
        if !matches!(v.get(k), Value::Null) && !v.get(k).is_obj() && !v.get(k).is_arr() {
            lines.push(format!("  {}: {}", k, str_of(&v, k)));
        }
    }
    if let Some(e) = v.get("storeErrors").as_arr().filter(|e| !e.is_empty()) {
        lines.push(format!("  damaged store files: {}", e.len()));
    }
    Out::ok(lines, v)
}

fn cmd_sessions(c: &Client) -> Out {
    let ov = match c.get("/admin/api/overview") {
        Ok(r) => r,
        Err(e) => return unreachable(e),
    };
    let admin = ov.status == 200;
    let (rows, lobbies) = if admin {
        let v = ov.json();
        (v.get("sessions").as_arr().cloned().unwrap_or_default(), v.get("lobbies").as_arr().cloned().unwrap_or_default())
    } else {
        let r = match c.get("/v1/sessions") {
            Ok(r) => r,
            Err(e) => return unreachable(e),
        };
        let l = r.json().get("lobbies").as_arr().cloned().unwrap_or_default();
        (l.clone(), l)
    };
    let mut lines = Vec::new();
    let mut data = Vec::new();
    for s in &rows {
        let sid = str_of(s, "sessionId");
        let l = lobbies.iter().find(|l| str_of(l, "sessionId") == sid).cloned().unwrap_or(Value::Null);
        let players = match s.get("players") {
            Value::Arr(a) => a.iter().filter(|p| p.get("connected").as_bool() != Some(false)).count().to_string(),
            v => v.as_f64().map(json::num_to_string).unwrap_or_default(),
        };
        let t = l.get("terrain");
        let terrain = if str_of(t, "mod").is_empty() { str_of(t, "world") } else { format!("{} ({})", str_of(t, "world"), str_of(t, "mod")) };
        let code = if admin { format!("  code {}", str_of(s, "code")) } else { String::new() };
        lines.push(format!("{}  \"{}\"  players {}/{}  rev {}  {}{}", sid, str_of(&l, "title"), players, num(s, "maxPlayers"), num(s, "revision"), terrain, code));
        data.push(Value::Obj(
            Obj::new()
                .with("sessionId", sid.as_str())
                .with("title", l.get("title").clone())
                .with("players", players.parse::<f64>().unwrap_or(0.0))
                .with("maxPlayers", s.get("maxPlayers").clone())
                .with("revision", s.get("revision").clone())
                .with("terrain", t.clone())
                .with("code", if admin { s.get("code").clone() } else { Value::Null }),
        ));
    }
    if lines.is_empty() {
        lines.push("No session.".into());
    }
    Out::ok(lines, Value::Obj(Obj::new().with("sessions", Value::Arr(data)).with("privileged", admin)))
}

fn cmd_host(c: &Client, o: &Opt) -> Out {
    let title = o.words.get(1..).map(|w| w.join(" ")).unwrap_or_default();
    let mut b = Obj::new().with("visibility", if o.flag("--private").is_some() { "private" } else { "public" });
    if !title.is_empty() {
        b.set("title", title.as_str().into());
    }
    if let Some(w) = o.flag("--world") {
        b.set("world", w.into());
    }
    if let Some(id) = o.flag("--id") {
        b.set("sessionId", id.into());
    }
    let r = match c.post("/v1/session", Value::Obj(b)) {
        Ok(r) => r,
        Err(e) => return unreachable(e),
    };
    let v = try_out!(admin_ok(r, "Creating the session"));
    let mut data = v.as_obj().cloned().unwrap_or_default();
    // The creator token lists the session even when it is private and may close it once empty
    // (`/v1/session/close-empty`). Output often ends up in a script log, so it stays out.
    data.remove("creatorToken");
    Out::ok(vec![format!("Session {} created. Join code: {}", str_of(&v, "sessionId"), str_of(&v, "code"))], Value::Obj(data))
}

fn cmd_members(c: &Client, o: &Opt) -> Out {
    let sid = try_out!(session_of(c, o, o.words.get(1)));
    let r = match c.get("/admin/api/overview") {
        Ok(r) => r,
        Err(e) => return unreachable(e),
    };
    let v = try_out!(admin_ok(r, "Listing members"));
    let Some(s) = v.get("sessions").as_arr().and_then(|a| a.iter().find(|s| str_of(s, "sessionId") == sid)).cloned() else {
        return Out::fail(1, "unknown-session", format!("No session {}.", sid));
    };
    let players = s.get("players").as_arr().cloned().unwrap_or_default();
    let mut lines: Vec<String> = players.iter().map(|p| format!("{}  {}  {}  {}", str_of(p, "clientId"), str_of(p, "name"), str_of(p, "role"), if p.get("connected").as_bool() == Some(true) { "connected" } else { "away" })).collect();
    if lines.is_empty() {
        lines.push("Nobody.".into());
    }
    Out::ok(lines, Value::Obj(Obj::new().with("sessionId", sid.as_str()).with("members", Value::Arr(players))))
}

fn git(c: &Client, sid: &str) -> Result<Value, Out> {
    let r = c.get(&format!("/admin/api/git?sessionId={}", enc(sid))).map_err(unreachable)?;
    admin_ok(r, "Reading the session")
}

fn cmd_branch(c: &Client, o: &Opt) -> Out {
    let sub = o.words.get(1).map(String::as_str).unwrap_or("list");
    if !matches!(sub, "list" | "new" | "create" | "delete" | "merge") {
        return usage("branch");
    }
    let sid = try_out!(session_of(c, o, None));
    let action = |body: Obj, what: &str| -> Result<Value, Out> {
        let r = c.post("/admin/api/branch", Value::Obj(body.with("sessionId", sid.as_str()))).map_err(unreachable)?;
        admin_ok(r, what)
    };
    match sub {
        "list" => {
            let v = try_out!(git(c, &sid));
            let rows = v.get("branches").as_arr().cloned().unwrap_or_default();
            let stats = v.get("branchStats");
            let lines = rows
                .iter()
                .map(|b| {
                    let n = str_of(b, "name");
                    let st = stats.get(&n);
                    format!("{}  ahead {}  behind {}{}", n, num(st, "ahead"), num(st, "behind"), if b.get("merged").as_bool() == Some(true) { "  merged" } else { "" })
                })
                .collect();
            Out::ok(lines, Value::Obj(Obj::new().with("sessionId", sid.as_str()).with("branches", Value::Arr(rows)).with("stats", stats.clone())))
        }
        "new" | "create" => {
            let Some(name) = o.words.get(2) else { return usage("branch") };
            let mut b = Obj::new().with("action", "create").with("name", name.as_str());
            if let Some(f) = o.flag("--from") {
                b.set("from", f.into());
            }
            let v = try_out!(action(b, "Creating the copy"));
            Out::ok(vec![format!("Copy {} created.", name)], v)
        }
        "delete" => {
            let Some(name) = o.words.get(2) else { return usage("branch") };
            try_out!(confirmed(o, &format!("Delete the copy {}?", name)));
            let v = try_out!(action(Obj::new().with("action", "delete").with("name", name.as_str()), "Deleting the copy"));
            Out::ok(vec![format!("Copy {} deleted.", name)], v)
        }
        "merge" => {
            let Some(from) = o.words.get(2) else { return usage("branch") };
            let into = o.words.get(3).cloned().unwrap_or_else(|| "main".into());
            let strategy = match o.flag("--all") {
                None => "fail",
                Some("copy") => "theirs",
                Some("target") => "ours",
                Some(_) => return Out::fail(2, "usage", "--all is copy (keep the copy's side) or target (keep the target's side)."),
            };
            let dry = o.flag("--dry-run").is_some();
            let mut b = Obj::new().with("action", "merge").with("from", from.as_str()).with("into", into.as_str()).with("strategy", strategy);
            if dry {
                b.set("dryRun", true.into());
            }
            match action(b, "The merge") {
                Ok(v) => {
                    let d = v.get("data");
                    let cnt = d.get("counts");
                    let head = if dry { "Trial merge, nothing applied:" } else { "Merged:" };
                    let mut lines = vec![format!("{} {} into {}: {} created, {} changed, {} removed, {} conflict(s)", head, from, into, num(cnt, "added"), num(cnt, "changed"), num(cnt, "removed"), num(d, "conflictsTotal"))];
                    for l in d.get("lines").as_arr().map(|a| a.iter().take(20).map(json::js_string).collect::<Vec<_>>()).unwrap_or_default() {
                        lines.push(format!("  {}", l));
                    }
                    Out::ok(lines, v)
                }
                Err(mut e) => {
                    if e.code == "merge-conflict" {
                        e.lines.push("Pick a side for every conflict: --all copy or --all target.".into());
                    }
                    e
                }
            }
        }
        _ => usage("branch"),
    }
}

fn cmd_save(c: &Client, o: &Opt) -> Out {
    let sid = try_out!(session_of(c, o, None));
    let label = o.words.get(1..).map(|w| w.join(" ")).unwrap_or_default();
    let mut b = Obj::new().with("sessionId", sid.as_str());
    if !label.is_empty() {
        b.set("label", label.as_str().into());
    }
    let r = match c.post("/admin/api/snapshot", Value::Obj(b)) {
        Ok(r) => r,
        Err(e) => return unreachable(e),
    };
    let v = try_out!(admin_ok(r, "Saving a version"));
    Out::ok(vec![format!("Version saved at revision {}.", num(&v, "revision"))], v)
}

fn versions_of(c: &Client, sid: &str) -> Result<Vec<Value>, Out> {
    Ok(git(c, sid)?.get("snapshots").as_arr().cloned().unwrap_or_default())
}

fn cmd_versions(c: &Client, o: &Opt) -> Out {
    let sid = try_out!(session_of(c, o, None));
    let list = try_out!(versions_of(c, &sid));
    let mut lines: Vec<String> = list.iter().map(|s| format!("{}  rev {}  {}  {}", str_of(s, "id"), num(s, "revision"), str_of(s, "at"), str_of(s, "label"))).collect();
    if lines.is_empty() {
        lines.push("No version yet.".into());
    }
    Out::ok(lines, Value::Obj(Obj::new().with("sessionId", sid.as_str()).with("versions", Value::Arr(list))))
}

fn cmd_restore(c: &Client, o: &Opt) -> Out {
    let Some(want) = o.words.get(1) else { return usage("restore") };
    let sid = try_out!(session_of(c, o, None));
    let id = if want == "latest" {
        let list = try_out!(versions_of(c, &sid));
        match list.iter().rev().find(|s| !str_of(s, "id").is_empty()) {
            Some(s) => str_of(s, "id"),
            None => return Out::fail(1, "no-version", "No version to restore."),
        }
    } else {
        want.clone()
    };
    try_out!(confirmed(o, &format!("Restore version {} of {}? Everyone in the session gets it.", id, sid)));
    let call = |confirm: bool| -> Result<Value, Out> {
        let r = c.post("/admin/api/snapshot/restore", Value::Obj(Obj::new().with("sessionId", sid.as_str()).with("id", id.as_str()).with("confirm", confirm))).map_err(unreachable)?;
        admin_ok(r, "The restore")
    };
    let mut said = Vec::new();
    let v = match call(false) {
        Ok(v) => v,
        Err(e) if e.code == "restore-shrinks" => {
            let d = e.data.get("data");
            let what = format!("This restore goes from {} to {} entities.", num(d, "current"), num(d, "target"));
            // The first --yes started the restore; the shrink needs it too, or a typed yes.
            if !(o.yes || ask(&format!("{} Type yes to confirm: ", what))) {
                let mut e = Out::fail(1, "restore-shrinks", format!("{} Not done: add --yes to confirm.", what));
                e.data = d.clone();
                return e;
            }
            said.push(what);
            try_out!(call(true))
        }
        Err(e) => return e,
    };
    said.push(format!("Version {} restored.", id));
    Out::ok(said, v)
}

fn cmd_commits(c: &Client, o: &Opt) -> Out {
    let sid = try_out!(session_of(c, o, None));
    let mut q = format!("/admin/api/commits?sessionId={}", enc(&sid));
    if let Some(b) = o.flag("--branch") {
        q.push_str(&format!("&branch={}", enc(b)));
    }
    if o.words.iter().any(|w| w == "all") || o.flag("--all").is_some() {
        q.push_str("&all=1");
    }
    if let Some(n) = o.flag("--limit") {
        q.push_str(&format!("&limit={}", enc(n)));
    }
    let r = match c.get(&q) {
        Ok(r) => r,
        Err(e) => return unreachable(e),
    };
    let v = try_out!(admin_ok(r, "The commit log"));
    let rows = v.get("commits").as_arr().cloned().unwrap_or_default();
    let mut lines: Vec<String> = rows
        .iter()
        .map(|c| {
            let id = str_of(c, "id");
            format!("{}  {}  {}  {}", id.chars().take(12).collect::<String>(), str_of(c, "branch"), str_of(c, "kind"), str_of(c, "message"))
        })
        .collect();
    if lines.is_empty() {
        lines.push("No commit.".into());
    }
    Out::ok(lines, v)
}

/// YYYYMMDD-HHMMSS (UTC) for a default file name. Days to a civil date without a time crate:
/// Howard Hinnant's `civil_from_days`, correct over the whole proleptic Gregorian range.
fn stamp() -> String {
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
    let (days, rem) = (secs.div_euclid(86400), secs.rem_euclid(86400));
    let z = days + 719468;
    let era = z.div_euclid(146097);
    let doe = z.rem_euclid(146097);
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!("{:04}{:02}{:02}-{:02}{:02}{:02}", y, m, d, rem / 3600, (rem % 3600) / 60, rem % 60)
}

fn cmd_export(c: &Client, o: &Opt) -> Out {
    let sid = try_out!(session_of(c, o, o.words.get(1)));
    if sid.is_empty() || sid.len() > 64 || !sid.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-') {
        return Out::fail(2, "usage", format!("Not a session id: {}", sid.chars().take(40).collect::<String>()));
    }
    let fmt = o.flag("--format").unwrap_or("json");
    if !matches!(fmt, "json" | "md" | "html") {
        return Out::fail(2, "usage", "--format is json, md or html.");
    }
    let file = o.words.get(2).cloned().unwrap_or_else(|| format!("EEM_{}_{}.{}", sid, stamp(), fmt));
    if file != "-" && std::path::Path::new(&file).exists() && !o.yes {
        return Out::fail(1, "exists", format!("The file already exists: {} (add --yes to overwrite)", file));
    }
    let path = format!("/v1/session/{}/export?format={}", enc(&sid), fmt);
    let mut r = match c.get(&path) {
        Ok(r) => r,
        Err(e) => return unreachable(e),
    };
    if r.status == 429 {
        // The server allows one export of a session per second: wait that second once.
        std::thread::sleep(Duration::from_millis(1100));
        r = match c.get(&path) {
            Ok(r) => r,
            Err(e) => return unreachable(e),
        };
    }
    if r.status != 200 {
        let v = r.json();
        let why = v.str_of("message").or_else(|| v.str_of("error")).map(String::from).unwrap_or_else(|| format!("HTTP {}", r.status));
        return Out::fail(1, if r.status == 403 { "forbidden" } else { "refused" }, format!("Export refused: {}", why));
    }
    if file == "-" {
        let _ = std::io::stdout().write_all(&r.body);
        return Out { ok: true, code: String::new(), lines: vec![], data: Value::Null, exit: 0 };
    }
    if let Err(e) = std::fs::write(&file, &r.body) {
        return Out::fail(1, "write-failed", format!("Cannot write {}: {}", file, e));
    }
    let n = r.body.len();
    Out::ok(vec![format!("History saved: {} ({} bytes)", file, n)], Value::Obj(Obj::new().with("file", file.as_str()).with("bytes", n).with("format", fmt)))
}

fn help(word: Option<&str>) -> String {
    if let Some(w) = word.and_then(|w| WORDS.iter().find(|x| x.0 == canon(w))) {
        return format!("usage: eem {}\n  {}\n\n{}\n", w.1, w.2, OPTIONS);
    }
    let mut s = String::from("usage: eem [options] <word> [arguments]\n\n");
    for (_, u, d) in WORDS {
        s.push_str(&format!("  eem {}\n      {}\n", u, d));
    }
    s.push_str(&format!("\n{}\n\nExit codes: 0 done, 1 refused or failed, 2 bad command line, 3 server unreachable.\n", OPTIONS));
    s
}

/// The command's own name for its synonyms.
fn canon(w: &str) -> &str {
    match w {
        "create" => "host",
        "log" => "commits",
        "server" => "status",
        x => x,
    }
}

fn print(out: &Out, as_json: bool) {
    if as_json {
        let v = Obj::new()
            .with("ok", out.ok)
            .with("code", if out.code.is_empty() { Value::Null } else { Value::from(out.code.as_str()) })
            .with("lines", Value::Arr(out.lines.iter().map(|l| Value::from(l.as_str())).collect()))
            .with("data", out.data.clone());
        println!("{}", json::stringify(&Value::Obj(v)));
        return;
    }
    // A refusal goes to stderr whole: a script reading stdout gets nothing from a failure.
    for l in &out.lines {
        // Titles, names and version labels are the players' text: an escape sequence in one would
        // drive the terminal of whoever runs the server.
        let l = l.replace(|c: char| c.is_control() && c != '\n' && c != '\t', " ");
        if out.ok {
            println!("{}", l);
        } else {
            eprintln!("{}", l);
        }
    }
}

/// The whole run; returns the exit code.
pub fn run(argv: &[String]) -> i32 {
    let env = |k: &str| std::env::var(k).ok();
    let o = match parse_argv(argv, &env) {
        Ok(o) => o,
        Err(e) => {
            eprintln!("{}", e);
            return 2;
        }
    };
    if argv.iter().any(|a| a == "--version" || a == "-V") {
        println!("eem (command line) {}", env!("CARGO_PKG_VERSION"));
        return 0;
    }
    let word = o.words.first().map(String::as_str).unwrap_or("");
    if o.help || word.is_empty() || word == "help" {
        let target = if word == "help" { o.words.get(1).map(String::as_str) } else if o.help { Some(word).filter(|w| !w.is_empty()) } else { None };
        print!("{}", help(target));
        return if word.is_empty() && !o.help { 2 } else { 0 };
    }
    let base = match parse_base(&o.server) {
        Ok(b) => b,
        Err(e) => {
            eprintln!("{}", e);
            return 2;
        }
    };
    let token = env("EEM_ADMIN_TOKEN").filter(|t| !t.is_empty()).or_else(|| if base.loopback { token_file(&env) } else { None }).unwrap_or_default();
    let c = Client { base, token, timeout: Duration::from_millis(o.timeout) };
    let out = match canon(word) {
        "health" => cmd_health(&c),
        "status" => {
            if word == "server" && !matches!(o.words.get(1).map(String::as_str), None | Some("status") | Some("health")) {
                usage("status")
            } else if word == "server" && o.words.get(1).map(String::as_str) == Some("health") {
                cmd_health(&c)
            } else {
                cmd_status(&c)
            }
        }
        "sessions" => cmd_sessions(&c),
        "host" => cmd_host(&c, &o),
        "members" => cmd_members(&c, &o),
        "branch" => cmd_branch(&c, &o),
        "save" => cmd_save(&c, &o),
        "versions" => cmd_versions(&c, &o),
        "restore" => cmd_restore(&c, &o),
        "commits" => cmd_commits(&c, &o),
        "export" => cmd_export(&c, &o),
        _ => Out::fail(2, "unknown-command", format!("Unknown command: {}. Try eem help.", word)),
    };
    print(&out, o.json);
    out.exit
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A token file the server accepts (12 characters and up) is one the command line reads, or a
    /// server set up with a 12 to 15 character token could not be reached with the file alone.
    #[test]
    fn the_token_file_minimum_is_the_servers() {
        let home = std::env::temp_dir().join(format!("eem-cli-tok-{}", std::process::id()));
        std::fs::create_dir_all(&home).unwrap();
        let env = |k: &str| (k == "EEM_HOME").then(|| home.to_string_lossy().into_owned());
        for (tok, read) in [("abcdefghijk", false), ("abcdefghijkl", true), ("abcdefghijklmno", true), ("abcdefghijklmnop", true)] {
            std::fs::write(home.join("admin.token"), format!("{tok}\n")).unwrap();
            assert_eq!(token_file(&env), read.then(|| tok.to_string()), "{} characters", tok.len());
        }
        let _ = std::fs::remove_dir_all(&home);
    }
}
