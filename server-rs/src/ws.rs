//! RFC 6455 framing: the server side of server.ts (handshake key, client frame parser, server frame
//! encoder, `frag` splitting).

use crate::crypto;
use crate::json::{self, Obj, Value};

pub const WS_GUID: &str = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

pub fn accept_key(key: &str) -> String {
    crypto::base64(&crypto::sha1(format!("{key}{WS_GUID}").as_bytes()))
}

#[derive(Debug, PartialEq)]
pub struct Frame {
    pub opcode: u8,
    pub fin: bool,
    pub data: Vec<u8>,
}

#[derive(Debug, PartialEq)]
pub enum Parsed {
    /// A whole frame and the number of bytes it used.
    Frame(Frame, usize),
    /// More bytes needed.
    Incomplete,
    Error(&'static str),
}

/// Parse one client frame from the front of `buf`. A declared length above `cap` is an error as soon
/// as the header is read, so a header claiming 2^40 bytes never makes the buffer grow.
pub fn parse_client_frame(buf: &[u8], cap: usize) -> Parsed {
    if buf.len() < 2 {
        return Parsed::Incomplete;
    }
    let b0 = buf[0];
    let b1 = buf[1];
    let fin = b0 & 0x80 != 0;
    let opcode = b0 & 0x0f;
    let masked = b1 & 0x80 != 0;
    let mut len = (b1 & 0x7f) as u64;
    let mut off = 2usize;
    if len == 126 {
        if buf.len() < 4 {
            return Parsed::Incomplete;
        }
        len = u16::from_be_bytes([buf[2], buf[3]]) as u64;
        off = 4;
    } else if len == 127 {
        if buf.len() < 10 {
            return Parsed::Incomplete;
        }
        let mut b = [0u8; 8];
        b.copy_from_slice(&buf[2..10]);
        let big = u64::from_be_bytes(b);
        if big > cap as u64 {
            return Parsed::Error("frame-too-large");
        }
        len = big;
        off = 10;
    }
    if len > cap as u64 {
        return Parsed::Error("frame-too-large");
    }
    if !masked {
        return Parsed::Error("unmasked-client-frame");
    }
    if opcode >= 0x8 && (len > 125 || !fin) {
        return Parsed::Error("bad-control-frame");
    }
    let len = len as usize;
    if buf.len() < off + 4 + len {
        return Parsed::Incomplete;
    }
    let mask = [buf[off], buf[off + 1], buf[off + 2], buf[off + 3]];
    let data: Vec<u8> = buf[off + 4..off + 4 + len].iter().enumerate().map(|(i, b)| b ^ mask[i % 4]).collect();
    Parsed::Frame(Frame { opcode, fin, data }, off + 4 + len)
}

pub fn encode_frame(opcode: u8, data: &[u8]) -> Vec<u8> {
    let len = data.len();
    let mut out = Vec::with_capacity(len + 10);
    out.push(0x80 | opcode);
    if len < 126 {
        out.push(len as u8);
    } else if len < 65536 {
        out.push(126);
        out.extend_from_slice(&(len as u16).to_be_bytes());
    } else {
        out.push(127);
        out.extend_from_slice(&(len as u64).to_be_bytes());
    }
    out.extend_from_slice(data);
    out
}

pub fn encode_text(text: &str) -> Vec<u8> {
    encode_frame(0x1, text.as_bytes())
}

/// Split one JSON text into `frag` frames; concatenating the `part`s in `i` order gives the text.
/// Parts are 3200 UTF-16 units and never end inside a surrogate pair. 3200 is not arbitrary: even
/// if every character needs a two-character JSON escape, the `frag` frame stays under the 7000
/// characters at which the server starts fragmenting (docs/dev/protocol.md, `frag`).
/// Same sizes as Node's fragmentText, counted in UTF-16 like JS strings.
pub fn fragment_text(text: &str) -> Vec<String> {
    let frag_id = crate::sys::random_hex(6);
    let size = 3200usize;
    let mut parts: Vec<&str> = Vec::new();
    let mut start = 0usize;
    let mut units = 0usize;
    for (i, c) in text.char_indices() {
        let u = c.len_utf16();
        if units + u > size {
            parts.push(&text[start..i]);
            start = i;
            units = 0;
        }
        units += u;
    }
    if start < text.len() || parts.is_empty() && !text.is_empty() {
        parts.push(&text[start..]);
    }
    let n = parts.len();
    parts
        .iter()
        .enumerate()
        .map(|(i, p)| {
            json::stringify(&Value::Obj(
                Obj::new().with("v", 1).with("kind", "frag").with("fragId", frag_id.as_str()).with("i", i).with("n", n).with("part", *p),
            ))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mask(op: u8, fin: bool, payload: &[u8]) -> Vec<u8> {
        let m = [1u8, 2, 3, 4];
        let mut out = vec![(if fin { 0x80 } else { 0 }) | op];
        let len = payload.len();
        if len < 126 {
            out.push(0x80 | len as u8);
        } else if len < 65536 {
            out.push(0x80 | 126);
            out.extend_from_slice(&(len as u16).to_be_bytes());
        } else {
            out.push(0x80 | 127);
            out.extend_from_slice(&(len as u64).to_be_bytes());
        }
        out.extend_from_slice(&m);
        out.extend(payload.iter().enumerate().map(|(i, b)| b ^ m[i % 4]));
        out
    }

    #[test]
    fn parses_masked_frames() {
        let f = mask(1, true, b"hello");
        match parse_client_frame(&f, 1024) {
            Parsed::Frame(fr, used) => {
                assert_eq!(fr.data, b"hello");
                assert_eq!(used, f.len());
                assert!(fr.fin);
            }
            other => panic!("{other:?}"),
        }
        let big = vec![b'x'; 70000];
        let f = mask(1, true, &big);
        assert!(matches!(parse_client_frame(&f, 1 << 20), Parsed::Frame(_, _)));
    }

    #[test]
    fn truncated_frames_wait() {
        let f = mask(1, true, &vec![b'x'; 300]);
        for cut in [0, 1, 2, 3, 5, 7, 100, f.len() - 1] {
            assert_eq!(parse_client_frame(&f[..cut], 1024), Parsed::Incomplete, "cut {cut}");
        }
    }

    #[test]
    fn hostile_headers_are_refused() {
        // 2^40 bytes declared: refused from the header alone.
        let mut h = vec![0x81u8, 0x80 | 127];
        h.extend_from_slice(&(1u64 << 40).to_be_bytes());
        assert_eq!(parse_client_frame(&h, 1 << 20), Parsed::Error("frame-too-large"));
        let mut h = vec![0x81u8, 0x80 | 126];
        h.extend_from_slice(&(5000u16).to_be_bytes());
        assert_eq!(parse_client_frame(&h, 4000), Parsed::Error("frame-too-large"));
        // Unmasked client frame.
        assert_eq!(parse_client_frame(&[0x81, 0x02, b'h', b'i'], 1024), Parsed::Error("unmasked-client-frame"));
        // Fragmented or long control frame.
        assert_eq!(parse_client_frame(&mask(0x9, false, b""), 1024), Parsed::Error("bad-control-frame"));
        assert_eq!(parse_client_frame(&mask(0x9, true, &[0u8; 126]), 1024), Parsed::Error("bad-control-frame"));
    }

    #[test]
    fn invalid_utf8_is_replaced_not_fatal() {
        // Node decodes text frames with Buffer.toString('utf8'), which substitutes U+FFFD.
        let bad: &[u8] = b"{\"v\":1,\"kind\":\"\xff\xfe\xc3\"}";
        let f = mask(1, true, bad);
        let Parsed::Frame(fr, _) = parse_client_frame(&f, 1024) else { panic!() };
        let text = String::from_utf8_lossy(&fr.data).into_owned();
        let v = json::parse(&text).unwrap();
        assert!(v.str_of("kind").unwrap().chars().all(|c| c == '\u{fffd}'));
        let cut = mask(1, true, b"{\"a\":\"\xe2\x82");
        let Parsed::Frame(fr, _) = parse_client_frame(&cut, 1024) else { panic!() };
        assert!(json::parse(&String::from_utf8_lossy(&fr.data)).is_err());
    }

    #[test]
    fn oversize_lengths() {
        let mut h = vec![0x81u8, 0x80 | 127];
        h.extend_from_slice(&u64::MAX.to_be_bytes());
        assert!(matches!(parse_client_frame(&h, 1 << 20), Parsed::Error(_)));
        let f = mask(1, true, &vec![b'x'; 2000]);
        assert_eq!(parse_client_frame(&f, 1000), Parsed::Error("frame-too-large"));
        // A 16-bit length over the cap is refused before the payload arrives.
        assert_eq!(parse_client_frame(&f[..4], 1000), Parsed::Error("frame-too-large"));
    }

    #[test]
    fn encodes_lengths() {
        assert_eq!(encode_text("hi"), vec![0x81, 2, b'h', b'i']);
        assert_eq!(&encode_text(&"x".repeat(200))[..4], &[0x81, 126, 0, 200]);
        assert_eq!(&encode_text(&"x".repeat(70000))[..2], &[0x81, 127]);
    }

    #[test]
    fn fragments_reassemble() {
        let text = format!("{{\"a\":\"{}😀{}\"}}", "é".repeat(4000), "z".repeat(3199));
        let parts = fragment_text(&text);
        assert!(parts.len() >= 3);
        let mut whole = String::new();
        for (i, p) in parts.iter().enumerate() {
            let v = json::parse(p).unwrap();
            assert_eq!(v.get("i").as_int(), Some(i as i64));
            assert_eq!(v.get("n").as_int(), Some(parts.len() as i64));
            assert!(json::js_len(v.str_of("part").unwrap()) <= 3200);
            whole.push_str(v.str_of("part").unwrap());
        }
        assert_eq!(whole, text);
    }
}
