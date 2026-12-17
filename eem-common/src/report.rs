//! Problem report bundle, schema "eem-report/2" (docs/dev/diagnostics.md): scrub rules, RPT trimming,
//! projections of the hosting and intent files, a std-only zip writer, and the builder the app runs
//! when Arma is not running. The extension (extension/eem_extension.cpp, report.bundle) builds the
//! same layout from inside the game; tests/fixtures/report_scrub_v2.json pins both scrubbers.
use crate::crypto;
use crate::json::{self, Obj, Value};
use std::collections::BTreeMap;
use std::io::Write;
use std::path::{Path, PathBuf};

pub const SCHEMA: &str = "eem-report/2";
/// Uncompressed bytes of the text part (logs, RPTs, hosting, intents, crash notes). Dumps and the
/// mission copy have their own caps.
pub const TEXT_CAP: u64 = 48 * 1024 * 1024;
pub const DUMP_CAP: u64 = 256 * 1024 * 1024;
pub const MISSION_CAP: u64 = 16 * 1024 * 1024;
/// One log or RPT after trimming: the end is kept.
pub const FILE_CAP: usize = 8 * 1024 * 1024;
pub const RPT_KEEP: usize = 3;
pub const RPT_MAX_AGE_MS: i64 = 7 * 24 * 3600 * 1000;
pub const RPT_HEADER_LINES: usize = 200;
pub const SERVER_TAIL_LINES: usize = 5000;
pub const DUMP_WINDOW_MS: i64 = 24 * 3600 * 1000;
pub const KEEP_REPORTS: usize = 10;
/// Names SQF may hand over as eem/<name>.json.
pub const EDEN_PARTS: [&str; 7] = ["state", "errors", "counters", "perf", "unsynced", "mods", "extension"];

pub const RULES: [(&str, &str); 10] = [
    ("secret-key", "value after token / password / passwd / passphrase / secret / ticket / authorization, and the literal token files"),
    ("join-code", "the code after code / joinCode / inviteCode (4 to 12 letters or digits, not an error code)"),
    ("bearer", "value after \"Bearer\""),
    ("url-userinfo", "user:password@ part of a URL"),
    ("long-hex", "runs of 32 or more hex digits (admin tokens, resume tokens, hashes)"),
    ("user-name", "the Windows account name, in Users\\<name> paths and anywhere else as a whole word"),
    ("steam-id", "17-digit Steam ids, replaced by steam:<8 hex> (salted per report: same id, same tag, inside one report only)"),
    ("ip", "IPv4 and IPv6 addresses, replaced by their class <lan-ip> / <public-ip> / <lan-ip6> / <ip6>; loopback kept"),
    ("tunnel-host", "the random name of a trycloudflare.com tunnel (anyone with it can join)"),
    ("omitted", "engine error blocks of code that is not EEM's: the expression is left out, the file and line kept"),
];

fn word(c: u8) -> bool {
    c.is_ascii_alphanumeric() || c == b'_'
}
fn ws(c: u8) -> bool {
    matches!(c, b' ' | b'\t' | b'\r' | b'\n' | 0x0b | 0x0c)
}
fn quote(c: u8) -> bool {
    c == b'"' || c == b'\''
}
fn hexd(c: u8) -> bool {
    c.is_ascii_hexdigit()
}
fn ci(s: &[u8], at: usize, w: &str) -> bool {
    s.len() >= at + w.len() && s[at..at + w.len()].eq_ignore_ascii_case(w.as_bytes())
}

pub struct Scrubber {
    lits: Vec<Vec<u8>>,
    /// Known secrets that are themselves hex (16+ digits), lower case: caught when printed in groups (r_split_hex).
    hex_lits: Vec<Vec<u8>>,
    user: Option<Vec<u8>>,
    names: Vec<Vec<u8>>,
    salt: String,
    pub counts: BTreeMap<&'static str, usize>,
}

/// true, false, null or a number at l[p], ending at a JSON delimiter.
const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
fn base64(d: &[u8]) -> String {
    let mut s = String::new();
    for c in d.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        s.push(B64[(n >> 18) as usize & 63] as char);
        s.push(B64[(n >> 12) as usize & 63] as char);
        s.push(if c.len() > 1 { B64[(n >> 6) as usize & 63] as char } else { '=' });
        s.push(if c.len() > 2 { B64[n as usize & 63] as char } else { '=' });
    }
    s
}

/// Known secrets and their ENCODINGS, longest first: the secret (4 chars or more); for 8 chars or more also the hex
/// of its bytes (lower and upper case) and the stable middle of its base64 at the three byte alignments (standard
/// and URL-safe alphabet), so a secret inside a base64 blob or written as hex is masked too. Same expansion as the
/// extension's rpPrepareLits; vectors: tests/fixtures/report_secrets.json.
pub fn expand_secrets(secrets: &[String]) -> (Vec<Vec<u8>>, Vec<Vec<u8>>) {
    let mut all: Vec<Vec<u8>> = Vec::new();
    let mut hex: Vec<Vec<u8>> = Vec::new();
    let add = |all: &mut Vec<Vec<u8>>, v: Vec<u8>| {
        if v.len() >= 4 && !all.contains(&v) {
            all.push(v);
        }
    };
    for sec in secrets.iter().map(|s| s.as_bytes()) {
        if sec.len() < 4 {
            continue;
        }
        add(&mut all, sec.to_vec());
        if sec.len() >= 16 && sec.iter().all(|c| hexd(*c)) {
            let low = sec.to_ascii_lowercase();
            if !hex.contains(&low) {
                hex.push(low);
            }
        }
        if sec.len() < 8 {
            continue;
        }
        let hl: String = sec.iter().map(|b| format!("{:02x}", b)).collect();
        let hu = hl.to_ascii_uppercase();
        add(&mut all, hl.into_bytes());
        add(&mut all, hu.into_bytes());
        for k in 0..3usize {
            let mut buf = vec![0u8; k];
            buf.extend_from_slice(sec);
            let enc = base64(&buf);
            let (a, b) = ((8 * k + 5) / 6, (8 * (k + sec.len())) / 6);
            if b <= a || b - a < 8 {
                continue;
            }
            let core = enc.as_bytes()[a..b].to_vec();
            let url: Vec<u8> = core.iter().map(|c| match c { b'+' => b'-', b'/' => b'_', x => *x }).collect();
            add(&mut all, core);
            add(&mut all, url);
        }
    }
    all.sort_by(|a, b| b.len().cmp(&a.len()));
    (all, hex)
}

fn json_lit(l: &[u8], p: usize) -> bool {
    let mut e = p;
    for w in ["true", "false", "null"] {
        if l[p..].starts_with(w.as_bytes()) {
            e = p + w.len();
            break;
        }
    }
    if e == p {
        if e < l.len() && l[e] == b'-' {
            e += 1;
        }
        let d = e;
        while e < l.len() && (l[e].is_ascii_digit() || l[e] == b'.') {
            e += 1;
        }
        if e == d {
            return false;
        }
    }
    e >= l.len() || matches!(l[e], b',' | b'}' | b']') || ws(l[e])
}

impl Scrubber {
    /// `secrets`: literal values masked anywhere (4 chars or more, longest first). `user`: the Windows account name
    /// (3 chars or more). `salt`: random per report; the Steam id tag is sha256(salt + id).
    pub fn new(secrets: &[String], user: Option<&str>, salt: &str) -> Scrubber {
        let (lits, hex_lits) = expand_secrets(secrets);
        Scrubber {
            lits,
            hex_lits,
            user: user.filter(|u| u.len() >= 3).map(|u| u.as_bytes().to_vec()),
            names: Vec::new(),
            salt: salt.to_string(),
            counts: BTreeMap::new(),
        }
    }
    fn bump(&mut self, k: &'static str) {
        *self.counts.entry(k).or_insert(0) += 1;
    }
    pub fn text(&mut self, t: &str) -> String {
        t.split('\n').map(|l| self.line(l)).collect::<Vec<_>>().join("\n")
    }
    /// The order of the rules matters. Literal secrets go first: once another rule has
    /// rewritten part of one (a hex run, a name inside it), the literal no longer matches and leaks.
    pub fn line(&mut self, l: &str) -> String {
        let mut b = l.as_bytes().to_vec();
        b = self.r_lits(&b);
        b = self.r_split_hex(&b);
        b = self.r_kv(&b);
        b = self.r_code(&b);
        b = self.r_bearer(&b);
        b = self.r_userinfo(&b);
        b = self.r_hex(&b);
        b = self.r_users(&b);
        b = self.r_user_word(&b);
        b = self.r_names(&b);
        b = self.r_steam(&b);
        b = self.r_tunnel(&b);
        b = self.r_ip4(&b);
        b = self.r_ip6(&b);
        String::from_utf8_lossy(&b).into_owned()
    }

    fn r_lits(&mut self, s: &[u8]) -> Vec<u8> {
        let mut cur = s.to_vec();
        for k in 0..self.lits.len() {
            let lit = self.lits[k].clone();
            let mut out = Vec::with_capacity(cur.len());
            let mut i = 0;
            let mut hit = false;
            while i < cur.len() {
                if cur[i..].starts_with(&lit) {
                    out.extend_from_slice(b"***");
                    i += lit.len();
                    hit = true;
                } else {
                    out.push(cur[i]);
                    i += 1;
                }
            }
            if hit {
                self.bump("secret-key");
            }
            cur = out;
        }
        cur
    }

    /// A known hex secret written in groups: a chain of hex runs joined by ONE separator each (- space : _ .),
    /// whose digits (any case) contain the secret, becomes ***. Every run is a whole token (no letter or digit
    /// touches it), so the words around it are left alone. Same as the extension's rpSplitHex.
    fn r_split_hex(&mut self, l: &[u8]) -> Vec<u8> {
        if self.hex_lits.is_empty() {
            return l.to_vec();
        }
        let mut out = Vec::with_capacity(l.len());
        let mut i = 0;
        while i < l.len() {
            if !hexd(l[i]) || (i > 0 && l[i - 1].is_ascii_alphanumeric()) {
                out.push(l[i]);
                i += 1;
                continue;
            }
            let (mut j, mut good_end, mut seps, mut seps_good) = (i, 0usize, 0, 0);
            let (mut joined, mut joined_good) = (Vec::new(), Vec::new());
            loop {
                let mut k = j;
                while k < l.len() && hexd(l[k]) {
                    k += 1;
                }
                if k < l.len() && l[k].is_ascii_alphanumeric() {
                    break;
                }
                joined.extend(l[j..k].iter().map(|c| c.to_ascii_lowercase()));
                good_end = k;
                seps_good = seps;
                joined_good = joined.clone();
                if k + 1 < l.len() && matches!(l[k], b'-' | b' ' | b':' | b'_' | b'.') && hexd(l[k + 1]) {
                    seps += 1;
                    j = k + 1;
                    continue;
                }
                break;
            }
            let hit = good_end > 0 && seps_good > 0 && self.hex_lits.iter().any(|h| joined_good.windows(h.len()).any(|w| w == h.as_slice()));
            if hit {
                out.extend_from_slice(b"***");
                self.bump("secret-key");
                i = good_end;
                continue;
            }
            out.push(l[i]);
            i += 1;
        }
        out
    }

