//! Tokens, rate limits, secret masking and "who is really calling": the port of
//! server/src/limits.ts. The TS suite compares both servers, so the hashing, the limiter keys and
//! the masking rules must stay identical to the Node file.
use crate::crypto::{ct_eq, sha256, sha256_hex};
use crate::sys::random_hex;
use std::collections::HashMap;
use std::net::IpAddr;

pub fn now_ms() -> f64 {
    let d = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default();
    (d.as_millis() as u64) as f64
}

/// 2001-01-01 in ms, the same line the app draws (app-native `FIRST_REAL_MS`). Older servers
/// kept the game's own op stamp, which is Arma's uptime in ms, not a date: those ops are
/// still on disk and every history reader must not show them as 1970.
pub const FIRST_REAL_MS: f64 = 978_307_200_000.0;

/// A stored time when it is one, None for an old uptime stamp or anything that is not a number.
pub fn real_ms(v: Option<f64>) -> Option<f64> {
    v.filter(|t| t.is_finite() && *t >= FIRST_REAL_MS)
}

/// Both sides are digested first so neither the content nor the length leaks through timing.
pub fn safe_equal(a: &str, b: &str) -> bool {
    ct_eq(&sha256(a.as_bytes()), &sha256(b.as_bytes()))
}

/// A stored SHA-256 hex against the hash of what a caller presented, over a whole table: a plain
/// look at the first 8 characters, then safe_equal on a hit. Both sides are hashes of random
/// secrets, so learning that a guess's hash shares 8 characters with a stored one says nothing
/// about any secret; and the table of 20000 people no longer costs 40000 hashes a join (22 ms).
pub fn hash_hit(stored: &str, presented: &str) -> bool {
    stored.len() >= 8 && presented.len() >= 8 && stored.as_bytes()[..8] == presented.as_bytes()[..8] && safe_equal(stored, presented)
}

pub fn new_token() -> String {
    random_hex(32)
}

/// What session files store instead of a resume token. The `eem-resume::` prefix is part of the
/// on-disk format: a data dir written by the Node server only resumes if this stays byte-identical.
pub fn hash_token(token: &str) -> String {
    sha256_hex(format!("eem-resume::{}", token).as_bytes())
}

/// False for a missing token, a missing or empty hash, and a token that is empty or longer than 256
/// UTF-16 units (the Node check counts `.length`, hence `js_len`).
pub fn token_matches(token: Option<&str>, token_hash: Option<&str>) -> bool {
    let (t, h) = match (token, token_hash) {
        (Some(t), Some(h)) if !h.is_empty() => (t, h),
        _ => return false,
    };
    let n = crate::json::js_len(t);
    if n == 0 || n > 256 {
        return false;
    }
    safe_equal(&hash_token(t), h)
}

/// At most `max` failures per key inside a fixed window that starts at the first failure.
/// Memory is capped at 4096 keys: past that the expired ones go, and if all are still fresh the
/// whole table is dropped. A flood of distinct keys can therefore reset everyone's count; that is
/// the price of a bounded table, and Node pays it too.
pub struct FailLimiter {
    max: u32,
    window_ms: f64,
    hits: HashMap<String, (u32, f64)>,
}

impl FailLimiter {
    pub fn new(max: u32, window_ms: f64) -> FailLimiter {
        FailLimiter { max, window_ms, hits: HashMap::new() }
    }
    pub fn allowed(&mut self, key: &str) -> bool {
        self.allowed_at(key, now_ms())
    }
    pub fn allowed_at(&mut self, key: &str, now: f64) -> bool {
        match self.hits.get(key) {
            None => true,
            Some(&(n, start)) => {
                if now - start >= self.window_ms {
                    self.hits.remove(key);
                    true
                } else {
                    n < self.max
                }
            }
        }
    }
    pub fn fail(&mut self, key: &str) {
        self.fail_at(key, now_ms())
    }
    pub fn fail_at(&mut self, key: &str, now: f64) {
        let w = self.window_ms;
        match self.hits.get_mut(key) {
            Some(h) if now - h.1 < w => h.0 += 1,
            _ => {
                self.hits.insert(key.to_string(), (1, now));
            }
        }
        if self.hits.len() > 4096 {
            self.hits.retain(|_, v| now - v.1 < w);
            if self.hits.len() > 4096 {
                self.hits.clear();
            }
        }
    }
}

