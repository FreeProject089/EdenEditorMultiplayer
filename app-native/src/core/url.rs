//! A small URL reader for the addresses EEM handles (http, https, ws, wss). Not a general URL parser.

#[derive(Clone, Debug, PartialEq)]
pub struct Url {
    pub scheme: String,
    pub host: String,
    pub port: Option<u16>,
    pub path: String,
}

impl Url {
    pub fn parse(s: &str) -> Option<Url> {
        let s = s.trim();
        if s.is_empty() || s.len() > 2048 || s.chars().any(|c| c.is_control() || c.is_whitespace())
        {
            return None;
        }
        let i = s.find("://")?;
        let scheme = s[..i].to_ascii_lowercase();
        if !matches!(scheme.as_str(), "http" | "https" | "ws" | "wss") {
            return None;
        }
        let rest = &s[i + 3..];
        let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
        let auth = &rest[..end];
        if auth.contains('@') || auth.is_empty() {
            return None;
        }
        let path_q = &rest[end..];
        let path = path_q.split('#').next().unwrap_or("").to_string();
        let path = if path.starts_with('?') {
            format!("/{}", path)
        } else {
            path
        };
        let (host, port) = if let Some(stripped) = auth.strip_prefix('[') {
            let close = stripped.find(']')?;
            let h = format!("[{}]", &stripped[..close]);
            let after = &stripped[close + 1..];
            let p = match after.strip_prefix(':') {
                Some(p) if !p.is_empty() => Some(p.parse::<u16>().ok()?),
                Some(_) => None,
                None if after.is_empty() => None,
                None => return None,
            };
            (h, p)
        } else {
            match auth.rfind(':') {
                Some(j) => {
                    let p = &auth[j + 1..];
                    (
                        auth[..j].to_string(),
                        if p.is_empty() {
                            None
                        } else {
                            Some(p.parse::<u16>().ok()?)
                        },
                    )
                }
                None => (auth.to_string(), None),
            }
        };
        let host = host.to_ascii_lowercase();
        if host.is_empty()
            || !host
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || ".-_[]:".contains(c))
        {
            return None;
        }
        let default = match scheme.as_str() {
            "http" | "ws" => 80,
            _ => 443,
        };
        // Drop the default port, as the browser does, so `wss://x:443` and `wss://x` compare equal.
        let port = port.filter(|p| *p != default);
        Some(Url {
            scheme,
            host,
            port,
            path: if path.is_empty() { "/".into() } else { path },
        })
    }

    pub fn default_port(&self) -> u16 {
        match self.scheme.as_str() {
            "http" | "ws" => 80,
            _ => 443,
        }
    }
    pub fn port_or_default(&self) -> u16 {
        self.port.unwrap_or_else(|| self.default_port())
    }
    /// `host[:port]` as URL.host gives it (the default port omitted).
    pub fn host_port(&self) -> String {
        match self.port {
            Some(p) => format!("{}:{}", self.host, p),
            None => self.host.clone(),
        }
    }
    pub fn origin(&self) -> String {
        format!("{}://{}", self.scheme, self.host_port())
    }
    /// Origin plus the path without trailing slashes ("" for "/").
    pub fn base(&self) -> String {
        let p = self.path.trim_end_matches('/');
        format!("{}{}", self.origin(), p)
    }
    /// base() for a server address, without an endpoint pasted after it: "http://h:8090/v1/health"
    /// (copied from a browser tab) is the server "http://h:8090". A real prefix ("/eem" behind a
    /// proxy) stays.
    pub fn server_base(&self) -> String {
        let mut p = self.path.split('?').next().unwrap_or("").to_string();
        for route in ["/v1/", "/health/", "/admin/"] {
            if let Some(i) = format!("{}/", p.to_ascii_lowercase()).find(route) {
                p.truncate(i);
            }
        }
        format!("{}{}", self.origin(), p.trim_end_matches('/'))
    }
    pub fn is_tls(&self) -> bool {
        self.scheme == "https" || self.scheme == "wss"
    }
    pub fn is_loopback(&self) -> bool {
        matches!(self.host.as_str(), "127.0.0.1" | "localhost" | "[::1]")
    }
    /// The same server seen by HTTP (ws -> http, wss -> https).
    pub fn to_http(&self) -> Url {
        let mut u = self.clone();
        u.scheme = match self.scheme.as_str() {
            "ws" => "http".into(),
            "wss" => "https".into(),
            s => s.into(),
        };
        u
    }
    /// The same server seen by the game (http -> ws, https -> wss).
    pub fn to_ws(&self) -> Url {
        let mut u = self.clone();
        u.scheme = match self.scheme.as_str() {
            "http" => "ws".into(),
            "https" => "wss".into(),
            s => s.into(),
        };
        u
    }
}