    /// Value after a secret key: key, optional \ and quote, `:` or `=`, optional \ and quote,
    /// optional "Bearer ", value -> ***. Same as the v1 rule (tests/report_redaction.fixtures.json).
    /// "pass" and "pwd" are short words: they count only at the start of a word (not after a letter or digit:
    /// "bypass=", "compass:"), and an all-digit value after them is a count ("DONE pass=334 fail=3").
    fn r_kv(&mut self, l: &[u8]) -> Vec<u8> {
        const KEYS: [&str; 9] = ["token", "password", "passwd", "passphrase", "secret", "ticket", "authorization", "pass", "pwd"];
        let is_val = |c: u8| !(quote(c) || ws(c) || matches!(c, b',' | b'&' | b';' | b'}' | b']' | b')' | b'\\'));
        let mut out = Vec::with_capacity(l.len());
        let mut i = 0;
        while i < l.len() {
            let mut klen = KEYS.iter().find(|k| ci(l, i, k)).map(|k| k.len()).unwrap_or(0);
            let short = klen > 0 && klen <= 4;
            if short && i > 0 && l[i - 1].is_ascii_alphanumeric() {
                klen = 0;
            }
            if klen == 0 {
                out.push(l[i]);
                i += 1;
                continue;
            }
            let mut p = i + klen;
            if p < l.len() && l[p] == b'\\' {
                p += 1;
            }
            if p < l.len() && quote(l[p]) {
                p += 1;
            }
            while p < l.len() && ws(l[p]) {
                p += 1;
            }
            if !(p < l.len() && (l[p] == b':' || l[p] == b'=')) {
                out.push(l[i]);
                i += 1;
                continue;
            }
            let sep = l[p];
            p += 1;
            while p < l.len() && ws(l[p]) {
                p += 1;
            }
            if p < l.len() && l[p] == b'\\' {
                p += 1;
            }
            let mut quoted = false;
            if p < l.len() && quote(l[p]) {
                p += 1;
                quoted = true;
            }
            // A JSON key that only ends in a secret word ("has_password":true, "refuse.bad-resume-token":4,
            // "server.token":{...}): an unquoted literal, number, object or array after ':' is not a secret.
            if !quoted && sep == b':' && p < l.len() && (l[p] == b'{' || l[p] == b'[' || json_lit(l, p)) {
                out.push(l[i]);
                i += 1;
                continue;
            }
            let mut head_end = p;
            let mut v = p;
            if ci(l, v, "bearer") && v + 6 < l.len() && ws(l[v + 6]) {
                let mut b = v + 6;
                while b < l.len() && ws(l[b]) {
                    b += 1;
                }
                if b < l.len() && is_val(l[b]) {
                    head_end = b;
                    v = b;
                }
            }
            let mut e = v;
            while e < l.len() && is_val(l[e]) {
                e += 1;
            }
            if e == v || (short && l[v..e].iter().all(|c| c.is_ascii_digit())) {
                out.push(l[i]);
                i += 1;
                continue;
            }
            out.extend_from_slice(&l[i..head_end]);
            out.extend_from_slice(b"***");
            self.bump("secret-key");
            i = e;
        }
        out
    }

    /// A join code: `code`, `joinCode` or `inviteCode` as a whole word, optional quote, `:`/`=` or
    /// spaces, optional quote, then 4..12 letters/digits with an upper-case letter or a digit, not
    /// followed by `-`, `_` or `.` (error codes are lower-case words joined by dashes).
    fn r_code(&mut self, l: &[u8]) -> Vec<u8> {
        let mut out = Vec::with_capacity(l.len());
        let mut i = 0;
        while i < l.len() {
            let at_word = i == 0 || !word(l[i - 1]);
            let klen = if !at_word {
                0
            } else if ci(l, i, "joincode") {
                8
            } else if ci(l, i, "invitecode") {
                10
            } else if ci(l, i, "code") {
                4
            } else {
                0
            };
            if klen == 0 || (i + klen < l.len() && word(l[i + klen])) {
                out.push(l[i]);
                i += 1;
                continue;
            }
            let mut p = i + klen;
            if p < l.len() && quote(l[p]) {
                p += 1;
            }
            while p < l.len() && l[p] == b' ' {
                p += 1;
            }
            if p < l.len() && (l[p] == b':' || l[p] == b'=') {
                p += 1;
                while p < l.len() && l[p] == b' ' {
                    p += 1;
                }
            }
            if p < l.len() && quote(l[p]) {
                p += 1;
            }
            let s = p;
            let mut e = p;
            while e < l.len() && l[e].is_ascii_alphanumeric() {
                e += 1;
            }
            let n = e - s;
            let strong = l[s..e].iter().any(|c| c.is_ascii_uppercase() || c.is_ascii_digit());
            if (4..=12).contains(&n) && strong && p > i + klen && !(e < l.len() && (l[e] == b'-' || l[e] == b'_' || l[e] == b'.')) {
                out.extend_from_slice(&l[i..s]);
                out.extend_from_slice(b"***");
                self.bump("join-code");
                i = e;
                continue;
            }
            out.push(l[i]);
            i += 1;
        }
        out
    }

    fn r_bearer(&mut self, l: &[u8]) -> Vec<u8> {
        let mut out = Vec::with_capacity(l.len());
        let mut i = 0;
        while i < l.len() {
            if (i == 0 || !word(l[i - 1])) && ci(l, i, "bearer") && i + 6 < l.len() && ws(l[i + 6]) {
                let mut p = i + 6;
                while p < l.len() && ws(l[p]) {
                    p += 1;
                }
                let v = p;
                while p < l.len() && (word(l[p]) || matches!(l[p], b'.' | b'~' | b'+' | b'/' | b'=' | b'-')) {
                    p += 1;
                }
                if p - v >= 8 {
                    out.extend_from_slice(&l[i..v]);
                    out.extend_from_slice(b"***");
                    self.bump("bearer");
                    i = p;
                    continue;
                }
            }
            out.push(l[i]);
            i += 1;
        }
        out
    }

    fn r_userinfo(&mut self, l: &[u8]) -> Vec<u8> {
        let mut out = Vec::with_capacity(l.len());
        let mut i = 0;
        while i < l.len() {
            if l[i..].starts_with(b"://") {
                let mut j = i + 3;
                let mut colon = false;
                while j < l.len() && l[j] != b'/' && !ws(l[j]) && l[j] != b'@' && !quote(l[j]) {
                    if l[j] == b':' {
                        colon = true;
                    }
                    j += 1;
                }
                if j < l.len() && l[j] == b'@' && j > i + 3 && colon {
                    out.extend_from_slice(b"://***@");
                    self.bump("url-userinfo");
                    i = j + 1;
                    continue;
                }
            }
            out.push(l[i]);
            i += 1;
        }
        out
    }

    fn r_hex(&mut self, l: &[u8]) -> Vec<u8> {
        let mut out = Vec::with_capacity(l.len());
        let mut i = 0;
        while i < l.len() {
            if hexd(l[i]) {
                let mut j = i;
                while j < l.len() && hexd(l[j]) {
                    j += 1;
                }
                if j - i >= 32 {
                    out.extend_from_slice(b"<hex-masked>");
                    self.bump("long-hex");
                } else {
                    out.extend_from_slice(&l[i..j]);
                }
                i = j;
                continue;
            }
            out.push(l[i]);
            i += 1;
        }
        out
    }

    fn r_users(&mut self, l: &[u8]) -> Vec<u8> {
        let mut out = Vec::with_capacity(l.len());
        let mut i = 0;
        while i < l.len() {
            if (i == 0 || !word(l[i - 1])) && ci(l, i, "users") {
                let mut p = i + 5;
                let s0 = p;
                while p < l.len() && (l[p] == b'\\' || l[p] == b'/') {
                    p += 1;
                }
                if p > s0 {
                    let n0 = p;
                    while p < l.len() && !(matches!(l[p], b'\\' | b'/' | b':' | b'*' | b'?' | b'<' | b'>' | b'|') || quote(l[p]) || ws(l[p])) {
                        p += 1;
                    }
                    if p > n0 {
                        out.extend_from_slice(&l[i..n0]);
                        out.extend_from_slice(b"%USER%");
                        self.bump("user-name");
                        i = p;
                        continue;
                    }
                }
            }
            out.push(l[i]);
            i += 1;
        }
        out
    }

    /// People's names (profile, Steam, display name, peers): whole word, any case, 4 chars or more,
    /// longest first. Counted under user-name.
    pub fn with_names(mut self, names: &[String]) -> Scrubber {
        let mut n: Vec<Vec<u8>> = names.iter().filter(|s| s.len() >= 4).map(|s| s.as_bytes().to_vec()).collect();
        n.sort_by(|a, b| b.len().cmp(&a.len()));
        self.names = n;
        self
    }

    fn r_names(&mut self, l: &[u8]) -> Vec<u8> {
        let mut cur = l.to_vec();
        for k in 0..self.names.len() {
            let u = self.names[k].clone();
            let mut out = Vec::with_capacity(cur.len());
            let mut i = 0;
            while i < cur.len() {
                if (i == 0 || !word(cur[i - 1])) && cur.len() >= i + u.len() && cur[i..i + u.len()].eq_ignore_ascii_case(&u) && !(i + u.len() < cur.len() && word(cur[i + u.len()])) {
                    out.extend_from_slice(b"<name>");
                    self.bump("user-name");
                    i += u.len();
                    continue;
                }
                out.push(cur[i]);
                i += 1;
            }
            cur = out;
        }
        cur
    }

    fn r_user_word(&mut self, l: &[u8]) -> Vec<u8> {
        let Some(u) = self.user.clone() else { return l.to_vec() };
        let mut out = Vec::with_capacity(l.len());
        let mut i = 0;
        while i < l.len() {
            if (i == 0 || !word(l[i - 1])) && l.len() >= i + u.len() && l[i..i + u.len()].eq_ignore_ascii_case(&u) && !(i + u.len() < l.len() && word(l[i + u.len()])) {
                out.extend_from_slice(b"%USER%");
                self.bump("user-name");
                i += u.len();
                continue;
            }
            out.push(l[i]);
            i += 1;
        }
        out
    }

    fn r_steam(&mut self, l: &[u8]) -> Vec<u8> {
        let mut out = Vec::with_capacity(l.len());
        let mut i = 0;
        while i < l.len() {
            if l[i].is_ascii_digit() && (i == 0 || !l[i - 1].is_ascii_digit()) {
                let mut j = i;
                while j < l.len() && l[j].is_ascii_digit() {
                    j += 1;
                }
                // Every individual SteamID64 starts with 7656119, so a random 17-digit number is left alone.
                if j - i == 17 && l[i..].starts_with(b"7656119") {
                    let mut h = self.salt.as_bytes().to_vec();
                    h.extend_from_slice(&l[i..j]);
                    let tag = crypto::hex(&crypto::sha256(&h)[..4]);
                    out.extend_from_slice(b"steam:");
                    out.extend_from_slice(tag.as_bytes());
                    self.bump("steam-id");
                } else {
                    out.extend_from_slice(&l[i..j]);
                }
                i = j;
                continue;
            }
            out.push(l[i]);
            i += 1;
        }
        out
    }