const MASK: &str = "******";

fn word_char(c: u8) -> bool {
    c.is_ascii_alphanumeric() || c == b'_'
}

/// Event-log text with its secrets replaced, the same rules as the console's mask(): the
/// session's join code anywhere, `code X`, `token=...`-style pairs and long hex runs.
const SECRET_PREFIXES: [&str; 6] = ["eemid_", "eemp_", "eema_", "eemi_", "eeml_", "tkt_"];

pub fn mask_secrets(msg: &str, join_code: Option<&str>) -> String {
    let mut s = msg.to_string();
    if let Some(c) = join_code.filter(|c| c.len() >= 4) {
        s = s.replace(c, MASK).replace(&c.to_ascii_uppercase(), MASK);
    }
    const KEYS: [&str; 8] = ["resumetoken", "admintoken", "creatortoken", "password", "passwd", "ticket", "secret", "token"];
    let b = s.as_bytes();
    let lower = s.to_ascii_lowercase();
    let lb = lower.as_bytes();
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    let mut copied = 0;
    while i < b.len() {
        let at_word = i == 0 || !word_char(b[i - 1]);
        if at_word && lb[i..].starts_with(b"code") && !(i + 4 < b.len() && word_char(b[i + 4])) {
            let mut j = i + 4;
            while j < b.len() && b[j] == b' ' {
                j += 1;
            }
            if j < b.len() && (b[j] == b':' || b[j] == b'=') {
                j += 1;
                while j < b.len() && b[j] == b' ' {
                    j += 1;
                }
            }
            let start = j;
            while j < b.len() && b[j].is_ascii_alphanumeric() {
                j += 1;
            }
            let n = j - start;
            if (4..=12).contains(&n) && !(j < b.len() && b[j] == b'_') {
                out.push_str(&s[copied..start]);
                out.push_str(MASK);
                copied = j;
                i = j;
                continue;
            }
        }
        if at_word {
            if let Some(k) = KEYS.iter().find(|k| lb[i..].starts_with(k.as_bytes()) && !(i + k.len() < b.len() && word_char(lb[i + k.len()]))) {
                let mut j = i + k.len();
                while j < b.len() && matches!(b[j], b'"' | b'\'' | b' ') {
                    j += 1;
                }
                if j < b.len() && (b[j] == b':' || b[j] == b'=') {
                    j += 1;
                    while j < b.len() && matches!(b[j], b'"' | b'\'' | b' ') {
                        j += 1;
                    }
                    let start = j;
                    while j < b.len() && !matches!(b[j], b' ' | b'\t' | b'\n' | b'"' | b'\'' | b',' | b';' | b'}') {
                        j += 1;
                    }
                    if j > start {
                        out.push_str(&s[copied..start]);
                        out.push_str(MASK);
                        copied = j;
                        i = j;
                        continue;
                    }
                }
            }
            // The server's own secrets carry a prefix and an underscore (eemid_, eemp_, eema_,
            // eemi_, tkt_), which kept them out of the hex rule below: masked by their prefix.
            if let Some(pre) = SECRET_PREFIXES.iter().find(|p| lb[i..].starts_with(p.as_bytes())) {
                let mut j = i + pre.len();
                while j < b.len() && (b[j].is_ascii_alphanumeric() || b[j] == b'_') {
                    j += 1;
                }
                if j - i - pre.len() >= 8 {
                    out.push_str(&s[copied..i]);
                    out.push_str(MASK);
                    copied = j;
                    i = j;
                    continue;
                }
            }
            if b[i].is_ascii_hexdigit() {
                let mut j = i;
                while j < b.len() && b[j].is_ascii_hexdigit() {
                    j += 1;
                }
                if j - i >= 24 && !(j < b.len() && word_char(b[j])) {
                    out.push_str(&s[copied..i]);
                    out.push_str(MASK);
                    copied = j;
                    i = j;
                    continue;
                }
            }
        }
        i += 1;
    }
    out.push_str(&s[copied..]);
    out
}