/// What a user types for a server: `host:8090`, `http(s)://...` or `ws(s)://...`. Returns the http(s) base, or None.
pub fn clean_server_url(input: &str) -> Option<String> {
    let raw = input.trim();
    if raw.is_empty() || raw.len() > 200 {
        return None;
    }
    let with_scheme = if raw.contains("://") {
        raw.to_string()
    } else {
        format!("http://{}", raw)
    };
    let mut u = Url::parse(&with_scheme)?.to_http();
    if u.host == "localhost" || u.host == "[::1]" {
        u.host = "127.0.0.1".into();
    }
    Some(u.server_base())
}

/// The same as the game dials it: ws(s), no endpoint. Every address typed, read from a file or
/// received in an invite goes through this or `clean_server_url`, so an address with and without
/// `/v1/health` is one server everywhere. The game's twin is fn_urlNormal (AT115 holds the same rows).
pub fn server_ws(input: &str) -> Option<String> {
    clean_server_url(input).and_then(|u| Url::parse(&u)).map(|u| u.to_ws().server_base())
}

/// The reason the game would refuse this address (it then silently uses 127.0.0.1), or None.
/// In practice this catches `_` in the host, which `Url::parse` lets through and the game does
/// not. An address that does not parse at all also gives None, so parse it first.
pub fn game_url_problem(ws: &str) -> Option<&'static str> {
    let u = Url::parse(ws)?;
    if !u.host.is_ascii() || u.host.contains('+') {
        return Some("bad-host");
    }
    if !u
        .host
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || ".-[]:".contains(c))
    {
        return Some("bad-host");
    }
    None
}