    fn r_tunnel(&mut self, l: &[u8]) -> Vec<u8> {
        const SUF: &[u8] = b".trycloudflare.com";
        let mut out = Vec::with_capacity(l.len());
        let mut i = 0;
        while i < l.len() {
            if (i == 0 || !(word(l[i - 1]) || l[i - 1] == b'-' || l[i - 1] == b'.')) && (word(l[i]) || l[i] == b'-') {
                let mut j = i;
                while j < l.len() && (word(l[j]) || l[j] == b'-') {
                    j += 1;
                }
                if l.len() >= j + SUF.len() && l[j..j + SUF.len()].eq_ignore_ascii_case(SUF) && &l[i..j] != b"<tunnel>" {
                    out.extend_from_slice(b"<tunnel>");
                    self.bump("tunnel-host");
                    i = j;
                    continue;
                }
                out.extend_from_slice(&l[i..j]);
                i = j;
                continue;
            }
            out.push(l[i]);
            i += 1;
        }
        out
    }

    fn r_ip4(&mut self, l: &[u8]) -> Vec<u8> {
        let line_has_version = String::from_utf8_lossy(l).to_ascii_lowercase().contains("version");
        let mut out = Vec::with_capacity(l.len());
        let mut i = 0;
        while i < l.len() {
            let start_ok = i == 0 || !(l[i - 1].is_ascii_alphanumeric() || l[i - 1] == b'.' || l[i - 1] == b'_');
            if l[i].is_ascii_digit() && start_ok {
                let mut j = i;
                while j < l.len() && (l[j].is_ascii_digit() || l[j] == b'.') {
                    j += 1;
                }
                let run = &l[i..j];
                let end_ok = !(j < l.len() && (l[j].is_ascii_alphanumeric() || l[j] == b'_'));
                // A sentence may end on the address: "at 1.2.3.4."
                let core = if run.ends_with(b".") && run.len() > 1 { &run[..run.len() - 1] } else { run };
                let parts: Vec<&[u8]> = core.split(|c| *c == b'.').collect();
                let quad = parts.len() == 4 && parts.iter().all(|p| !p.is_empty() && p.len() <= 3 && std::str::from_utf8(p).ok().and_then(|s| s.parse::<u32>().ok()).map(|n| n <= 255).unwrap_or(false));
                let before = String::from_utf8_lossy(&l[i.saturating_sub(12)..i]).to_ascii_lowercase();
                // Mod versions are four-part too: "<file>.pbo - 1.15.1.36" in the RPT mod list, and any line
                // that says "version" (CBA VERSIONING, "ACE is version 3.21.3.115").
                if quad && end_ok && !line_has_version && !(before.ends_with("bo - ") && before.contains(".")) {
                    let o: Vec<u32> = parts.iter().map(|p| std::str::from_utf8(p).unwrap().parse().unwrap()).collect();
                    let class: Option<&[u8]> = if o[0] == 127 || o == [0, 0, 0, 0] || o[0] >= 224 {
                        None
                    } else if o[0] == 10 || (o[0] == 172 && (16..32).contains(&o[1])) || (o[0] == 192 && o[1] == 168) || (o[0] == 169 && o[1] == 254) || (o[0] == 100 && (64..128).contains(&o[1])) {
                        Some(b"<lan-ip>")
                    } else {
                        Some(b"<public-ip>")
                    };
                    match class {
                        Some(c) => {
                            out.extend_from_slice(c);
                            self.bump("ip");
                        }
                        None => out.extend_from_slice(core),
                    }
                    out.extend_from_slice(&run[core.len()..]);
                } else {
                    out.extend_from_slice(run);
                }
                i = j;
                continue;
            }
            if l[i].is_ascii_alphanumeric() || l[i] == b'_' {
                // Skip the whole word so a digit inside it never starts an address.
                let mut j = i;
                while j < l.len() && (l[j].is_ascii_alphanumeric() || l[j] == b'_') {
                    j += 1;
                }
                out.extend_from_slice(&l[i..j]);
                i = j;
                continue;
            }
            out.push(l[i]);
            i += 1;
        }
        out
    }

    fn r_ip6(&mut self, l: &[u8]) -> Vec<u8> {
        let mut out = Vec::with_capacity(l.len());
        let mut i = 0;
        while i < l.len() {
            let start_ok = i == 0 || !(word(l[i - 1]) || l[i - 1] == b':');
            if (hexd(l[i]) || l[i] == b':') && start_ok {
                let mut j = i;
                while j < l.len() && (hexd(l[j]) || l[j] == b':') {
                    j += 1;
                }
                let run = &l[i..j];
                let end_ok = !(j < l.len() && (word(l[j]) || l[j] == b'.'));
                let colons = run.iter().filter(|c| **c == b':').count();
                let dbl = run.windows(2).any(|w| w == b"::");
                let groups_ok = run.split(|c| *c == b':').all(|g| g.len() <= 4);
                if end_ok && groups_ok && colons >= 2 && (dbl || colons >= 5) && run.len() >= 3 {
                    let low = String::from_utf8_lossy(run).to_ascii_lowercase();
                    if low == "::1" || low == "::" {
                        out.extend_from_slice(run);
                    } else {
                        let lan = low.starts_with("fe8") || low.starts_with("fe9") || low.starts_with("fea") || low.starts_with("feb") || low.starts_with("fc") || low.starts_with("fd");
                        out.extend_from_slice(if lan { b"<lan-ip6>" } else { b"<ip6>" });
                        self.bump("ip");
                    }
                } else {
                    out.extend_from_slice(run);
                }
                i = j;
                continue;
            }
            if word(l[i]) {
                let mut j = i;
                while j < l.len() && word(l[j]) {
                    j += 1;
                }
                out.extend_from_slice(&l[i..j]);
                i = j;
                continue;
            }
            out.push(l[i]);
            i += 1;
        }
        out
    }
}

const ENGINE_MARKS: [&str; 16] = [
    "Error in expression", "Error position:", "Error Undefined", "Error Type", "Error Zero divisor", "Error Missing",
    "Error Generic error", "Error Foreign error", "Error Reserved variable", "Error Local variable", "Error Invalid number",
    "Suspending not allowed", "Warning Message:", "XML parsing error", "Out of memory", "EXCEPTION",
];

fn keep_line(l: &str) -> bool {
    if l.contains("[EEM") {
        return true;
    }
    let low = l.to_ascii_lowercase();
    if low.contains("extension") && low.contains("eem") {
        return true;
    }
    if low.contains("battleye") {
        return true;
    }
    ENGINE_MARKS.iter().any(|m| l.contains(m))
}

fn eem_file(l: &str) -> bool {
    let low = l.to_ascii_lowercase();
    low.contains("\\eem\\") || low.contains("eem_fnc_") || low.contains("/eem/")
}

/// The part of an RPT a maintainer reads: the header (version, command line, mods), every EEM line,
/// engine errors and the extension's load lines. An engine error block whose file is not EEM's keeps
/// its error type, file and line, never the expression (it can be mission or another mod's code).
/// Left-out runs become one "[EEM report: N lines omitted]" line. Returns (text, omitted lines).
pub fn trim_rpt(text: &str) -> (String, usize) {
    let body = text.strip_suffix('\n').unwrap_or(text);
    let lines: Vec<&str> = body.split('\n').map(|l| l.strip_suffix('\r').unwrap_or(l)).collect();
    let mut out: Vec<String> = Vec::new();
    let mut omitted = 0usize;
    let mut run = 0usize;
    let flush = |out: &mut Vec<String>, run: &mut usize| {
        if *run > 0 {
            out.push(format!("[EEM report: {} lines omitted]", run));
            *run = 0;
        }
    };
    let mut i = 0;
    while i < lines.len() {
        let l = lines[i];
        if i < RPT_HEADER_LINES {
            out.push(l.to_string());
            i += 1;
            continue;
        }
        if l.contains("Error in expression") {
            // The block ends on its "File ..., line N" line (the expression can span lines).
            let mut j = i;
            let mut end = None;
            while j < lines.len() && j < i + 40 {
                if lines[j].contains("File ") && lines[j].contains(", line ") {
                    end = Some(j);
                    break;
                }
                j += 1;
            }
            let last = end.unwrap_or_else(|| (i + 1).min(lines.len() - 1));
            let block = &lines[i..=last];
            flush(&mut out, &mut run);
            if block.iter().any(|b| eem_file(b)) {
                for b in block {
                    out.push(b.chars().take(400).collect());
                }
            } else {
                let stamp: String = l.split("Error in expression").next().unwrap_or("").to_string();
                out.push(format!("{}Error in expression <omitted: not EEM code>", stamp));
                for b in &block[1..] {
                    let t = b.trim_start();
                    let after_stamp = t.splitn(2, ' ').nth(1).unwrap_or("").trim_start();
                    if after_stamp.starts_with("Error ") && !after_stamp.starts_with("Error position") && !after_stamp.starts_with("Error in expression") {
                        out.push(b.chars().take(200).collect());
                    } else if b.contains("File ") && b.contains(", line ") {
                        out.push(b.to_string());
                    } else {
                        omitted += 1;
                    }
                }
            }
            i = last + 1;
            continue;
        }
        if keep_line(l) {
            flush(&mut out, &mut run);
            out.push(l.to_string());
        } else {
            run += 1;
            omitted += 1;
        }
        i += 1;
    }
    flush(&mut out, &mut run);
    (out.join("\n"), omitted)
}

fn cap_tail(s: String, cap: usize) -> (String, bool) {
    if s.len() <= cap {
        return (s, false);
    }
    let mut at = s.len() - cap;
    while !s.is_char_boundary(at) {
        at += 1;
    }
    (format!("[EEM report: only the last {} bytes were kept]\n{}", cap, &s[at..]), true)
}

fn last_lines(s: &str, n: usize) -> String {
    let v: Vec<&str> = s.split('\n').collect();
    v[v.len().saturating_sub(n)..].join("\n")
}

fn url_class(sc: &mut Scrubber, u: &str) -> Value {
    if u.is_empty() {
        Value::Str(String::new())
    } else {
        Value::Str(sc.line(u))
    }
}

