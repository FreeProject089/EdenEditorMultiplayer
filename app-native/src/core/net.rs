//! HTTP for the app: plain http on std sockets (EEM servers on this PC or the LAN), https through the
//! operating system (WinHTTP on Windows, curl elsewhere). Redirects are never followed automatically.
use super::url::Url;
use eem_common::json::{self, Value};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream, ToSocketAddrs};
use std::time::{Duration, Instant};

pub const MAX_BODY: usize = 16 * 1024 * 1024;

#[derive(Debug, Clone, Default)]
pub struct Resp {
    pub status: u16,
    pub body: Vec<u8>,
    pub location: String,
}
impl Resp {
    pub fn json(&self) -> Value {
        json::parse(&String::from_utf8_lossy(&self.body)).unwrap_or(Value::Null)
    }
    pub fn ok(&self) -> bool {
        self.status == 200
    }
}

pub fn request(
    method: &str,
    url: &str,
    headers: &[(&str, &str)],
    body: Option<&str>,
    timeout: Duration,
) -> Result<Resp, String> {
    let u = Url::parse(url).ok_or("bad-url")?.to_http();
    if u.scheme == "https" {
        return https(method, &u, headers, body, timeout);
    }
    http_plain(method, &u, headers, body, timeout)
}

pub fn get_json(url: &str, timeout: Duration) -> Result<(u16, Value), String> {
    let r = request("GET", url, &[], None, timeout)?;
    Ok((r.status, r.json()))
}

pub fn post_json(
    url: &str,
    body: &Value,
    admin: Option<&str>,
    timeout: Duration,
) -> Result<(u16, Value), String> {
    let text = json::stringify(body);
    let mut h: Vec<(&str, &str)> = Vec::new();
    if let Some(t) = admin {
        h.push(("x-eem-admin", t));
    }
    let r = request("POST", url, &h, Some(&text), timeout)?;
    Ok((r.status, r.json()))
}

fn http_plain(
    method: &str,
    u: &Url,
    headers: &[(&str, &str)],
    body: Option<&str>,
    timeout: Duration,
) -> Result<Resp, String> {
    let host = u.host.trim_start_matches('[').trim_end_matches(']');
    let addrs: Vec<SocketAddr> = (host, u.port_or_default())
        .to_socket_addrs()
        .map_err(|_| "dns-failed".to_string())?
        .collect();
    // IPv4 first: the server binds 0.0.0.0, so "localhost" resolved to ::1 would be refused.
    let addr = addrs
        .iter()
        .find(|a| a.is_ipv4())
        .or(addrs.first())
        .ok_or("dns-failed")?;
    let mut s = TcpStream::connect_timeout(addr, timeout).map_err(|e| {
        if e.kind() == std::io::ErrorKind::TimedOut {
            "timeout".to_string()
        } else {
            "refused".to_string()
        }
    })?;
    s.set_read_timeout(Some(timeout)).ok();
    s.set_write_timeout(Some(timeout)).ok();
    let mut req = format!("{} {} HTTP/1.1\r\nHost: {}\r\nConnection: close\r\nUser-Agent: EEM-app\r\nAccept: application/json\r\n", method, u.path, u.host_port());
    for (k, v) in headers {
        if k.contains(['\r', '\n']) || v.contains(['\r', '\n']) {
            return Err("bad-header".into());
        }
        req.push_str(&format!("{}: {}\r\n", k, v));
    }
    if let Some(b) = body {
        req.push_str(&format!(
            "Content-Type: application/json\r\nContent-Length: {}\r\n",
            b.len()
        ));
    }
    req.push_str("\r\n");
    if let Some(b) = body {
        req.push_str(b);
    }
    s.write_all(req.as_bytes())
        .map_err(|_| "write-failed".to_string())?;
    let t0 = Instant::now();
    let mut raw = Vec::new();
    let mut buf = [0u8; 16384];
    loop {
        match s.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                raw.extend_from_slice(&buf[..n]);
                if raw.len() > MAX_BODY {
                    return Err("reply-too-large".into());
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => {
                if raw.is_empty() {
                    return Err("timeout".into());
                }
                break;
            }
        }
        // The read timeout is per read: a server dripping one byte at a time would never trip it.
        if t0.elapsed() > timeout * 3 {
            break;
        }
    }
    parse_response(&raw).ok_or_else(|| "bad-reply".to_string())
}