/// Wrong admin credentials per caller: `free` misses, then a doubling wait (1 s up to 60 s)
/// during which every credentialed admin call is refused. Forgotten after 15 quiet minutes.
/// Same 4096-key cap as `FailLimiter`.
pub struct Backoff {
    hits: HashMap<String, (u32, f64, f64)>,
}

pub const BACKOFF_FREE_LOCAL: u32 = 30;
pub const BACKOFF_FREE_REMOTE: u32 = 5;
const BACKOFF_FORGET_MS: f64 = 15.0 * 60000.0;

impl Backoff {
    pub fn new() -> Backoff {
        Backoff { hits: HashMap::new() }
    }
    /// Milliseconds the caller still has to wait, 0 when it may try.
    pub fn wait_at(&mut self, key: &str, now: f64) -> f64 {
        match self.hits.get(key) {
            Some(&(_, last, until)) if now - last < BACKOFF_FORGET_MS => (until - now).max(0.0),
            Some(_) => {
                self.hits.remove(key);
                0.0
            }
            None => 0.0,
        }
    }
    pub fn fail_at(&mut self, key: &str, free: u32, now: f64) {
        let e = self.hits.entry(key.to_string()).or_insert((0, now, 0.0));
        if now - e.1 >= BACKOFF_FORGET_MS {
            *e = (0, now, 0.0);
        }
        e.0 += 1;
        e.1 = now;
        if e.0 > free {
            let step = (e.0 - free - 1).min(6);
            e.2 = now + (1000.0 * f64::from(1u32 << step)).min(60000.0);
        }
        if self.hits.len() > 4096 {
            self.hits.retain(|_, v| now - v.1 < BACKOFF_FORGET_MS);
            if self.hits.len() > 4096 {
                self.hits.clear();
            }
        }
    }
    pub fn clear(&mut self, key: &str) {
        self.hits.remove(key);
    }
}

pub struct TokenBucket {
    pub per_sec: f64,
    pub burst: f64,
    tokens: f64,
    last: f64,
}

impl TokenBucket {
    pub fn new(per_sec: f64, burst: f64) -> TokenBucket {
        TokenBucket { per_sec, burst, tokens: burst, last: now_ms() }
    }
    pub fn take(&mut self) -> bool {
        self.take_at(now_ms())
    }
    /// Takes `n` tokens at once (a byte budget); a message larger than the burst passes only on
    /// a full bucket, so it is never refused for good.
    pub fn take_n(&mut self, n: f64) -> bool {
        let now = now_ms();
        let dt = (now - self.last).max(0.0) / 1000.0;
        self.last = now;
        self.tokens = self.burst.min(self.tokens + dt * self.per_sec);
        if self.tokens < n.min(self.burst) {
            return false;
        }
        self.tokens -= n;
        true
    }
    pub fn take_at(&mut self, now: f64) -> bool {
        let dt = (now - self.last).max(0.0) / 1000.0;
        self.last = now;
        self.tokens = self.burst.min(self.tokens + dt * self.per_sec);
        if self.tokens < 1.0 {
            return false;
        }
        self.tokens -= 1.0;
        true
    }
}

/// Any of these on a request means something stood between the caller and this machine, so the
/// caller is not this machine whatever the socket says. Generous on purpose: a header a proxy adds
/// that is missing here lets a stranger through a tunnel pass for the server's owner.
const PROXY_HEADERS: [&str; 22] = [
    "cf-connecting-ip", "cf-ray", "cf-visitor", "cf-ipcountry", "cf-worker", "cdn-loop", "x-forwarded-for", "x-forwarded-host",
    "x-forwarded-proto", "x-forwarded-port", "x-forwarded-server", "forwarded", "x-real-ip", "true-client-ip", "via", "x-client-ip",
    "x-original-forwarded-for", "x-cluster-client-ip", "fly-client-ip", "x-azure-clientip", "x-envoy-external-address", "fastly-client-ip",
];

fn ipv4_127(s: &str) -> bool {
    let parts: Vec<&str> = s.split('.').collect();
    parts.len() == 4
        && parts[0] == "127"
        && parts.iter().all(|p| !p.is_empty() && p.len() <= 3 && p.bytes().all(|b| b.is_ascii_digit()))
}

