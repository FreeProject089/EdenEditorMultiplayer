//! Every reader of outside input in this crate, fed random bytes and cuts of good input: an error or
//! a result, never a panic. The app that links this crate is built with panic = "abort": one panic
//! on a file or a reply closes it.
use eem_common::{json, names, report, text};

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    /// `len` characters, half the rounds from `alphabet` (to reach deep), half any char.
    fn text(&mut self, len: usize, alphabet: &[char], any: bool) -> String {
        (0..len)
            .map(|_| {
                let x = self.next();
                if any {
                    char::from_u32((x % 0x11_0000) as u32).unwrap_or('\u{fffd}')
                } else {
                    alphabet[(x % alphabet.len() as u64) as usize]
                }
            })
            .collect()
    }
}

fn cuts(s: &str) -> impl Iterator<Item = &str> {
    (0..=s.len()).filter(move |i| s.is_char_boundary(*i)).map(move |i| &s[..i])
}

#[test]
fn json_never_panics() {
    let good = r#"{"a":[1,-2.5e3,"x\u00e9\n",true,false,null,{"b":{}}],"c":"\ud83d\ude00"}"#;
    for c in cuts(good) {
        let _ = json::parse(c);
    }
    let alpha: Vec<char> = "{}[]\":,0123456789.eE-+truefalsenull \\u/bfnrt\u{e9}".chars().collect();
    let mut r = Rng(0x9e37_79b9_7f4a_7c15);
    for round in 0..6000 {
        let t = r.text(round % 120, &alpha, round % 3 == 0);
        let _ = json::parse(&t);
    }
    // Deep nesting is refused or read, not a stack overflow (that aborts too).
    for n in [64, 512, 4096, 100_000] {
        let _ = json::parse(&"[".repeat(n));
        let _ = json::parse(&format!("{}{}", "[".repeat(n), "]".repeat(n)));
        let _ = json::parse(&"{\"a\":".repeat(n));
    }
}

#[test]
fn report_readers_never_panic() {
    let hosting = r#"{"owner":"app","server":{"state":"running","port":8090,"tokenFile":"C:\\x\\admin.token"},"tunnel":{"url":"https://a.trycloudflare.com"}}"#;
    let intent = r#"{"role":"join","serverUrl":"ws://127.0.0.1:8090","code":"ABC-123","ticket":"t"}"#;
    let rpt = "11:00:00 [EEM] hello\n11:00:01 Error in expression <x>\n 11:00:02   Error position: <x>\n";
    let mut sc = report::Scrubber::new(&["secretvalue".to_string()], Some("player"), "salt");
    for c in cuts(hosting) {
        let _ = report::project_hosting(c, &mut sc);
    }
    for c in cuts(intent) {
        let _ = report::project_intent(c, &mut sc);
    }
    for c in cuts(rpt) {
        let _ = report::trim_rpt(c);
    }
    let alpha: Vec<char> = "{}[]\":,0123456789abcdefABCDEF \n\r\t:/\\.-_@eemaipdv=#&?%secretvalueplayerC:\\Users\\".chars().collect();
    let mut r = Rng(0x2545_f491_4f6c_dd1d);
    for round in 0..4000 {
        let t = r.text(round % 300, &alpha, round % 2 == 0);
        let _ = sc.text(&t);
        let _ = sc.line(&t);
        let _ = report::trim_rpt(&t);
        let _ = report::project_hosting(&t, &mut sc);
        let _ = report::project_intent(&t, &mut sc);
        let _ = names::entry_problem(&t);
        let _ = text::line(&t, (round % 90) as usize);
    }
    for ms in [i64::MIN, -1, 0, 1, i64::MAX, 253_402_300_799_999, 253_402_300_800_000] {
        let _ = report::civil(ms);
        let _ = report::iso_utc(ms);
    }
}