pub fn parse_response(raw: &[u8]) -> Option<Resp> {
    let end = raw.windows(4).position(|w| w == b"\r\n\r\n")?;
    let head = String::from_utf8_lossy(&raw[..end]).to_string();
    let mut lines = head.split("\r\n");
    let status = lines
        .next()?
        .split_whitespace()
        .nth(1)?
        .parse::<u16>()
        .ok()?;
    let mut chunked = false;
    let mut location = String::new();
    let mut length: Option<usize> = None;
    for l in lines {
        if let Some((k, v)) = l.split_once(':') {
            let k = k.trim().to_ascii_lowercase();
            let v = v.trim();
            match k.as_str() {
                "transfer-encoding" => chunked = v.to_ascii_lowercase().contains("chunked"),
                "location" => location = v.to_string(),
                "content-length" => length = v.parse().ok(),
                _ => {}
            }
        }
    }
    let rest = &raw[end + 4..];
    let body = if chunked { dechunk(rest)? } else {
        match length {
            // A body cut short is no body: a partial JSON or file must never pass for the whole one.
            Some(n) if n > rest.len() || n > MAX_BODY => return None,
            Some(n) => rest[..n].to_vec(),
            None => rest.to_vec(),
        }
    };
    Some(Resp {
        status,
        body,
        location,
    })
}

/// A chunked body, whole or not at all. Every length comes from the other end: checked arithmetic
/// only (the app is built with panic = "abort", so one wrapped `start + size` would close it), a
/// chunk larger than what arrived or a total past MAX_BODY is refused, and a body without its last
/// (zero) chunk was cut short: None.
fn dechunk(rest: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let mut i = 0usize;
    loop {
        let nl = i.checked_add(rest.get(i..)?.windows(2).position(|w| w == b"\r\n")?)?;
        let line = std::str::from_utf8(rest.get(i..nl)?).ok()?;
        let hex = line.split(';').next()?.trim();
        if hex.is_empty() || hex.len() > 16 {
            return None;
        }
        let size = usize::from_str_radix(hex, 16).ok()?;
        if size == 0 {
            return Some(out);
        }
        let start = nl.checked_add(2)?;
        let stop = start.checked_add(size)?;
        if stop > rest.len() || out.len().checked_add(size)? > MAX_BODY {
            return None;
        }
        out.extend_from_slice(&rest[start..stop]);
        if rest.get(stop..stop.checked_add(2)?)? != b"\r\n" {
            return None;
        }
        i = stop + 2;
    }
}

#[cfg(windows)]
mod winhttp {
    use super::Resp;
    use std::time::Duration;
    use windows_sys::Win32::Networking::WinHttp::*;

