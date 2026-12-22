//! The HTTP side of `Core`: request and response types, the origin guard, CORS, and the public
//! routes (`/v1/*`: health, send/poll fallback, joins, tickets, exports). `/admin/*` goes on to
//! admin.rs, `/v1/local/*` to local.rs. transport.rs reads the bytes; nothing here touches a socket.
use crate::archive;
use crate::discover::{list_lobbies, version_info, LobbyQuery};
use crate::json::{self, js_slice_to, Obj, Value};
use crate::limits::{client_key, hash_token, is_loopback_addr, new_token, now_ms, really_local, safe_equal, token_matches, Headers, TokenBucket};
use crate::lobby::{check_join, connected_count, JoinCheck};
use crate::presence::client_color;
use crate::protocol::{self, normalize_code, sanitize_settings, EEM_VERSION, PROTOCOL_VERSION};
use crate::server::*;
use crate::session::MAIN;

pub use crate::version::SERVER_VERSION;
pub const MAX_HEADER_BYTES: usize = 16 * 1024;
pub const ADMIN_BODY_BYTES: usize = 1_000_000;

pub struct Request {
    pub method: String,
    pub path: String,
    pub query: Vec<(String, String)>,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
    /// The body was over the cap of its route and was not kept.
    pub too_large: bool,
    /// Socket address of the caller, Node style.
    pub remote: String,
    /// The body as protocol::parse_wire read it, before the state lock (None: no body).
    pub parsed: Option<Result<Value, json::ParseError>>,
    /// An import body's archive, validated where the body was read (outside the lock); taken
    /// once by the import route. Empty for every other request.
    pub archive: std::sync::Mutex<Option<Result<crate::archive::Parsed, crate::archive::ArchiveErr>>>,
}

impl Headers for Request {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str())
    }
}

impl Request {
    pub fn q(&self, k: &str) -> Option<&str> {
        self.query.iter().find(|(a, _)| a == k).map(|(_, v)| v.as_str())
    }
    pub fn h(&self, k: &str) -> Option<&str> {
        self.header(k)
    }
    pub fn text(&self) -> String {
        String::from_utf8_lossy(&self.body).into_owned()
    }
    pub fn body_obj(&self) -> Value {
        if let Some(r) = &self.parsed {
            return match r {
                Ok(v) if v.is_obj() => v.clone(),
                _ => Value::obj(),
            };
        }
        match json::parse(&self.text()) {
            Ok(v) if v.is_obj() => v,
            _ => Value::obj(),
        }
    }
}

pub struct Response {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
    pub close: bool,
    /// An event stream (`/v1/local/events`): the head goes out, then each string as it comes.
    pub sse: Option<std::sync::mpsc::Receiver<String>>,
}

impl Response {
    pub fn new(status: u16) -> Response {
        Response { status, headers: Vec::new(), body: Vec::new(), close: false, sse: None }
    }
    pub fn json(status: u16, v: &Value) -> Response {
        let mut r = Response::new(status);
        r.set("Content-Type", "application/json");
        r.body = json::stringify(v).into_bytes();
        r
    }
    pub fn set(&mut self, k: &str, v: &str) {
        if let Some(e) = self.headers.iter_mut().find(|(a, _)| a.eq_ignore_ascii_case(k)) {
            e.1 = v.to_string();
        } else {
            self.headers.push((k.to_string(), v.to_string()));
        }
    }
    pub fn with(mut self, k: &str, v: &str) -> Response {
        self.set(k, v);
        self
    }
}

pub fn jerr(status: u16, code: &str) -> Response {
    Response::json(status, &Value::Obj(Obj::new().with("error", code)))
}

pub fn reason(status: u16) -> &'static str {
    match status {
        101 => "Switching Protocols",
        200 => "OK",
        204 => "No Content",
        302 => "Found",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        409 => "Conflict",
        413 => "Payload Too Large",
        429 => "Too Many Requests",
        431 => "Request Header Fields Too Large",
        500 => "Internal Server Error",
        501 => "Not Implemented",
        503 => "Service Unavailable",
        _ => "",
    }
}

fn hexval(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// application/x-www-form-urlencoded decoding, as URLSearchParams does it.
pub fn form_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'+' => out.push(b' '),
            b'%' if i + 2 < b.len() => match (hexval(b[i + 1]), hexval(b[i + 2])) {
                (Some(h), Some(l)) => {
                    out.push(h * 16 + l);
                    i += 2;
                }
                _ => out.push(b'%'),
            },
            c => out.push(c),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Splits a request target into (pathname, query pairs).
pub fn split_target(target: &str) -> (String, Vec<(String, String)>) {
    let t = target.split('#').next().unwrap_or("");
    let t = if let Some(rest) = t.strip_prefix("http://").or_else(|| t.strip_prefix("https://")) {
        match rest.find('/') {
            Some(i) => &rest[i..],
            None => "/",
        }
    } else {
        t
    };
    let (p, q) = match t.find('?') {
        Some(i) => (&t[..i], &t[i + 1..]),
        None => (t, ""),
    };
    let mut path = if p.is_empty() { "/".to_string() } else { p.to_string() };
    if !path.starts_with('/') {
        path.insert(0, '/');
    }
    let mut query = Vec::new();
    for part in q.split('&').filter(|x| !x.is_empty()) {
        let (k, v) = match part.find('=') {
            Some(i) => (&part[..i], &part[i + 1..]),
            None => (part, ""),
        };
        query.push((form_decode(k), form_decode(v)));
    }
    (path, query)
}

/// `new URL(origin).hostname`, None when the origin does not parse.
pub fn origin_host(origin: &str) -> Option<String> {
    let i = origin.find("://")?;
    let scheme = &origin[..i];
    if scheme.is_empty() || !scheme.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'-' || b == b'.') {
        return None;
    }
    let rest = &origin[i + 3..];
    // WHATWG URL: in a special scheme a backslash ends the authority like a slash.
    let special = matches!(scheme.to_ascii_lowercase().as_str(), "http" | "https" | "ws" | "wss" | "ftp" | "file");
    let end = rest.find(|c| c == '/' || c == '?' || c == '#' || (special && c == '\\')).unwrap_or(rest.len());
    let auth = &rest[..end];
    let auth = auth.rsplit('@').next().unwrap_or("");
    let host = if auth.starts_with('[') {
        let close = auth.find(']')?;
        &auth[..=close]
    } else {
        match auth.rfind(':') {
            Some(c) => &auth[..c],
            None => auth,
        }
    };
    if host.is_empty() || host.contains(' ') {
        return None;
    }
    Some(host.to_ascii_lowercase())
}