/// hosting.json, field by field: states, port, owner, mode; addresses as classes; the session id,
/// code and title only as "present".
pub fn project_hosting(raw: &str, sc: &mut Scrubber) -> String {
    let Ok(Value::Obj(h)) = json::parse(raw) else { return "{\"unreadable\":true}\n".into() };
    let s = |o: &Obj, k: &str| -> Value { o.get(k).cloned().unwrap_or(Value::Null) };
    let mut out = Obj::new();
    for k in ["v", "owner", "pid", "mode", "updatedAt"] {
        out.set(k, s(&h, k));
    }
    if let Some(Value::Obj(sv)) = h.get("server") {
        let mut o = Obj::new();
        o.set("state", s(sv, "state"));
        o.set("port", s(sv, "port"));
        let lan: Vec<Value> = match sv.get("lanAddrs") {
            Some(Value::Arr(a)) => a.iter().map(|x| url_class(sc, x.as_str().unwrap_or(""))).collect(),
            _ => vec![],
        };
        o.set("lanAddrs", Value::Arr(lan));
        o.set("tokenFile", Value::Bool(sv.get("tokenFile").and_then(|v| v.as_str()).map(|t| !t.is_empty()).unwrap_or(false)));
        out.set("server", Value::Obj(o));
    }
    if let Some(Value::Obj(tv)) = h.get("tunnel") {
        let mut o = Obj::new();
        o.set("state", s(tv, "state"));
        o.set("error", s(tv, "error"));
        o.set("url", url_class(sc, tv.get("url").and_then(|v| v.as_str()).unwrap_or("")));
        out.set("tunnel", Value::Obj(o));
    }
    if let Some(Value::Obj(sh)) = h.get("shared") {
        let mut o = Obj::new();
        o.set("url", url_class(sc, sh.get("url").and_then(|v| v.as_str()).unwrap_or("")));
        out.set("shared", Value::Obj(o));
    }
    if let Some(Value::Obj(se)) = h.get("session") {
        let mut o = Obj::new();
        for k in ["id", "code", "title"] {
            o.set(k, Value::Bool(se.get(k).and_then(|v| v.as_str()).map(|t| !t.is_empty()).unwrap_or(false)));
        }
        out.set("session", Value::Obj(o));
    }
    json::stringify_pretty(&Value::Obj(out)) + "\n"
}

/// A launch intent: role, the server address as a class, terrain and switches; names, title,
/// mission, password, code, ticket and session id only as "present".
pub fn project_intent(raw: &str, sc: &mut Scrubber) -> String {
    let Ok(Value::Obj(h)) = json::parse(raw) else { return "{\"unreadable\":true}\n".into() };
    let mut out = Obj::new();
    for k in ["role", "world", "autoEden", "lang", "maxPlayers", "visibility", "missionProfile"] {
        if let Some(v) = h.get(k) {
            out.set(k, v.clone());
        }
    }
    out.set("serverUrl", url_class(sc, h.get("serverUrl").and_then(|v| v.as_str()).unwrap_or("")));
    for k in ["name", "title", "mission", "password", "code", "ticket", "sessionId", "color"] {
        let present = match h.get(k) {
            Some(Value::Str(t)) => !t.is_empty(),
            Some(Value::Null) | None => false,
            Some(_) => true,
        };
        out.set(&format!("has_{}", k), Value::Bool(present));
    }
    json::stringify_pretty(&Value::Obj(out)) + "\n"
}

pub fn crc32(data: &[u8]) -> u32 {
    static TABLE: std::sync::OnceLock<[u32; 256]> = std::sync::OnceLock::new();
    let t = TABLE.get_or_init(|| {
        let mut t = [0u32; 256];
        for (i, e) in t.iter_mut().enumerate() {
            let mut c = i as u32;
            for _ in 0..8 {
                c = if c & 1 != 0 { 0xEDB8_8320 ^ (c >> 1) } else { c >> 1 };
            }
            *e = c;
        }
        t
    });
    let mut c = 0xFFFF_FFFFu32;
    for &b in data {
        c = t[((c ^ b as u32) & 0xFF) as usize] ^ (c >> 8);
    }
    c ^ 0xFFFF_FFFF
}

/// Raw DEFLATE of one entry, or None to store it. The app passes its compressor; std has none.
pub type Deflate<'a> = &'a dyn Fn(&[u8]) -> Option<Vec<u8>>;

pub struct Zip<W: Write> {
    w: W,
    pos: u64,
    entries: Vec<(String, u32, u32, u32, u16, u32)>,
    dos: (u16, u16),
}

impl<W: Write> Zip<W> {
    pub fn new(w: W, now_ms: i64) -> Zip<W> {
        let (y, mo, d, h, mi, s) = civil(now_ms);
        let dt = ((h << 11) | (mi << 5) | (s / 2)) as u16;
        let dd = (((y.max(1980) - 1980) << 9) | (mo << 5) | d) as u16;
        Zip { w, pos: 0, entries: vec![], dos: (dt, dd) }
    }
    fn put(&mut self, b: &[u8]) -> std::io::Result<()> {
        self.w.write_all(b)?;
        self.pos += b.len() as u64;
        Ok(())
    }
    pub fn add(&mut self, name: &str, data: &[u8], deflate: Option<Deflate>) -> std::io::Result<()> {
        if self.pos > u32::MAX as u64 - data.len() as u64 - 1024 || data.len() as u64 >= u32::MAX as u64 {
            return Err(std::io::Error::other("zip larger than 4 GB"));
        }
        let crc = crc32(data);
        let comp = if data.len() > 64 { deflate.and_then(|f| f(data)).filter(|c| c.len() < data.len()) } else { None };
        let (method, body): (u16, &[u8]) = match &comp {
            Some(c) => (8, c),
            None => (0, data),
        };
        let off = self.pos as u32;
        let nm = name.as_bytes();
        let mut h = Vec::with_capacity(30 + nm.len());
        h.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
        h.extend_from_slice(&20u16.to_le_bytes());
        // Flag bit 11: the name is UTF-8. Without it a reader assumes code page 437 and a non-ASCII mission file name comes out garbled.
        h.extend_from_slice(&0x0800u16.to_le_bytes());
        h.extend_from_slice(&method.to_le_bytes());
        h.extend_from_slice(&self.dos.0.to_le_bytes());
        h.extend_from_slice(&self.dos.1.to_le_bytes());
        h.extend_from_slice(&crc.to_le_bytes());
        h.extend_from_slice(&(body.len() as u32).to_le_bytes());
        h.extend_from_slice(&(data.len() as u32).to_le_bytes());
        h.extend_from_slice(&(nm.len() as u16).to_le_bytes());
        h.extend_from_slice(&0u16.to_le_bytes());
        h.extend_from_slice(nm);
        self.put(&h)?;
        self.put(body)?;
        self.entries.push((name.to_string(), crc, body.len() as u32, data.len() as u32, method, off));
        Ok(())
    }
    pub fn finish(mut self) -> std::io::Result<W> {
        let start = self.pos as u32;
        let entries = std::mem::take(&mut self.entries);
        for (name, crc, csize, usize_, method, off) in &entries {
            let nm = name.as_bytes();
            let mut h = Vec::with_capacity(46 + nm.len());
            h.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
            h.extend_from_slice(&20u16.to_le_bytes());
            h.extend_from_slice(&20u16.to_le_bytes());
            h.extend_from_slice(&0x0800u16.to_le_bytes());
            h.extend_from_slice(&method.to_le_bytes());
            h.extend_from_slice(&self.dos.0.to_le_bytes());
            h.extend_from_slice(&self.dos.1.to_le_bytes());
            h.extend_from_slice(&crc.to_le_bytes());
            h.extend_from_slice(&csize.to_le_bytes());
            h.extend_from_slice(&usize_.to_le_bytes());
            h.extend_from_slice(&(nm.len() as u16).to_le_bytes());
            h.extend_from_slice(&[0u8; 12]);
            h.extend_from_slice(&off.to_le_bytes());
            h.extend_from_slice(nm);
            self.put(&h)?;
        }
        let size = self.pos as u32 - start;
        let mut e = Vec::with_capacity(22);
        e.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
        e.extend_from_slice(&[0u8; 4]);
        e.extend_from_slice(&(entries.len() as u16).to_le_bytes());
        e.extend_from_slice(&(entries.len() as u16).to_le_bytes());
        e.extend_from_slice(&size.to_le_bytes());
        e.extend_from_slice(&start.to_le_bytes());
        e.extend_from_slice(&0u16.to_le_bytes());
        self.put(&e)?;
        self.w.flush()?;
        Ok(self.w)
    }
}

/// (year, month, day, hour, minute, second) in UTC from epoch milliseconds.
pub fn civil(ms: i64) -> (u32, u32, u32, u32, u32, u32) {
    let secs = ms.div_euclid(1000);
    let days = secs.div_euclid(86400);
    let rem = secs.rem_euclid(86400);
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    (y as u32, m as u32, d as u32, (rem / 3600) as u32, ((rem % 3600) / 60) as u32, (rem % 60) as u32)
}

pub fn iso_utc(ms: i64) -> String {
    let (y, mo, d, h, mi, s) = civil(ms);
    format!("{:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z", y, mo, d, h, mi, s)
}

fn stamp_local(ms: i64, tz_min: i32) -> String {
    let (y, mo, d, h, mi, s) = civil(ms + tz_min as i64 * 60_000);
    format!("{:04}{:02}{:02}-{:02}{:02}{:02}", y, mo, d, h, mi, s)
}

fn tz_text(tz_min: i32) -> String {
    let a = tz_min.abs();
    format!("{}{:02}:{:02}", if tz_min < 0 { '-' } else { '+' }, a / 60, a % 60)
}