    fn w(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    struct H(*mut core::ffi::c_void);
    impl Drop for H {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { WinHttpCloseHandle(self.0) };
            }
        }
    }

    /// One request, redirects off. `sink` receives the body; returning false aborts.
    pub fn run(
        method: &str,
        host: &str,
        port: u16,
        path: &str,
        headers: &[(&str, &str)],
        body: Option<&[u8]>,
        timeout: Duration,
        sink: &mut dyn FnMut(&[u8]) -> bool,
    ) -> Result<Resp, String> {
        unsafe {
            let agent = w("EEM-app");
            // AUTOMATIC_PROXY only exists from Windows 8.1; an older system refuses it, hence the second try.
            let ses = H(WinHttpOpen(
                agent.as_ptr(),
                WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
                std::ptr::null(),
                std::ptr::null(),
                0,
            ));
            let ses = if ses.0.is_null() {
                H(WinHttpOpen(
                    agent.as_ptr(),
                    WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
                    std::ptr::null(),
                    std::ptr::null(),
                    0,
                ))
            } else {
                ses
            };
            if ses.0.is_null() {
                return Err("winhttp-open".into());
            }
            let ms = timeout.as_millis().min(i32::MAX as u128) as i32;
            WinHttpSetTimeouts(ses.0, ms, ms, ms, ms);
            let whost = w(host);
            let con = H(WinHttpConnect(ses.0, whost.as_ptr(), port, 0));
            if con.0.is_null() {
                return Err("connect-failed".into());
            }
            let verb = w(method);
            let obj = w(path);
            let req = H(WinHttpOpenRequest(
                con.0,
                verb.as_ptr(),
                obj.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null(),
                WINHTTP_FLAG_SECURE,
            ));
            if req.0.is_null() {
                return Err("request-failed".into());
            }
            let never: u32 = WINHTTP_OPTION_REDIRECT_POLICY_NEVER;
            WinHttpSetOption(
                req.0,
                WINHTTP_OPTION_REDIRECT_POLICY,
                &never as *const u32 as *const _,
                4,
            );
            let mut hs = String::new();
            for (k, v) in headers {
                hs.push_str(&format!("{}: {}\r\n", k, v));
            }
            if body.is_some() {
                hs.push_str("Content-Type: application/json\r\n");
            }
            let whs = w(&hs);
            let (bp, bl) = match body {
                Some(b) => (b.as_ptr() as *const core::ffi::c_void, b.len() as u32),
                None => (std::ptr::null(), 0),
            };
            // Header length u32::MAX (-1) tells WinHTTP the header string is null-terminated.
            if WinHttpSendRequest(
                req.0,
                if hs.is_empty() {
                    std::ptr::null()
                } else {
                    whs.as_ptr()
                },
                if hs.is_empty() { 0 } else { u32::MAX },
                bp,
                bl,
                bl,
                0,
            ) == 0
            {
                return Err(format!(
                    "send-failed:{}",
                    std::io::Error::last_os_error().raw_os_error().unwrap_or(0)
                ));
            }
            if WinHttpReceiveResponse(req.0, std::ptr::null_mut()) == 0 {
                return Err(format!(
                    "no-answer:{}",
                    std::io::Error::last_os_error().raw_os_error().unwrap_or(0)
                ));
            }
            let mut status: u32 = 0;
            let mut len: u32 = 4;
            WinHttpQueryHeaders(
                req.0,
                WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                std::ptr::null(),
                &mut status as *mut u32 as *mut _,
                &mut len,
                std::ptr::null_mut(),
            );
            let mut location = String::new();
            let mut lbuf = vec![0u16; 2048];
            let mut llen: u32 = (lbuf.len() * 2) as u32;
            if WinHttpQueryHeaders(
                req.0,
                WINHTTP_QUERY_LOCATION,
                std::ptr::null(),
                lbuf.as_mut_ptr() as *mut _,
                &mut llen,
                std::ptr::null_mut(),
            ) != 0
            {
                location = String::from_utf16_lossy(&lbuf[..(llen as usize / 2)]);
            }
            let mut buf = vec![0u8; 65536];
            loop {
                let mut n: u32 = 0;
                if WinHttpReadData(req.0, buf.as_mut_ptr() as *mut _, buf.len() as u32, &mut n) == 0
                {
                    return Err("read-failed".into());
                }
                if n == 0 {
                    break;
                }
                if !sink(&buf[..n as usize]) {
                    return Err("aborted".into());
                }
            }
            Ok(Resp {
                status: status as u16,
                body: Vec::new(),
                location,
            })
        }
    }
}

#[cfg(windows)]
fn https(
    method: &str,
    u: &Url,
    headers: &[(&str, &str)],
    body: Option<&str>,
    timeout: Duration,
) -> Result<Resp, String> {
    let mut out = Vec::new();
    let host = u.host.trim_start_matches('[').trim_end_matches(']');
    let mut r = winhttp::run(
        method,
        host,
        u.port_or_default(),
        &u.path,
        headers,
        body.map(str::as_bytes),
        timeout,
        &mut |b| {
            out.extend_from_slice(b);
            out.len() <= MAX_BODY
        },
    )?;
    r.body = out;
    Ok(r)
}