/// Whether the app hands this address to the browser: https anywhere, plain http only to this PC
/// (the exact host, not a prefix: `http://localhost.evil.example/` is another site, and so is
/// `http://127.0.0.1@evil.example/`, which the parser refuses).
pub fn openable(s: &str) -> bool {
    match Url::parse(s) {
        Some(u) if u.scheme == "https" => true,
        Some(u) if u.scheme == "http" => matches!(u.host.as_str(), "localhost" | "127.0.0.1" | "[::1]"),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn only_https_or_this_pc_is_opened() {
        for ok in ["https://example.com/x", "http://localhost:8090/admin/", "http://127.0.0.1:8090/", "http://[::1]:8090/", "HTTP://LOCALHOST/"] {
            assert!(openable(ok), "{ok}");
        }
        for bad in ["http://localhost.evil.example/", "http://127.0.0.1.evil.example/", "http://127.0.0.1@evil.example/", "http://localhost@evil.example/", "http://evil.example/", "javascript:alert(1)", "file:///C:/x", "ws://localhost/", "http://localhostx/", ""] {
            assert!(!openable(bad), "{bad}");
        }
    }

    use super::*;
    #[test]
    fn parses_like_the_browser() {
        let u = Url::parse("WSS://Able-Baker.trycloudflare.com:443/").unwrap();
        assert_eq!(u.base(), "wss://able-baker.trycloudflare.com");
        assert_eq!(
            Url::parse("ws://192.168.1.20:8090").unwrap().base(),
            "ws://192.168.1.20:8090"
        );
        assert!(
            Url::parse("wss://user:pw@x.org").is_none(),
            "credentials refused"
        );
        assert!(Url::parse("ftp://x").is_none());
        assert_eq!(
            clean_server_url("eem.example.org:8090").unwrap(),
            "http://eem.example.org:8090"
        );
        assert_eq!(
            clean_server_url("wss://eem.example.org/a/").unwrap(),
            "https://eem.example.org/a"
        );
        assert_eq!(
            clean_server_url("localhost:8090").unwrap(),
            "http://127.0.0.1:8090"
        );
        assert!(clean_server_url("http://a b").is_none());
    }

    // An address copied from a browser tab with an endpoint after it is the server itself.
    #[test]
    fn endpoints_pasted_after_a_server_address_are_dropped() {
        assert_eq!(clean_server_url("http://192.168.1.20:8090/v1/health").unwrap(), "http://192.168.1.20:8090");
        assert_eq!(clean_server_url("eem.example.org/V1/Health/").unwrap(), "http://eem.example.org");
        assert_eq!(clean_server_url("https://x.org/eem/admin/").unwrap(), "https://x.org/eem");
        assert_eq!(clean_server_url("https://x.org/eem").unwrap(), "https://x.org/eem", "a proxy prefix stays");
        assert_eq!(super::super::settings::clean_public_url("https://a-b.trycloudflare.com/v1/health"), "wss://a-b.trycloudflare.com");
    }

    /// The rows of the game's fn_urlNormal test (AT115): one server however it is written.
    #[test]
    fn one_server_however_its_address_is_written() {
        for typed in ["wss://eem.example.org", " wss://eem.example.org ", "wss://eem.example.org/", "wss://eem.example.org/v1/health", " https://eem.example.org/v1/health/ ", "HTTPS://EEM.example.org/V1/Info", "wss://eem.example.org:443/admin", "https://eem.example.org/admin/#sessions/x"] {
            assert_eq!(server_ws(typed).as_deref(), Some("wss://eem.example.org"), "{typed}");
        }
        for (typed, want) in [("http://192.0.2.7:8090/v1/sessions?all=1", "ws://192.0.2.7:8090"), ("192.0.2.7:8090", "ws://192.0.2.7:8090"), ("https://x.org/eem/v1/health", "wss://x.org/eem"), ("localhost:8090", "ws://127.0.0.1:8090")] {
            assert_eq!(server_ws(typed).as_deref(), Some(want), "{typed}");
        }
        assert_eq!(server_ws("ftp://x"), None);
        // The files the game and the app share are read the same way.
        let shared = |u: &str| super::super::hosting::clean_ws_url(&eem_common::json::Value::from(u));
        assert_eq!(shared(" wss://eem.example.org/v1/health"), "wss://eem.example.org");
        assert_eq!(shared("https://eem.example.org/"), "wss://eem.example.org");
        assert_eq!(shared("nonsense words"), "");
        assert_eq!(super::super::settings::clean_public_url("eem.example.org:8090/v1/health"), "ws://eem.example.org:8090");
    }

    /// The IPv6 loopback, as a user or a browser writes it: read as this PC, the port kept, and the
    /// address the game is handed is 127.0.0.1 (the game's ws client takes IPv4 or a name). A routable
    /// IPv6 address keeps its brackets.
    #[test]
    fn the_ipv6_loopback_is_this_pc() {
        let u = Url::parse("ws://[::1]:8090").unwrap();
        assert_eq!((u.host.as_str(), u.port), ("[::1]", Some(8090)));
        assert!(u.is_loopback());
        assert_eq!(u.to_http().base(), "http://[::1]:8090");
        assert_eq!(clean_server_url("[::1]:8090").unwrap(), "http://127.0.0.1:8090");
        assert_eq!(clean_server_url("http://[::1]:8090/v1/health").unwrap(), "http://127.0.0.1:8090");
        assert_eq!(clean_server_url("ws://[::1]").unwrap(), "http://127.0.0.1");
        assert_eq!(game_url_problem("ws://[::1]:8090"), None);
        let g = Url::parse("ws://[2001:db8::5]:8090").unwrap();
        assert!(!g.is_loopback());
        assert_eq!(clean_server_url("[2001:db8::5]:8090").unwrap(), "http://[2001:db8::5]:8090");
        assert!(Url::parse("ws://[::1").is_none(), "an unclosed bracket is not an address");
    }
}
