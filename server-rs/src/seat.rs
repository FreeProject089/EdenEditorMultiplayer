//! A member back through another address (a new tunnel, the LAN instead of the internet): before the
//! game sends its resume token there, the server shows that it already knows the seat, and that the
//! address the game dialled is its own (`seat.prove` / `seat.proof`, docs/dev/protocol.md).
//!
//! The second half is the one that matters. Any server can list any session id, and a hostile one
//! can pass the question on to the real server and hand its answer back. So the dialled address is
//! part of what is signed, and this server signs only for an address it knows to be its own. What a
//! connection says about itself (the Host header) is never such knowledge: the relay writes it.
use crate::crypto::{hex, hmac_sha256, sha256_hex};
use crate::http::{Request, Response};
use crate::json::{Obj, Value};
use crate::limits::{has_proxy_header, is_loopback_addr, really_local, Headers};
use crate::protocol::session_id_ok;
use crate::server::{obj, Core, Peer};
use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};

/// Questions one address may ask a minute. A game asks once per join.
pub const PROVE_PER_MIN: u32 = 30;
/// Addresses `EEM_PUBLIC_URL` may name.
pub const MAX_PUBLIC: usize = 8;
/// The longest address the game dials (the extension's parseUrl).
const MAX_URL: usize = 200;
/// Who may register an address of this server, one each: the tunnel in front of it, and the public
/// address its owner typed into the app.
const SLOTS: [&str; 2] = ["tunnel", "public"];

/// What a seat's proof is keyed with. Not the stored token hash: a project's replicas carry that one
/// (docs/PROJECTS.md section 16), so any editor could have signed for everybody's seat from a server
/// of their own and been handed the tokens. This one never leaves the server (projr.rs meta_bytes).
pub fn seat_key(token: &str) -> String {
    sha256_hex(format!("eem-seat-proof::{}", token).as_bytes())
}

/// The signed text: a tag, then each field behind its length in bytes, so that no two different sets
/// of fields read the same. The extension writes the same one (seatProof in eem_extension.cpp), and
/// tests/fixtures/seat_proof.json holds both to it.
pub fn proof(key: &str, url: &str, sid: &str, cid: &str, nonce: &str, server_nonce: &str) -> String {
    let mut m = String::from("eem-seat-proof-v1\n");
    for f in [url, sid, cid, nonce, server_nonce] {
        m.push_str(&format!("{}:{}\n", f.len(), f));
    }
    hex(&hmac_sha256(key.as_bytes(), m.as_bytes()))
}

/// An address the way the game dials it: `ws(s)://host[:port][/path]`, host in lower case, no port
/// the scheme implies, no slash at the end. None for anything else (a query, userinfo, IPv6, which
/// the game cannot dial): refused, never repaired into something that might match.
pub fn canonical(url: &str) -> Option<String> {
    let u = url.trim();
    if u.len() > MAX_URL {
        return None;
    }
    let (scheme, rest) = u.split_once("://")?;
    let (scheme, own_port) = match scheme.to_ascii_lowercase().as_str() {
        "ws" | "http" => ("ws", 80u32),
        "wss" | "https" => ("wss", 443),
        _ => return None,
    };
    let (hp, path) = match rest.find('/') {
        Some(i) => (&rest[..i], &rest[i..]),
        None => (rest, ""),
    };
    let (host, port) = match hp.split_once(':') {
        Some((h, p)) => {
            if p.is_empty() || p.len() > 5 || !p.bytes().all(|b| b.is_ascii_digit()) {
                return None;
            }
            (h, p.parse::<u32>().ok().filter(|p| (1..=65535).contains(p))?)
        }
        None => (hp, own_port),
    };
    if host.is_empty() || !host.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_')) {
        return None;
    }
    if !path.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_' | b'/' | b'%')) {
        return None;
    }
    let port = if port == own_port { String::new() } else { format!(":{}", port) };
    Some(format!("{}://{}{}{}", scheme, host.to_ascii_lowercase(), port, path.trim_end_matches('/')))
}