/// Headers and body go to curl on stdin as a config file (`-K -`), never on its command line where other
/// processes could read a token.
#[cfg(not(windows))]
fn https(
    method: &str,
    u: &Url,
    headers: &[(&str, &str)],
    body: Option<&str>,
    timeout: Duration,
) -> Result<Resp, String> {
    use std::io::Write as _;
    let mut cfg = String::new();
    for (k, v) in headers {
        if k.contains(['\r', '\n']) || v.contains(['\r', '\n']) {
            return Err("bad-header".into());
        }
        cfg.push_str(&format!(
            "header = \"{}: {}\"\n",
            curl_quote(k),
            curl_quote(v)
        ));
    }
    if let Some(b) = body {
        cfg.push_str("header = \"Content-Type: application/json\"\n");
        cfg.push_str(&format!("data-binary = \"{}\"\n", curl_quote(b)));
    }
    let mut c = std::process::Command::new("curl");
    c.args([
        "-sS",
        "--proto",
        "=https",
        "--max-redirs",
        "0",
        "-m",
        &timeout.as_secs().max(1).to_string(),
        "-X",
        method,
        "-w",
        "\n%{http_code}",
        "-K",
        "-",
    ]);
    c.arg("--").arg(format!("{}{}", u.origin(), u.path));
    c.stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null());
    let mut child = c.spawn().map_err(|_| "https-unavailable".to_string())?;
    if let Some(mut si) = child.stdin.take() {
        let _ = si.write_all(cfg.as_bytes());
    }
    let out = child
        .wait_with_output()
        .map_err(|_| "https-unavailable".to_string())?;
    let text = out.stdout;
    let nl = text.iter().rposition(|b| *b == b'\n').ok_or("bad-reply")?;
    let status = String::from_utf8_lossy(&text[nl + 1..])
        .trim()
        .parse::<u16>()
        .map_err(|_| "no-answer".to_string())?;
    Ok(Resp {
        status,
        body: text[..nl].to_vec(),
        location: String::new(),
    })
}

/// A curl config-file string body: backslash, quote and control characters escaped.
pub fn curl_quote(s: &str) -> String {
    let mut o = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '\\' => o.push_str("\\\\"),
            '"' => o.push_str("\\\""),
            '\n' => o.push_str("\\n"),
            '\r' => o.push_str("\\r"),
            '\t' => o.push_str("\\t"),
            c => o.push(c),
        }
    }
    o
}

/// Download over https to `dest`, following redirects only to `allowed` hosts, at most `max` bytes.
#[cfg(windows)]
pub fn download(
    url: &str,
    dest: &std::path::Path,
    max: u64,
    allowed: &[&str],
    progress: &mut dyn FnMut(u64),
) -> Result<(), String> {
    let mut cur = Url::parse(url).ok_or("bad-url")?;
    for _ in 0..6 {
        if cur.scheme != "https" || !allowed.contains(&cur.host.as_str()) || cur.port.is_some() {
            return Err(format!("refused host {}", cur.host));
        }
        let mut f = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(dest)
            .map_err(|e| e.to_string())?;
        let mut n: u64 = 0;
        let mut err = false;
        let r = winhttp::run(
            "GET",
            &cur.host,
            443,
            &cur.path,
            &[("Accept", "application/octet-stream")],
            None,
            Duration::from_secs(30),
            &mut |b| {
                n += b.len() as u64;
                if n > max || f.write_all(b).is_err() {
                    err = true;
                    return false;
                }
                progress(n);
                true
            },
        );
        drop(f);
        let r = match r {
            Ok(r) => r,
            Err(e) => {
                let _ = std::fs::remove_file(dest);
                return Err(if err {
                    "file larger than expected".into()
                } else {
                    e
                });
            }
        };
        if (300..400).contains(&r.status) && !r.location.is_empty() {
            let _ = std::fs::remove_file(dest);
            cur = Url::parse(&r.location).ok_or("bad redirect")?;
            continue;
        }
        if r.status != 200 {
            let _ = std::fs::remove_file(dest);
            return Err(format!("HTTP {}", r.status));
        }
        return Ok(());
    }
    let _ = std::fs::remove_file(dest);
    Err("too many redirects".into())
}