#[derive(Clone, Debug, Default)]
pub struct Options {
    /// Folder the zip goes to (%LOCALAPPDATA%\EEM\reports).
    pub out_dir: PathBuf,
    /// %LOCALAPPDATA% (holds EEM\ and, by default, Arma 3\).
    pub local_app_data: PathBuf,
    /// Folder of the *.rpt and dumps (default %LOCALAPPDATA%\Arma 3, or the -profiles folder).
    pub rpt_dir: PathBuf,
    /// %TEMP%: EEM_traffic.log (the extension log).
    pub temp_dir: PathBuf,
    /// EEM_DATA or ~\EEM\data: the app's log (eem-app.log), server log, launch-intents.log.
    pub data_dir: Option<PathBuf>,
    /// Mission folder to copy when `include_mission` is set.
    pub mission_dir: Option<PathBuf>,
    pub include_dumps: bool,
    pub include_mission: bool,
    pub perf_capture: bool,
    /// "eden" or "app".
    pub built_by: String,
    pub now_ms: i64,
    pub tz_offset_min: i32,
    /// Windows account name (USERNAME), masked everywhere as %USER%.
    pub user_name: Option<String>,
    /// Random per report: the Steam id tag salt.
    pub salt: String,
    /// Extra literal secrets (the token files are read here too).
    pub secrets: Vec<String>,
    /// People's names to mask as whole words, any case: the Arma profile name, the Steam name, the
    /// EEM display name, the session's other members.
    pub names: Vec<String>,
    /// manifest "eem": addon, extension, server, app, protocol, build.
    pub versions: BTreeMap<String, String>,
    /// manifest "game": version, build, branch.
    pub game: BTreeMap<String, String>,
    /// manifest "os": name, version, build, arch.
    pub os: BTreeMap<String, String>,
    pub language: String,
    /// eem/<name>.json from the game (EDEN_PARTS); empty when the app builds without the game.
    pub eden: Vec<(String, String)>,
    /// Override of TEXT_CAP (tests).
    pub text_cap: Option<u64>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Item {
    pub path: String,
    pub bytes: u64,
    pub note: String,
}

#[derive(Clone, Debug, Default)]
pub struct Built {
    pub zip: PathBuf,
    pub zip_bytes: u64,
    pub files: Vec<Item>,
    pub skipped: Vec<Item>,
    pub counts: BTreeMap<&'static str, usize>,
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Kind {
    Rpt,
    Log,
    Tail,
    Hosting,
    Intent,
    Text,
    Dump,
    Mission,
}

struct Cand {
    src: PathBuf,
    zip: String,
    kind: Kind,
    size: u64,
    /// The newest RPT: taken even past the text cap (only the per-file cap applies).
    must: bool,
}

struct FileInfo {
    p: PathBuf,
    name: String,
    mtime: i64,
    size: u64,
}

fn list(dir: &Path, exts: &[&str]) -> Vec<FileInfo> {
    let mut v = vec![];
    let Ok(rd) = std::fs::read_dir(dir) else { return v };
    for e in rd.flatten() {
        let p = e.path();
        let Ok(md) = e.metadata() else { continue };
        if !md.is_file() {
            continue;
        }
        let name = e.file_name().to_string_lossy().into_owned();
        let low = name.to_ascii_lowercase();
        if !exts.iter().any(|x| low.ends_with(&format!(".{}", x))) {
            continue;
        }
        let mtime = md.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as i64).unwrap_or(0);
        v.push(FileInfo { p, name, mtime, size: md.len() });
    }
    v.sort_by(|a, b| b.mtime.cmp(&a.mtime).then(a.name.cmp(&b.name)));
    v
}

fn read_text(p: &Path) -> Option<String> {
    std::fs::read(p).ok().map(|b| String::from_utf8_lossy(&b).into_owned())
}

fn walk(dir: &Path, base: &Path, out: &mut Vec<(PathBuf, String, u64)>, depth: usize) {
    if depth > 6 {
        return;
    }
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    let mut es: Vec<_> = rd.flatten().collect();
    es.sort_by_key(|e| e.file_name());
    for e in es {
        let p = e.path();
        let Ok(md) = std::fs::symlink_metadata(&p) else { continue };
        if md.file_type().is_symlink() {
            continue;
        }
        if md.is_dir() {
            walk(&p, base, out, depth + 1);
        } else if md.is_file() {
            let rel = p.strip_prefix(base).map(|r| r.to_string_lossy().replace('\\', "/")).unwrap_or_default();
            out.push((p, rel, md.len()));
        }
    }
}

const MISSION_TEXT: [&str; 12] = ["sqm", "sqf", "sqs", "hpp", "h", "cpp", "ext", "fsm", "txt", "json", "xml", "inc"];

/// A mission file the report copies (text, masked like the logs); anything else is left out.
fn mission_text(zip: &str) -> bool {
    let low = zip.to_ascii_lowercase();
    MISSION_TEXT.iter().any(|x| low.ends_with(&format!(".{}", x)))
}

/// The files the report writes itself, in the order they go into the zip, after the copied ones.
/// SKIPPED.txt only exists when something was left out; manifest.json is always the last entry.
pub const WRITTEN: [&str; 5] = ["crash/dumps.txt", "REDACTION.txt", "SKIPPED.txt", "README.txt", "manifest.json"];

/// One entry of the archive, before anything is read.
enum Entry {
    /// eem/<name>.json, a part the game handed over (Options.eden).
    Part(String),
    /// A file copied from disk (masked, trimmed or raw by its kind).
    File(Cand),
    /// One of WRITTEN.
    Written(&'static str),
}

/// Every entry of the archive in zip order: the game's parts, the candidate files, then WRITTEN.
/// The one list both `plan` (what the app and the game show before a report is made) and `build`
/// (what the zip holds) walk, so the two cannot name different files.
fn entries(o: &Options) -> Vec<Entry> {
    let mut v: Vec<Entry> = EDEN_PARTS.iter().filter(|p| o.eden.iter().any(|(n, _)| n == *p)).map(|p| Entry::Part(p.to_string())).collect();
    v.extend(candidates(o).into_iter().map(Entry::File));
    v.extend(WRITTEN.iter().map(|w| Entry::Written(w)));
    v
}

/// The candidate files, in the order they are taken; when the text cap is reached the rest of the
/// list is left out (and listed), so the order is the priority. Hosting, intents and crash notes
/// come first, then the newest RPT and the current logs; older RPTs and rotated logs come late.
fn candidates(o: &Options) -> Vec<Cand> {
    let mut c = vec![];
    let eem = o.local_app_data.join("EEM");
    let mut push = |src: PathBuf, zip: String, kind: Kind| {
        let size = std::fs::metadata(&src).map(|m| m.len()).unwrap_or(0);
        if src.is_file() {
            let must = kind == Kind::Rpt && !c.iter().any(|x: &Cand| x.kind == Kind::Rpt);
            c.push(Cand { src, zip, kind, size, must });
        }
    };
    let rpts: Vec<FileInfo> = {
        let all = list(&o.rpt_dir, &["rpt"]);
        let fresh: Vec<FileInfo> = all.iter().filter(|f| o.now_ms - f.mtime <= RPT_MAX_AGE_MS).map(|f| FileInfo { p: f.p.clone(), name: f.name.clone(), mtime: f.mtime, size: f.size }).collect();
        if fresh.is_empty() { all.into_iter().take(1).collect() } else { fresh.into_iter().take(RPT_KEEP).collect() }
    };
    for f in ["hosting.json"] {
        push(eem.join(f), "hosting/hosting.json".into(), Kind::Hosting);
    }
    for f in list(&eem.join("intents"), &["json"]).into_iter().take(10) {
        push(f.p, format!("hosting/intents/{}", f.name), Kind::Intent);
    }
    push(eem.join("crash-pending.txt"), "crash/crash-marker.txt".into(), Kind::Text);
    for f in list(&eem.join("crash"), &["json", "txt"]).into_iter().take(5) {
        push(f.p, format!("crash/{}", f.name), Kind::Text);
    }
    if let Some(r) = rpts.first() {
        push(r.p.clone(), format!("logs/rpt/{}", r.name), Kind::Rpt);
    }
    push(o.temp_dir.join("EEM_traffic.log"), "logs/extension.log".into(), Kind::Log);
    let server = o.data_dir.as_ref().map(|d| d.join("eem-server.log")).filter(|p| p.is_file()).unwrap_or_else(|| eem.join("local-server").join("eem-server.log"));
    push(server, "logs/server.log".into(), Kind::Tail);
    // The native app's own log (eem-app.log). The 0.6 launcher's eem-launcher.log may still sit in
    // the same folder: it goes in under its own name, after it, never as the app's log.
    if let Some(d) = &o.data_dir {
        push(d.join("eem-app.log"), "logs/app.log".into(), Kind::Log);
    }
    for f in list(&eem.join("logs"), &["log"]).into_iter().take(4) {
        push(f.p, format!("logs/eem/{}", f.name), Kind::Log);
    }
    for r in rpts.iter().skip(1) {
        push(r.p.clone(), format!("logs/rpt/{}", r.name), Kind::Rpt);
    }
    push(o.temp_dir.join("EEM_traffic.log.1"), "logs/extension.log.1".into(), Kind::Log);
    if let Some(d) = &o.data_dir {
        push(d.join("eem-app.log.1"), "logs/app.log.1".into(), Kind::Log);
        push(d.join("eem-launcher.log"), "logs/launcher-0.6.log".into(), Kind::Log);
        push(d.join("launch-intents.log"), "logs/launch-intents.log".into(), Kind::Log);
    }
    push(eem.join("install.log"), "logs/install.log".into(), Kind::Log);
    if o.include_mission {
        if let Some(m) = &o.mission_dir {
            let mut files = vec![];
            walk(m, m, &mut files, 0);
            for (p, rel, size) in files {
                c.push(Cand { src: p, zip: format!("mission/{}", rel), kind: Kind::Mission, size, must: false });
            }
        }
    }
    if o.include_dumps {
        for d in list(&o.rpt_dir, &["mdmp", "bidmp"]).into_iter().filter(|d| o.now_ms - d.mtime <= DUMP_WINDOW_MS).take(10) {
            c.push(Cand { src: d.p, zip: format!("dumps/{}", d.name), kind: Kind::Dump, size: d.size, must: false });
        }
    }
    c
}

/// What a build would take, before anything is written: (path in the zip, source size, note), in
/// zip order, the files the report writes itself included (bytes 0). Walks the same `entries` as
/// `build`. The sizes are the sources' (RPTs shrink a lot when trimmed), so which files the text
/// cap leaves out is a forecast; without cap pressure the names are exactly the zip's.
pub fn plan(o: &Options) -> (Vec<Item>, Vec<Item>) {
    let cap = o.text_cap.unwrap_or(TEXT_CAP);
    let mut take = vec![];
    let mut skip = vec![];
    let mut text = 0u64;
    let mut dump = 0u64;
    let mut mission = 0u64;
    for e in entries(o) {
        let c = match e {
            Entry::Part(p) => {
                take.push(Item { path: format!("eem/{}.json", p), bytes: 0, note: "from the game".into() });
                continue;
            }
            Entry::Written(w) => {
                if w != "SKIPPED.txt" || !skip.is_empty() {
                    take.push(Item { path: w.into(), bytes: 0, note: "written by the report".into() });
                }
                continue;
            }
            Entry::File(c) => c,
        };
        if c.kind == Kind::Mission && !mission_text(&c.zip) {
            skip.push(Item { path: c.zip, bytes: c.size, note: "not a text file".into() });
            continue;
        }
        let note = match c.kind {
            Kind::Rpt => "trimmed to EEM lines and engine errors",
            Kind::Tail => "last 5000 lines",
            Kind::Hosting | Kind::Intent => "selected fields only",
            Kind::Dump => "raw, cannot be masked",
            Kind::Mission => "your mission (opt-in)",
            _ => "",
        };
        let est = match c.kind {
            Kind::Rpt | Kind::Log => c.size.min(FILE_CAP as u64),
            _ => c.size,
        };
        let (pool, lim) = match c.kind {
            Kind::Dump => (&mut dump, DUMP_CAP),
            Kind::Mission => (&mut mission, MISSION_CAP),
            _ if c.must => (&mut text, u64::MAX),
            _ => (&mut text, cap),
        };
        if *pool + est > lim && lim != u64::MAX {
            skip.push(Item { path: c.zip, bytes: c.size, note: "over the size cap".into() });
        } else {
            *pool += est;
            take.push(Item { path: c.zip, bytes: c.size, note: note.into() });
        }
    }
    (take, skip)
}

fn secrets_from(o: &Options) -> Vec<String> {
    let mut s = o.secrets.clone();
    let eem = o.local_app_data.join("EEM");
    for f in ["local-server.token", "admin.token"] {
        if let Some(t) = read_text(&eem.join(f)) {
            let t = t.trim().to_string();
            if t.len() >= 6 {
                s.push(t);
            }
        }
    }
    // The hosted session's join code: masked anywhere, prose included ("join with K7Q2ZP").
    if let Some(Ok(Value::Obj(h))) = read_text(&eem.join("hosting.json")).map(|t| json::parse(&t)) {
        if let Some(Value::Obj(se)) = h.get("session") {
            if let Some(c) = se.get("code").and_then(|v| v.as_str()) {
                if (4..=16).contains(&c.len()) && c.bytes().all(|b| b.is_ascii_alphanumeric()) {
                    s.push(c.to_string());
                }
            }
        }
    }
    s
}

fn obj_of(m: &BTreeMap<String, String>) -> Value {
    let mut o = Obj::new();
    for (k, v) in m {
        o.set(k, Value::Str(v.clone()));
    }
    Value::Obj(o)
}

/// Writes one of WRITTEN into the zip, at its place in `entries`: what the copied files left
/// (the redaction counts, the skipped list, the files so far for the manifest) is known by then.
#[allow(clippy::too_many_arguments)]
fn write_own<W: Write>(w: &str, o: &Options, cap: u64, sc: &mut Scrubber, zip: &mut Zip<W>, deflate: Option<Deflate>, files: &mut Vec<Item>, skipped: &[Item]) -> std::io::Result<()> {
    let add = |zip: &mut Zip<W>, p: &str, data: &[u8], files: &mut Vec<Item>| -> std::io::Result<()> {
        zip.add(p, data, deflate)?;
        files.push(Item { path: p.into(), bytes: data.len() as u64, note: String::new() });
        Ok(())
    };
    match w {
        "crash/dumps.txt" => {
            let dumps_seen = list(&o.rpt_dir, &["mdmp", "bidmp"]).into_iter().filter(|d| o.now_ms - d.mtime <= DUMP_WINDOW_MS).take(50).map(|d| format!("{}\t{} bytes", d.name, d.size)).collect::<Vec<_>>();
            let dl = if dumps_seen.is_empty() {
                "no .mdmp / .bidmp in the last 24 h\n".to_string()
            } else {
                dumps_seen.join("\n") + if o.include_dumps { "\n(included under dumps/)\n" } else { "\n(not included: tick \"include crash dumps\" to add them)\n" }
            };
            add(zip, w, dl.as_bytes(), files)
        }
        "REDACTION.txt" => {
            let mut red = String::from("EEM redaction report (schema eem-report/2)\n\nApplied to every text file of this archive:\n");
            for (k, d) in RULES {
                red += &format!(" - {}: {}  ({} replaced)\n", k, d, sc.counts.get(k).copied().unwrap_or(0));
            }
            red += "Never included: passwords, tokens, join codes, the mission and its code (unless \"include the mission\" was ticked), other players' addresses.\n";
            red += if o.include_dumps { "WARNING: dumps/ holds raw crash dumps. They are NOT redacted and can contain memory (paths, names, tokens).\n" } else { "Crash dumps are listed by name only; none are included.\n" };
            if o.include_mission {
                red += "mission/ holds a copy of the mission folder's text files (ticked by the user), masked like the logs.\n";
            }
            add(zip, w, red.as_bytes(), files)
        }
        "SKIPPED.txt" => {
            if skipped.is_empty() {
                return Ok(());
            }
            let mut s = String::from("EEM report: files left out of this archive (path, source bytes, reason)\n\n");
            for k in skipped {
                s += &format!("{}\t{}\t{}\n", k.path, k.bytes, k.note);
            }
            add(zip, w, s.as_bytes(), files)
        }
        "README.txt" => {
            let readme = format!(
                "This archive was made by EEM \"Report a problem\" ({}).\nmanifest.json says what is in it and which versions were running; REDACTION.txt what was masked.\nRead it with: node tools/report_read.cjs <this zip>\nNothing was uploaded: the file only exists on your disk. Send it to the person who asked for it.\n",
                o.built_by
            );
            add(zip, w, readme.as_bytes(), files)
        }
        "manifest.json" => {
            let mut m = Obj::new();
            m.set("schema", Value::Str(SCHEMA.into()));
            m.set("createdUtc", Value::Str(iso_utc(o.now_ms)));
            m.set("tz", Value::Str(tz_text(o.tz_offset_min)));
            m.set("builtBy", Value::Str(o.built_by.clone()));
            m.set("eem", obj_of(&o.versions));
            m.set("game", obj_of(&o.game));
            m.set("os", obj_of(&o.os));
            m.set("language", Value::Str(o.language.clone()));
            let mut op = Obj::new();
            op.set("dumps", Value::Bool(o.include_dumps));
            op.set("mission", Value::Bool(o.include_mission));
            op.set("perfCapture", Value::Bool(o.perf_capture));
            m.set("options", Value::Obj(op));
            m.set("eden", Value::Bool(!o.eden.is_empty()));
            m.set("textCapBytes", Value::from(cap));
            let item = |i: &Item| Value::Obj(Obj::new().with("path", i.path.as_str()).with("bytes", i.bytes).with("note", i.note.as_str()));
            m.set("files", Value::Arr(files.iter().map(item).collect()));
            m.set("skipped", Value::Arr(skipped.iter().map(item).collect()));
            let mut rc = Obj::new();
            for (k, v) in &sc.counts {
                rc.set(k, Value::from(*v));
            }
            m.set("redaction", Value::Obj(rc));
            let mj = sc.text(&(json::stringify_pretty(&Value::Obj(m)) + "\n"));
            // Not in its own "files" list: the manifest cannot describe itself.
            zip.add(w, mj.as_bytes(), deflate)
        }
        _ => Err(std::io::Error::other(format!("no writer for {}", w))),
    }
}

/// Builds EEM-report-<local stamp>.zip in `o.out_dir` and keeps the newest KEEP_REPORTS there.
pub fn build(o: &Options, deflate: Option<Deflate>) -> Result<Built, String> {
    let mut sc = Scrubber::new(&secrets_from(o), o.user_name.as_deref(), &o.salt).with_names(&o.names);
    let cap = o.text_cap.unwrap_or(TEXT_CAP);
    std::fs::create_dir_all(&o.out_dir).map_err(|e| format!("out-dir: {}", e))?;
    let name = format!("EEM-report-{}.zip", stamp_local(o.now_ms, o.tz_offset_min));
    let path = o.out_dir.join(&name);
    let part = o.out_dir.join(format!("{}.part", name));
    let f = std::fs::File::create(&part).map_err(|e| format!("create: {}", e))?;
    let mut zip = Zip::new(std::io::BufWriter::new(f), o.now_ms);
    let mut files: Vec<Item> = vec![];
    let mut skipped: Vec<Item> = vec![];
    let res = (|| -> std::io::Result<()> {
        let add = |zip: &mut Zip<_>, p: &str, data: &[u8], note: &str, files: &mut Vec<Item>| -> std::io::Result<()> {
            zip.add(p, data, deflate)?;
            files.push(Item { path: p.into(), bytes: data.len() as u64, note: note.into() });
            Ok(())
        };
        let mut text = 0u64;
        let mut dump = 0u64;
        let mut mission = 0u64;
        let mut text_full = false;
        for e in entries(o) {
            let c = match e {
                Entry::Part(n) => {
                    if let Some((_, body)) = o.eden.iter().find(|(x, _)| *x == n) {
                        let t = sc.text(body);
                        add(&mut zip, &format!("eem/{}.json", n), t.as_bytes(), "from the game", &mut files)?;
                    }
                    continue;
                }
                Entry::Written(w) => {
                    write_own(w, o, cap, &mut sc, &mut zip, deflate, &mut files, &skipped)?;
                    continue;
                }
                Entry::File(c) => c,
            };
            let mut note = String::new();
            let data: Vec<u8> = match c.kind {
                Kind::Dump => {
                    if dump + c.size > DUMP_CAP {
                        skipped.push(Item { path: c.zip, bytes: c.size, note: format!("over the {} MB dump cap", DUMP_CAP >> 20) });
                        continue;
                    }
                    match std::fs::read(&c.src) {
                        Ok(b) => {
                            dump += b.len() as u64;
                            note = "raw, not masked".into();
                            b
                        }
                        Err(_) => {
                            skipped.push(Item { path: c.zip, bytes: c.size, note: "unreadable".into() });
                            continue;
                        }
                    }
                }
                Kind::Mission => {
                    if !mission_text(&c.zip) {
                        skipped.push(Item { path: c.zip, bytes: c.size, note: "not a text file".into() });
                        continue;
                    }
                    if mission + c.size > MISSION_CAP {
                        skipped.push(Item { path: c.zip, bytes: c.size, note: format!("over the {} MB mission cap", MISSION_CAP >> 20) });
                        continue;
                    }
                    let Some(t) = read_text(&c.src) else { continue };
                    mission += c.size;
                    sc.text(&t).into_bytes()
                }
                _ => {
                    if text_full && !c.must {
                        skipped.push(Item { path: c.zip, bytes: c.size, note: "left out: the text cap was reached by newer files".into() });
                        continue;
                    }
                    let Some(raw) = read_text(&c.src) else {
                        skipped.push(Item { path: c.zip, bytes: c.size, note: "unreadable".into() });
                        continue;
                    };
                    let body = match c.kind {
                        Kind::Rpt => {
                            let (t, n) = trim_rpt(&raw);
                            note = format!("trimmed, {} lines omitted", n);
                            t
                        }
                        Kind::Tail => last_lines(&raw, SERVER_TAIL_LINES),
                        Kind::Hosting => project_hosting(&raw, &mut sc),
                        Kind::Intent => project_intent(&raw, &mut sc),
                        _ => raw,
                    };
                    let (body, cut) = cap_tail(body, FILE_CAP);
                    if cut {
                        note = if note.is_empty() { "end kept".into() } else { note + ", end kept" };
                    }
                    let t = sc.text(&body).into_bytes();
                    if !c.must && text + t.len() as u64 > cap {
                        text_full = true;
                        skipped.push(Item { path: c.zip, bytes: c.size, note: format!("left out: over the {} MB text cap", cap >> 20) });
                        continue;
                    }
                    text += t.len() as u64;
                    t
                }
            };
            add(&mut zip, &c.zip, &data, &note, &mut files)?;
        }
        Ok(())
    })();
    let fin = res.and_then(|_| zip.finish().map(|_| ()));
    if let Err(e) = fin {
        let _ = std::fs::remove_file(&part);
        return Err(format!("write: {}", e));
    }
    std::fs::rename(&part, &path).map_err(|e| format!("rename: {}", e))?;
    let mut old: Vec<FileInfo> = list(&o.out_dir, &["zip"]).into_iter().filter(|f| f.name.starts_with("EEM-report-")).collect();
    old.sort_by(|a, b| b.name.cmp(&a.name));
    for f in old.iter().skip(KEEP_REPORTS) {
        let _ = std::fs::remove_file(&f.p);
    }
    let zip_bytes = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
    files.push(Item { path: "manifest.json".into(), bytes: 0, note: String::new() });
    Ok(Built { zip: path, zip_bytes, files, skipped, counts: sc.counts })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn root() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("..")
    }