/// `EEM_PUBLIC_URL`: the addresses this server is reached at, separated by commas. The second list
/// holds the entries that are no address, for a warning at start.
pub fn public_urls(raw: &str) -> (Vec<String>, Vec<String>) {
    let (mut good, mut bad) = (Vec::new(), Vec::new());
    for e in raw.split(',').map(str::trim).filter(|e| !e.is_empty()) {
        match canonical(e) {
            Some(u) if good.len() < MAX_PUBLIC && !good.contains(&u) => good.push(u),
            Some(u) if good.contains(&u) => {}
            _ => bad.push(e.to_string()),
        }
    }
    (good, bad)
}

/// The block an address that is not unique in the world belongs to: many networks have their own
/// 192.168.1.50. None for a public one; Some("") for one that is never a server's address.
fn shared_block(a: Ipv4Addr) -> Option<&'static str> {
    let o = a.octets();
    match o {
        [10, ..] => Some("10"),
        [172, 16..=31, ..] => Some("172.16"),
        [192, 168, ..] => Some("192.168"),
        [100, 64..=127, ..] => Some("100.64"),
        [169, 254, ..] => Some("169.254"),
        [0, ..] | [192, 0, 0 | 2, _] | [198, 18 | 19, ..] | [198, 51, 100, _] | [203, 0, 113, _] | [224..=255, ..] => Some(""),
        _ => None,
    }
}

fn v4(a: IpAddr) -> Option<Ipv4Addr> {
    match a {
        IpAddr::V4(v) => Some(v),
        IpAddr::V6(v) => v.to_ipv4_mapped(),
    }
}

/// The address a direct connection was dialled at, None when that cannot be said for certain.
/// The socket's own end is the evidence: a relay's address is not one of this machine's.
///
/// Except where addresses repeat. A relay on the player's network can sit at the very private address
/// this server has on its own, and come in through a port forward. So a private address counts only
/// for a caller of the same block, and the loopback only for this machine.
pub fn direct_url(remote: IpAddr, local: SocketAddr, h: &dyn Headers) -> Option<String> {
    // Behind the operator's proxy every socket is the proxy's.
    if has_proxy_header(h) || std::env::var("EEM_TRUST_PROXY").ok().as_deref() == Some("1") {
        return None;
    }
    let (r, l) = (v4(remote)?, v4(local.ip())?);
    if l.is_loopback() || r.is_loopback() {
        if !(l.is_loopback() && is_loopback_addr(&r.to_string())) {
            return None;
        }
    } else if let Some(block) = shared_block(l) {
        if block.is_empty() || shared_block(r) != Some(block) {
            return None;
        }
    }
    canonical(&format!("ws://{}:{}", l, local.port()))
}

/// The seats of every stored session, loaded or not (built at start, kept with every meta written):
/// session id, client id, seat key. Asked from memory, so an answer takes as long for a session on
/// disk, for one that never existed and for a member, and asking loads and writes nothing.
#[derive(Default)]
pub struct Seats {
    by_sid: HashMap<String, HashMap<String, String>>,
}

/// A count, never the keys: this sits in a struct somebody may print one day.
impl std::fmt::Debug for Seats {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Seats({} sessions)", self.by_sid.len())
    }
}

impl Seats {
    pub fn take_in(&mut self, sid: &str, s: &crate::session::Session) {
        let m: HashMap<String, String> = s.clients.iter().filter(|(_, c)| !c.seat_key.is_empty()).map(|(id, c)| (id.to_string(), c.seat_key.clone())).collect();
        if m.is_empty() {
            self.by_sid.remove(sid);
        } else {
            self.by_sid.insert(sid.to_string(), m);
        }
    }
    pub fn gone(&mut self, sid: &str) {
        self.by_sid.remove(sid);
    }
    fn key(&self, sid: &str, cid: &str) -> Option<&str> {
        self.by_sid.get(sid).and_then(|m| m.get(cid)).map(String::as_str)
    }
}

