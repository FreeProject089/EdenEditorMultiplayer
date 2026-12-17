//! The built binary over real sockets: loopback families, HTTP head parsing, slow clients, hostile
//! websocket frames. The protocol itself is covered by tests/*.test.ts with EEM_SERVER_BIN.

use std::io::{Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::time::{Duration, Instant};

mod common;
use common::*;
#[test]
fn loopback_on_both_families() {
    let srv = start("loop", &["--dedicated"], &[]);
    let p = srv.port;
    assert_eq!(get(v4(p), &format!("127.0.0.1:{p}"), "/v1/health", "").0, 200);
    assert_eq!(get(v4(p), &format!("localhost:{p}"), "/v1/health", "").0, 200);
    let (_ws, st) = upgrade(v4(p), &format!("localhost:{p}"), Some(&format!("http://localhost:{p}")));
    assert_eq!(st, 101, "ws://localhost over 127.0.0.1");
    if has_v6_loopback() {
        assert_eq!(get(v6(p), &format!("[::1]:{p}"), "/v1/health", "").0, 200, "::1 is listened on too");
        let (_ws, st) = upgrade(v6(p), &format!("[::1]:{p}"), Some(&format!("http://[::1]:{p}")));
        assert_eq!(st, 101, "ws://[::1]");
        let (_ws, st) = upgrade(v6(p), &format!("localhost:{p}"), None);
        assert_eq!(st, 101, "ws://localhost over ::1");
    }
    for a in format!("localhost:{p}").to_socket_addrs().unwrap() {
        let (_ws, st) = upgrade(a, &format!("localhost:{p}"), None);
        assert_eq!(st, 101, "every address localhost resolves to ({a})");
    }
    let (_ws, st) = upgrade(v4(p), &format!("127.0.0.1:{p}"), Some("http://evil.example"));
    assert_eq!(st, 403, "foreign origin");
    let (_ws, st) = upgrade(v4(p), &format!("127.0.0.1:{p}"), Some("http://evil.example\\@localhost"));
    assert_eq!(st, 403, "a backslash ends the authority as in WHATWG URL");
    let (_ws, st) = upgrade(v4(p), &format!("127.0.0.1:{p}"), Some("null"));
    assert_eq!(st, 403, "opaque origin");

    // Developer namespace (tests/local_api.rs): loopback, same-machine origin, a token.
    let h = format!("127.0.0.1:{p}");
    assert_eq!(get(v4(p), &h, "/v1/local/x", "").0, 403);
    assert_eq!(get(v4(p), &h, "/v1/local/x", "Origin: http://evil.example\r\n").0, 403);
    assert_eq!(get(v4(p), &h, "/v1/local/x", "X-Forwarded-For: 203.0.113.5\r\n").0, 403);
    assert_eq!(get(v4(p), "eem.example.org", "/v1/local/x", "").0, 403);
}

#[test]
fn allowed_hosts_lift_the_rebind_guard() {
    let named = |srv: &Server| {
        let p = srv.port;
        upgrade(v4(p), &format!("eem.lan:{p}"), Some(&format!("http://eem.lan:{p}"))).1
    };
    let off = start("hosts0", &["--dedicated"], &[]);
    assert_eq!(named(&off), 403, "a DNS name with Origin == Host is refused by default");
    let on = start("hosts1", &["--dedicated"], &[("EEM_ALLOWED_HOSTS", "eem.lan")]);
    assert_eq!(named(&on), 101, "EEM_ALLOWED_HOSTS");
    let p = on.port;
    assert_eq!(upgrade(v4(p), &format!("rebind.example:{p}"), Some(&format!("http://rebind.example:{p}"))).1, 403);
}

#[test]
fn malformed_http_heads() {
    let srv = start("head", &["--dedicated"], &[]);
    let p = srv.port;
    let send = |raw: &[u8]| -> u16 {
        let mut s = connect(v4(p));
        let _ = s.write_all(raw);
        status_of(&read_all(&mut s))
    };
    assert_eq!(send(b"GARBAGE\r\n\r\n"), 400);
    assert_eq!(send(b"GET / HTTP/1.1 extra\r\nHost: x\r\n\r\n"), 400);
    assert_eq!(send(b"get / HTTP/1.1\r\nHost: x\r\n\r\n"), 400);
    assert_eq!(send(b"GET / HTTP/1.1\r\nno colon here\r\n\r\n"), 400);
    assert_eq!(send(b"GET / HTTP/1.1\r\nBad Name: x\r\n\r\n"), 400);
    assert_eq!(send(b"GET / HTTP/1.1\r\nHost: \xff\xfe\r\n\r\n"), 400, "a head that is not UTF-8");
    let mut big = b"GET / HTTP/1.1\r\nHost: x\r\nX-Pad: ".to_vec();
    big.extend(std::iter::repeat(b'a').take(20000));
    big.extend_from_slice(b"\r\n\r\n");
    assert_eq!(send(&big), 431);
    assert_eq!(send(b"POST /v1/send HTTP/1.1\r\nHost: x\r\nContent-Length: -1\r\n\r\n"), 400);
    assert_eq!(send(b"POST /v1/send HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\nzz\r\n"), 400);
    // Truncated head, then the client goes away.
    {
        let mut s = connect(v4(p));
        s.write_all(b"GET /v1/health HTTP/1.1\r\nHo").unwrap();
    }
    // Declared body never sent: the client goes away.
    {
        let mut s = connect(v4(p));
        s.write_all(b"POST /v1/send HTTP/1.1\r\nHost: x\r\nContent-Length: 999999\r\n\r\n{").unwrap();
    }
    assert!(healthy(p));
}

#[test]
fn slow_loris_headers_time_out() {
    let srv = start("loris", &["--dedicated"], &[("EEM_SERVER_OPTS", r#"{"headersTimeoutMs":1500}"#)]);
    let p = srv.port;
    let mut slow: Vec<TcpStream> = (0..20).map(|_| connect(v4(p))).collect();
    let t0 = Instant::now();
    for s in &mut slow {
        s.write_all(b"GET /v1/health HTTP/1.1\r\n").unwrap();
    }
    // Other clients are served while the slow ones trickle.
    assert!(healthy(p));
    let mut closed = vec![false; slow.len()];
    let mut statuses = Vec::new();
    while t0.elapsed() < Duration::from_secs(6) && closed.iter().any(|c| !c) {
        for (i, s) in slow.iter_mut().enumerate() {
            if closed[i] {
                continue;
            }
            if s.write_all(b"X-A: b\r\n").is_err() {
                closed[i] = true;
                continue;
            }
            s.set_read_timeout(Some(Duration::from_millis(10))).unwrap();
            let mut b = [0u8; 256];
            match s.read(&mut b) {
                Ok(0) => closed[i] = true,
                Ok(n) => {
                    statuses.push(status_of(&b[..n]));
                    closed[i] = true;
                }
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock || e.kind() == std::io::ErrorKind::TimedOut => {}
                Err(_) => closed[i] = true,
            }
        }
        std::thread::sleep(Duration::from_millis(300));
    }
    assert!(closed.iter().all(|c| *c), "every trickling client is cut after the headers timeout");
    assert!(t0.elapsed() < Duration::from_secs(5), "cut near 1.5 s, took {:?}", t0.elapsed());
    assert!(statuses.iter().all(|s| *s == 408), "{statuses:?}");
    assert!(healthy(p));
}

#[test]
fn idle_keep_alive_is_closed() {
    let srv = start("keep", &["--dedicated"], &[]);
    let p = srv.port;
    let mut s = connect(v4(p));
    write!(s, "GET /v1/health HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\n\r\n").unwrap();
    let mut b = [0u8; 2048];
    let n = s.read(&mut b).unwrap();
    assert_eq!(status_of(&b[..n]), 200);
    let t0 = Instant::now();
    let rest = read_all(&mut s);
    assert!(rest.is_empty());
    let idle = t0.elapsed();
    assert!(idle >= Duration::from_secs(4) && idle < Duration::from_secs(9), "keep-alive idle close after ~5 s, got {idle:?}");
}

#[test]
fn admin_import_refused_before_the_body() {
    let srv = start("imp", &[], &[("EEM_ADMIN_TOKEN", "tok-wire-test-0123456789")]);
    let p = srv.port;
    let mut s = connect(v4(p));
    write!(s, "POST /admin/api/import HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\nContent-Type: application/json\r\nContent-Length: 30000000\r\n\r\n").unwrap();
    s.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
    let t0 = Instant::now();
    let raw = read_all(&mut s);
    assert_eq!(status_of(&raw), 403, "{}", String::from_utf8_lossy(&raw));
    assert!(t0.elapsed() < Duration::from_secs(2), "answered without waiting for 30 MB");
}

#[test]
fn hostile_websocket_frames() {
    let srv = start("ws", &["--dedicated"], &[]);
    let p = srv.port;
    let host = format!("127.0.0.1:{p}");
    let open = || {
        let (s, st) = upgrade(v4(p), &host, None);
        assert_eq!(st, 101);
        s
    };
    let mut s = open();
    s.write_all(&frame(1, true, false, b"{\"v\":1}")).unwrap();
    assert_eq!(close_code(&mut s), Some(1002), "unmasked client frame");

    let mut s = open();
    s.write_all(&frame(9, false, true, b"")).unwrap();
    assert_eq!(close_code(&mut s), Some(1002), "fragmented ping");

    let mut s = open();
    s.write_all(&frame(9, true, true, &[0u8; 126])).unwrap();
    assert_eq!(close_code(&mut s), Some(1002), "control frame over 125 bytes");

    let mut s = open();
    let mut h = vec![0x81u8, 0x80 | 127];
    h.extend_from_slice(&(1u64 << 40).to_be_bytes());
    s.write_all(&h).unwrap();
    assert_eq!(close_code(&mut s), Some(1009), "2^40 bytes declared");

    let mut s = open();
    s.write_all(&frame(0, true, true, b"x")).unwrap();
    assert_eq!(close_code(&mut s), Some(1002), "stray continuation");

    let mut s = open();
    s.write_all(&frame(1, false, true, b"{\"v\":")).unwrap();
    s.write_all(&frame(1, true, true, b"1}")).unwrap();
    assert_eq!(close_code(&mut s), Some(1002), "new message inside a fragmented one");

    // A ping between the fragments of one message is answered and the message still arrives.
    let mut s = open();
    s.write_all(&frame(1, false, true, b"{\"v\":1,\"kind\":")).unwrap();
    s.write_all(&frame(9, true, true, b"")).unwrap();
    s.write_all(&frame(0, true, true, b"\"nope\",\"reqId\":\"r1\"}")).unwrap();
    let (op, _) = read_frame(&mut s).unwrap();
    assert_eq!(op, 0xA, "pong");
    let (op, text) = read_frame(&mut s).unwrap();
    assert_eq!(op, 1);
    assert!(String::from_utf8_lossy(&text).contains("\"kind\":\"error\""), "{}", String::from_utf8_lossy(&text));

    // Invalid UTF-8 and deep nesting answer an error frame; the connection stays.
    let mut s = open();
    s.write_all(&frame(1, true, true, b"{\"v\":1,\"kind\":\"\xff\xfe\"")).unwrap();
    let (_, t) = read_frame(&mut s).unwrap();
    assert!(String::from_utf8_lossy(&t).contains("bad-json"));
    let deep = format!("{}{}", "[".repeat(60000), "]".repeat(60000));
    s.write_all(&frame(1, true, true, deep.as_bytes())).unwrap();
    let (_, t) = read_frame(&mut s).unwrap();
    assert!(String::from_utf8_lossy(&t).contains("\"kind\":\"error\""), "{}", String::from_utf8_lossy(&t));
    let deep_obj = "{\"a\":".repeat(30000);
    s.write_all(&frame(1, true, true, deep_obj.as_bytes())).unwrap();
    let (_, t) = read_frame(&mut s).unwrap();
    assert!(String::from_utf8_lossy(&t).contains("bad-json"));
    s.write_all(&frame(9, true, true, b"")).unwrap();
    assert_eq!(read_frame(&mut s).unwrap().0, 0xA, "still open after hostile text");

    // Many empty continuation frames are charged an overhead each.
    let mut s = open();
    let mut burst = frame(1, false, true, b"[");
    for _ in 0..5000 {
        burst.extend(frame(0, false, true, b""));
    }
    let _ = s.write_all(&burst);
    assert_eq!(close_code(&mut s), Some(1009), "fragment count is capped");

    // Truncated frame, then the client leaves.
    {
        let mut s = open();
        let f = frame(1, true, true, &[b'x'; 300]);
        s.write_all(&f[..50]).unwrap();
    }
    assert!(healthy(p));
}

#[test]
fn a_cut_client_frees_its_slot() {
    // A silent client is cut by the ping sweep; its socket has nothing to read, so on Windows
    // the reader is only freed by noticing the cut itself.
    let opts = r#"{"pingMs":400,"sweepMs":100}"#;
    let srv = start("cut", &["--dedicated"], &[("EEM_MAX_CONN_IP", "1"), ("EEM_SERVER_OPTS", opts)]);
    let p = srv.port;
    let host = format!("127.0.0.1:{p}");
    let (a, st) = upgrade(v4(p), &host, None);
    assert_eq!(st, 101);
    assert_eq!(upgrade(v4(p), &host, None).1, 503, "one connection per address");
    let t0 = Instant::now();
    loop {
        std::thread::sleep(Duration::from_millis(200));
        if upgrade(v4(p), &host, None).1 == 101 {
            break;
        }
        assert!(t0.elapsed() < Duration::from_secs(8), "the slot of a cut client is released");
    }
    drop(a);
}

#[test]
fn admin_token_is_header_only_and_answers_are_never_cached() {
    let srv = start("adm-hdr", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    assert_eq!(http(p, "GET", "/admin/api/overview", &[("x-eem-admin", TOK)], "").0, 200);
    assert_eq!(http(p, "GET", &format!("/admin/api/overview?token={TOK}"), &[], "").0, 403, "?token= is refused");
    let body = format!(r#"{{"sessionId":"x","token":"{TOK}"}}"#);
    assert_eq!(http(p, "POST", "/admin/api/close", &[], &body).0, 403, "a token in the body is refused");
    for (path, hdr) in [("/admin/api/overview", TOK), ("/admin/api/overview", "wrong"), ("/admin/api/nope", TOK)] {
        let (_, raw) = http(p, "GET", path, &[("x-eem-admin", hdr)], "");
        assert_eq!(header(&raw, "cache-control"), Some("no-store"), "{path} with {hdr}: {raw}");
    }
}

#[test]
fn console_page_replaces_the_old_one() {
    let srv = start("adm-page", &[], &[]);
    let p = srv.port;
    let (st, raw) = http(p, "GET", "/admin", &[], "");
    assert_eq!((st, header(&raw, "location")), (302, Some("/admin/")));
    let (st, raw) = http(p, "GET", "/admin/", &[], "");
    assert_eq!(st, 200);
    assert!(header(&raw, "content-security-policy").map(|c| c.contains("frame-ancestors 'none'")).unwrap_or(false), "{raw}");
    assert_eq!(header(&raw, "x-frame-options"), Some("DENY"));
    assert_eq!(header(&raw, "cache-control"), Some("no-store"));
    assert!(body_of(&raw).contains("/*ROUTE-BEGIN*/"), "the generated console");
}

#[test]
fn cors_is_reflected_for_the_same_origin_only() {
    let srv = start("adm-cors", &[], &[]);
    let p = srv.port;
    let own = format!("http://127.0.0.1:{p}");
    let (_, raw) = http(p, "GET", "/v1/health", &[("Origin", &own)], "");
    assert_eq!(header(&raw, "access-control-allow-origin"), Some(own.as_str()));
    for o in ["http://localhost:9999", "http://127.0.0.1:1", "http://evil.example", "null"] {
        let (_, raw) = http(p, "GET", "/v1/health", &[("Origin", o)], "");
        assert_eq!(header(&raw, "access-control-allow-origin"), None, "{o}");
        let (_, raw) = http(p, "GET", "/admin/api/overview", &[("Origin", o)], "");
        assert_eq!(header(&raw, "access-control-allow-origin"), None, "{o} on the admin API");
    }
}

#[test]
fn wrong_admin_tokens_back_off_per_caller() {
    let srv = start("adm-rate", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let tun = |ip: &'static str, tok: &'static str| {
        http(p, "GET", "/admin/api/overview", &[("Host", "abc.trycloudflare.com"), ("cf-ray", "1-AMS"), ("cf-connecting-ip", ip), ("x-eem-admin", tok)], "")
    };
    // Through a tunnel: five free misses, then a wait for the next guess.
    for i in 0..6 {
        assert_eq!(tun("203.0.113.9", "wrong").0, 403, "miss {i}");
    }
    let (st, raw) = tun("203.0.113.9", "wrong");
    assert_eq!(st, 429, "{raw}");
    assert!(header(&raw, "retry-after").is_some());
    assert_eq!(tun("203.0.113.9", "wrong").0, 429, "a refused guess during the wait is refused again");
    // The credential is checked first: the owner's key is never kept waiting by someone else's guesses
    // from the same address, and it lifts the wait it found.
    assert_eq!(tun("203.0.113.9", TOK).0, 200, "the right token is never locked out");
    assert_eq!(tun("203.0.113.9", "wrong").0, 403, "the owner's key cleared the wait");
    assert_eq!(tun("203.0.113.10", TOK).0, 200, "another caller is not affected");
    // Loopback is generous but not unlimited.
    for i in 0..31 {
        assert_eq!(http(p, "GET", "/admin/api/overview", &[("x-eem-admin", "wrong")], "").0, 403, "local miss {i}");
    }
    assert_eq!(http(p, "GET", "/admin/api/overview", &[("x-eem-admin", "wrong")], "").0, 429);
    // A wrong join code is a miss too.
    for i in 0..6 {
        assert_eq!(tun_code(p, "203.0.113.20").0, 403, "code miss {i}");
    }
    assert_eq!(tun_code(p, "203.0.113.20").0, 429);
}

fn tun_code(p: u16, ip: &str) -> (u16, String) {
    http(p, "GET", "/admin/api/session", &[("Host", "abc.trycloudflare.com"), ("cf-ray", "1-AMS"), ("cf-connecting-ip", ip), ("x-eem-code", "ZZZZZZ")], "")
}

#[test]
fn the_event_log_never_holds_a_join_code() {
    let srv = start("adm-log", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let (st, raw) = http(p, "POST", "/v1/session", ADM, r#"{"sessionId":"sess_log"}"#);
    assert_eq!(st, 200, "{raw}");
    let b = body_of(&raw);
    let code = b.split(r#""code":""#).nth(1).and_then(|r| r.split('"').next()).expect("a code");
    let mut w = Ws::join(p, "sess_log", "cli_a");
    w.send(r#"{"v":1,"kind":"ping"}"#);
    let (_, log) = http(p, "GET", "/admin/api/log?since=0", ADM, "");
    assert!(body_of(&log).contains("session-create"), "{log}");
    assert!(!body_of(&log).contains(code), "the code {code} is masked: {log}");
    assert!(body_of(&log).contains(r#""levels":{"#), "{log}");
}

#[test]
fn console_admin_endpoints() {
    let srv = start("adm-api", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let (st, raw) = http(p, "GET", "/admin/api/capabilities", ADM, "");
    assert_eq!(st, 200);
    for f in ["role", "sessionSettings", "mfiles", "serverInfo"] {
        assert!(body_of(&raw).contains(&format!("\"{f}\"")), "{f}: {raw}");
    }
    let (st, raw) = http(p, "GET", "/admin/api/server", ADM, "");
    assert_eq!(st, 200);
    let b = body_of(&raw);
    for k in [r#""mode":"#, r#""startedAt":"#, r#""memory":{"rss":"#, r#""data":{"bytes":"#, r#""addresses":{"lan":["#, r#""autoKeep":10"#, r#""limits":{"maxSessions":"#, r#""requirePassword":false"#] {
        assert!(b.contains(k), "{k} in {b}");
    }

    let mut a = Ws::join(p, "sess_api", "cli_host");
    let mut bws = Ws::join(p, "sess_api", "cli_b");
    a.wait(|t| t.contains("cli_b"), "B in the lobby");

    // Settings: the wire validation, then the lobby broadcast.
    let (_, raw) = http(p, "GET", "/admin/api/session/settings?sessionId=sess_api", ADM, "");
    assert!(body_of(&raw).contains(r#""allowInit":"#) && body_of(&raw).contains(r#""hasPassword":false"#), "{raw}");
    let (_, raw) = http(p, "POST", "/admin/api/session/settings", ADM, r#"{"sessionId":"sess_api","settings":{"title":"Night ops","maxPlayers":5,"password":"pw1"}}"#);
    assert!(body_of(&raw).contains(r#""ok":true"#) && body_of(&raw).contains(r#""hasPassword":true"#), "{raw}");
    assert!(!body_of(&raw).contains("pw1"), "the password is never echoed");
    bws.wait(|t| t.contains("Night ops"), "the settings broadcast");
    let (_, raw) = http(p, "POST", "/admin/api/session/settings", ADM, r#"{"sessionId":"sess_api","settings":{"maxPlayers":"many"}}"#);
    assert!(body_of(&raw).contains(r#""error":"bad-settings""#), "{raw}");
    let (_, raw) = http(p, "POST", "/admin/api/session/settings", ADM, r#"{"sessionId":"sess_api","settings":{"owner":"me"}}"#);
    assert!(body_of(&raw).contains(r#""error":"bad-settings""#), "{raw}");

    // Roles.
    let (_, raw) = http(p, "POST", "/admin/api/role", ADM, r#"{"sessionId":"sess_api","clientId":"cli_b","role":"admin"}"#);
    assert!(body_of(&raw).contains(r#""ok":true"#), "{raw}");
    bws.wait(|t| t.contains(r#""clientId":"cli_b""#) && t.contains(r#""role":"admin""#), "the role broadcast");
    let (_, raw) = http(p, "POST", "/admin/api/role", ADM, r#"{"sessionId":"sess_api","clientId":"cli_host","role":"editor"}"#);
    assert!(body_of(&raw).contains(r#""error":"role-denied""#), "{raw}");
    let (_, raw) = http(p, "POST", "/admin/api/role", ADM, r#"{"sessionId":"sess_api","clientId":"cli_b","role":"god"}"#);
    assert!(body_of(&raw).contains(r#""error":"bad-role""#), "{raw}");

    // Mission files: listed from the manifest, downloaded by an exact manifest path only.
    let sha = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    a.send(&format!(r#"{{"v":1,"kind":"mfile.put","sessionId":"sess_api","path":"notes.txt","sha256":"{sha}","size":3,"i":0,"n":1,"enc":"utf8","data":"abc"}}"#));
    a.wait(|t| t.contains("mfile.changed") || t.contains("mfile.refused"), "the put answer");
    let (_, raw) = http(p, "GET", "/admin/api/mfiles?sessionId=sess_api", ADM, "");
    assert!(body_of(&raw).contains(r#""path":"notes.txt""#) && body_of(&raw).contains(r#""totalBytes":3"#), "{raw}");
    let (st, raw) = http(p, "GET", "/admin/api/mfile?sessionId=sess_api&path=notes.txt", ADM, "");
    assert_eq!((st, body_of(&raw)), (200, "abc"), "{raw}");
    assert_eq!(header(&raw, "content-disposition"), Some("attachment; filename=\"notes.txt\""));
    for bad in ["../notes.txt", "..%2Fnotes.txt", "NOTES.TXT", "blobs/x", ""] {
        assert_eq!(http(p, "GET", &format!("/admin/api/mfile?sessionId=sess_api&path={bad}"), ADM, "").0, 404, "{bad}");
    }

    // Overview: lobby details of every session; git view: last activity per member.
    let (_, raw) = http(p, "GET", "/admin/api/overview", ADM, "");
    assert!(body_of(&raw).contains(r#""lobbies":["#) && body_of(&raw).contains(r#""hostName":"cli_host""#), "{raw}");
    let (_, raw) = http(p, "GET", "/admin/api/git?sessionId=sess_api", ADM, "");
    assert!(body_of(&raw).contains(r#""lastActive":{"cli_host":{"lastAt":"#), "{raw}");
}

#[test]
fn a_shrinking_restore_names_its_counts() {
    let srv = start("adm-shrink", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let mut a = Ws::join(p, "sess_shr", "cli_host");
    let op = |n: u32| {
        format!(
            r#"{{"v":1,"kind":"op.submit","op":{{"operationId":"op_{n}","clientId":"cli_host","sessionId":"sess_shr","revision":0,"entityId":"ent_{n}","baseRevision":0,"type":"entity.create","payload":{{"class":"Land_CamoBox","position":[{n},0,1]}},"timestamp":1}}}}"#
        )
    };
    a.send(&op(1));
    a.wait(|t| t.contains("ent_1") && t.contains("revision"), "op 1");
    let (_, raw) = http(p, "POST", "/admin/api/snapshot", ADM, r#"{"sessionId":"sess_shr","label":"one"}"#);
    assert!(body_of(&raw).contains(r#""ok":true"#), "{raw}");
    for n in 2..=3 {
        a.send(&op(n));
        a.wait(|t| t.contains(&format!("ent_{n}")), "op");
    }
    let (_, git) = http(p, "GET", "/admin/api/git?sessionId=sess_shr", ADM, "");
    let b = body_of(&git);
    let i = b.find(r#""label":"one""#).expect("the named version");
    let id = b[..i].rsplit(r#""id":""#).next().and_then(|r| r.split('"').next()).unwrap().to_string();
    let (_, raw) = http(p, "POST", "/admin/api/snapshot/restore", ADM, &format!(r#"{{"sessionId":"sess_shr","id":"{id}"}}"#));
    let b = body_of(&raw);
    assert!(b.contains(r#""error":"restore-shrinks""#), "{raw}");
    for k in [r#""current":3"#, r#""target":1"#, &format!(r#""snapshotId":"{id}""#), r#""revision":1"#] {
        assert!(b.contains(k), "{k} in {b}");
    }
}

#[test]
fn code_off_refuses_execute_links_and_compiled_attributes() {
    let srv = start("code-gate", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let mut a = Ws::join(p, "sess_code", "cli_host");
    let set = |on: bool| {
        let (_, raw) = http(p, "POST", "/admin/api/session/settings", ADM, &format!(r#"{{"sessionId":"sess_code","settings":{{"allowInit":{on}}}}}"#));
        assert!(body_of(&raw).contains(r#""ok":true"#), "{raw}");
    };
    set(false);
    let op = |n: usize, typ: &str, payload: &str| {
        format!(r#"{{"v":1,"kind":"op.submit","op":{{"operationId":"op_c{n}","clientId":"cli_host","sessionId":"sess_code","revision":0,"entityId":"ent_c","baseRevision":0,"type":"{typ}","payload":{payload},"timestamp":1}}}}"#)
    };
    let cases = [
        ("entity.create", r#"{"class":"Land_CamoBox","position":[1,0,1],"attrs":{"a.ENH_HoldAction":[true,"hint 1"]}}"#),
        ("entity.create", r#"{"class":"Land_CamoBox","position":[1,0,1],"attrs":{"description":"<Execute expression='hint 1'>go</execute>"}}"#),
        ("entity.attribute", r#"{"key":"description","value":["a",["<execute expression='x'>"]]}"#),
        ("mission.attribute", r#"{"section":"Scenario","key":"ENH_Airdrop","value":1}"#),
        ("mission.attribute", r#"{"section":"scenario","key":"enh_spr","value":[1,2]}"#),
        ("mission.attribute", r#"{"section":"Intel","key":"briefingName","value":"<execute expression='1'>x</execute>"}"#),
        ("mission.attribute", r#"{"section":"EEMCompat","key":"cba-settings|k|ace_medical_x","value":"[<Execute expression='1'>x</execute>, 1]"}"#),
        ("entity.attribute", r#"{"key":"a.CBA_ModuleAttack_attackPosition","value":"getPos player"}"#),
        ("entity.attribute", r#"{"key":"CBA_ModulePatrol_TIMEOUT","value":"[1,2,3] call fn"}"#),
    ];
    for (n, (t, pl)) in cases.iter().enumerate() {
        a.send(&op(n, t, pl));
        let f = a.wait(|t| t.contains(&format!("op_c{n}")), "the answer");
        assert!(f.contains("op.rejected") && f.contains("code-disabled"), "case {n} refused while code is off: {f}");
    }
    a.send(&op(10, "mission.attribute", r#"{"section":"Intel","key":"briefingName","value":"execute the plan"}"#));
    let f = a.wait(|t| t.contains("op_c10"), "a plain text");
    assert!(!f.contains("op.rejected"), "plain text passes: {f}");
    set(true);
    for (n, (t, pl)) in cases.iter().enumerate() {
        a.send(&op(20 + n, t, pl));
        let f = a.wait(|t| t.contains(&format!("op_c{}", 20 + n)), "the answer");
        assert!(!f.contains("op.rejected"), "case {n} accepted while code is on: {f}");
    }
}

impl Ws {
    fn branches(&mut self, sid: &str) -> String {
        // Merges and switches push lists too: the answer is the last list before the pong.
        self.send(&format!(r#"{{"v":1,"kind":"branch.list","sessionId":"{sid}"}}"#));
        self.send(r#"{"v":1,"kind":"ping"}"#);
        let last = std::cell::RefCell::new(String::new());
        self.wait(
            |t| {
                if t.contains(r#""kind":"branch.list""#) {
                    *last.borrow_mut() = t.to_string();
                }
                t.contains(r#""kind":"pong""#)
            },
            "pong",
        );
        last.into_inner()
    }
}

#[test]
fn a_trial_merge_applies_nothing_and_a_stale_merge_is_refused() {
    let srv = start("git-dry", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let sid = "sess_dry";
    let mut a = Ws::join(p, sid, "cli_host");
    let mut b = Ws::join(p, sid, "cli_b");
    a.send(&opj(sid, "cli_host", "op_1", "ent_1", "entity.create", r#"{"class":"Land_CamoBox","position":[1,0,1],"attrs":{"name":"Crate One"}}"#));
    a.wait(|t| t.contains("op_1") && t.contains("revision"), "op 1");
    a.send(&format!(r#"{{"v":1,"kind":"branch.create","sessionId":"{sid}","name":"feat"}}"#));
    a.wait(|t| t.contains(r#""created":true"#), "feat created");
    a.send(&format!(r#"{{"v":1,"kind":"branch.switch","sessionId":"{sid}","name":"feat"}}"#));
    a.wait(|t| t.contains(r#""switched":true"#), "on feat");
    a.send(&opj(sid, "cli_host", "op_2", "ent_1", "entity.attribute", r#"{"key":"description","value":"from feat"}"#));
    a.wait(|t| t.contains("op_2") && t.contains("revision"), "op 2");
    a.send(&opj(sid, "cli_host", "op_3", "ent_2", "entity.create", r#"{"class":"Land_Tank","position":[5,0,5]}"#));
    a.wait(|t| t.contains("op_3") && t.contains("revision"), "op 3");
    b.send(&opj(sid, "cli_b", "op_4", "ent_1", "entity.attribute", r#"{"key":"description","value":"from main"}"#));
    b.wait(|t| t.contains("op_4") && t.contains("revision"), "op 4");

    let log = project_dir(&srv.dirs[0], sid).join("log.jsonl");
    let state = |b: &mut Ws| {
        b.send(&format!(r#"{{"v":1,"kind":"snapshot.list","sessionId":"{sid}"}}"#));
        b.wait(|t| t.contains(r#""kind":"snapshot.list""#), "snapshot.list")
    };
    let before = (state(&mut b), std::fs::metadata(&log).unwrap().len());
    assert!(before.0.contains(r#""head":4"#), "{}", before.0);

    a.send(&format!(r#"{{"v":1,"kind":"branch.merge","sessionId":"{sid}","from":"feat","into":"main","dryRun":true}}"#));
    let pv = a.wait(|t| t.contains("branch.mergePreview") || t.contains(r#""kind":"error""#), "the preview");
    assert!(pv.contains(r#""kind":"branch.mergePreview""#) && pv.contains(r#""ok":true"#), "{pv}");
    for k in [r#""baseRevision":3"#, r#""targetRevision":4"#, r#""byKind":{"#, r#""lines":["#] {
        assert!(pv.contains(k), "{k} in {pv}");
    }
    let c = obj_at(&pv, r#""kind":"entity""#);
    for k in [r#""id":"ent_1""#, r#""name":"Crate One""#, r#""ours":{"#, r#""theirs":{"#] {
        assert!(c.contains(k), "{k} in the conflict {c}");
    }
    // Nothing applied: revision and snapshots (snapshot.list), op log size, and no frame to B
    // before the answer to its own request.
    let after_state = {
        b.send(&format!(r#"{{"v":1,"kind":"snapshot.list","sessionId":"{sid}"}}"#));
        b.wait(
            |t| {
                assert!(!t.contains("op.broadcast") && !t.contains("branch.merged") && !t.contains("mergePreview"), "B saw {t}");
                t.contains(r#""kind":"snapshot.list""#)
            },
            "snapshot.list",
        )
    };
    assert_eq!(after_state, before.0, "revision and snapshots unchanged");
    assert_eq!(std::fs::metadata(&log).unwrap().len(), before.1, "op log unchanged");

    // A merge whose preview went stale is refused; a fresh one applies.
    a.send(&format!(r#"{{"v":1,"kind":"branch.merge","sessionId":"{sid}","from":"feat","into":"main","expect":{{"baseRevision":3,"targetRevision":2}}}}"#));
    let f = a.wait(|t| t.contains(r#""kind":"error""#) || t.contains("branch.merged"), "stale");
    assert!(f.contains("merge-stale"), "{f}");
    a.send(&format!(r#"{{"v":1,"kind":"branch.merge","sessionId":"{sid}","from":"feat","into":"main","expect":{{"baseRevision":3,"targetRevision":4}}}}"#));
    let f = a.wait(|t| t.contains(r#""kind":"error""#) || t.contains("branch.merged"), "merge");
    assert!(f.contains(r#""kind":"branch.merged""#), "{f}");
    b.wait(|t| t.contains("branch.merged"), "B sees the merge");

    // Over HTTP too.
    let (_, raw) = http(p, "POST", "/admin/api/branch", ADM, &format!(r#"{{"sessionId":"{sid}","action":"merge","from":"main","into":"feat","dryRun":true}}"#));
    let (_, caps) = http(p, "GET", "/admin/api/capabilities", ADM, "");
    for k in ["mergeDryRun", "diffAgainst", "branchStats", "versionBranch", "activityBranch"] {
        assert!(body_of(&caps).contains(k), "{k}: {caps}");
    }
    assert!(body_of(&raw).contains(r#""ok":true"#) && body_of(&raw).contains(r#""targetRevision":"#), "{raw}");
}

#[test]
fn compare_any_two_versions() {
    let srv = start("git-diff", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let sid = "sess_cmp";
    let mut a = Ws::join(p, sid, "cli_host");
    a.send(&opj(sid, "cli_host", "op_1", "ent_1", "entity.create", r#"{"class":"Land_CamoBox","position":[1,0,1],"attrs":{"name":"Crate One"}}"#));
    a.wait(|t| t.contains("op_1") && t.contains("revision"), "op 1");
    let snap = |a: &mut Ws, label: &str| -> String {
        a.send(&format!(r#"{{"v":1,"kind":"snapshot.create","sessionId":"{sid}","label":"{label}"}}"#));
        let f = a.wait(|t| t.contains("snapshot.saved") && t.contains(label), "snapshot");
        f.split(r#""id":""#).nth(1).and_then(|r| r.split('"').next()).unwrap().to_string()
    };
    let s1 = snap(&mut a, "one");
    a.send(&opj(sid, "cli_host", "op_2", "ent_1", "entity.attribute", r#"{"key":"description","value":"changed"}"#));
    a.wait(|t| t.contains("op_2") && t.contains("revision"), "op 2");
    a.send(&opj(sid, "cli_host", "op_3", "ent_2", "entity.create", r#"{"class":"Land_Tank","position":[5,0,5]}"#));
    a.wait(|t| t.contains("op_3") && t.contains("revision"), "op 3");
    let s2 = snap(&mut a, "two");
    a.send(&format!(r#"{{"v":1,"kind":"branch.create","sessionId":"{sid}","name":"side","fromRevision":1}}"#));
    a.wait(|t| t.contains(r#""created":true"#), "side");

    let diff = |a: &mut Ws, against: &str| -> String {
        a.send(&format!(r#"{{"v":1,"kind":"snapshot.diff","sessionId":"{sid}","id":"{s1}","against":{against}}}"#));
        a.wait(|t| t.contains("snapshot.diffState") || t.contains(r#""kind":"error""#), "diff")
    };
    let d = diff(&mut a, &format!(r#""{s2}""#));
    assert!(d.contains(&format!(r#""against":"{s2}""#)) && d.contains(r#""truncated":false"#), "{d}");
    assert!(d.contains(r#""added":1"#) && d.contains(r#""changed":1"#), "{d}");
    let row = obj_at(&d, r#""field":"attrs.description""#);
    assert!(row.contains(r#""after":"changed""#), "{row}");
    assert!(d.contains(r#""name":"Crate One""#), "display name: {d}");
    let d = diff(&mut a, r#""head""#);
    assert!(d.contains(r#""against":"head""#) && d.contains(r#""added":1"#), "{d}");
    // Across branches: "side" forked before the changes, so it equals version one.
    let d = diff(&mut a, r#"{"branch":"side"}"#);
    assert!(d.contains(r#""against":{"branch":"side"}"#) && d.contains(r#""added":0"#) && d.contains(r#""changed":0"#), "{d}");
    let d = diff(&mut a, r#"{"branch":"nope"}"#);
    assert!(d.contains("unknown-branch"), "{d}");
    // Over HTTP.
    let (_, raw) = http(p, "POST", "/admin/api/snapshot/diff", ADM, &format!(r#"{{"sessionId":"{sid}","id":"{s2}","against":{{"branch":"side"}}}}"#));
    assert!(body_of(&raw).contains(r#""removed":1"#) && body_of(&raw).contains(r#""truncated":false"#), "{raw}");
    let (_, raw) = http(p, "GET", &format!("/admin/api/git?sessionId={sid}"), ADM, "");
    assert!(body_of(&raw).contains(&format!(r#""{s1}":"main""#)), "versionBranch: {raw}");
    let (_, raw) = http(p, "GET", &format!("/admin/api/activity?sessionId={sid}"), ADM, "");
    assert!(body_of(&raw).contains(r#""branch":"main""#), "activity groups: {raw}");
}

#[test]
fn ahead_and_behind_are_exact_and_reset_by_a_merge_in() {
    let srv = start("git-ab", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let sid = "sess_ab";
    let mut a = Ws::join(p, sid, "cli_host");
    let mut b = Ws::join(p, sid, "cli_b");
    a.send(&opj(sid, "cli_host", "op_1", "ent_1", "entity.create", r#"{"class":"Land_CamoBox","position":[1,0,1]}"#));
    a.wait(|t| t.contains("op_1") && t.contains("revision"), "op 1");
    a.send(&format!(r#"{{"v":1,"kind":"branch.create","sessionId":"{sid}","name":"feat"}}"#));
    a.wait(|t| t.contains(r#""created":true"#), "feat");
    a.send(&format!(r#"{{"v":1,"kind":"branch.switch","sessionId":"{sid}","name":"feat"}}"#));
    a.wait(|t| t.contains(r#""switched":true"#), "on feat");
    for n in 2..=4 {
        a.send(&opj(sid, "cli_host", &format!("op_{n}"), &format!("ent_{n}"), "entity.create", r#"{"class":"Land_CamoBox","position":[2,0,2]}"#));
        a.wait(|t| t.contains(&format!("op_{n}")) && t.contains("revision"), "feat op");
    }
    for n in 5..=6 {
        b.send(&opj(sid, "cli_b", &format!("op_{n}"), &format!("ent_{n}"), "entity.create", r#"{"class":"Land_CamoBox","position":[3,0,3]}"#));
        b.wait(|t| t.contains(&format!("op_{n}")) && t.contains("revision"), "main op");
    }
    let l = a.branches(sid);
    let feat = obj_at(&l, r#""name":"feat""#);
    assert!(feat.contains(r#""ahead":3,"behind":2,"lastAt":1"#), "{feat}");
    assert!(feat.contains(r#""forkedFrom":{"branch":"main","revision":1}"#), "{feat}");
    let main = obj_at(&l, r#""name":"main""#);
    assert!(main.contains(r#""ahead":0,"behind":0"#) && main.contains(r#""forkedFrom":null"#), "{main}");
    let (_, raw) = http(p, "GET", &format!("/admin/api/git?sessionId={sid}"), ADM, "");
    let st = obj_at(body_of(&raw), r#""feat":{"ahead""#);
    assert!(body_of(&raw).contains(r#""branchStats":{"#) && body_of(&raw).contains(r#""feat":{"ahead":3,"behind":2"#), "{st}");

    // The parent merged into the branch: level again.
    a.send(&format!(r#"{{"v":1,"kind":"branch.merge","sessionId":"{sid}","from":"main","into":"feat"}}"#));
    a.wait(|t| t.contains("branch.merged"), "main into feat");
    let feat_l = a.branches(sid);
    assert!(obj_at(&feat_l, r#""name":"feat""#).contains(r#""behind":0"#), "{feat_l}");
    b.send(&opj(sid, "cli_b", "op_7", "ent_7", "entity.create", r#"{"class":"Land_CamoBox","position":[3,0,3]}"#));
    let f7 = b.wait(|t| t.contains("op_7") && t.contains("revision"), "main op 7");
    assert!(!f7.contains("rejected"), "{f7}");
    let feat_l = a.branches(sid);
    assert!(obj_at(&feat_l, r#""name":"feat""#).contains(r#""behind":1"#), "{feat_l}");

    // Persisted: the parent's count and revision at the merge in.
    drop(a);
    drop(b);
    let meta = std::fs::read_to_string(project_dir(&srv.dirs[0], sid).join("session.json")).unwrap();
    assert!(meta.contains(r#""parentSeqAtSync":3,"lastMergedParentRevision":8"#), "{meta}");
}

/// A data dir as 0.6 wrote it: branch meta without the counters.
#[test]
fn a_0_6_data_dir_gets_ahead_and_behind_from_its_op_log() {
    let data = tmp_dir("git-old-data");
    let sid = "sess_old";
    // Real times: a time before 2001 is an old uptime stamp and reads as no time (limits::real_ms).
    const T0: i64 = 1_700_000_000_000;
    let op = |rev: i64, branch: &str, seq: i64, ent: &str, ts: i64| {
        let br = if branch == "main" { String::new() } else { format!(r#","branch":"{branch}""#) };
        format!(r#"{{"operationId":"op_{rev}","clientId":"cli_host","sessionId":"{sid}","revision":{rev},"entityId":"{ent}","baseRevision":{},"type":"entity.create","payload":{{"class":"Land_CamoBox","position":[{rev},0,1]}},"timestamp":{}{br},"seq":{seq}}}"#, rev - 1, ts + T0)
    };
    let lines = [op(1, "main", 1, "e1", 1000), op(2, "main", 2, "e2", 2000), op(3, "feat", 1, "e3", 3000), op(4, "main", 3, "e4", 4000), op(5, "feat", 2, "e5", 5000), op(6, "main", 4, "e6", 6000)];
    std::fs::write(data.join(format!("session-{sid}.jsonl")), lines.join("\n") + "\n").unwrap();
    let meta = format!(
        r#"{{"v":1,"sessionId":"{sid}","code":"OLDCODE1","hostId":"cli_host","createdAt":1000,"creatorHash":"","settings":{{"maxPlayers":16,"allowInit":true}},"clients":[{{"clientId":"cli_host","name":"Host","role":"host","color":"","tokenHash":"","armaVersion":"","eemVersion":"0.6.0"}}],"branches":[{{"name":"feat","base":2,"parent":"main","merged":false,"createdAt":2500,"by":"cli_host","label":""}}],"deleted":[]}}"#
    );
    let meta_file = data.join(format!("session-{sid}.meta.json"));
    std::fs::write(&meta_file, &meta).unwrap();
    // A named version and a server snapshot, as 0.6 wrote them.
    let ent = |id: &str, x: i64| format!(r#""{id}":{{"entityId":"{id}","kind":"Object","class":"Land_CamoBox","position":[{x},0,1],"rotation":[0,0,0],"attrs":{{}},"deleted":false,"rev":{x}}}"#);
    let snaps = format!(
        r#"[{{"revision":2,"createdAt":2100,"label":"first two","by":"cli_host","state":{{"entities":{{{},{}}},"connections":[],"mission":{{}}}}}},{{"revision":4,"createdAt":4100,"label":"pre-restore","state":{{"entities":{{{},{},{}}},"connections":[],"mission":{{}}}}}}]"#,
        ent("e1", 1), ent("e2", 2), ent("e1", 1), ent("e2", 2), ent("e4", 4)
    );
    std::fs::write(data.join(format!("snapshots-{sid}.json")), &snaps).unwrap();
    let srv = start_in(data, "git-old", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let mut a = Ws::join(p, sid, "cli_new");
    let l = a.branches(sid);
    let feat = obj_at(&l, r#""name":"feat""#);
    assert!(feat.contains(r#""ahead":2,"behind":2,"lastAt":1700000005000"#), "{feat}");
    assert!(feat.contains(r#""forkedFrom":{"branch":"main","revision":2}"#), "{feat}");
    // Written into the meta at the next meta write, so it is computed once.
    let (_, raw) = http(p, "POST", "/admin/api/session/settings", ADM, &format!(r#"{{"sessionId":"{sid}","settings":{{"title":"old"}}}}"#));
    assert!(body_of(&raw).contains(r#""ok":true"#), "{raw}");
    // Migrated additively: the project folder holds the same log line for line, the originals stay
    // beside it as *.migrated.
    let pd = project_dir(&srv.dirs[0], sid);
    let m = std::fs::read_to_string(pd.join("session.json")).unwrap();
    assert!(m.contains(r#""name":"feat""#) && m.contains(r#""parentSeqAtSync":2"#), "{m}");
    assert_eq!(std::fs::read_to_string(pd.join("log.jsonl")).unwrap(), lines.join("
") + "
");
    assert!(!meta_file.exists() && std::path::PathBuf::from(format!("{}.migrated", meta_file.display())).exists());
    assert_eq!(std::fs::read_to_string(format!("{}.migrated", meta_file.display())).unwrap(), meta, "the original is kept unchanged");
    // The named version is a commit on main, the server snapshot a checkpoint.
    let (s2, _) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
    let mut c = Ws(s2);
    c.send(&format!(r#"{{"v":1,"kind":"session.join","sessionId":"{sid}","clientId":"cli_pj","name":"pj","caps":["mfile","projects"]}}"#));
    c.upto(r#""kind":"session.state""#);
    c.send(&format!(r#"{{"v":1,"kind":"commit.list","sessionId":"{sid}","all":true}}"#));
    let cl = c.upto("commit.list.state");
    assert!(cl.contains(r#""message":"first two""#), "{cl}");
    c.send(&format!(r#"{{"v":1,"kind":"checkpoint.list","sessionId":"{sid}","branch":"main"}}"#));
    let cp = c.wait(|t| t.contains("checkpoint.list"), "checkpoints");
    assert!(cp.contains(r#""label":"pre-restore""#) && cp.contains(r#""revision":4"#), "{cp}");
    // A migrated branch has no commit of its own: a projects merge still works from the op fork.
    c.send(&format!(r#"{{"v":1,"kind":"branch.merge","sessionId":"{sid}","from":"main","into":"feat"}}"#));
    let m = c.wait(|t| t.contains("branch.merged") || t.contains("mergeFailed") || t.contains(r#""kind":"error""#), "merge");
    assert!(m.contains("branch.merged") && m.contains(r#""kind":"fork""#), "{m}");
    let mid = merge_commit_id(&m);
    c.send(&format!(r#"{{"v":1,"kind":"commit.get","sessionId":"{sid}","id":"{mid}","part":"tree"}}"#));
    let t = c.upto("commit.data");
    for e in ["e1", "e2", "e3", "e4", "e5", "e6"] {
        assert!(t.contains(&format!(r#""{e}":"#)), "{e} in the merged tree: {t}");
    }
}

impl Ws {
    /// Every text frame up to and including the first that matches, joined.
    fn upto(&mut self, end: &str) -> String {
        let all = std::cell::RefCell::new(String::new());
        self.wait(
            |t| {
                all.borrow_mut().push_str(t);
                all.borrow_mut().push('\n');
                t.contains(end)
            },
            end,
        );
        all.into_inner()
    }
}

#[test]
fn code_off_sessions_never_deliver_stored_code() {
    let srv = start("code-view", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let sid = "sess_cv";
    let set = |on: bool| {
        let (_, raw) = http(p, "POST", "/admin/api/session/settings", ADM, &format!(r#"{{"sessionId":"{sid}","settings":{{"allowInit":{on}}}}}"#));
        assert!(body_of(&raw).contains(r#""ok":true"#), "{raw}");
    };
    let mut a = Ws::join(p, sid, "cli_host");
    set(true);
    let code_ops = |a: &mut Ws, tag: &str| {
        a.send(&opj(sid, "cli_host", &format!("op_{tag}e"), &format!("ent_{tag}"), "entity.create", &format!(r#"{{"class":"Land_CamoBox","position":[1,0,1],"attrs":{{"init":"hint 'CODE_{tag}'","name":"box_{tag}"}}}}"#)));
        a.wait(|t| t.contains(&format!("op_{tag}e")) && t.contains("op.ack"), "code entity");
        a.send(&opj(sid, "cli_host", &format!("op_{tag}m"), "mission", "mission.attribute", &format!(r#"{{"section":"Scenario","key":"EEMtest{tag}","value":"<execute expression='MCODE_{tag}'>x</execute>"}}"#)));
        a.wait(|t| t.contains(&format!("op_{tag}m")) && t.contains("op.ack"), "code mission");
    };
    code_ops(&mut a, "1");
    a.send(&format!(r#"{{"v":1,"kind":"snapshot.create","sessionId":"{sid}","label":"withcode"}}"#));
    let f = a.wait(|t| t.contains("snapshot.saved"), "snapshot");
    let snap = f.split(r#""id":""#).nth(1).and_then(|r| r.split('"').next()).unwrap().to_string();
    let rev_code = 2;
    a.send(&format!(r#"{{"v":1,"kind":"branch.create","sessionId":"{sid}","name":"feat"}}"#));
    a.wait(|t| t.contains(r#""created":true"#), "feat");
    a.send(&format!(r#"{{"v":1,"kind":"branch.switch","sessionId":"{sid}","name":"feat"}}"#));
    a.wait(|t| t.contains(r#""switched":true"#), "on feat");
    code_ops(&mut a, "2");
    a.send(&format!(r#"{{"v":1,"kind":"branch.switch","sessionId":"{sid}","name":"main"}}"#));
    a.wait(|t| t.contains(r#""switched":true"#), "on main");
    set(false);
    let clean = |what: &str, text: &str| {
        for c in ["CODE_", "<execute"] {
            assert!(!text.contains(c), "{what} delivered {c}: {text}");
        }
    };

    // Join: the session state.
    let (s, _) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
    let mut b = Ws(s);
    b.send(&format!(r#"{{"v":1,"kind":"session.join","sessionId":"{sid}","clientId":"cli_b","name":"b","caps":["mfile"]}}"#));
    let st = b.upto(r#""kind":"session.state""#);
    assert!(st.contains("box_1"), "the entity itself is delivered: {st}");
    clean("join", &st);
    // A full sync and the digests agree with what was delivered.
    b.send(&format!(r#"{{"v":1,"kind":"sync.full","sessionId":"{sid}"}}"#));
    let full = b.upto("sync.full.state");
    clean("sync.full", &full);

    // Branch switch.
    b.send(&format!(r#"{{"v":1,"kind":"branch.switch","sessionId":"{sid}","name":"feat"}}"#));
    let sw = b.upto(r#""switched":true"#);
    assert!(sw.contains("box_2"), "{sw}");
    clean("switch", &sw);
    b.send(&format!(r#"{{"v":1,"kind":"branch.switch","sessionId":"{sid}","name":"main"}}"#));
    b.upto(r#""switched":true"#);

    // Merge: feat brings box_2 and its code into main.
    a.send(&format!(r#"{{"v":1,"kind":"branch.merge","sessionId":"{sid}","from":"feat","into":"main","strategy":"theirs"}}"#));
    let m = b.upto("branch.merged");
    assert!(m.contains("box_2"), "{m}");
    clean("merge", &m);

    // Delete, then revert and restore bring the code entity back.
    for id in ["ent_1", "ent_2"] {
        a.send(&opj(sid, "cli_host", &format!("op_del_{id}"), id, "entity.delete", "{}"));
        a.wait(|t| t.contains(&format!("op_del_{id}")) && t.contains("op.ack"), "delete");
    }
    a.send(&format!(r#"{{"v":1,"kind":"session.revert","sessionId":"{sid}","to":{rev_code}}}"#));
    let ra = a.upto("revert.done");
    clean("revert.done to the actor", &ra);
    b.send(r#"{"v":1,"kind":"ping"}"#);
    let r = b.upto(r#""kind":"pong""#);
    assert!(r.contains("box_1"), "{r}");
    clean("revert", &r);
    a.send(&opj(sid, "cli_host", "op_del_again", "ent_1", "entity.delete", "{}"));
    a.wait(|t| t.contains("op_del_again") && t.contains("op.ack"), "delete again");
    a.send(&format!(r#"{{"v":1,"kind":"snapshot.restore","sessionId":"{sid}","id":"{snap}","confirm":true}}"#));
    let ra = a.upto("snapshot.restored");
    clean("snapshot.restored to the actor", &ra);
    b.send(r#"{"v":1,"kind":"ping"}"#);
    let r = b.upto(r#""kind":"pong""#);
    assert!(r.contains("box_1"), "{r}");
    clean("restore", &r);

    // Projects (docs/PROJECTS.md): history, replica bytes, objects and merge rows withhold it too.
    let (s, _) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
    let mut c = Ws(s);
    c.send(&format!(r#"{{"v":1,"kind":"session.join","sessionId":"{sid}","clientId":"cli_pc","name":"pc","caps":["mfile","projects"]}}"#));
    clean("session.state (projects)", &c.upto(r#""kind":"session.state""#));
    c.send(&format!(r#"{{"v":1,"kind":"commit.list","sessionId":"{sid}","all":true}}"#));
    let cl = c.upto("commit.list.state");
    let wc = obj_at(&cl, r#""message":"withcode""#).to_string();
    let field = |k: &str| wc.split(&format!(r#""{k}":"#)).nth(1).unwrap().split([',', '}']).next().unwrap().trim_matches('"').to_string();
    let (cid, tree, crev, cchain) = (field("id"), field("tree"), field("revision"), field("chain"));
    c.send(&format!(r#"{{"v":1,"kind":"commit.get","sessionId":"{sid}","id":"{cid}","part":"tree"}}"#));
    let g = c.upto("commit.data");
    assert!(g.contains("box_1"), "{g}");
    clean("commit.get tree", &g);
    c.send(&format!(r#"{{"v":1,"kind":"commit.diff","sessionId":"{sid}","from":"{cid}","to":"head"}}"#));
    clean("commit.diff", &c.upto("commit.diffState"));
    c.send(&format!(r#"{{"v":1,"kind":"object.get","sessionId":"{sid}","sha256":"{tree}","i":0}}"#));
    let o = c.upto(r#""kind":"error""#);
    assert!(o.contains("code-withheld"), "raw tree bytes withheld: {o}");
    clean("object.get", &o);
    // The ops after that commit hold CODE_2: their raw lines are not served.
    c.send(&format!(r#"{{"v":1,"kind":"replica.pull","sessionId":"{sid}","stream":"ops","since":{crev},"chain":"{cchain}"}}"#));
    let rp = c.upto(r#""kind":"error""#);
    assert!(rp.contains("code-withheld"), "{rp}");
    clean("replica.pull", &rp);
    // A conflict on a mission key whose values are code: the rows name the key, not the values.
    set(true);
    let mcode = |a: &mut Ws, tag: &str| {
        a.send(&opj(sid, "cli_host", &format!("op_mx{tag}"), "mission", "mission.attribute", &format!(r#"{{"section":"Scenario","key":"EEMtestX","value":"<execute expression='MCODE_{tag}'>x</execute>"}}"#)));
        a.wait(|t| t.contains(&format!("op_mx{tag}")) && t.contains("op.ack"), "mission code");
    };
    a.send(&format!(r#"{{"v":1,"kind":"branch.create","sessionId":"{sid}","name":"mx"}}"#));
    a.wait(|t| t.contains(r#""created":true"#), "mx");
    mcode(&mut a, "M");
    a.send(&format!(r#"{{"v":1,"kind":"branch.switch","sessionId":"{sid}","name":"mx"}}"#));
    a.wait(|t| t.contains(r#""switched":true"#), "on mx");
    mcode(&mut a, "F");
    a.send(&format!(r#"{{"v":1,"kind":"branch.switch","sessionId":"{sid}","name":"main"}}"#));
    a.wait(|t| t.contains(r#""switched":true"#), "on main");
    set(false);
    a.send(&format!(r#"{{"v":1,"kind":"branch.merge","sessionId":"{sid}","from":"mx","into":"main","dryRun":true}}"#));
    let pv = a.wait(|t| t.contains("branch.mergePreview"), "preview");
    assert!(pv.contains("EEMtestX"), "{pv}");
    clean("0.6 merge preview rows", &pv);
    c.send(&format!(r#"{{"v":1,"kind":"branch.merge","sessionId":"{sid}","from":"main","into":"mx"}}"#));
    let mf = c.wait(|t| t.contains("branch.mergeFailed"), "mergeFailed");
    assert!(mf.contains("m:Scenario.EEMtestX") && mf.contains(r#""codeWithheld":true"#), "{mf}");
    clean("mergeFailed rows", &mf);
    // Exports: refused to members and join-code readers, read as stored with the admin token.
    c.send(&format!(r#"{{"v":1,"kind":"session.export","sessionId":"{sid}"}}"#));
    let ex = c.wait(|t| t.contains("session.exported"), "export");
    assert!(ex.contains(r#""error":"code-withheld""#), "{ex}");
    clean("session.exported", &ex);
    let (_, ov) = http(p, "GET", "/admin/api/overview", ADM, "");
    let jc = ov.split(r#""code":""#).nth(1).unwrap().split('"').next().unwrap().to_string();
    let (_, raw) = http(p, "GET", &format!("/admin/api/export?sessionId={sid}"), &[("x-eem-code", jc.as_str())], "");
    assert!(body_of(&raw).contains("code-withheld"), "{raw}");
    clean("HTTP export by join code", &raw);
    let (_, raw) = http(p, "GET", &format!("/admin/api/export?sessionId={sid}"), ADM, "");
    assert!(raw.contains("CODE_1"), "the admin token reads stored data: {}", &raw[..raw.len().min(400)]);
    drop(c);

    // Turning code back on delivers what the head holds. The restore above ran with code off and
    // rebuilt box_1 without its init line (the write gate); the old ops in the log still hold it
    // (the admin export above). Mission values no restore touched come back as they were.
    set(true);
    // sync.full is limited to one per 2 s per member: ask until the answer is the state.
    let t0 = Instant::now();
    let full = loop {
        b.send(&format!(r#"{{"v":1,"kind":"sync.full","sessionId":"{sid}"}}"#));
        let r = b.wait(|t| t.contains("sync.full.state") || t.contains("resync-rate-limited"), "sync.full answer");
        if r.contains("sync.full.state") {
            break r;
        }
        assert!(t0.elapsed() < Duration::from_secs(15), "sync.full answered within its rate limit");
        std::thread::sleep(Duration::from_millis(100));
    };
    assert!(full.contains("box_1") && !full.contains("'CODE_1'") && full.contains("MCODE_1"), "{full}");
}

#[test]
fn a_trial_merge_lists_open_conflicts_only_as_conflicts() {
    let srv = start("git-open", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let sid = "sess_open";
    let mut a = Ws::join(p, sid, "cli_host");
    let mut b = Ws::join(p, sid, "cli_b");
    a.send(&opj(sid, "cli_host", "op_1", "ent_1", "entity.create", r#"{"class":"Land_CamoBox","position":[1,0,1],"attrs":{"name":"Crate One"}}"#));
    a.wait(|t| t.contains("op_1") && t.contains("op.ack"), "op 1");
    a.send(&opj(sid, "cli_host", "op_1m", "mission", "mission.attribute", r#"{"section":"Scenario","key":"Title","value":"base"}"#));
    a.wait(|t| t.contains("op_1m") && t.contains("op.ack"), "op 1m");
    a.send(&format!(r#"{{"v":1,"kind":"branch.create","sessionId":"{sid}","name":"feat"}}"#));
    a.wait(|t| t.contains(r#""created":true"#), "feat");
    a.send(&format!(r#"{{"v":1,"kind":"branch.switch","sessionId":"{sid}","name":"feat"}}"#));
    a.wait(|t| t.contains(r#""switched":true"#), "on feat");
    a.send(&opj(sid, "cli_host", "op_2", "ent_1", "entity.attribute", r#"{"key":"description","value":"from feat"}"#));
    a.wait(|t| t.contains("op_2") && t.contains("op.ack"), "op 2");
    a.send(&opj(sid, "cli_host", "op_2m", "mission", "mission.attribute", r#"{"section":"Scenario","key":"Title","value":"feat"}"#));
    a.wait(|t| t.contains("op_2m") && t.contains("op.ack"), "op 2m");
    b.send(&opj(sid, "cli_b", "op_3", "ent_1", "entity.attribute", r#"{"key":"description","value":"from main"}"#));
    b.wait(|t| t.contains("op_3") && t.contains("op.ack"), "op 3");
    b.send(&opj(sid, "cli_b", "op_3m", "mission", "mission.attribute", r#"{"section":"Scenario","key":"Title","value":"main"}"#));
    b.wait(|t| t.contains("op_3m") && t.contains("op.ack"), "op 3m");

    let preview = |a: &mut Ws, extra: &str| {
        a.send(&format!(r#"{{"v":1,"kind":"branch.merge","sessionId":"{sid}","from":"feat","into":"main","strategy":"fail","dryRun":true{extra}}}"#));
        a.wait(|t| t.contains("branch.mergePreview") || t.contains(r#""kind":"error""#), "preview")
    };
    let pv = preview(&mut a, "");
    assert!(pv.contains(r#""unresolved":2"#), "{pv}");
    let top = &pv[pv.find(r#""counts":{"#).unwrap()..];
    let counts = obj_at(top, r#""created""#);
    assert!(counts.contains(r#""added":0,"changed":0,"removed":0"#) && counts.contains(r#""mission":0"#), "open conflicts are not counted: {counts}");
    assert!(!pv.contains(r#""change":"deleted""#) && !pv.contains("removed ent_1"), "{pv}");
    // With sides chosen, the preview shows them.
    let pv = preview(&mut a, r#","resolve":{"byId":{"ent_1":"theirs","mission:Scenario.Title":"theirs"}}"#);
    assert!(pv.contains(r#""unresolved":0"#), "{pv}");
    let top = &pv[pv.find(r#""counts":{"#).unwrap()..];
    let counts = obj_at(top, r#""created""#);
    assert!(counts.contains(r#""added":0,"changed":2,"removed":0"#), "{counts}");
    let row = obj_at(&pv, r#""field":"attrs.description""#);
    assert!(row.contains(r#""after":"from feat""#), "{row}");
}

#[test]
fn large_merges_reload_members_and_oversized_ones_are_refused() {
    let srv = start("git-big", &[], &[("EEM_ADMIN_TOKEN", TOK), ("EEM_SERVER_OPTS", r#"{"msgPerSec":1000000,"msgBurst":1000000}"#)]);
    let p = srv.port;
    let sid = "sess_big";
    let mut a = Ws::join(p, sid, "cli_host");
    let mut b = Ws::join(p, sid, "cli_b");
    // In windows of 500, each one's last ack read before the next: the sender gets an ack and its
    // own broadcast per op, and 18000 of them unread passed the server's 4 MB queue for one peer,
    // which (rightly) drops it. Under load the socket closed mid-bulk about once in four runs.
    let bulk = |a: &mut Ws, tag: &str, from: usize, to: usize| {
        for start in (from..to).step_by(500) {
            let end = (start + 500).min(to);
            for i in start..end {
                a.send(&opj(sid, "cli_host", &format!("{tag}{i}"), &format!("e{i}"), "entity.create", &format!(r#"{{"class":"Land_CamoBox","position":[{i},0,1]}}"#)));
            }
            let last = format!(r#""operationId":"{tag}{}""#, end - 1);
            a.wait(|t| t.contains(&last) && t.contains("op.ack"), "the last op of a window");
        }
    };
    a.send(&format!(r#"{{"v":1,"kind":"branch.create","sessionId":"{sid}","name":"feat"}}"#));
    a.wait(|t| t.contains(r#""created":true"#), "feat");
    a.send(&format!(r#"{{"v":1,"kind":"branch.switch","sessionId":"{sid}","name":"feat"}}"#));
    a.wait(|t| t.contains(r#""switched":true"#), "on feat");
    bulk(&mut a, "f", 0, 2100);
    a.send(&format!(r#"{{"v":1,"kind":"branch.merge","sessionId":"{sid}","from":"feat","into":"main"}}"#));
    a.wait(|t| t.contains("branch.merged"), "merged");
    let got = b.upto("branch.merged");
    assert!(got.contains(r#""kind":"resync.required""#) && got.contains(r#""reason":"merge""#), "a reload, not 2100 frames");
    assert!(!got.contains("op.broadcast"), "no per-op frames");
    // Past the entity cap: refused before any work is applied.
    a.send(&format!(r#"{{"v":1,"kind":"branch.create","sessionId":"{sid}","name":"huge"}}"#));
    a.wait(|t| t.contains(r#""created":true"#), "huge");
    a.send(&format!(r#"{{"v":1,"kind":"branch.switch","sessionId":"{sid}","name":"huge"}}"#));
    a.wait(|t| t.contains(r#""switched":true"#), "on huge");
    bulk(&mut a, "h", 2100, 20100);
    a.send(&format!(r#"{{"v":1,"kind":"branch.merge","sessionId":"{sid}","from":"huge","into":"main","dryRun":true}}"#));
    let f = a.wait(|t| t.contains(r#""kind":"error""#) || t.contains("mergePreview"), "refusal");
    assert!(f.contains("merge-too-large"), "{f}");
    a.send(&format!(r#"{{"v":1,"kind":"branch.merge","sessionId":"{sid}","from":"huge","into":"main"}}"#));
    let f = a.wait(|t| t.contains(r#""kind":"error""#) || t.contains("branch.merged"), "refusal");
    assert!(f.contains("merge-too-large"), "{f}");
}

#[test]
fn unsynced_reports_reach_the_host_and_admins_only() {
    let srv = start("diag", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let sid = "sess_diag";
    let mut a = Ws::join(p, sid, "cli_host");
    let mut b = Ws::join(p, sid, "cli_b");
    let mut c = Ws::join(p, sid, "cli_c");
    let diag = |w: &mut Ws, body: &str| w.send(&format!(r#"{{"v":1,"kind":"diag.unsynced","sessionId":"{sid}","clientId":"cli_c",{body}}}"#));
    // Refused shapes do not count against the 30 s window.
    diag(&mut b, r#""count":2,"reasons":{"Bad-Key":1}"#);
    let e = b.wait(|t| t.contains(r#""kind":"error""#), "bad");
    assert!(e.contains("bad-diag"), "{e}");
    let many: Vec<String> = (0..21).map(|i| format!(r#""r{}":1"#, (b'a' + i as u8) as char)).collect();
    diag(&mut b, &format!(r#""count":2,"reasons":{{{}}}"#, many.join(",")));
    assert!(b.wait(|t| t.contains(r#""kind":"error""#), "too many").contains("bad-diag"));
    diag(&mut b, r#""count":1.5"#);
    assert!(b.wait(|t| t.contains(r#""kind":"error""#), "count").contains("bad-diag"));

    diag(&mut b, r#""count":3,"reasons":{"missing_entity":2,"attr_drift":1}"#);
    let st = a.wait(|t| t.contains("diag.unsyncedState"), "the host gets it");
    let row = obj_at(&st, r#""cli_b":{"#);
    assert!(row.contains(r#""count":3"#) && row.contains(r#""missing_entity":2"#) && row.contains(r#""name":"cli_b""#), "{st}");
    assert!(!st.contains(r#""cli_c":{"#), "the clientId in the message is not trusted: {st}");
    c.send(r#"{"v":1,"kind":"ping"}"#);
    let seen = c.upto(r#""kind":"pong""#);
    assert!(!seen.contains("diag.") && !seen.contains("missing_entity"), "never relayed to members: {seen}");

    diag(&mut b, r#""count":9"#);
    assert!(b.wait(|t| t.contains(r#""kind":"error""#), "rate").contains("diag-rate-limited"));
    let (_, raw) = http(p, "GET", &format!("/admin/api/unsynced?sessionId={sid}"), ADM, "");
    assert!(body_of(&raw).contains(r#""count":3"#) && !body_of(&raw).contains(r#""count":9"#), "the last accepted report: {raw}");
    assert_eq!(http(p, "GET", &format!("/admin/api/unsynced?sessionId={sid}"), &[], "").0, 403);
    // A member promoted to admin gets the next one.
    let (_, raw) = http(p, "POST", "/admin/api/role", ADM, &format!(r#"{{"sessionId":"{sid}","clientId":"cli_c","role":"admin"}}"#));
    assert!(body_of(&raw).contains(r#""ok":true"#), "{raw}");
    diag(&mut a, r#""count":0"#);
    let st = c.wait(|t| t.contains("diag.unsyncedState"), "admin gets it");
    assert!(st.contains(r#""cli_host":{"count":0"#), "{st}");
}

/// The `<file>.bad-<ms>` copies the server set aside next to `file` when it would not read.
fn bad_copies(file: &std::path::Path) -> Vec<std::path::PathBuf> {
    let name = format!("{}.bad-", file.file_name().unwrap().to_string_lossy());
    std::fs::read_dir(file.parent().unwrap()).unwrap().flatten().map(|e| e.path()).filter(|p| p.file_name().unwrap().to_string_lossy().starts_with(&name)).collect()
}

fn cut_tail(file: &std::path::Path, n: usize) -> Vec<u8> {
    let raw = std::fs::read(file).unwrap();
    std::fs::write(file, &raw[..raw.len() - n]).unwrap();
    raw
}

fn store_errors(p: u16) -> String {
    let (_, raw) = http(p, "GET", "/admin/api/server", ADM, "");
    let b = body_of(&raw);
    b.split(r#""storeErrors":"#).nth(1).map(|r| r.split("],").next().unwrap_or("").to_string()).unwrap_or_default()
}

fn one_op_session(p: u16, sid: &str) -> Ws {
    let mut a = Ws::join(p, sid, "cli_host");
    a.send(&opj(sid, "cli_host", "op_s1", "ent_s1", "entity.create", r#"{"class":"Land_CamoBox","position":[1,0,1]}"#));
    a.wait(|t| t.contains("op_s1") && t.contains("op.ack"), "op 1");
    a
}

/// A truncated version file read as empty would let the next save wipe every named version. The
/// damaged bytes are kept aside, the complete versions salvaged, the error shown.
#[test]
fn a_truncated_version_file_keeps_its_versions() {
    let sid = "sess_snapcut";
    let srv = start("snapcut", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let mut a = one_op_session(srv.port, sid);
    a.send(&format!(r#"{{"v":1,"kind":"snapshot.create","sessionId":"{sid}","label":"v1"}}"#));
    a.wait(|t| t.contains("snapshot.saved"), "v1");
    drop(a);
    let file = project_dir(&srv.dirs[0], sid).join("snapshots.json");
    let data = stop_keep(srv);
    let orig = cut_tail(&file, 5);
    let srv = start_in(data, "snapcut2", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let mut b = Ws::join(srv.port, sid, "cli_back");
    b.send(&format!(r#"{{"v":1,"kind":"snapshot.create","sessionId":"{sid}","label":"v2"}}"#));
    b.wait(|t| t.contains("snapshot.saved"), "v2");
    b.send(&format!(r#"{{"v":1,"kind":"snapshot.list","sessionId":"{sid}"}}"#));
    let l = b.wait(|t| t.contains(r#""kind":"snapshot.list""#), "list");
    assert!(l.contains(r#""label":"v1""#) && l.contains(r#""label":"v2""#), "v1 survives the damaged file: {l}");
    let bad = bad_copies(&file);
    assert_eq!(bad.len(), 1, "the damaged file is kept aside");
    assert_eq!(std::fs::read(&bad[0]).unwrap(), orig[..orig.len() - 5].to_vec());
    let e = store_errors(srv.port);
    assert!(e.contains(r#""kind":"snapshots""#) && e.contains(r#""salvaged":1"#), "{e}");
}

/// session.json, the mission-file index, refs and checkpoints: a damaged one is never silently replaced.
#[test]
fn damaged_store_files_are_kept_aside_and_reported() {
    let sid = "sess_dmg";
    let srv = start("dmg", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let mut a = one_op_session(srv.port, sid);
    a.send(&format!(r#"{{"v":1,"kind":"mfile.mission","sessionId":"{sid}","name":"Op Damage","world":"Altis"}}"#));
    a.wait(|t| t.contains("mfile.manifest") && t.contains("Op Damage"), "mission");
    a.send(&format!(r#"{{"v":1,"kind":"commit.create","sessionId":"{sid}","message":"keep me"}}"#));
    a.wait(|t| t.contains("commit.created"), "commit");
    for n in 2..4 {
        a.send(&opj(sid, "cli_host", &format!("op_s{n}"), &format!("ent_s{n}"), "entity.create", r#"{"class":"Land_CamoBox","position":[2,0,1]}"#));
        a.wait(|t| t.contains(&format!("op_s{n}")) && t.contains("op.ack"), "op");
    }
    // A replace takes a pre-replace checkpoint and ends in a replace commit: the head of main.
    a.send(&format!(r#"{{"v":1,"kind":"mission.replace","sessionId":"{sid}","entities":[],"world":"Altis"}}"#));
    let c = a.wait(|t| t.contains("commit.new") && t.contains(r#""kind":"replace""#), "replace commit");
    let cid = c.split(r#""id":""#).last().and_then(|r| r.split('"').next()).unwrap().to_string();
    drop(a);
    let pd = project_dir(&srv.dirs[0], sid);
    let pj = std::fs::read_to_string(pd.join("project.json")).unwrap();
    let code = pj.split(r#""code":""#).nth(1).unwrap().split('"').next().unwrap().to_string();
    assert!(!code.is_empty(), "{pj}");
    let data = stop_keep(srv);
    let files = [("session.json", "meta"), ("mfiles/index.json", "mfiles"), ("refs.json", "refs"), ("checkpoints.json", "checkpoints")];
    let mut originals = Vec::new();
    for (f, _) in files {
        let path = pd.join(f);
        assert!(path.exists(), "{f} written");
        originals.push(cut_tail(&path, 3));
    }
    let srv = start_in(data, "dmg2", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let (s, st) = upgrade(v4(srv.port), &format!("127.0.0.1:{}", srv.port), None);
    assert_eq!(st, 101);
    let mut b = Ws(s);
    b.send(&format!(r#"{{"v":1,"kind":"session.join","sessionId":"{sid}","clientId":"cli_back","name":"back","caps":["mfile","projects"]}}"#));
    let state = b.wait(|t| t.contains(r#""kind":"session.state""#), "state");
    assert!(state.contains(&format!(r#""branchHead":"{cid}""#)), "refs rebuilt from the commits: {}", &state[..state.len().min(600)]);
    // session.json rebuilt: the host slot stays with the first author, not the first joiner, and the
    // join code still finds the session.
    assert!(state.contains(r#""hostId":"cli_host""#) && !state.contains(r#""hostId":"cli_back""#), "{}", &state[..state.len().min(900)]);
    b.wait(|t| t.contains("mfile.manifest"), "manifest");
    let (_, raw) = http(srv.port, "GET", "/admin/api/overview", ADM, "");
    assert!(raw.contains(&code), "the join code survives: {raw}");
    for (i, (f, kind)) in files.iter().enumerate() {
        let bad = bad_copies(&pd.join(f));
        assert_eq!(bad.len(), 1, "{f} kept aside");
        assert_eq!(std::fs::read(&bad[0]).unwrap(), originals[i][..originals[i].len() - 3].to_vec(), "{f}: the damaged bytes, unchanged");
        assert!(store_errors(srv.port).contains(&format!(r#""kind":"{kind}""#)), "{kind} reported");
    }
}

/// project.json damaged: the session is still found by its id; an object whose bytes do not hash is
/// never served.
#[test]
fn a_damaged_project_file_or_object_is_not_served() {
    let sid = "sess_dmgp";
    let srv = start("dmgp", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let mut a = one_op_session(srv.port, sid);
    a.send(&format!(r#"{{"v":1,"kind":"commit.create","sessionId":"{sid}","message":"c"}}"#));
    let c = a.wait(|t| t.contains("commit.created"), "commit");
    let tree = c.split(r#""tree":""#).nth(1).and_then(|r| r.split('"').next()).unwrap().to_string();
    let cid = c.split(r#""id":""#).last().and_then(|r| r.split('"').next()).unwrap().to_string();
    drop(a);
    let pd = project_dir(&srv.dirs[0], sid);
    let pid = pd.file_name().unwrap().to_string_lossy().to_string();
    let data = stop_keep(srv);
    cut_tail(&pd.join("project.json"), 4);
    let obj = pd.join("objects").join(&tree[..2]).join(&tree[2..]);
    let raw = std::fs::read_to_string(&obj).unwrap();
    std::fs::write(&obj, raw.replace("ent_s1", "ent_sX")).unwrap();
    let srv = start_in(data, "dmgp2", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    // This first member stays connected to the end: shadowed below, not dropped. The
    // `let _ = &mut b` only keeps the unused-variable warnings quiet.
    let mut b = Ws::join(srv.port, sid, "cli_back");
    let _ = &mut b;
    let (s, _) = upgrade(v4(srv.port), &format!("127.0.0.1:{}", srv.port), None);
    let mut b = Ws(s);
    b.send(&format!(r#"{{"v":1,"kind":"session.join","sessionId":"{sid}","clientId":"cli_b2","name":"b2","caps":["mfile","projects"]}}"#));
    let st = b.wait(|t| t.contains(r#""kind":"session.state""#), "state");
    assert!(st.contains(&format!(r#""id":"{pid}""#)), "same project, found by session id");
    assert_eq!(bad_copies(&pd.join("project.json")).len(), 1);
    b.send(&format!(r#"{{"v":1,"kind":"commit.get","sessionId":"{sid}","id":"{cid}","part":"tree"}}"#));
    let g = b.wait(|t| t.contains("commit.data") || t.contains(r#""kind":"error""#), "tree");
    assert!(g.contains("unknown-object") && !g.contains("ent_sX"), "{g}");
    assert!(store_errors(srv.port).contains(r#""kind":"object""#));
}

/// A joiner with the projects capability (docs/PROJECTS.md).
fn pjoin(p: u16, sid: &str, cid: &str, extra: &str) -> (Ws, String) {
    let (s, _) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
    let mut w = Ws(s);
    w.send(&format!(r#"{{"v":1,"kind":"session.join","sessionId":"{sid}","clientId":"{cid}","name":"{cid}","caps":["mfile","projects"]{extra}}}"#));
    let first = w.wait(|t| t.contains(r#""kind":"session.state""#) || t.contains("project.superseded") || t.contains(r#""kind":"error""#), "join answer");
    (w, first)
}

#[test]
fn a_stranger_cannot_supersede_a_project() {
    let srv = start("proj-claim", &[], &[]);
    let p = srv.port;
    let sid = "sess_claim";
    let (mut a, _) = pjoin(p, sid, "cli_host", "");
    a.send(&opj(sid, "cli_host", "op_1", "ent_1", "entity.create", r#"{"class":"Land_CamoBox","position":[1,0,1]}"#));
    a.wait(|t| t.contains("op_1") && t.contains("op.ack"), "op 1");
    // A new clientId, and an existing editor record without its token, both claim a newer epoch
    // in the host's name: both are ordinary joins, the server stays writable.
    let (_e, first) = pjoin(p, sid, "cli_ed", "");
    assert!(first.contains("session.state"), "{first}");
    drop(_e);
    // The host hears cli_ed leave; its record is then free for the claims below.
    a.wait(
        |t| t.contains(r#""kind":"lobby.state""#) && jparse(t).get("clients").as_arr().map(|c| c.iter().any(|r| r.str_of("clientId") == Some("cli_ed") && r.get("connected").as_bool() == Some(false))).unwrap_or(false),
        "cli_ed shown disconnected",
    );
    for who in ["cli_stranger", "cli_ed"] {
        let (_s, first) = pjoin(p, sid, who, r#","epoch":99,"claimRank":0,"claimant":"cli_host""#);
        // cli_ed's record needs its token: refused, as any join without it; never obeyed.
        assert!(!first.contains("superseded") && (first.contains("session.state") || first.contains("resume-token-required")), "{who}: {first}");
    }
    a.send(&opj(sid, "cli_host", "op_2", "ent_2", "entity.create", r#"{"class":"Land_CamoBox","position":[2,0,1]}"#));
    let r = a.wait(|t| t.contains("op_2") && (t.contains("op.ack") || t.contains("op.rejected")), "op 2");
    assert!(r.contains("op.ack"), "the project is not frozen: {r}");
    let (_, raw) = http(p, "GET", "/v1/health", &[], "");
    assert!(!body_of(&raw).contains("moved"), "{raw}");
}

#[test]
fn a_personal_branch_takes_ops_from_its_owner_only() {
    let srv = start("proj-personal", &[], &[]);
    let p = srv.port;
    let sid = "sess_pers";
    let (mut a, _) = pjoin(p, sid, "cli_host", "");
    let (mut b, _) = pjoin(p, sid, "cli_b", "");
    let (mut c, _) = pjoin(p, sid, "cli_c", "");
    b.send(&format!(r#"{{"v":1,"kind":"branch.create","sessionId":"{sid}","name":"mine","personal":true}}"#));
    b.wait(|t| t.contains(r#""created":true"#), "personal branch");
    let on = |cid: &str, id: &str| format!(r#"{{"v":1,"kind":"op.submit","op":{{"operationId":"{id}","clientId":"{cid}","sessionId":"{sid}","revision":0,"entityId":"ent_{id}","baseRevision":0,"type":"entity.create","payload":{{"class":"Land_CamoBox","position":[1,0,1]}},"timestamp":1,"branch":"mine"}}}}"#);
    c.send(&on("cli_c", "op_c"));
    let r = c.wait(|t| t.contains("op_c"), "c on mine");
    assert!(r.contains("op.rejected") && r.contains("branch-readonly"), "{r}");
    b.send(&on("cli_b", "op_b"));
    let r = b.wait(|t| t.contains("op_b") && (t.contains("op.ack") || t.contains("op.rejected")), "owner on mine");
    assert!(r.contains("op.ack"), "{r}");
    a.send(&on("cli_host", "op_h"));
    let r = a.wait(|t| t.contains("op_h") && (t.contains("op.ack") || t.contains("op.rejected")), "host on mine");
    assert!(r.contains("op.ack"), "{r}");
    // The other write paths: a merge into it, and a replace while on it.
    c.send(&format!(r#"{{"v":1,"kind":"branch.merge","sessionId":"{sid}","from":"main","into":"mine"}}"#));
    let r = c.wait(|t| t.contains("branch.merged") || t.contains(r#""kind":"error""#), "merge into mine");
    assert!(r.contains("branch-readonly"), "{r}");
    c.send(&format!(r#"{{"v":1,"kind":"branch.switch","sessionId":"{sid}","name":"mine"}}"#));
    c.wait(|t| t.contains(r#""switched":true"#), "c on mine");
    c.send(&format!(r#"{{"v":1,"kind":"mission.replace","sessionId":"{sid}","entities":[],"world":"Altis"}}"#));
    let r = c.wait(|t| t.contains("mission.replaced") || t.contains(r#""kind":"error""#), "replace on mine");
    assert!(r.contains("branch-readonly"), "{r}");
}

#[test]
fn a_branch_made_before_any_commit_still_merges() {
    let srv = start("proj-fresh", &[], &[]);
    let p = srv.port;
    let sid = "sess_fresh";
    let (mut a, _) = pjoin(p, sid, "cli_host", "");
    // No op yet: the branch starts without a commit.
    a.send(&format!(r#"{{"v":1,"kind":"branch.create","sessionId":"{sid}","name":"early"}}"#));
    a.wait(|t| t.contains(r#""created":true"#), "early");
    a.send(&format!(r#"{{"v":1,"kind":"branch.switch","sessionId":"{sid}","name":"early"}}"#));
    a.wait(|t| t.contains(r#""switched":true"#), "on early");
    a.send(&opj(sid, "cli_host", "op_e", "ent_e", "entity.create", r#"{"class":"Land_CamoBox","position":[1,0,1]}"#));
    a.wait(|t| t.contains("op_e") && t.contains("op.ack"), "op on early");
    a.send(&format!(r#"{{"v":1,"kind":"commit.create","sessionId":"{sid}","message":"early work"}}"#));
    a.wait(|t| t.contains("commit.created"), "commit on early");
    a.send(&format!(r#"{{"v":1,"kind":"branch.switch","sessionId":"{sid}","name":"main"}}"#));
    a.wait(|t| t.contains(r#""switched":true"#), "on main");
    // Another author (commits are rate-limited per author) works on main.
    let (mut b, _) = pjoin(p, sid, "cli_b", "");
    b.send(&opj(sid, "cli_b", "op_m", "ent_m", "entity.create", r#"{"class":"Land_CamoBox","position":[2,0,1]}"#));
    b.wait(|t| t.contains("op_m") && t.contains("op.ack"), "op on main");
    b.send(&format!(r#"{{"v":1,"kind":"commit.create","sessionId":"{sid}","message":"main work"}}"#));
    b.wait(|t| t.contains("commit.created"), "commit on main");
    // Commit-graph distance to the parent: one commit each way before the merge.
    let l = a.branches(sid);
    let row = obj_at(&l, r#""name":"early""#);
    assert!(row.contains(r#""commitsAhead":1"#) && row.contains(r#""commitsBehind":1"#), "{row}");
    a.send(&format!(r#"{{"v":1,"kind":"branch.merge","sessionId":"{sid}","from":"early","into":"main"}}"#));
    let m = a.wait(|t| t.contains("branch.merged") || t.contains("mergeFailed") || t.contains(r#""kind":"error""#), "merge");
    assert!(m.contains("branch.merged"), "{m}");
    // After the merge everything on early is in main; main is ahead by its commit and the merge.
    let l = a.branches(sid);
    let row = obj_at(&l, r#""name":"early""#);
    assert!(row.contains(r#""commitsAhead":0"#) && row.contains(r#""commitsBehind":2"#), "{row}");
    let mid = merge_commit_id(&m);
    a.send(&format!(r#"{{"v":1,"kind":"commit.get","sessionId":"{sid}","id":"{mid}","part":"tree"}}"#));
    let t = a.upto("commit.data");
    assert!(t.contains(r#""ent_e":"#) && t.contains(r#""ent_m":"#), "{t}");
}

/// The id of the merge commit a `branch.merged` frame names.
fn merge_commit_id(m: &str) -> String {
    m.split(r#""commit":""#).nth(1).or_else(|| m.split(r#""commit":{"#).nth(1).and_then(|r| r.split(r#""id":""#).nth(1))).unwrap_or_else(|| panic!("merge commit id in {m}")).split('"').next().unwrap().to_string()
}

/// A loopback server restarting after a crash mid-append: the torn last line is kept aside and cut,
/// the server starts (rather than exit with code 3) and the session keeps every complete op.
#[test]
fn a_loopback_restart_survives_a_torn_last_line() {
    let sid = "sess_torn";
    let env = [("EEM_LOOPBACK", "1")];
    let srv = start("torn", &[], &env);
    let mut a = one_op_session(srv.port, sid);
    a.send(&opj(sid, "cli_host", "op_s2", "ent_s2", "entity.create", r#"{"class":"Land_CamoBox","position":[2,0,1]}"#));
    a.wait(|t| t.contains("op_s2") && t.contains("op.ack"), "op 2");
    drop(a);
    let pd = project_dir(&srv.dirs[0], sid);
    let data = stop_keep(srv);
    let log = pd.join("log.jsonl");
    let mut bytes = std::fs::read(&log).unwrap();
    bytes.extend_from_slice(br#"{"operationId":"op_s3","clientId":"cli_ho"#);
    std::fs::write(&log, &bytes).unwrap();
    let srv = start_in(data, "torn2", &[], &env);
    let mut b = Ws::join(srv.port, sid, "cli_back");
    b.send(&format!(r#"{{"v":1,"kind":"sync.full","sessionId":"{sid}"}}"#));
    let full = b.upto("sync.full.state");
    assert!(full.contains("ent_s1") && full.contains("ent_s2") && !full.contains("op_s3"), "{}", &full[..full.len().min(600)]);
    let torn: Vec<_> = std::fs::read_dir(pd.join("offline")).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().starts_with("torn-")).collect();
    assert_eq!(torn.len(), 1, "the torn bytes are kept aside");
    assert_eq!(std::fs::read(torn[0].path()).unwrap(), br#"{"operationId":"op_s3","clientId":"cli_ho"#.to_vec());
}

/// A damaged op log line (not the loopback torn-tail case): the complete ops load, the damaged file is
/// kept aside as it was and the error shows in /admin/api/server with the number of ops kept.
#[test]
fn a_damaged_op_log_is_kept_aside_and_reported() {
    let sid = "sess_logcut";
    let srv = start("logcut", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let mut a = one_op_session(srv.port, sid);
    a.send(&opj(sid, "cli_host", "op_s2", "ent_s2", "entity.create", r#"{"class":"Land_CamoBox","position":[2,0,1]}"#));
    a.wait(|t| t.contains("op_s2") && t.contains("op.ack"), "op 2");
    drop(a);
    let log = project_dir(&srv.dirs[0], sid).join("log.jsonl");
    let data = stop_keep(srv);
    let orig = cut_tail(&log, 5);
    let srv = start_in(data, "logcut2", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let mut b = Ws::join(srv.port, sid, "cli_back");
    b.send(&format!(r#"{{"v":1,"kind":"sync.full","sessionId":"{sid}"}}"#));
    let full = b.upto("sync.full.state");
    assert!(full.contains("ent_s1") && !full.contains("ent_s2"), "{}", &full[..full.len().min(600)]);
    let bad = bad_copies(&log);
    assert_eq!(bad.len(), 1, "log kept aside");
    assert_eq!(std::fs::read(&bad[0]).unwrap(), orig[..orig.len() - 5].to_vec());
    let e = store_errors(srv.port);
    assert!(e.contains(r#""kind":"log""#) && e.contains(r#""salvaged":1"#), "{e}");
}

/// A cut commit file: the commits that still verify load, the damaged file is kept aside, the error shows.
#[test]
fn a_damaged_commit_file_is_kept_aside_and_reported() {
    let sid = "sess_ccut";
    let srv = start("ccut", &[], &[("EEM_ADMIN_TOKEN", TOK), ("EEM_SERVER_OPTS", r#"{"commitMinGapMs":0}"#)]);
    let mut a = one_op_session(srv.port, sid);
    a.send(&format!(r#"{{"v":1,"kind":"commit.create","sessionId":"{sid}","message":"first"}}"#));
    a.wait(|t| t.contains("commit.created"), "first");
    a.send(&opj(sid, "cli_host", "op_s2", "ent_s2", "entity.create", r#"{"class":"Land_CamoBox","position":[2,0,1]}"#));
    a.wait(|t| t.contains("op_s2") && t.contains("op.ack"), "op 2");
    a.send(&format!(r#"{{"v":1,"kind":"commit.create","sessionId":"{sid}","message":"second"}}"#));
    a.wait(|t| t.contains("commit.created"), "second");
    drop(a);
    let file = project_dir(&srv.dirs[0], sid).join("commits.jsonl");
    let data = stop_keep(srv);
    let orig = cut_tail(&file, 5);
    let srv = start_in(data, "ccut2", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let (s, _) = upgrade(v4(srv.port), &format!("127.0.0.1:{}", srv.port), None);
    let mut b = Ws(s);
    b.send(&format!(r#"{{"v":1,"kind":"session.join","sessionId":"{sid}","clientId":"cli_back","name":"back","caps":["mfile","projects"]}}"#));
    b.upto(r#""kind":"session.state""#);
    b.send(&format!(r#"{{"v":1,"kind":"commit.list","sessionId":"{sid}","all":true}}"#));
    let cl = b.upto("commit.list.state");
    assert!(cl.contains(r#""message":"first""#) && !cl.contains(r#""message":"second""#), "{cl}");
    let bad = bad_copies(&file);
    assert_eq!(bad.len(), 1, "commits kept aside");
    assert_eq!(std::fs::read(&bad[0]).unwrap(), orig[..orig.len() - 5].to_vec());
    let e = store_errors(srv.port);
    assert!(e.contains(r#""kind":"commits""#), "{e}");
}

/// Object collection keeps what any commit names (an old commit's tree included) and deletes an
/// orphan older than the grace; a trashed project is purged by the time in its name.
///
/// The orphan and the trash are both set up before the wait, and the wait is for both results: one
/// collector pass deletes the orphan first and purges the trash after, so watching the orphan alone
/// could read the trash mid-pass (or before a pass that saw the trash at all) under load.
#[test]
fn object_collection_keeps_history_and_drops_orphans() {
    let sid = "sess_gc";
    let opts = r#"{"sweepMs":150,"objectGcEveryMs":0,"objectGraceMs":0,"commitMinGapMs":0}"#;
    let srv = start("gc", &[], &[("EEM_ADMIN_TOKEN", TOK), ("EEM_SERVER_OPTS", opts)]);
    let mut a = one_op_session(srv.port, sid);
    a.send(&format!(r#"{{"v":1,"kind":"commit.create","sessionId":"{sid}","message":"old"}}"#));
    let c1 = a.wait(|t| t.contains("commit.created"), "old");
    let tree1 = c1.split(r#""tree":""#).nth(1).unwrap().split('"').next().unwrap().to_string();
    a.send(&opj(sid, "cli_host", "op_s2", "ent_s2", "entity.create", r#"{"class":"Land_CamoBox","position":[2,0,1]}"#));
    a.wait(|t| t.contains("op_s2") && t.contains("op.ack"), "op 2");
    a.send(&format!(r#"{{"v":1,"kind":"commit.create","sessionId":"{sid}","message":"new"}}"#));
    let c2 = a.wait(|t| t.contains("commit.created"), "new");
    let tree2 = c2.split(r#""tree":""#).nth(1).unwrap().split('"').next().unwrap().to_string();
    assert_ne!(tree1, tree2);
    let pd = project_dir(&srv.dirs[0], sid);
    let obj = |h: &str| pd.join("objects").join(&h[..2]).join(&h[2..]);
    // A trashed project from 8 days ago (by its name) and one from now.
    let trash = srv.dirs[0].join("trash");
    std::fs::create_dir_all(&trash).unwrap();
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64;
    let (gone, kept) = (trash.join(format!("prj_0000000000000001-{}", now - 8 * 86_400_000)), trash.join(format!("prj_0000000000000002-{}", now)));
    std::fs::create_dir_all(&gone).unwrap();
    std::fs::create_dir_all(&kept).unwrap();
    let orphan = "ab".to_string() + &"0".repeat(62);
    std::fs::create_dir_all(obj(&orphan).parent().unwrap()).unwrap();
    std::fs::write(obj(&orphan), b"nobody names me").unwrap();
    let t0 = std::time::Instant::now();
    while (obj(&orphan).exists() || gone.exists()) && t0.elapsed() < Duration::from_secs(30) {
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(!obj(&orphan).exists(), "the orphan is collected");
    assert!(!gone.exists(), "trash purged by the time in the name");
    assert!(kept.exists(), "a project trashed now is kept");
    assert!(obj(&tree1).exists() && obj(&tree2).exists(), "trees of the old and the new commit stay");
    // History still reads.
    a.send(&format!(r#"{{"v":1,"kind":"commit.list","sessionId":"{sid}","all":true}}"#));
    let cl = a.upto("commit.list.state");
    let id1 = obj_at(&cl, r#""message":"old""#).split(r#""id":""#).nth(1).unwrap().split('"').next().unwrap().to_string();
    a.send(&format!(r#"{{"v":1,"kind":"commit.get","sessionId":"{sid}","id":"{id1}","part":"tree"}}"#));
    let g = a.upto("commit.data");
    assert!(g.contains("ent_s1") && !g.contains("ent_s2"), "{g}");
}

/// A rebuilt session.json keeps the settings it can still read and otherwise fails closed (private).
#[test]
fn a_rebuilt_session_keeps_its_settings_or_turns_private() {
    for (tag, keep) in [("salv", 3usize), ("gone", 0usize)] {
        let sid = format!("sess_set{tag}");
        let srv = start(&format!("set{tag}"), &[], &[("EEM_ADMIN_TOKEN", TOK)]);
        let a = one_op_session(srv.port, &sid);
        let (_, raw) = http(srv.port, "POST", "/admin/api/session/settings", ADM, &format!(r#"{{"sessionId":"{sid}","settings":{{"title":"Kept Title","visibility":"public"}}}}"#));
        assert!(body_of(&raw).contains(r#""ok":true"#), "{raw}");
        drop(a);
        let file = project_dir(&srv.dirs[0], &sid).join("session.json");
        let data = stop_keep(srv);
        if keep > 0 {
            cut_tail(&file, keep);
        } else {
            std::fs::write(&file, br#"{"v":1,"sessionId":"#).unwrap();
        }
        let srv = start_in(data, &format!("set{tag}2"), &[], &[("EEM_ADMIN_TOKEN", TOK)]);
        let _b = Ws::join(srv.port, &sid, "cli_back");
        let (_, raw) = http(srv.port, "GET", &format!("/admin/api/session/settings?sessionId={sid}"), ADM, "");
        let (_, list) = http(srv.port, "GET", "/v1/sessions", &[], "");
        if keep > 0 {
            assert!(raw.contains("Kept Title") && raw.contains(r#""visibility":"public""#), "{tag}: {raw}");
        } else {
            assert!(raw.contains(r#""visibility":"private""#) && !raw.contains("Kept Title"), "{tag}: {raw}");
            assert!(!list.contains(&sid), "{tag}: not listed: {list}");
        }
    }
}

/// A 0.6 record without a token hash can be adopted by anyone who names it, so adopting it proves
/// nothing: such a join's claim never supersedes the project.
#[test]
fn an_adopted_tokenless_record_cannot_supersede() {
    let data = tmp_dir("proved-data");
    let sid = "sess_prv";
    let op = format!(r#"{{"operationId":"op_1","clientId":"cli_host","sessionId":"{sid}","revision":1,"entityId":"e1","baseRevision":0,"type":"entity.create","payload":{{"class":"Land_CamoBox","position":[1,0,1]}},"timestamp":1000,"seq":1}}"#);
    std::fs::write(data.join(format!("session-{sid}.jsonl")), op + "\n").unwrap();
    let meta = format!(
        r#"{{"v":1,"sessionId":"{sid}","code":"PRVCODE1","hostId":"cli_host","createdAt":1000,"creatorHash":"","settings":{{"maxPlayers":16}},"clients":[{{"clientId":"cli_host","name":"Host","role":"host","color":"","tokenHash":"x","armaVersion":"","eemVersion":"0.6.0"}},{{"clientId":"cli_ed","name":"Ed","role":"editor","color":"","tokenHash":"","armaVersion":"","eemVersion":"0.6.0"}}],"branches":[],"deleted":[]}}"#
    );
    std::fs::write(data.join(format!("session-{sid}.meta.json")), meta).unwrap();
    let srv = start_in(data, "proved", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let (_s, first) = pjoin(srv.port, sid, "cli_ed", r#","epoch":99,"claimRank":0,"claimant":"cli_host""#);
    assert!(first.contains("session.state") && !first.contains("superseded"), "{first}");
    let (mut w, first) = pjoin(srv.port, sid, "cli_new", "");
    assert!(first.contains("session.state"), "still serving: {first}");
    w.send(&opj(sid, "cli_new", "op_2", "e2", "entity.create", r#"{"class":"Land_CamoBox","position":[2,0,1]}"#));
    let r = w.wait(|t| t.contains("op_2") && (t.contains("op.ack") || t.contains("op.rejected")), "op");
    assert!(r.contains("op.ack"), "not frozen: {r}");
}