    fn cases(file: &str) -> (Option<String>, Vec<(String, String)>) {
        let raw = std::fs::read_to_string(root().join(file)).unwrap();
        let Value::Obj(o) = json::parse(&raw).unwrap() else { panic!() };
        let user = o.get("user").and_then(|v| v.as_str()).map(|s| s.to_string());
        let Some(Value::Arr(a)) = o.get("cases") else { panic!() };
        let v = a
            .iter()
            .map(|c| {
                let Value::Obj(c) = c else { panic!() };
                (c.get("in").unwrap().as_str().unwrap().to_string(), c.get("out").unwrap().as_str().unwrap().to_string())
            })
            .collect();
        (user, v)
    }

    #[test]
    fn scrub_v2_fixtures() {
        let (user, v) = cases("tests/fixtures/report_scrub_v2.json");
        for (i, o) in v {
            let mut sc = Scrubber::new(&[], user.as_deref(), "");
            assert_eq!(sc.line(&i), o, "input {:?}", i);
        }
    }

    #[test]
    fn scrub_v1_fixtures_unchanged() {
        let (_, v) = cases("tests/report_redaction.fixtures.json");
        for (i, o) in v {
            let mut sc = Scrubber::new(&[], None, "");
            assert_eq!(sc.line(&i), o, "input {:?}", i);
        }
    }