fn is_ip_literal(s: &str) -> bool {
    s.parse::<std::net::IpAddr>().is_ok()
}

/// The Origin names the same scheme-less authority as the Host header.
fn same_origin(origin: &str, host: Option<&str>) -> bool {
    let Some(host) = host.map(|h| h.trim().to_ascii_lowercase()).filter(|h| !h.is_empty()) else { return false };
    let Some(i) = origin.find("://") else { return false };
    let auth = origin[i + 3..].trim_end_matches('/').to_ascii_lowercase();
    !auth.contains('/') && !auth.contains('@') && auth == host
}

const LOOPBACK_HOSTS: [&str; 4] = ["localhost", "127.0.0.1", "::1", "[::1]"];

fn sid_path_ok(s: &str) -> bool {
    !s.is_empty() && s.len() <= 64 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

impl Core {
    /// Browser cross-origin guard, for HTTP and websocket upgrades alike. A page on another site can
    /// POST to `http://localhost:PORT` without a CORS preflight and the request still runs; but a
    /// browser always sends Origin then, so a foreign Origin is refused. Native clients (the
    /// extension, the app) send none and pass.
    pub fn origin_allowed(&self, req: &Request) -> bool {
        let Some(origin) = req.h("origin") else { return true };
        let Some(host) = origin_host(origin) else { return false };
        if LOOPBACK_HOSTS.contains(&host.as_str()) {
            return true;
        }
        let own = host_of_header(req.h("host"));
        if host != own {
            return false;
        }
        self.same_host_trusted(req, &own)
    }

    /// Origin equal to Host proves nothing under a DNS name on a server meant for this PC or the
    /// LAN: after a DNS rebind, a foreign page has both set to its own name (EEM-S15). The name is
    /// trusted only on a dedicated server, when listed in EEM_ALLOWED_HOSTS, or behind a local tunnel
    /// (loopback socket carrying `cf-ray`, a header a browser WebSocket cannot set).
    fn same_host_trusted(&self, req: &Request, own: &str) -> bool {
        if is_ip_literal(own) {
            return true;
        }
        if self.o.mode == "dedicated" {
            return true;
        }
        if self.o.allowed_hosts.iter().any(|h| h == own) {
            return true;
        }
        is_loopback_addr(&req.remote) && req.h("cf-ray").is_some()
    }

    /// The admin token in `x-eem-admin`, compared in constant time. With no token configured, only
    /// a really local caller (loopback, loopback Host, no proxy header) is admin.
    pub fn is_admin_req(&self, req: &Request) -> bool {
        if self.o.admin_token.is_empty() {
            return really_local(&req.remote, req);
        }
        req.h("x-eem-admin").map(|g| safe_equal(g, &self.o.admin_token)).unwrap_or(false)
    }

    pub fn remote_of(&self, req: &Request) -> String {
        client_key(&req.remote, req)
    }

    /// `/v1/poll` budget per caller: 10 a second, bursts of 20. Past 5000 callers the table is
    /// dropped rather than grown.
    fn poll_take(&mut self, addr: &str) -> bool {
        if !self.poll_buckets.contains_key(addr) && self.poll_buckets.len() > 5000 {
            self.poll_buckets.clear();
        }
        self.poll_buckets.entry(addr.to_string()).or_insert_with(|| TokenBucket::new(10.0, 20.0)).take()
    }

    /// One HTTP request (not an upgrade). The caller already read the body.
    pub fn handle_http(&mut self, req: &Request) -> Response {
        let mut res = self.route_http(req);
        // Reflected only for the page's own origin (the console, a page served here): no other
        // origin, loopback ones included, gets to read an answer.
        if let Some(o) = req.h("origin").filter(|o| same_origin(o, req.h("host")) && self.origin_allowed(req)) {
            res.set("Access-Control-Allow-Origin", o);
            res.set("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
            res.set("Access-Control-Allow-Headers", "Content-Type, x-eem-admin, x-eem-token, x-eem-creator, x-eem-code, x-eem-client");
        }
        res.set("Vary", "Origin");
        if req.path.starts_with("/admin/api/") {
            res.set("Cache-Control", "no-store");
        }
        res
    }

    fn route_http(&mut self, req: &Request) -> Response {
        let path = req.path.as_str();
        let m = req.method.as_str();
        if path == "/v1/info" && (m == "GET" || m == "HEAD") {
            let mut r = Response::json(200, &self.info_value(self.session_count_for(req)));
            r.set("Cache-Control", "no-store");
            if m == "HEAD" {
                let n = r.body.len();
                r.body.clear();
                r.set("Content-Length", &n.to_string());
            }
            return r;
        }
        let allowed = self.origin_allowed(req);
        if m == "OPTIONS" {
            return Response::new(if allowed { 204 } else { 403 });
        }
        if m == "POST" && !allowed {
            return jerr(403, "origin-denied");
        }
        if path == "/health" || path == "/v1/health" {
            return Response::json(
                200,
                &Value::Obj(
                    Obj::new()
                        .with("ok", true)
                        .with("v", PROTOCOL_VERSION)
                        .with("sessions", self.session_count_for(req))
                        .with("mode", if self.o.mode.is_empty() { "local" } else { self.o.mode.as_str() })
                        .with("auth", !self.o.admin_token.is_empty())
                        .with("serverVersion", SERVER_VERSION)
                        .with("features", crate::server::session_features(true))
                        .with("projectsVersion", 1)
                        .with("bind", if self.o.loopback { "loopback" } else if self.o.bind == "127.0.0.1" || self.o.bind == "localhost" { "local" } else { "network" }),
                ),
            );
        }
        if path.starts_with("/v1/local/") || path == "/v1/local" {
            return self.local_api(req);
        }
        let body_route = m == "POST" && matches!(path, "/v1/send" | "/v1/client/join" | "/v1/join" | "/v1/ticket" | "/v1/session/close-empty" | "/v1/session" | "/v1/session/import" | "/v1/session/import/inspect");
        if body_route && req.too_large {
            let mut r = jerr(413, "body-too-large");
            r.set("Connection", "close");
            r.close = true;
            return r;
        }
        match (m, path) {
            ("POST", "/v1/send") => return self.http_send(req),
            ("GET", "/v1/poll") => return self.http_poll(req),
            ("POST", "/v1/client/join") => return self.http_client_join(req),
            ("POST", "/v1/join") => return self.http_join(req),
            ("POST", "/v1/ticket") => {
                let msg = req.body_obj();
                let addr = self.remote_of(req);
                if !self.code_limiter.allowed(&addr) {
                    return jerr(429, "rate-limited");
                }
                let pw = msg.get("password").as_str().unwrap_or("");
                if pw.is_empty() || json::js_len(pw) > 128 {
                    self.code_limiter.fail(&addr);
                    return jerr(400, "bad-password");
                }
                // A mint past the address's live tickets is a failure too: no client needs more
                // than a few at once, and a flood is then turned away by the limiter (429)
                // instead of churning the table.
                if self.tickets_held_by(&addr) >= crate::server::TICKETS_PER_ADDR {
                    self.code_limiter.fail(&addr);
                }
                let Some(t) = self.issue_ticket(pw, &addr) else {
                    return jerr(503, "tickets-full");
                };
                return Response::json(200, &Value::Obj(Obj::new().with("ok", true).with("ticket", t).with("ttlMs", 15.0 * 60000.0)));
            }
            _ => {}
        }
        if m == "GET" {
            if let Some(id) = path.strip_prefix("/v1/session/").and_then(|r| r.strip_suffix("/export")) {
                if sid_path_ok(id) {
                    return self.http_export(req, id);
                }
            }
        }
        match (m, path) {
            ("GET", "/v1/session/members") => return self.http_members(req),
            ("POST", "/v1/session/close-empty") => {
                let msg = req.body_obj();
                let sid = json::js_string_or_empty(msg.get("sessionId"));
                let Some(s) = self.sess(&sid) else { return jerr(200, "unknown-session") };
                if !token_matches(msg.get("creatorToken").as_str(), s.creator_hash.as_deref()) {
                    // Without its creator token a private session is one that does not exist.
                    return if s.settings.visibility == "public" { jerr(403, "forbidden") } else { jerr(200, "unknown-session") };
                }
                if connected_count(s) > 0 {
                    return jerr(200, "not-empty");
                }
                self.log_event("session-close", "empty session closed by its creator", &sid, "");
                self.drop_session(&sid, "");
                return Response::json(200, &Value::Obj(Obj::new().with("ok", true)));
            }
            ("POST", "/v1/session") => return self.http_create(req),
            ("POST", "/v1/session/import") => return self.http_import(req, false),
            ("POST", "/v1/session/import/inspect") => return self.http_import(req, true),
            ("GET", "/v1/sessions") => return self.http_sessions(req),
            ("GET", "/v1/version") => {
                let platform = format!("{} {}", node_platform(), node_arch());
                let info = version_info(EEM_VERSION, PROTOCOL_VERSION as i64, SERVER_VERSION, self.started_at, self.session_count_for(req), &format!("v{}-rust", env!("CARGO_PKG_VERSION")), &platform);
                return Response::json(200, &info).with("Cache-Control", "no-store");
            }
            ("GET", "/v1/ui") => {
                // The queue is read by the app on this machine. Anyone else gets the views
                // without the session ids: an id is half of what it takes to join a session
                // that has no password, and this route asks for nothing.
                let local = really_local(&req.remote, req);
                let since = parse_int(req.q("since").unwrap_or("0"));
                let ev: Vec<Value> = self
                    .ui_events
                    .iter()
                    .filter(|e| (e.seq as f64) > since)
                    .map(|e| Value::Obj(Obj::new().with("seq", e.seq).with("at", e.at).with("view", e.view.as_str()).with("sessionId", if local { e.session_id.as_str() } else { "" })))
                    .collect();
                return Response::json(200, &Value::Obj(Obj::new().with("events", Value::Arr(ev)))).with("Cache-Control", "no-store");
            }
            _ => {}
        }
        if path == "/admin" {
            return Response::new(302).with("Location", "/admin/");
        }
        if path.starts_with("/admin/") {
            if let Some(r) = self.handle_admin(req) {
                return r;
            }
        }
        jerr(404, "not-found")
    }

    /// How many sessions a caller is told about (/health, /v1/info, /v1/version): all of them for
    /// this machine and the admin token, the public ones for anyone else. A private session is
    /// nobody else's business, not even as a number.
    pub fn session_count_for(&self, req: &Request) -> usize {
        if really_local(&req.remote, req) || self.is_admin_req(req) {
            self.sessions.sessions.len()
        } else {
            self.sessions.sessions.values().filter(|s| s.settings.visibility == "public").count()
        }
    }

    pub fn info_value(&self, sessions: usize) -> Value {
        let mut o = self.o.info.clone();
        o.set("serverVersion", SERVER_VERSION.into());
        o.set("uptimeSec", ((now_ms() - self.started_at) / 1000.0).floor().into());
        o.set("startedAt", crate::logging::iso_time(self.started_at).into());
        o.set("sessions", sessions.into());
        let mut out = Obj::new();
        for k in ["ok", "v", "serverVersion", "uptimeSec", "startedAt", "sessions", "mode", "auth", "requirePassword", "maxSessions", "maxClients", "locked", "allowList"] {
            if let Some(v) = o.get(k) {
                out.set(k, v.clone());
            }
        }
        Value::Obj(out)
    }

    /// A short-lived non-socket peer. Frames sent to it pile up in its `inbox` (2000 at most) and
    /// `drop_temp_peer` hands them back as the HTTP answer.
    pub fn temp_peer(&mut self, alive: bool) -> u64 {
        let id = self.next_peer_id;
        self.next_peer_id += 1;
        let mut p = Peer::new(id, std::sync::Arc::new(crate::net::Outbox::default()), false);
        p.alive = alive;
        self.peers.insert(id, p);
        id
    }

    pub fn drop_temp_peer(&mut self, pid: u64) -> Vec<Value> {
        self.set_peer_session(pid, None);
        self.peers.remove(&pid).map(|p| p.inbox).unwrap_or_default()
    }

    /// `/v1/send`, the HTTP fallback for one wire message. There is no connection to bind an
    /// identity to, so everything except join, create, list, ping and ui.query must prove membership
    /// with clientId plus resumeToken (body or `x-eem-token`), or gets 401.
    fn http_send(&mut self, req: &Request) -> Response {
        let addr = self.remote_of(req);
        let local = really_local(&req.remote, req);
        let pid = self.temp_peer(false);
        if let Some(p) = self.peers.get_mut(&pid) {
            p.addr = addr;
            p.local = local;
        }
        let mut status = 200;
        let parsed = req.parsed.clone().unwrap_or_else(|| crate::protocol::parse_wire(&req.text()));
        match parsed {
            Err(_) => {
                if let Some(p) = self.peers.get_mut(&pid) {
                    p.inbox.push(err_frame("bad-json"));
                }
            }
            Ok(msg) => {
                let kind = msg.get("kind").as_str().unwrap_or("");
                let open = matches!(kind, "session.join" | "session.create" | "session.list" | "ping" | "ui.query");
                // An open kind with a seat attached (clientId and resumeToken) is read as that
                // member's: ui.query behind a lock answers a member, and only a member.
                let seat_given = msg.get("clientId").as_str().is_some() && (msg.get("resumeToken").as_str().is_some() || req.h("x-eem-token").is_some());
                if (msg.is_obj() || msg.is_arr()) && (!open || (kind == "ui.query" && seat_given)) {
                    let sid = if msg.get("sessionId").truthy() {
                        json::js_string(msg.get("sessionId"))
                    } else if msg.get("params").get("sessionId").truthy() {
                        json::js_string(msg.get("params").get("sessionId"))
                    } else {
                        json::js_string_or_empty(msg.get("op").get("sessionId"))
                    };
                    let cid = match msg.get("clientId").as_str() {
                        Some(c) => c.to_string(),
                        None => msg.get("op").get("clientId").as_str().unwrap_or("").to_string(),
                    };
                    let token = match msg.get("resumeToken").as_str() {
                        Some(t) => Some(t.to_string()),
                        None => req.h("x-eem-token").map(String::from),
                    };
                    // A seat, and not one a ban has ended (access.rs seated).
                    let ok = !sid.is_empty() && self.seated(&sid, &cid, token.as_deref());
                    if ok {
                        if let Some(p) = self.peers.get_mut(&pid) {
                            p.client_id = Some(cid);
                            p.http_verified = true;
                        }
                        self.set_peer_session(pid, Some(&sid));
                    } else if !open {
                        status = 401;
                        if let Some(p) = self.peers.get_mut(&pid) {
                            p.inbox.push(err_detail("unauthorized", "clientId + resumeToken required"));
                        }
                    }
                }
                if status == 200 {
                    self.handle_message_guarded(pid, msg);
                }
            }
        }
        let out = self.drop_temp_peer(pid);
        Response::json(status, &Value::Obj(Obj::new().with("ok", status == 200).with("messages", Value::Arr(out))))
    }

    /// handle_message with a panic turned into an `internal` error frame.
    pub fn handle_message_guarded(&mut self, pid: u64, msg: Value) {
        let kind = msg.get("kind").as_str().unwrap_or("").to_string();
        let timed = kind == "op.submit" || kind == "branch.merge";
        let op_type = if kind == "op.submit" { msg.get("op").get("type").as_str().unwrap_or("").to_string() } else { String::new() };
        if kind == "op.submit" {
            self.stats.totals.ops_in += 1;
        }
        let t0 = std::time::Instant::now();
        self.handle_message_guarded_inner(pid, msg);
        if timed {
            let sid = self.peers.get(&pid).and_then(|p| p.session_id.clone());
            self.metrics_note(sid.as_deref(), &kind, &op_type, t0.elapsed().as_secs_f64() * 1000.0);
        }
    }

    fn handle_message_guarded_inner(&mut self, pid: u64, msg: Value) {
        let rid = clean_req_id(msg.get("reqId"));
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| self.handle_message(pid, msg)));
        if let Err(e) = r {
            let detail = if let Some(s) = e.downcast_ref::<&str>() {
                s.to_string()
            } else if let Some(s) = e.downcast_ref::<String>() {
                s.clone()
            } else {
                "panic".to_string()
            };
            crate::logging::warn("server.handler_panic", Obj::new().with("detail", detail.as_str()));
            self.internal_error(pid, rid, &detail);
        }
    }

    fn http_poll(&mut self, req: &Request) -> Response {
        let sid = req.q("sessionId").unwrap_or("").to_string();
        let addr = self.remote_of(req);
        if !self.poll_take(&addr) {
            return jerr(429, "rate-limited");
        }
        if self.sess(&sid).is_none() {
            self.load_session(&sid);
        }
        let since = parse_int(req.q("since").unwrap_or("0")) as i64;
        // An unknown id answers as a private one does: anything else tells a stranger which
        // ids exist. (Node answered a resync at head 0 here.)
        let Some(s) = self.sess(&sid) else {
            return jerr(403, "forbidden");
        };
        let cid = req.q("clientId").unwrap_or("");
        let token = req.q("token").filter(|t| !t.is_empty()).or_else(|| req.h("x-eem-token"));
        if s.settings.password.is_some() || s.settings.visibility != "public" {
            let ok = !cid.is_empty() && s.clients.get(cid).map(|r| token_matches(token, if r.token_hash.is_empty() { None } else { Some(r.token_hash.as_str()) })).unwrap_or(false);
            if !ok {
                return jerr(403, "forbidden");
            }
        }
        if let Some((code, detail)) = self.content_gate(&sid, req) {
            if !self.seated(&sid, cid, token) {
                return gate_refusal(code, detail);
            }
        }
        let (ops, resync) = self.session_state_for(&sid, since, MAIN);
        let rev = self.sess(&sid).unwrap().revision;
        if resync {
            Response::json(200, &Value::Obj(Obj::new().with("v", 1).with("kind", "resync.required").with("head", rev)))
        } else {
            // The same view a socket member gets: a code-off session's stored code stays out
            // (a public session without a password needs no token here at all).
            let mut v = Value::Obj(Obj::new().with("v", 1).with("kind", "session.state").with("revision", rev).with("ops", Value::Arr(ops)));
            self.code_view(&sid, &mut v);
            Response::json(200, &v)
        }
    }

    fn find_live_peer(&self, want: &str) -> Option<u64> {
        let by_client = self.peers.iter().filter(|(_, p)| p.alive && p.client_id.as_deref() == Some(want)).map(|(id, _)| *id).min();
        by_client.or_else(|| self.peers.iter().filter(|(_, p)| p.alive && p.listen_id.as_deref() == Some(want)).map(|(id, _)| *id).min())
    }

    fn http_client_join(&mut self, req: &Request) -> Response {
        let msg = req.body_obj();
        if !self.is_admin_req(req) {
            let qt = req.q("token").unwrap_or("");
            if !qt.is_empty() && !self.o.admin_token.is_empty() && safe_equal(qt, &self.o.admin_token) {
                crate::logging::warn("http.deprecated_query_token", Obj::new().with("detail", "/v1/client/join: ?token= is deprecated, send the x-eem-admin header"));
            } else {
                return jerr(403, "admin-denied");
            }
        }
        let want = msg.get("clientId").as_str().unwrap_or("").to_string();
        let Some(found) = self.find_live_peer(&want) else {
            return Response::json(200, &Value::Obj(Obj::new().with("error", "unknown-client").with("detail", want)));
        };
        self.ensure_loaded(&msg);
        let probe = join_probe(&msg, false);
        match check_join(&self.sessions, &probe, Some(self.o.max_players_cap as f64)) {
            JoinCheck::Fail { code, detail, .. } => Response::json(200, &Value::Obj(Obj::new().with("error", code).with("detail", detail))),
            JoinCheck::Ok { session_id, is_new, .. } => {
                if is_new || self.sess(&session_id).is_none() {
                    return jerr(404, "unknown-session");
                }
                let code = self.sess(&session_id).unwrap().code.clone().unwrap_or_default();
                self.reply(found, obj("join.request").with("sessionId", session_id.as_str()).with("code", code).with("via", "server").with("forClientId", want.as_str()));
                self.log_event("client-join", &format!("{} -> {} (launcher)", want, session_id), &session_id, &want);
                Response::json(200, &Value::Obj(Obj::new().with("ok", true).with("clientId", want).with("sessionId", session_id)))
            }
        }
    }

    fn http_banned(&mut self, sid: &str, msg: &Value, addr: &str, b: &crate::session::Ban) -> Response {
        self.log_banned(sid, js_slice_to(msg.get("clientId").as_str().unwrap_or(""), 64), addr, b);
        let mut o = Obj::new().with("error", "banned");
        o.assign(&b.refusal(now_ms()));
        Response::json(200, &Value::Obj(o))
    }

    fn http_join(&mut self, req: &Request) -> Response {
        let mut msg = req.body_obj();
        let addr = self.remote_of(req);
        let code_in = if msg.get("code").truthy() { normalize_code(msg.get("code")) } else { String::new() };
        let reference = if code_in.is_empty() { json::js_string_or_empty(msg.get("sessionId")) } else { code_in };
        let pw_key = format!("{}|{}", reference, addr);
        if !self.pw_limiter.allowed(&pw_key) || !self.code_limiter.allowed(&addr) {
            return jerr(429, "rate-limited");
        }
        self.resolve_tickets(&mut msg);
        self.ensure_loaded(&msg);
        let unknown = || Response::json(404, &Value::Obj(Obj::new().with("error", "unknown-session").with("detail", json::js_string_or_empty(msg.get("sessionId")))));
        // A private session asked for by id, from another machine without the admin token, is
        // answered as an id that does not exist (the socket join does the same): its players,
        // terrain and mods are for the people who hold the code.
        let local = really_local(&req.remote, req);
        if !msg.get("code").truthy() && !local && !self.is_admin_req(req) {
            let sid = json::js_string_or_empty(msg.get("sessionId"));
            if self.sess(&sid).map(|s| s.settings.visibility != "public").unwrap_or(false) {
                return unknown();
            }
        }
        let probe = join_probe(&msg, true);
        match check_join(&self.sessions, &probe, Some(self.o.max_players_cap as f64)) {
            JoinCheck::Fail { code, detail, missing, terrain, .. } => {
                if code == "wrong-password" {
                    self.pw_limiter.fail(&pw_key);
                } else if code == "bad-code" {
                    // The code their own kick retired: said so, and not counted as a guess.
                    let person = self.person_by_secret(msg.get("idToken").as_str());
                    if let Some((bsid, b)) = self.ban_by_old_code(&reference, &json::js_string_or_empty(msg.get("clientId")), if local { "" } else { &addr }, &person) {
                        return self.http_banned(&bsid, &msg, &addr, &b);
                    }
                    self.code_limiter.fail(&addr);
                }
                Response::json(200, &Value::Obj(Obj::new().with("error", code).with("detail", detail).with("missing", Value::Arr(missing.unwrap_or_default())).with_opt("terrain", terrain)))
            }
            JoinCheck::Ok { session_id, is_new, .. } => {
                let s = if is_new { None } else { self.sess(&session_id) };
                let Some(s) = s else {
                    return unknown();
                };
                // Kicked from this machine's address: say so now rather than at the socket join.
                if !local && !self.is_admin_req(req) {
                    let cid = json::js_string_or_empty(msg.get("clientId"));
                    let seat = self.seated(&session_id, &cid, msg.get("resumeToken").as_str());
                    let person = self.person_by_secret(msg.get("idToken").as_str());
                    if let Some(b) = s.ban_on_join(&cid, &addr, &person, self.owns_client_id(&person, &cid), seat, now_ms()).cloned() {
                        return self.http_banned(&session_id, &msg, &addr, &b);
                    }
                }
                // A locked or listed session's code goes to those the gates let in: this machine,
                // the admin key, a member back in its slot, a listed person, a live invite. With
                // the code, anyone else would read through the console routes what the join keeps
                // from them.
                let gated = self.content_gate(&session_id, req).is_some()
                    && !self.seated(&session_id, msg.get("clientId").as_str().unwrap_or(""), msg.get("resumeToken").as_str())
                    && !self.would_admit(&session_id, &msg);
                // An invite or a secret that opens nothing here is a guess, counted as a wrong code
                // is: otherwise this route tells a guesser, for free and without end, which invite
                // works (an empty code, or the code).
                let proof = msg.get("invite").as_str().map(|t| !t.is_empty()).unwrap_or(false) || msg.get("idToken").as_str().map(|t| !t.is_empty()).unwrap_or(false);
                if gated && proof {
                    self.code_limiter.fail(&addr);
                }
                let s = self.sess(&session_id).unwrap();
                let show = (msg.get("code").truthy() || s.settings.visibility == "public") && !gated;
                let (world, req_mods, host) = Core::session_facts(s);
                Response::json(
                    200,
                    &Value::Obj(
                        Obj::new()
                            .with("ok", true)
                            .with("sessionId", s.session_id.as_str())
                            .with("code", if show { s.code.clone().unwrap_or_default() } else { String::new() })
                            .with("players", connected_count(s))
                            .with("maxPlayers", s.settings.max_players)
                            .with("world", world)
                            .with("requiredMods", Value::Arr(req_mods))
                            .with("hostPresent", host)
                            // 0.7.0 (access.rs): whether a newcomer gets in at all. A member back
                            // in its own slot passes either way; `allowList` means an invite or a
                            // listed identity.
                            .with("locked", s.settings.locked)
                            .with("allowList", s.settings.allow_list)
                            .with("serverLocked", self.o.server_locked)
                            .with("serverAllowList", self.o.server_allow_list),
                    ),
                )
            }
        }
    }

    fn http_export(&mut self, req: &Request, sid: &str) -> Response {
        let addr = self.remote_of(req);
        if !self.code_limiter.allowed(&addr) {
            return jerr(429, "rate-limited");
        }
        let cid = req.h("x-eem-client").unwrap_or("").to_string();
        let tok = req.h("x-eem-token").unwrap_or("").to_string();
        if self.sess(sid).is_none() {
            self.load_session(sid);
        }
        let known = self.sess(sid).is_some();
        // A seat, and not one a ban has ended (access.rs seated).
        let member = known && self.seated(sid, &cid, Some(&tok));
        if !member && !self.is_admin_req(req) {
            self.code_limiter.fail(&addr);
            return jerr(403, "forbidden");
        }
        if !known {
            return jerr(404, "unknown-session");
        }
        if self.throttled(&format!("xh|{}", sid), 1000.0) {
            return jerr(429, "rate-limited");
        }
        // A member's token is not enough for the code: with allowInit off, the archive holds code
        // that this session chose not to share.
        if self.export_withheld(sid, self.is_admin_req(req)) {
            return Response::json(403, &Value::Obj(Obj::new().with("error", "code-withheld").with("message", "this session does not share code (allowInit off) and its data holds code")));
        }
        let f = req.q("format").filter(|x| !x.is_empty()).unwrap_or("json").to_string();
        if f != "json" && f != "md" && f != "html" {
            return Response::json(400, &Value::Obj(Obj::new().with("error", "bad-format").with("message", "json, md or html")));
        }
        let states = req.q("states") != Some("0");
        let built = {
            let s = self.sess(sid).unwrap();
            let name_of = Core::archive_name_of(s);
            archive::build_archive(s, &name_of, states, None)
        };
        let a = match built {
            Ok(a) => a,
            Err(e) => {
                return Response::json(if e.error == "too-large" { 413 } else { 400 }, &Value::Obj(Obj::new().with("error", e.error).with("message", e.message)));
            }
        };
        let stem = archive::archive_stem(sid, None);
        let body = match f.as_str() {
            "md" => archive::archive_to_markdown(&a),
            "html" => archive::archive_to_html(&a),
            _ => crate::export::stringify_indent1(&a),
        };
        let ctype = match f.as_str() {
            "md" => "text/markdown; charset=utf-8",
            "html" => "text/html; charset=utf-8",
            _ => "application/json; charset=utf-8",
        };
        self.log_event("session-export", &format!("{} {} bytes over HTTP", f, body.len()), sid, if member { &cid } else { "" });
        let mut r = Response::new(200);
        r.set("Content-Type", ctype);
        r.set("Cache-Control", "no-store");
        r.set("X-Content-Type-Options", "nosniff");
        r.set("Content-Disposition", &format!("attachment; filename=\"{}.{}\"", stem, f));
        r.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'");
        r.body = body.into_bytes();
        r
    }

    fn http_members(&mut self, req: &Request) -> Response {
        let addr = self.remote_of(req);
        if !self.code_limiter.allowed(&addr) {
            return jerr(429, "rate-limited");
        }
        let q_code = normalize_code(&Value::from(req.q("code").unwrap_or("")));
        let q_id = req.q("sessionId").unwrap_or("").to_string();
        let sid = if !q_code.is_empty() {
            self.sessions.id_by_code(&q_code)
        } else if protocol::session_id_ok(&q_id) {
            self.sess(&q_id).map(|_| q_id.clone())
        } else {
            None
        };
        // A code that matches nothing counts against the address like a wrong code at join:
        // otherwise this route walks the code space with no wall at all. A missing id does not
        // (a session that just closed is not a guess, and the limiter also gates joins).
        if sid.as_deref().and_then(|x| self.sess(x)).is_none() {
            if !q_code.is_empty() {
                self.code_limiter.fail(&addr);
            }
            return jerr(200, "unknown-session");
        }
        let s = self.sess(sid.as_deref().unwrap()).unwrap();
        // By id, a private session is answered as a missing one; a public one with a password
        // is no secret, it only keeps its players to itself.
        if q_code.is_empty() && s.settings.visibility != "public" {
            return jerr(200, "unknown-session");
        }
        if q_code.is_empty() && s.settings.password.is_some() {
            return jerr(200, "forbidden");
        }
        let sid_s = s.session_id.clone();
        if let Some((code, detail)) = self.content_gate(&sid_s, req) {
            if !self.seated(&sid_s, req.h("x-eem-client").unwrap_or(""), req.h("x-eem-token")) {
                return gate_refusal(code, detail);
            }
        }
        let s = self.sess(&sid_s).unwrap();
        let players: Vec<Value> = s
            .clients
            .iter()
            .filter(|(_, c)| c.connected)
            .map(|(cid, c)| Value::Obj(Obj::new().with("name", c.name.as_str()).with("color", client_color(s, cid)).with("role", c.role.as_str())))
            .collect();
        let (world, req_mods, host) = Core::session_facts(s);
        Response::json(
            200,
            &Value::Obj(
                Obj::new()
                    .with("ok", true)
                    .with("sessionId", s.session_id.as_str())
                    .with("players", Value::Arr(players))
                    .with("world", world)
                    .with("requiredMods", Value::Arr(req_mods))
                    .with("hostPresent", host),
            ),
        )
    }

    fn http_create(&mut self, req: &Request) -> Response {
        if let Some((code, detail)) = self.server_gate_http(really_local(&req.remote, req), self.is_admin_req(req)) {
            return Response::json(403, &Value::Obj(Obj::new().with("error", code).with("detail", detail)));
        }
        let mut msg = req.body_obj();
        let addr = self.remote_of(req);
        if !self.create_limiter.allowed(&addr) {
            return jerr(429, "rate-limited");
        }
        // Every create counts, not only failed ones: 240 a minute per caller, then 429.
        self.create_limiter.fail(&addr);
        let mut sid = msg.get("sessionId").as_str().unwrap_or("").to_string();
        if sid.is_empty() {
            sid = format!("sess_{}", crate::sys::random_hex(16));
        }
        if !protocol::session_id_ok(&sid) {
            return jerr(400, "bad-session-id");
        }
        // Same rule as a socket create (handlers.rs on_join): from another machine, without the
        // admin token, the new session gets the server's own id, so "session-exists" cannot be
        // used to test which ids are real.
        if !really_local(&req.remote, req) && !self.is_admin_req(req) {
            sid = format!("sess_{}", crate::sys::random_hex(16));
        }
        let existing = self.sess(&sid).is_some() || self.load_session(&sid);
        if existing {
            let s = self.sess(&sid).unwrap();
            if !s.clients.is_empty() || s.revision > 0 {
                return jerr(200, "session-exists");
            }
        }
        if !existing {
            if let Some(detail) = self.storage_full("") {
                return Response::json(507, &Value::Obj(Obj::new().with("error", "storage-full").with("detail", detail.as_str())));
            }
        }
        if !existing && self.sessions_full() {
            return jerr(503, "server-full");
        }
        self.sessions.get_or_create(&sid);
        self.resolve_tickets(&mut msg);
        let mut merged = msg.as_obj().cloned().unwrap_or_default();
        if msg.get("settings").truthy() {
            if let Some(st) = msg.get("settings").as_obj() {
                merged.assign(st);
            }
        }
        let mut st = sanitize_settings(&Value::Obj(merged));
        let cap = self.o.max_players_cap;
        if let Some(n) = st.get("maxPlayers").and_then(|v| v.as_f64()) {
            if n > cap as f64 {
                st.set("maxPlayers", cap.into());
            }
        }
        self.sess_mut(&sid).unwrap().apply_settings(&st);
        if self.sess(&sid).unwrap().code.is_none() {
            self.sessions.assign_code(&sid);
        }
        let creator = new_token();
        {
            let s = self.sess_mut(&sid).unwrap();
            s.last_active = now_ms();
            s.creator_hash = Some(hash_token(&creator));
        }
        self.persist_meta(&sid);
        let s = self.sess(&sid).unwrap();
        let code = s.code.clone().unwrap_or_default();
        let (world, req_mods, host) = Core::session_facts(s);
        self.log_event("session-create", &format!("code {} via HTTP", code), &sid, "");
        Response::json(
            200,
            &Value::Obj(
                Obj::new()
                    .with("sessionId", sid.as_str())
                    .with("code", code)
                    .with("creatorToken", creator)
                    .with("world", world)
                    .with("requiredMods", Value::Arr(req_mods))
                    .with("hostPresent", host),
            ),
        )
    }

    fn http_sessions(&mut self, req: &Request) -> Response {
        let mut q = LobbyQuery::default();
        if req.q("all") == Some("1") && self.is_admin_req(req) {
            q.visibility = Some("all".into());
            q.hide_empty = Some(false);
            q.ignore_age = true;
        }
        if let Some(s) = req.q("q").filter(|s| !s.is_empty()) {
            q.search = Some(js_slice_to(s, 64).to_string());
        }
        let mut lobbies = list_lobbies(self.sessions.sessions.values(), &q);
        let creator = req.h("x-eem-creator").filter(|t| !t.is_empty());
        if let (Some(tok), false) = (creator, q.visibility.as_deref() == Some("all")) {
            let mine: Vec<&crate::session::Session> = self.sessions.sessions.values().filter(|s| token_matches(Some(tok), s.creator_hash.as_deref())).collect();
            if !mine.is_empty() {
                let have: Vec<String> = lobbies.iter().map(|l| json::js_string(l.get("sessionId"))).collect();
                let mut q2 = q.clone();
                q2.visibility = Some("all".into());
                q2.hide_empty = Some(false);
                q2.ignore_age = true;
                for l in list_lobbies(mine, &q2) {
                    if !have.contains(&json::js_string(l.get("sessionId"))) {
                        lobbies.push(l);
                    }
                }
            }
        }
        // A loopback server (single player, section 13) never lists itself.
        if self.o.loopback {
            lobbies.clear();
        }
        crate::logging::info("lobby.discovery", Obj::new().with("count", lobbies.len()).with("filtered", q.search.is_some()).with("all", q.visibility.is_some()));
        Response::json(200, &Value::Obj(Obj::new().with("v", 1).with("lobbies", Value::Arr(lobbies)).with("server", EEM_VERSION)))
    }
}