#[cfg(not(windows))]
pub fn download(
    _url: &str,
    _dest: &std::path::Path,
    _max: u64,
    _allowed: &[&str],
    _p: &mut dyn FnMut(u64),
) -> Result<(), String> {
    Err("unsupported".into())
}

/// Free on both 127.0.0.1 and 0.0.0.0 (what the server binds).
pub fn port_free(port: u16) -> bool {
    TcpListener::bind(("127.0.0.1", port)).is_ok() && TcpListener::bind(("0.0.0.0", port)).is_ok()
}

/// Is something accepting connections on 127.0.0.1:port?
pub fn port_open(port: u16) -> bool {
    TcpStream::connect_timeout(
        &SocketAddr::from(([127, 0, 0, 1], port)),
        Duration::from_millis(400),
    )
    .is_ok()
}

/// `GET <base>/v1/health` answers 200.
pub fn health(base: &str, timeout: Duration) -> Result<u64, String> {
    let t0 = Instant::now();
    let u = format!("{}/v1/health", base.trim_end_matches('/'));
    let r = request("GET", &u, &[], None, timeout)?;
    if r.status == 200 {
        Ok(t0.elapsed().as_millis() as u64)
    } else {
        Err(format!("HTTP {}", r.status))
    }
}

pub fn local_health(port: u16) -> bool {
    health(
        &format!("http://127.0.0.1:{}", port),
        Duration::from_millis(1500),
    )
    .is_ok()
}