pub fn is_loopback_addr(a: &str) -> bool {
    let x = a.to_ascii_lowercase();
    x == "::1" || x == "127.0.0.1" || ipv4_127(&x) || x.strip_prefix("::ffff:").map(ipv4_127).unwrap_or(false)
}

/// Node-style remote address text: IPv4 dotted, IPv6 compressed, IPv4-mapped kept as ::ffff:a.b.c.d.
pub fn addr_text(ip: &IpAddr) -> String {
    match ip {
        IpAddr::V4(v) => v.to_string(),
        IpAddr::V6(v) => {
            if let Some(m) = v.to_ipv4_mapped() {
                format!("::ffff:{}", m)
            } else {
                v.to_string()
            }
        }
    }
}

/// The bucket a connection cap counts an address in. An IPv6 host is given a whole /64 (one
/// customer line), so it cannot dodge a per-address cap by walking its own 2^64 addresses; IPv4,
/// IPv4-mapped and the loopback are their own address. A `tun:` key is bucketed the same way.
pub fn addr_bucket(a: &str) -> String {
    let (pre, ip) = match a.strip_prefix("tun:") {
        Some(r) => ("tun:", r),
        None => ("", a),
    };
    match ip.parse::<IpAddr>() {
        Ok(IpAddr::V6(v)) if v.to_ipv4_mapped().is_none() && !v.is_loopback() => {
            let s = v.segments();
            format!("{pre}{:x}:{:x}:{:x}:{:x}::/64", s[0], s[1], s[2], s[3])
        }
        _ => a.to_string(),
    }
}

pub fn hostname_of(h: Option<&str>) -> String {
    let s = match h {
        Some(v) => v.trim().to_ascii_lowercase(),
        None => return String::new(),
    };
    if let Some(rest) = s.strip_prefix('[') {
        return match rest.find(']') {
            Some(e) if e > 0 => rest[..e].to_string(),
            _ => String::new(),
        };
    }
    if let Some(i) = s.rfind(':') {
        let tail = &s[i + 1..];
        if !tail.is_empty() && tail.bytes().all(|b| b.is_ascii_digit()) {
            return s[..i].to_string();
        }
    }
    s
}

pub trait Headers {
    fn header(&self, name: &str) -> Option<&str>;
}

pub fn has_proxy_header(h: &dyn Headers) -> bool {
    PROXY_HEADERS.iter().any(|n| h.header(n).is_some())
}

/// A loopback socket is not enough. A tunnel (cloudflared) or a reverse proxy on this machine also
/// connects from loopback, which is why any proxy header disqualifies. And a foreign page that
/// rebinds its DNS name to 127.0.0.1 still sends its own name as Host, which is why Host must be a
/// loopback name too.
pub fn really_local(remote: &str, h: &dyn Headers) -> bool {
    if !is_loopback_addr(remote) {
        return false;
    }
    let hn = hostname_of(h.header("host"));
    if hn != "localhost" && hn != "127.0.0.1" && hn != "::1" {
        return false;
    }
    !has_proxy_header(h)
}

/// Whoever started this server also runs a cloudflared tunnel to it (EEM_TUNNEL=cloudflared, set
/// by the app or the game's extension when they start one): only then are cloudflared's cf-*
/// headers believed. Caddy, nginx and most proxies pass a client's own cf-ray and
/// cf-connecting-ip through, so without the declaration a client picked its own limiter key and
/// walked around address bans. Read once at start (main.rs).
pub static TUNNEL: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

pub fn tunnel_declared() -> bool {
    TUNNEL.load(std::sync::atomic::Ordering::Relaxed)
}