/// The addresses this server was told are its own.
pub struct Addresses {
    fixed: Vec<String>,
    slots: HashMap<&'static str, String>,
    /// Keys the answer to a question that gets no real one: new with each start, told to nobody.
    decoy: String,
}

impl Addresses {
    pub fn new(fixed: Vec<String>) -> Addresses {
        Addresses { fixed, slots: HashMap::new(), decoy: crate::limits::new_token() }
    }
    /// One address per slot: a new tunnel takes the old one's place, "" empties it.
    pub fn register(&mut self, slot: &str, url: &str) -> Result<(), &'static str> {
        let slot = SLOTS.iter().find(|s| **s == slot).ok_or("bad-slot")?;
        if url.is_empty() {
            self.slots.remove(slot);
            return Ok(());
        }
        let u = canonical(url).ok_or("bad-url")?;
        self.slots.insert(slot, u);
        Ok(())
    }
    fn knows(&self, url: &str) -> bool {
        self.fixed.iter().any(|u| u == url) || self.slots.values().any(|u| u == url)
    }
}

fn nonce_ok(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

impl Core {
    /// `seat.prove {sessionId, clientId, url, nonce}`. A session or a member this server does not
    /// know, a seat with no key and an address that is not its own all get the same answer, a proof
    /// nobody can check: who is a member here is nobody's business.
    pub fn on_seat_prove(&mut self, pid: u64, msg: &Value) {
        let text = |k: &str| msg.get(k).as_str().unwrap_or("");
        let (sid, cid, url, nonce) = (text("sessionId"), text("clientId"), text("url"), text("nonce"));
        if !session_id_ok(sid) || cid.is_empty() || cid.len() > 256 || url.is_empty() || url.len() > MAX_URL || !nonce_ok(nonce) {
            return self.fail(pid, "bad-request", "seat.prove: sessionId, clientId, url and a nonce of 64 hex digits");
        }
        let Some((addr, direct)) = self.peers.get(&pid).map(|p: &Peer| (p.addr.clone(), p.direct_url.clone())) else { return };
        // Every question counts, answered for real or not: a limit on some would tell them apart.
        if self.throttled_n(&format!("prove|{}", addr), PROVE_PER_MIN, 60_000.0) {
            return self.fail(pid, "rate-limited", "too many questions about a seat from this address; wait a minute");
        }
        let own = direct.as_deref() == Some(url) || self.addresses.knows(url);
        let key = self.held.seats.key(sid, cid).filter(|_| own).unwrap_or(&self.addresses.decoy);
        let server_nonce = crate::limits::new_token();
        let p = proof(key, url, sid, cid, nonce, &server_nonce);
        let f = obj("seat.proof").with("sessionId", sid).with("clientId", cid).with("nonce", nonce).with("serverNonce", server_nonce).with("proof", p);
        self.reply(pid, f);
    }

    /// `POST /admin/api/address {slot, url}`: whoever runs this server on this machine says where it
    /// is reached. The owner's key and a call from this machine, both: an address registered here is
    /// one members will send their resume tokens to.
    pub fn register_address(&mut self, req: &Request) -> Response {
        if !really_local(&req.remote, req) {
            return crate::http::jerr(403, "local-only");
        }
        let b = req.body_obj();
        let (slot, url) = (b.get("slot").as_str().unwrap_or("").to_string(), b.get("url").as_str().unwrap_or("").to_string());
        match self.addresses.register(&slot, &url) {
            Ok(()) => {
                // Never the address itself: a tunnel's name is what lets a stranger in.
                self.log_event("address", &format!("{} address {}", slot, if url.is_empty() { "removed" } else { "registered" }), "", "");
                Response::json(200, &Value::Obj(Obj::new().with("ok", true)))
            }
            Err(e) => crate::http::jerr(400, e),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::json;
    use crate::limits::hash_token;
    use crate::transport::tests::{frames, msg, test_core, test_peer};

    struct H(Vec<(&'static str, &'static str)>);
    impl Headers for H {
        fn header(&self, name: &str) -> Option<&str> {
            self.0.iter().find(|(k, _)| *k == name).map(|(_, v)| *v)
        }
    }

    const NONCE: &str = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";
    const OWN: &str = "ws://192.168.1.20:8090";

    /// A server with one member in one session, and that member's token.
    fn with_member(name: &str) -> (Core, String) {
        let mut c = test_core(name);
        let tok = crate::limits::new_token();
        let mut r = crate::session::ClientRecord::fresh();
        r.token_hash = hash_token(&tok);
        r.seat_key = seat_key(&tok);
        c.sessions.get_or_create("sess_a").clients.set("cli_ann", r);
        let mut bare = crate::session::ClientRecord::fresh();
        bare.token_hash = hash_token("a 0.7.0 seat");
        c.sessions.get_or_create("sess_a").clients.set("cli_old", bare);
        c.persist_meta("sess_a");
        (c, tok)
    }

    fn ask(c: &mut Core, direct: Option<&str>, url: &str, sid: &str, cid: &str) -> Value {
        let (pid, out) = test_peer(c);
        let p = c.peers.get_mut(&pid).unwrap();
        p.direct_url = direct.map(String::from);
        p.addr = format!("10.9.{}.{}", pid / 250, pid % 250);
        msg(c, pid, &format!(r#"{{"v":1,"kind":"seat.prove","sessionId":"{sid}","clientId":"{cid}","url":"{url}","nonce":"{NONCE}","reqId":"r1"}}"#));
        let p = &c.peers[&pid];
        assert!(p.listen_id.is_none() && p.client_id.is_none() && p.session_id.is_none(), "asking seats nobody");
        let mut f = frames(&out);
        assert_eq!(f.len(), 1);
        f.remove(0)
    }

    fn good(f: &Value, tok: &str, url: &str, sid: &str, cid: &str) -> bool {
        proof(&seat_key(tok), url, sid, cid, NONCE, f.str_of("serverNonce").unwrap()) == f.str_of("proof").unwrap()
    }

    #[test]
    fn a_seat_is_proven_at_its_own_address_and_every_refusal_looks_the_same() {
        let (mut c, tok) = with_member("seat-prove");
        let f = ask(&mut c, Some(OWN), OWN, "sess_a", "cli_ann");
        assert!(good(&f, &tok, OWN, "sess_a", "cli_ann"), "the member's own server");
        let shape = |f: &Value| f.as_obj().unwrap().iter().map(|(k, v)| (k.to_string(), v.as_str().map(|s| s.len()))).collect::<Vec<_>>();
        let want = shape(&f);
        for (what, direct, url, sid, cid) in [
            ("an address that is not ours", Some(OWN), "ws://192.168.1.66:8090", "sess_a", "cli_ann"),
            ("no direct connection", None, OWN, "sess_a", "cli_ann"),
            ("another session", Some(OWN), OWN, "sess_b", "cli_ann"),
            ("another member", Some(OWN), OWN, "sess_a", "cli_bob"),
            ("a seat of 0.7.0, no key yet", Some(OWN), OWN, "sess_a", "cli_old"),
        ] {
            let f = ask(&mut c, direct, url, sid, cid);
            assert!(!good(&f, &tok, url, sid, cid), "{what}");
            assert_eq!(f.str_of("kind"), Some("seat.proof"), "{what}");
            let got = shape(&f);
            assert_eq!(got.iter().map(|x| &x.0).collect::<Vec<_>>(), want.iter().map(|x| &x.0).collect::<Vec<_>>(), "{what}");
            assert_eq!((f.str_of("proof").unwrap().len(), f.str_of("serverNonce").unwrap().len()), (64, 64), "{what}");
        }
        // The same question twice: no refusal is given away by an answer that repeats.
        let (a, b) = (ask(&mut c, None, OWN, "sess_a", "cli_ann"), ask(&mut c, None, OWN, "sess_a", "cli_ann"));
        assert_ne!(a.str_of("proof"), b.str_of("proof"));
        let _ = std::fs::remove_dir_all(&c.o.data_dir);
    }

    #[test]
    fn a_session_on_disk_proves_its_seats_without_being_loaded() {
        let (mut c, tok) = with_member("seat-disk");
        c.sessions.close("sess_a");
        c.held = Default::default();
        c.held_build();
        let f = ask(&mut c, Some(OWN), OWN, "sess_a", "cli_ann");
        assert!(good(&f, &tok, OWN, "sess_a", "cli_ann"));
        assert!(c.sess("sess_a").is_none(), "asking loads nothing");
        c.drop_session("sess_a", "");
        c.held_gone("sess_a");
        assert!(!good(&ask(&mut c, Some(OWN), OWN, "sess_a", "cli_ann"), &tok, OWN, "sess_a", "cli_ann"), "a closed session has no seats");
        let _ = std::fs::remove_dir_all(&c.o.data_dir);
    }

    #[test]
    fn a_registered_tunnel_counts_until_another_takes_its_place() {
        let (mut c, tok) = with_member("seat-tunnel");
        let (one, two) = ("wss://one-two.trycloudflare.com", "wss://three-four.trycloudflare.com");
        let proven = |c: &mut Core, u: &str| good(&ask(c, None, u, "sess_a", "cli_ann"), &tok, u, "sess_a", "cli_ann");
        assert!(!proven(&mut c, one));
        c.addresses.register("tunnel", "https://One-Two.trycloudflare.com:443/").unwrap();
        assert!(proven(&mut c, one));
        c.addresses.register("tunnel", two).unwrap();
        assert!(!proven(&mut c, one) && proven(&mut c, two), "the old tunnel's name may be somebody else's by now");
        c.addresses.register("tunnel", "").unwrap();
        assert!(!proven(&mut c, two));
        assert_eq!(c.addresses.register("other", one), Err("bad-slot"));
        assert_eq!(c.addresses.register("tunnel", "nonsense"), Err("bad-url"));
        c.addresses.fixed = public_urls("https://eem.example.org, ftp://x").0;
        assert!(proven(&mut c, "wss://eem.example.org"));
        let _ = std::fs::remove_dir_all(&c.o.data_dir);
    }

    #[test]
    fn a_private_address_is_ours_only_for_its_own_network() {
        let url = |r: &str, l: &str, h: Vec<(&'static str, &'static str)>| direct_url(r.parse().unwrap(), l.parse().unwrap(), &H(h));
        assert_eq!(url("192.168.1.7", "192.168.1.20:8090", vec![]).as_deref(), Some(OWN));
        assert_eq!(url("::ffff:192.168.1.7", "[::ffff:192.168.1.20]:8090", vec![]).as_deref(), Some(OWN));
        // The relay: somebody else's 192.168.1.20, coming in through this one's port forward.
        assert_eq!(url("81.2.69.142", "192.168.1.20:8090", vec![]), None, "a public caller at a private address");
        assert_eq!(url("10.0.0.5", "192.168.1.20:8090", vec![]), None, "another private block");
        assert_eq!(url("127.0.0.1", "192.168.1.20:8090", vec![]), None);
        assert_eq!(url("192.168.1.7", "192.168.1.20:8090", vec![("x-forwarded-for", "1.2.3.4")]), None, "a proxy in between");
        assert_eq!(url("127.0.0.1", "127.0.0.1:8090", vec![]).as_deref(), Some("ws://127.0.0.1:8090"));
        assert_eq!(url("127.0.0.1", "127.0.0.1:8090", vec![("cf-ray", "x")]), None, "the tunnel's own socket");
        assert_eq!(url("81.2.69.142", "51.15.0.9:80", vec![]).as_deref(), Some("ws://51.15.0.9"), "a public address is one machine's");
        assert_eq!(url("81.2.69.142", "198.18.0.1:8090", vec![]), None);
        assert_eq!(url("2001:db8::1", "[2001:db8::2]:8090", vec![]), None, "the game dials no IPv6");
    }

    #[test]
    fn an_address_has_one_spelling() {
        for (raw, want) in [
            ("HTTPS://Eem.Example.org:443/", Some("wss://eem.example.org")),
            ("ws://h:80", Some("ws://h")),
            ("ws://h:443/Path//", Some("ws://h:443/Path")),
            ("ws://h:08090", Some("ws://h:8090")),
            ("wss://h.:443", Some("wss://h.")),
            ("ws://user@h", None),
            ("ws://h?x", None),
            ("ws://h#x", None),
            ("ws://[::1]:8090", None),
            ("ws://h:0", None),
            ("ws://h:99999", None),
            ("ws://h:", None),
            ("ws://", None),
            ("ws://\u{435}em.org", None),
            ("eem.example.org", None),
        ] {
            assert_eq!(canonical(raw).as_deref(), want, "{raw}");
        }
        // A question in another spelling is not repaired into one of ours.
        let (mut c, tok) = with_member("seat-spelling");
        for u in ["ws://192.168.1.20:8090/", "WS://192.168.1.20:8090", "ws://192.168.1.20.:8090", "ws://192.168.001.20:8090"] {
            let f = ask(&mut c, Some(OWN), u, "sess_a", "cli_ann");
            assert!(!good(&f, &tok, OWN, "sess_a", "cli_ann") && !good(&f, &tok, u, "sess_a", "cli_ann"), "{u}");
        }
        let _ = std::fs::remove_dir_all(&c.o.data_dir);
    }

    #[test]
    fn questions_are_counted_whatever_their_answer() {
        let (mut c, _) = with_member("seat-rate");
        for cid in ["cli_ann", "cli_nobody"] {
            let (pid, out) = test_peer(&mut c);
            c.peers.get_mut(&pid).unwrap().addr = format!("addr-{cid}");
            for _ in 0..PROVE_PER_MIN + 2 {
                msg(&mut c, pid, &format!(r#"{{"v":1,"kind":"seat.prove","sessionId":"sess_a","clientId":"{cid}","url":"{OWN}","nonce":"{NONCE}"}}"#));
            }
            let f = frames(&out);
            assert_eq!(f.iter().filter(|f| f.str_of("kind") == Some("seat.proof")).count(), PROVE_PER_MIN as usize, "{cid}");
            assert_eq!(f.iter().filter(|f| f.str_of("code") == Some("rate-limited")).count(), 2, "{cid}");
        }
        let _ = std::fs::remove_dir_all(&c.o.data_dir);
    }

    /// The extension's self-test reads the same file.
    #[test]
    fn the_proof_matches_the_shared_vectors() {
        let raw = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../tests/fixtures/seat_proof.json")).unwrap();
        let v = json::parse(&raw).unwrap();
        let rows = v.get("vectors").as_arr().unwrap();
        assert!(!rows.is_empty());
        for r in rows {
            let s = |k: &str| r.str_of(k).unwrap();
            assert_eq!(seat_key(s("token")), s("key"));
            assert_eq!(proof(s("key"), s("url"), s("sessionId"), s("clientId"), s("nonce"), s("serverNonce")), s("proof"), "{}", s("url"));
        }
        for r in v.get("urls").as_arr().unwrap() {
            let r = r.as_arr().unwrap();
            assert_eq!(canonical(r[0].as_str().unwrap()).unwrap_or_default(), r[1].as_str().unwrap(), "{:?}", r[0]);
        }
    }
}