/// The IPv4 addresses of this PC's network adapters that are up (no loopback).
pub fn lan_ips() -> Vec<String> {
    let mut out = Vec::new();
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::NetworkManagement::IpHelper::*;
        use windows_sys::Win32::Networking::WinSock::{AF_INET, SOCKADDR_IN};
        // A u64 buffer keeps the adapter structs 8-byte aligned. 111 is ERROR_BUFFER_OVERFLOW (try
        // again at the size Windows asked for), OperStatus 1 is "up", IfType 24 is software loopback.
        let mut size: u32 = 32 * 1024;
        let mut buf: Vec<u64> = vec![0; size as usize / 8];
        let flags = GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_DNS_SERVER;
        let mut rc = GetAdaptersAddresses(
            AF_INET as u32,
            flags,
            std::ptr::null(),
            buf.as_mut_ptr() as *mut IP_ADAPTER_ADDRESSES_LH,
            &mut size,
        );
        if rc == 111 {
            buf = vec![0; size as usize / 8 + 1];
            rc = GetAdaptersAddresses(
                AF_INET as u32,
                flags,
                std::ptr::null(),
                buf.as_mut_ptr() as *mut IP_ADAPTER_ADDRESSES_LH,
                &mut size,
            );
        }
        if rc == 0 {
            let mut a = buf.as_ptr() as *const IP_ADAPTER_ADDRESSES_LH;
            while !a.is_null() {
                let ad = &*a;
                if ad.OperStatus == 1 && ad.IfType != 24 {
                    let mut u = ad.FirstUnicastAddress;
                    while !u.is_null() {
                        let sa = (*u).Address.lpSockaddr;
                        if !sa.is_null() && (*sa).sa_family == AF_INET {
                            let sin = &*(sa as *const SOCKADDR_IN);
                            let b = sin.sin_addr.S_un.S_addr.to_ne_bytes();
                            let ip = format!("{}.{}.{}.{}", b[0], b[1], b[2], b[3]);
                            if b[0] != 127 && !(b[0] == 169 && b[1] == 254) && !out.contains(&ip) {
                                out.push(ip);
                            }
                        }
                        u = (*u).Next;
                    }
                }
                a = ad.Next;
            }
        }
    }
    // Fallback: "connecting" a UDP socket sends nothing but picks the outgoing interface.
    // 192.0.2.1 is a documentation address (TEST-NET-1), never a real peer.
    if out.is_empty() {
        if let Ok(s) = std::net::UdpSocket::bind("0.0.0.0:0") {
            if s.connect("192.0.2.1:9").is_ok() {
                if let Ok(a) = s.local_addr() {
                    let ip = a.ip().to_string();
                    if !ip.starts_with("127.") && ip != "0.0.0.0" {
                        out.push(ip);
                    }
                }
            }
        }
    }
    out.truncate(8);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn curl_config_strings_are_escaped() {
        assert_eq!(curl_quote(r#"a"b\c"#), r#"a\"b\\c"#);
        assert_eq!(curl_quote("x\ny"), "x\\ny");
    }
    #[test]
    fn reads_plain_and_chunked_replies() {
        let r =
            parse_response(b"HTTP/1.1 200 OK\r\nContent-Length: 11\r\n\r\n{\"ok\":true}").unwrap();
        assert_eq!(r.status, 200);
        assert_eq!(r.json().get("ok").as_bool(), Some(true));
        let c = parse_response(b"HTTP/1.1 302 Found\r\nLocation: https://x/y\r\nTransfer-Encoding: chunked\r\n\r\n4\r\nabcd\r\n2\r\nef\r\n0\r\n\r\n").unwrap();
        assert_eq!(c.body, b"abcdef");
        assert_eq!(c.location, "https://x/y");
    }
    /// One reply from a server the app talks to (LAN or remote, plain http) must not close the app:
    /// a chunk size that wraps `start + size`, a body cut short or lying about its size is no body at all.
    #[test]
    fn a_lying_or_cut_short_body_is_refused_never_a_crash() {
        let wrap = b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\nffffffffffffffff\r\nab\r\n0\r\n\r\n";
        assert!(parse_response(wrap).is_none());
        assert!(parse_response(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n10\r\nab").is_none(), "a chunk longer than what came");
        assert!(parse_response(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n2\r\nab\r\n").is_none(), "no last chunk: cut short");
        assert!(parse_response(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n2\r\nabcd\r\n0\r\n\r\n").is_none(), "a chunk not ended where it says");
        assert!(parse_response(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n10000000000000000\r\nab\r\n0\r\n\r\n").is_none());
        assert!(parse_response(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n1000001\r\nab\r\n0\r\n\r\n").is_none());
        assert!(parse_response(b"HTTP/1.1 200 OK\r\nContent-Length: 99\r\n\r\nab").is_none(), "Content-Length larger than what came");
        assert!(parse_response(b"HTTP/1.1 200 OK\r\nContent-Length: 18446744073709551615\r\n\r\nab").is_none());
        // What a whole reply says still reads.
        assert_eq!(parse_response(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nabcd").unwrap().body, b"ab");
        assert_eq!(parse_response(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n2;x=y\r\nab\r\n0\r\n\r\n").unwrap().body, b"ab");
    }

    /// Random bytes, and every cut of a good reply: an answer or None, never a panic.
    #[test]
    fn random_and_truncated_replies_never_panic() {
        let good: &[u8] = b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nContent-Length: 5\r\n\r\n4\r\nabcd\r\n2\r\nef\r\n0\r\n\r\n";
        for n in 0..good.len() {
            let _ = parse_response(&good[..n]);
        }
        let mut x = 0x9e3779b97f4a7c15u64;
        let alphabet: &[u8] = b"0123456789abcdefABCDEF\r\n:; HTTP/1.1200OKTransfer-Encoding chunkedContent-Length\xff\x00";
        for round in 0..4000 {
            let len = round % 160;
            let mut b = Vec::with_capacity(len);
            for _ in 0..len {
                x ^= x << 13;
                x ^= x >> 7;
                x ^= x << 17;
                b.push(if round % 2 == 0 { alphabet[(x % alphabet.len() as u64) as usize] } else { x as u8 });
            }
            let mut framed = good[..good.iter().position(|c| *c == b'4').unwrap()].to_vec();
            framed.extend_from_slice(&b);
            let _ = parse_response(&b);
            let _ = parse_response(&framed);
        }
    }

    #[test]
    fn talks_to_a_local_server() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            let mut b = [0u8; 1024];
            let _ = s.read(&mut b);
            let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 11\r\n\r\n{\"ok\":true}");
        });
        assert!(health(
            &format!("http://127.0.0.1:{}", port),
            Duration::from_secs(2)
        )
        .is_ok());
    }
}