/// Key for the per-client limiters. Normally the socket address. Headers are believed only behind
/// a tunnel on this machine (loopback socket plus proxy headers: `cf-connecting-ip`, and only with
/// the `cf-ray` cloudflared adds) or when
/// the operator set `EEM_TRUST_PROXY=1` (only their proxy can reach the port). A value that is not
/// an IP literal lands in the one shared `tun:unknown` bucket.
pub fn client_key(remote: &str, h: &dyn Headers) -> String {
    let ra = if remote.is_empty() { "?" } else { remote };
    let trusted = std::env::var("EEM_TRUST_PROXY").ok().as_deref() == Some("1") && has_proxy_header(h);
    if !trusted && (!is_loopback_addr(ra) || !has_proxy_header(h)) {
        return addr_bucket(ra);
    }
    let first = |n: &str| h.header(n).map(|v| v.trim().to_string()).unwrap_or_default();
    let c = if trusted {
        // Only the ONE header the operator's proxy sets: a proxy passes any other header through
        // as the client wrote it, so reading several would let a client pick its own limiter key
        // (EEM-S17). In X-Forwarded-For the LAST entry is the one the proxy appended.
        let named = std::env::var("EEM_PROXY_HEADER").unwrap_or_default().trim().to_ascii_lowercase();
        let named = if named.is_empty() { "x-forwarded-for".to_string() } else { named };
        let raw = first(&named);
        let v: Vec<&str> = raw.split(',').collect();
        let pick = if named == "x-forwarded-for" { v[v.len() - 1] } else { v[0] };
        pick.trim().to_string()
    } else if h.header("cf-ray").is_some() && tunnel_declared() {
        // cloudflared always sends cf-ray beside cf-connecting-ip, but Caddy and nginx pass a
        // client's own cf-* headers through untouched: believed only when whoever started us said
        // a cloudflared tunnel is what sits in front (EEM_TUNNEL=cloudflared).
        first("cf-connecting-ip").split(',').next().unwrap_or("").trim().to_string()
    } else {
        String::new()
    };
    if !c.is_empty() && c.len() <= 45 && c.parse::<IpAddr>().is_ok() {
        // Every limiter keys on this: an IPv6 caller is its /64, or 60 addresses of one line
        // met no brake (join codes guessed without limit).
        return addr_bucket(&format!("tun:{}", c.to_ascii_lowercase()));
    }
    "tun:unknown".to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_codes_tokens_and_hex_like_the_console() {
        assert_eq!(mask_secrets("code K7Q2MX via HTTP", None), "code ****** via HTTP");
        assert_eq!(mask_secrets("joined with K7Q2MX", Some("k7q2mx")), "joined with ******");
        assert_eq!(mask_secrets("bad token from 10.0.0.9 token=abcdef0123456789abcdef", None), "bad token from 10.0.0.9 token=******");
        assert_eq!(mask_secrets("{\"password\": \"hunter2\", x}", None), "{\"password\": \"******\", x}");
        assert_eq!(mask_secrets("id 0123456789abcdef0123456789abcdef end", None), "id ****** end");
        assert_eq!(mask_secrets("Alpha as editor, codes: none", None), "Alpha as editor, codes: none");
        assert_eq!(mask_secrets("décodé token", None), "décodé token");
        // The prefixed secrets, which the hex rule missed for their underscore.
        for t in ["eemid_0123456789abcdef0123456789abcdef", "eemp_0123456789abcdef0123", "eema_aaaaaaaabbbbbbbb", "eemi_ABCDEFGH1234", "tkt_0123456789abcdef01234567"] {
            assert_eq!(mask_secrets(&format!("joined with {t}, ok"), None), "joined with ******, ok", "{t}");
        }
        assert_eq!(mask_secrets("eemp_ short", None), "eemp_ short");
    }

    #[test]
    fn backoff_doubles_after_the_free_misses_and_forgets() {
        let mut b = Backoff::new();
        for _ in 0..3 {
            b.fail_at("ip", 3, 0.0);
        }
        assert_eq!(b.wait_at("ip", 0.0), 0.0);
        b.fail_at("ip", 3, 0.0);
        assert_eq!(b.wait_at("ip", 0.0), 1000.0);
        b.fail_at("ip", 3, 0.0);
        assert_eq!(b.wait_at("ip", 0.0), 2000.0);
        for _ in 0..20 {
            b.fail_at("ip", 3, 0.0);
        }
        assert_eq!(b.wait_at("ip", 0.0), 60000.0);
        assert_eq!(b.wait_at("other", 0.0), 0.0);
        assert_eq!(b.wait_at("ip", BACKOFF_FORGET_MS + 1.0), 0.0);
        b.fail_at("ip", 3, BACKOFF_FORGET_MS + 2.0);
        assert_eq!(b.wait_at("ip", BACKOFF_FORGET_MS + 2.0), 0.0, "a fresh count after the quiet period");
    }

    struct H(Vec<(&'static str, &'static str)>);
    impl Headers for H {
        fn header(&self, n: &str) -> Option<&str> {
            self.0.iter().find(|(k, _)| *k == n).map(|(_, v)| *v)
        }
    }

    #[test]
    fn limiter_locks_and_rolls_over() {
        let mut l = FailLimiter::new(2, 1000.0);
        assert!(l.allowed_at("a", 0.0));
        l.fail_at("a", 0.0);
        l.fail_at("a", 1.0);
        assert!(!l.allowed_at("a", 2.0));
        assert!(l.allowed_at("a", 1001.0));
        let mut b = TokenBucket::new(1.0, 2.0);
        assert!(b.take_at(b.last));
        let t = b.last;
        assert!(b.take_at(t));
        assert!(!b.take_at(t));
        assert!(b.take_at(t + 1000.0));
    }

    #[test]
    fn locality_needs_loopback_host_and_no_proxy() {
        assert!(really_local("127.0.0.1", &H(vec![("host", "localhost:8090")])));
        assert!(really_local("::1", &H(vec![("host", "[::1]:8090")])));
        assert!(really_local("::ffff:127.0.0.1", &H(vec![("host", "127.0.0.1")])));
        assert!(!really_local("127.0.0.1", &H(vec![("host", "evil.example")])));
        assert!(!really_local("127.0.0.1", &H(vec![("host", "localhost"), ("x-forwarded-for", "1.2.3.4")])));
        assert!(!really_local("10.0.0.2", &H(vec![("host", "localhost")])));
        fn cf(ip: &'static str) -> H {
            H(vec![("cf-connecting-ip", ip), ("cf-ray", "8a1b2c3d4e5f-AMS")])
        }
        // No tunnel declared: Caddy or nginx pass a client's own cf-* through, so they name nobody.
        TUNNEL.store(false, std::sync::atomic::Ordering::Relaxed);
        assert_eq!(client_key("127.0.0.1", &cf("1.2.3.4")), "tun:unknown");
        TUNNEL.store(true, std::sync::atomic::Ordering::Relaxed);
        assert_eq!(client_key("127.0.0.1", &cf("1.2.3.4")), "tun:1.2.3.4");
        assert_eq!(client_key("10.0.0.2", &cf("1.2.3.4")), "10.0.0.2");
        assert_eq!(client_key("127.0.0.1", &cf("nope")), "tun:unknown");
        // IPv6: the /64, from the socket and from a header alike.
        assert_eq!(client_key("2001:db8:1:2::77", &H(vec![])), "2001:db8:1:2::/64");
        assert_eq!(client_key("2001:db8:1:2:aaaa::1", &H(vec![])), "2001:db8:1:2::/64");
        assert_eq!(client_key("127.0.0.1", &cf("2001:db8:5:6:7:8:9:a")), "tun:2001:db8:5:6::/64");
        assert_eq!(client_key("::1", &H(vec![])), "::1");
        assert_eq!(client_key("::ffff:10.1.2.3", &H(vec![])), "::ffff:10.1.2.3");
    }

    #[test]
    fn cf_connecting_ip_is_believed_only_beside_cf_ray() {
        // Any local proxy passes a client's own cf-connecting-ip through; cloudflared always adds
        // cf-ray. Without it, one shared bucket, never a key the caller picked.
        assert_eq!(client_key("127.0.0.1", &H(vec![("cf-connecting-ip", "1.2.3.4")])), "tun:unknown");
        assert_eq!(client_key("127.0.0.1", &H(vec![("cf-connecting-ip", "1.2.3.4"), ("x-forwarded-for", "5.6.7.8")])), "tun:unknown");
    }

    #[test]
    fn tokens() {
        let t = new_token();
        assert_eq!(t.len(), 64);
        assert!(token_matches(Some(&t), Some(&hash_token(&t))));
        assert!(!token_matches(Some(""), Some(&hash_token(""))));
        assert!(safe_equal("abc", "abc") && !safe_equal("abc", "abd"));
    }
}