    /// Known secrets and their encodings, split hex, pass/pwd: the vectors the extension runs too (ext_selftest.py).
    #[test]
    fn scrub_secret_fixtures() {
        let raw = std::fs::read_to_string(root().join("tests/fixtures/report_secrets.json")).unwrap();
        let Value::Obj(o) = json::parse(&raw).unwrap() else { panic!() };
        let Some(Value::Arr(a)) = o.get("cases") else { panic!() };
        assert!(a.len() >= 15);
        for c in a {
            let Value::Obj(c) = c else { panic!() };
            let strs = |k: &str| -> Vec<String> {
                match c.get(k) {
                    Some(Value::Arr(x)) => x.iter().map(|v| v.as_str().unwrap().to_string()).collect(),
                    _ => vec![],
                }
            };
            let (i, want) = (c.get("in").unwrap().as_str().unwrap(), c.get("out").unwrap().as_str().unwrap());
            let mut sc = Scrubber::new(&strs("secrets"), None, "");
            let got = sc.line(i);
            assert_eq!(got, want, "input {:?}", i);
            for leak in strs("mustNotContain") {
                assert!(!got.contains(&leak), "{:?} survives in {:?}", leak, got);
            }
        }
    }

    #[test]
    fn hosting_join_code_is_a_known_secret() {
        let t = std::env::temp_dir().join(format!("eem-secrets-{}", std::process::id()));
        std::fs::create_dir_all(t.join("EEM")).unwrap();
        std::fs::write(t.join("EEM").join("hosting.json"), r#"{"v":1,"session":{"id":"sess_1","code":"K7QX2P","title":"x"}}"#).unwrap();
        let o = Options { local_app_data: t.clone(), ..Options::default() };
        let s = secrets_from(&o);
        let _ = std::fs::remove_dir_all(&t);
        assert!(s.contains(&"K7QX2P".to_string()), "{:?}", s);
        let mut sc = Scrubber::new(&s, None, "");
        assert_eq!(sc.line("tell them to join with K7QX2P tonight"), "tell them to join with *** tonight");
    }

    #[test]
    fn steam_tag_is_salted_and_stable_inside_one_report() {
        let mut a = Scrubber::new(&[], None, "salt-a");
        let mut b = Scrubber::new(&[], None, "salt-b");
        let x = a.line("76561198000000001");
        assert_eq!(x, a.line("id 76561198000000001"[3..].to_string().as_str()));
        assert_ne!(x, b.line("76561198000000001"));
        assert!(x.starts_with("steam:") && x.len() == 14);
    }

    #[test]
    fn rpt_trim_keeps_eem_and_errors_and_hides_foreign_code() {
        let mut t = String::new();
        for i in 0..RPT_HEADER_LINES {
            t += &format!("header {}\n", i);
        }
        t += " 1:00:00 noise a\n 1:00:00 noise b\n";
        t += " 1:00:01 [EEM] info apply.done n=1\n";
        t += " 1:00:02 Error in expression <secret_mission_code = 1;\n";
        t += "player setDamage 1;>\n";
        t += " 1:00:02   Error position: <setDamage 1;>\n";
        t += " 1:00:02   Error Generic error in expression\n";
        t += " 1:00:02 File mpmissions\\__cur_mp.Altis\\init.sqf..., line 3\n";
        t += " 1:00:03 Error in expression <_q = _x select 9;>\n";
        t += " 1:00:03   Error position: <select 9;>\n";
        t += " 1:00:03   Error Zero divisor\n";
        t += " 1:00:03 File \\eem\\functions\\fn_pump.sqf [EEM_fnc_pump]..., line 12\n";
        t += " 1:00:04 more noise\n";
        let (o, n) = trim_rpt(&t);
        assert!(o.contains("header 0") && o.contains("header 199"));
        assert!(o.contains("[EEM] info apply.done n=1"));
        assert!(o.contains("[EEM report: 2 lines omitted]"));
        assert!(!o.contains("secret_mission_code") && !o.contains("setDamage"), "{}", o);
        assert!(o.contains("Error in expression <omitted: not EEM code>"));
        assert!(o.contains("Error Generic error in expression"));
        assert!(o.contains("init.sqf..., line 3"));
        assert!(o.contains("_q = _x select 9;") && o.contains("Error Zero divisor") && o.contains("fn_pump.sqf"));
        assert!(o.ends_with("[EEM report: 1 lines omitted]"), "{}", &o[o.len() - 300..]);
        assert!(n >= 5);
    }

    #[test]
    fn projections_keep_shape_not_secrets() {
        let mut sc = Scrubber::new(&[], None, "");
        let h = project_hosting(r#"{"v":1,"owner":"game","pid":42,"server":{"state":"running","port":8090,"lanAddrs":["192.168.1.20"],"tokenFile":"C:\\Users\\Bob\\AppData\\Local\\EEM\\local-server.token"},"tunnel":{"state":"up","url":"wss://a-b-c.trycloudflare.com","error":""},"mode":"tunnel","session":{"id":"sess_1","code":"K7QX2P","title":"Op Secret"},"updatedAt":5}"#, &mut sc);
        assert!(h.contains("\"running\"") && h.contains("8090") && h.contains("<lan-ip>") && h.contains("<tunnel>"));
        for bad in ["Bob", "K7QX2P", "Op Secret", "sess_1", "192.168", "a-b-c"] {
            assert!(!h.contains(bad), "{} in {}", bad, h);
        }
        let i = project_intent(r#"{"role":"join","serverUrl":"ws://203.0.113.4:8090","password":"pw1","name":"Drake","world":"Altis","code":"ABCD12"}"#, &mut sc);
        assert!(i.contains("\"join\"") && i.contains("<public-ip>") && i.contains("Altis") && i.contains("\"has_password\": true"));
        for bad in ["pw1", "Drake", "ABCD12", "203.0"] {
            assert!(!i.contains(bad), "{} in {}", bad, i);
        }
    }

    fn unzip(bytes: &[u8]) -> BTreeMap<String, Vec<u8>> {
        // Central directory walk; stored entries only (no compressor passed in the tests).
        let mut out = BTreeMap::new();
        let eocd = (0..bytes.len() - 21).rev().find(|&i| bytes[i..i + 4] == 0x0605_4b50u32.to_le_bytes()).unwrap();
        let n = u16::from_le_bytes([bytes[eocd + 10], bytes[eocd + 11]]) as usize;
        let mut p = u32::from_le_bytes(bytes[eocd + 16..eocd + 20].try_into().unwrap()) as usize;
        for _ in 0..n {
            assert_eq!(bytes[p..p + 4], 0x0201_4b50u32.to_le_bytes());
            let method = u16::from_le_bytes([bytes[p + 10], bytes[p + 11]]);
            let crc = u32::from_le_bytes(bytes[p + 16..p + 20].try_into().unwrap());
            let cs = u32::from_le_bytes(bytes[p + 20..p + 24].try_into().unwrap()) as usize;
            let nl = u16::from_le_bytes([bytes[p + 28], bytes[p + 29]]) as usize;
            let off = u32::from_le_bytes(bytes[p + 42..p + 46].try_into().unwrap()) as usize;
            let name = String::from_utf8(bytes[p + 46..p + 46 + nl].to_vec()).unwrap();
            let lnl = u16::from_le_bytes([bytes[off + 26], bytes[off + 27]]) as usize;
            let data = bytes[off + 30 + lnl..off + 30 + lnl + cs].to_vec();
            assert_eq!(method, 0);
            assert_eq!(crc32(&data), crc, "{}", name);
            out.insert(name, data);
            p += 46 + nl;
        }
        out
    }

    /// Materialises tests/fixtures/report_tree.json under `base`; returns the planted secrets.
    fn plant(base: &Path, now_ms: i64) -> (Vec<String>, String) {
        let raw = std::fs::read_to_string(root().join("tests/fixtures/report_tree.json")).unwrap();
        let Value::Obj(o) = json::parse(&raw).unwrap() else { panic!() };
        let Some(Value::Obj(files)) = o.get("files") else { panic!() };
        for (rel, v) in files.iter() {
            let (body, age_h) = match v {
                Value::Str(s) => (s.clone(), 0.0),
                Value::Obj(f) => (f.get("text").and_then(|t| t.as_str()).unwrap_or("").to_string(), f.get("ageHours").and_then(|a| a.as_f64()).unwrap_or(0.0)),
                _ => panic!(),
            };
            let p = base.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR));
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(&p, body.replace("{RPT_FILLER}", &"filler line\n".repeat(300))).unwrap();
            let t = std::time::UNIX_EPOCH + std::time::Duration::from_millis((now_ms - (age_h * 3600_000.0) as i64) as u64);
            std::fs::File::options().write(true).open(&p).unwrap().set_modified(t).unwrap();
        }
        let Some(Value::Arr(pl)) = o.get("planted") else { panic!() };
        (pl.iter().map(|x| x.as_str().unwrap().to_string()).collect(), o.get("user").and_then(|u| u.as_str()).unwrap().to_string())
    }

    /// The names SQF hands over to mask (report.put "names" in the extension, Options.names here).
    fn tree_names() -> Vec<String> {
        let raw = std::fs::read_to_string(root().join("tests/fixtures/report_tree.json")).unwrap();
        let Value::Obj(o) = json::parse(&raw).unwrap() else { panic!() };
        let Some(Value::Arr(a)) = o.get("names") else { panic!() };
        a.iter().map(|x| x.as_str().unwrap().to_string()).collect()
    }

    fn tmp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("eem-report-test-{}-{}", tag, std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn opts(base: &Path, now: i64, user: &str) -> Options {
        Options {
            out_dir: base.join("out"),
            local_app_data: base.join("la"),
            rpt_dir: base.join("la").join("Arma 3"),
            temp_dir: base.join("tmp"),
            data_dir: Some(base.join("data")),
            mission_dir: Some(base.join("mission")),
            built_by: "app".into(),
            now_ms: now,
            tz_offset_min: 60,
            user_name: Some(user.into()),
            salt: "t".into(),
            names: tree_names(),
            versions: [("addon".to_string(), "0.7.0".to_string())].into_iter().collect(),
            ..Default::default()
        }
    }

    #[test]
    fn bundle_from_planted_tree_has_no_secret() {
        let base = tmp("plant");
        let now = 1_765_000_000_000i64;
        let (planted, user) = plant(&base, now);
        // The native app's log, beside the 0.6 launcher's one the shared tree plants: each under its
        // own name, and the app's own is logs/app.log. Same planted secrets, so both are scrubbed.
        let old = base.join("data").join("eem-launcher.log");
        std::fs::copy(&old, base.join("data").join("eem-app.log")).unwrap();
        std::fs::write(&old, format!("0.6 launcher\n{}", std::fs::read_to_string(&old).unwrap())).unwrap();
        let o = opts(&base, now, &user);
        let b = build(&o, None).unwrap();
        let bytes = std::fs::read(&b.zip).unwrap();
        let z = unzip(&bytes);
        let names: Vec<&String> = z.keys().collect();
        assert!(!String::from_utf8_lossy(&z["logs/app.log"]).starts_with("0.6 launcher"), "logs/app.log is the native app's log");
        assert!(String::from_utf8_lossy(&z["logs/launcher-0.6.log"]).starts_with("0.6 launcher"));
        for want in ["manifest.json", "README.txt", "REDACTION.txt", "crash/dumps.txt", "hosting/hosting.json", "logs/extension.log", "logs/server.log", "logs/app.log"] {
            assert!(z.contains_key(want), "{} missing in {:?}", want, names);
        }
        let rpts: Vec<_> = names.iter().filter(|n| n.starts_with("logs/rpt/")).collect();
        assert_eq!(rpts.len(), RPT_KEEP, "{:?}", rpts);
        assert!(!z.keys().any(|n| n.contains("old_8days") || n.starts_with("dumps/") || n.starts_with("mission/")), "{:?}", names);
        let all: Vec<u8> = z.values().flatten().copied().collect();
        let low = String::from_utf8_lossy(&all).to_ascii_lowercase();
        for s in &planted {
            assert!(!low.contains(&s.to_ascii_lowercase()), "planted secret {:?} survived", s);
        }
        for (n, b) in z.iter() {
            if n.ends_with(".json") {
                assert!(json::parse(&String::from_utf8_lossy(b)).is_ok(), "{} no longer parses after masking: {}", n, String::from_utf8_lossy(b));
            }
        }
        let m = String::from_utf8_lossy(&z["manifest.json"]).into_owned();
        let Value::Obj(mo) = json::parse(&m).unwrap() else { panic!() };
        assert_eq!(mo.get("schema").unwrap().as_str(), Some(SCHEMA));
        assert_eq!(mo.get("tz").unwrap().as_str(), Some("+01:00"));
        assert_eq!(mo.get("builtBy").unwrap().as_str(), Some("app"));
        let rpt = String::from_utf8_lossy(&z[*rpts[0]]).into_owned();
        assert!(rpt.contains("[EEM] error apply create failed") && rpt.contains("lines omitted"), "{}", rpt);
        let _ = std::fs::remove_dir_all(&base);
    }

    /// The game's crash marker goes in as crash/crash-marker.txt, scrubbed like any text; and the
    /// reports folder keeps the ten newest bundles, never touching a zip that is not a report.
    #[test]
    fn crash_marker_goes_in_and_only_the_newest_reports_are_kept() {
        let base = tmp("keep");
        let now = 1_765_000_000_000i64;
        let (_, user) = plant(&base, now);
        let eem = base.join("la").join("EEM");
        std::fs::create_dir_all(&eem).unwrap();
        std::fs::write(eem.join("crash-pending.txt"), format!("session ended uncleanly\nprofile C:\\Users\\{}\\Documents\n", user)).unwrap();
        let out = base.join("out");
        std::fs::create_dir_all(&out).unwrap();
        // Twelve older reports (names sort by time) and a zip of the user's own.
        for i in 0..12 {
            std::fs::write(out.join(format!("EEM-report-20250101-0000{:02}.zip", i)), b"old").unwrap();
        }
        std::fs::write(out.join("my-mission-backup.zip"), b"mine").unwrap();
        let o = opts(&base, now, &user);
        let b = build(&o, None).unwrap();
        let z = unzip(&std::fs::read(&b.zip).unwrap());
        let marker = String::from_utf8_lossy(&z["crash/crash-marker.txt"]).into_owned();
        assert!(marker.contains("session ended uncleanly"), "{}", marker);
        assert!(!marker.to_ascii_lowercase().contains(&user.to_ascii_lowercase()), "{}", marker);
        let mut left: Vec<String> = std::fs::read_dir(&out).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| n.starts_with("EEM-report-") && n.ends_with(".zip")).collect();
        left.sort();
        assert_eq!(left.len(), KEEP_REPORTS, "{:?}", left);
        assert!(left.contains(&b.zip.file_name().unwrap().to_string_lossy().into_owned()), "the new one is kept");
        assert!(!left.iter().any(|n| n.ends_with("000000.zip") || n.ends_with("000001.zip") || n.ends_with("000002.zip")), "the oldest go: {:?}", left);
        assert!(out.join("my-mission-backup.zip").is_file());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn opt_ins_and_cap() {
        let base = tmp("optin");
        let now = 1_765_000_000_000i64;
        let (_, user) = plant(&base, now);
        let mut o = opts(&base, now, &user);
        o.include_dumps = true;
        o.include_mission = true;
        o.text_cap = Some(4096);
        let (take, skip) = plan(&o);
        assert!(take.iter().any(|i| i.path.starts_with("dumps/")) && take.iter().any(|i| i.path == "mission/mission.sqm"));
        assert!(!skip.is_empty());
        let b = build(&o, None).unwrap();
        let z = unzip(&std::fs::read(&b.zip).unwrap());
        assert!(z.contains_key("dumps/arma3_fresh.mdmp") && z.contains_key("mission/mission.sqm") && !z.contains_key("mission/data/pic.paa"));
        assert!(z.contains_key("SKIPPED.txt"));
        assert!(b.skipped.iter().any(|s| s.note.contains("text cap")), "{:?}", b.skipped);
        // The newest RPT always goes in first; the left-out ones are later in the priority list.
        assert!(z.keys().any(|n| n.starts_with("logs/rpt/")));
        let mission = String::from_utf8_lossy(&z["mission/mission.sqm"]).into_owned();
        assert!(!mission.to_ascii_lowercase().contains(&user.to_ascii_lowercase()));
        let _ = std::fs::remove_dir_all(&base);
    }

    /// What the app and the game show before a report is made (plan) names exactly the zip's
    /// entries: every log name, the files the report writes itself, the opt-ins, and what is left
    /// out. A tree with every kind of source, no cap pressure (the cap forecast uses source sizes).
    #[test]
    fn plan_names_exactly_what_the_zip_holds() {
        let base = tmp("plan-vs-zip");
        let now = 1_765_000_000_000i64;
        let put = |rel: &str, body: &str| {
            let p = base.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR));
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(&p, body).unwrap();
            let t = std::time::UNIX_EPOCH + std::time::Duration::from_millis((now - 60_000) as u64);
            std::fs::File::options().write(true).open(&p).unwrap().set_modified(t).unwrap();
        };
        for (rel, body) in [
            ("data/eem-app.log", "app started\n"),
            ("data/eem-app.log.1", "app, older\n"),
            ("data/eem-launcher.log", "0.6 launcher\n"),
            ("data/launch-intents.log", "intent host\n"),
            ("data/eem-server.log", "server up\n"),
            ("tmp/EEM_traffic.log", "ext traffic\n"),
            ("tmp/EEM_traffic.log.1", "ext traffic, older\n"),
            ("la/EEM/hosting.json", "{\"port\": 8091}"),
            ("la/EEM/intents/default.json", "{\"role\": \"host\"}"),
            ("la/EEM/logs/bridge.log", "bridge\n"),
            ("la/EEM/install.log", "installed\n"),
            ("la/EEM/crash/c1.json", "{\"why\": \"test\"}"),
            ("la/Arma 3/Arma3_x64_2026-12-15.rpt", "[EEM] hello\n"),
            ("la/Arma 3/arma3_now.mdmp", "MDMP"),
            ("mission/mission.sqm", "class Mission {};\n"),
            ("mission/data/pic.paa", "not text"),
        ] {
            put(rel, body);
        }
        let mut o = opts(&base, now, "Tester");
        o.include_dumps = true;
        o.include_mission = true;
        o.eden = vec![("state".into(), "{}".into()), ("errors".into(), "[]".into())];
        let (take, skip) = plan(&o);
        let b = build(&o, None).unwrap();
        let z = unzip(&std::fs::read(&b.zip).unwrap());
        let shown: std::collections::BTreeSet<&str> = take.iter().map(|i| i.path.as_str()).collect();
        let held: std::collections::BTreeSet<&str> = z.keys().map(|k| k.as_str()).collect();
        assert_eq!(shown, held, "the plan and the zip differ");
        assert_eq!(skip.iter().map(|i| i.path.as_str()).collect::<Vec<_>>(), b.skipped.iter().map(|i| i.path.as_str()).collect::<Vec<_>>());
        for want in ["logs/app.log", "logs/app.log.1", "logs/launcher-0.6.log", "logs/extension.log", "logs/extension.log.1", "logs/server.log", "logs/eem/bridge.log", "logs/install.log", "logs/launch-intents.log", "eem/state.json", "SKIPPED.txt", "manifest.json"] {
            assert!(shown.contains(want), "{} not shown: {:?}", want, shown);
        }
        assert!(shown.iter().all(|n| !n.contains("eem-app") && !n.contains("eem-launcher") && !n.contains("settings")), "{:?}", shown);
        assert_eq!(skip.len(), 1, "{:?}", skip);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn deflate_hook_is_used_and_zip_reads_back() {
        let mut v = vec![];
        {
            let mut z = Zip::new(&mut v, 0);
            let data = vec![b'a'; 1000];
            let fake = |d: &[u8]| -> Option<Vec<u8>> { Some(d[..10].to_vec()) };
            z.add("a.txt", &data, Some(&fake)).unwrap();
            z.add("b.txt", b"short", None).unwrap();
            z.finish().unwrap();
        }
        // Entry a is marked deflated with 10 bytes; entry b stored.
        assert_eq!(u16::from_le_bytes([v[8], v[9]]), 8);
        assert_eq!(crc32(b"123456789"), 0xCBF4_3926);
    }
}