fn join_probe(msg: &Value, with_password: bool) -> Value {
    let mut p = Obj::new().with("v", 1).with("kind", "session.join");
    for k in ["sessionId", "code"] {
        if let Some(v) = msg.get_opt(k) {
            p.set(k, v.clone());
        }
    }
    if with_password {
        if let Some(v) = msg.get_opt("password") {
            p.set("password", v.clone());
        }
    }
    Value::Obj(p)
}

pub fn host_of_header(h: Option<&str>) -> String {
    let mut s = h.unwrap_or("").to_string();
    if let Some(i) = s.rfind(':') {
        if i + 1 < s.len() && s[i + 1..].bytes().all(|b| b.is_ascii_digit()) {
            s.truncate(i);
        }
    }
    let s = s.strip_prefix('[').unwrap_or(&s).to_string();
    let s = s.strip_suffix(']').unwrap_or(&s).to_string();
    s.to_ascii_lowercase()
}

/// parseInt(x, 10) || 0
pub fn parse_int(s: &str) -> f64 {
    let t = s.trim_start();
    let (neg, digits) = match t.as_bytes().first() {
        Some(b'-') => (true, &t[1..]),
        Some(b'+') => (false, &t[1..]),
        _ => (false, t),
    };
    let n: String = digits.chars().take_while(|c| c.is_ascii_digit()).collect();
    if n.is_empty() {
        return 0.0;
    }
    let v: f64 = n.parse().unwrap_or(0.0);
    if neg {
        -v
    } else {
        v
    }
}

pub fn node_platform() -> &'static str {
    match std::env::consts::OS {
        "windows" => "win32",
        "macos" => "darwin",
        o => o,
    }
}

pub fn node_arch() -> &'static str {
    match std::env::consts::ARCH {
        "x86_64" => "x64",
        "aarch64" => "arm64",
        "x86" => "ia32",
        a => a,
    }
}

/// A read refused by the locks and lists (access.rs content_gate): the code the join would give.
pub fn gate_refusal(code: &str, detail: &str) -> Response {
    Response::json(403, &Value::Obj(Obj::new().with("ok", false).with("error", code).with("detail", detail)))
}
