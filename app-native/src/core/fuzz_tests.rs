//! Every reader of outside input in the app (files on this PC, a server's replies, a mod's files, a
//! zip), fed random bytes and every cut of a good input: an error or a result, never a panic. The app
//! is built with panic = "abort", so a panic on one odd file closes it. net.rs, update.rs (zip) and
//! session_file.rs have their own such tests beside their readers.
use eem_common::json::{self, Value};
use std::path::Path;

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn bytes(&mut self, len: usize, alphabet: &[u8], any: bool) -> Vec<u8> {
        (0..len).map(|_| { let x = self.next(); if any { x as u8 } else { alphabet[(x % alphabet.len() as u64) as usize] } }).collect()
    }
}

/// Each cut of `good`, `good` with each byte flipped, then `rounds` random inputs: half from
/// `alphabet`, half any byte, each also after `prefix` (so the reader gets past its magic).
fn hammer(good: &[u8], prefix: &[u8], alphabet: &[u8], rounds: usize, seed: u64, f: &mut dyn FnMut(&[u8])) {
    for n in 0..=good.len() {
        f(&good[..n]);
    }
    for n in 0..good.len() {
        let mut g = good.to_vec();
        g[n] ^= 0xff;
        f(&g);
    }
    let mut r = Rng(seed);
    for round in 0..rounds {
        let b = r.bytes(round % 400, alphabet, round % 2 == 1);
        f(&b);
        let mut p = prefix.to_vec();
        p.extend_from_slice(&b);
        f(&p);
    }
}

fn text(b: &[u8]) -> String {
    String::from_utf8_lossy(b).into_owned()
}

#[test]
fn pbo_headers_and_configs_never_panic() {
    let mut pbo = b"\0sreV\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0prefix\0eem\0\0".to_vec();
    for (n, data) in [("config.cpp", &b"class CfgPatches { class x { units[] = {\"a\", 1, 2.5}; }; };"[..]), ("x.sqf", &b"hint 1;"[..])] {
        pbo.extend_from_slice(n.as_bytes());
        pbo.push(0);
        for v in [0u32, data.len() as u32, 0, 0, data.len() as u32] {
            pbo.extend_from_slice(&v.to_le_bytes());
        }
        let _ = data;
    }
    pbo.extend_from_slice(&[0u8; 21]);
    hammer(&pbo, b"\0sreV\0", b"\0sreVconfig.cpp\x01\xff", 3000, 11, &mut |b| {
        let _ = super::pbo::header(&mut std::io::Cursor::new(b));
    });
    let cfg = b"class CfgMods { class EEM { versionStr = \"0.7.0\"; list[] = {1, -2e3, \"x\", {}}; }; }; class B: A { x = __EVAL(1); y[] += {2}; };";
    let alpha = b"class {};=[]\":,+-0123456789.eE#define __EVAL() \n\r\t/*/x\\";
    hammer(cfg, b"\0raP", alpha, 4000, 12, &mut |b| {
        let _ = super::pbo::parse_config(b);
    });
    let mut rap = b"\0raP\0\0\0\0\x08\0\0\0".to_vec();
    rap.extend_from_slice(&[0, 0, 0, 0, 1, 0]);
    hammer(&rap, b"\0raP\0\0\0\0\x08\0\0\0", &[0, 1, 2, 3, 4, 5, 0x80, 0xff, b'a', b'\0'], 4000, 13, &mut |b| {
        let _ = super::pbo::parse_config(b);
    });
}

#[test]
fn images_never_panic() {
    hammer(super::png::LOGO_128, b"\x89PNG\r\n\x1a\n", b"\0\x01IHDRIDATIEND\xff", 1500, 21, &mut |b| {
        let _ = super::png::decode(b);
    });
    // A PAA: type tag (DXT1, DXT5, ARGB), tagged blocks, the mip table, then a mip.
    let mut paa = vec![0x01, 0xff];
    paa.extend_from_slice(b"GGATCGVA");
    paa.extend_from_slice(&4u32.to_le_bytes());
    paa.extend_from_slice(&[1, 2, 3, 4]);
    paa.extend_from_slice(&[4, 0, 4, 0, 8, 0, 0]);
    paa.extend_from_slice(&[0u8; 8]);
    paa.extend_from_slice(&[0, 0, 0, 0]);
    for tag in [&[0x01u8, 0xff][..], &[0x05, 0xff], &[0x44, 0x44], &[0x55, 0x15], &[0x80, 0x80]] {
        hammer(&paa, tag, &[0, 1, 4, 8, 0x80, 0xff, b'G', b'A', b'T'], 1500, 22, &mut |b| {
            let _ = super::paa::decode(b, 256);
            let _ = super::paa::decode(b, 1);
        });
    }
}

#[test]
fn presets_and_mod_lists_never_panic() {
    let html = br#"<?xml version="1.0"?><html><head><meta name="arma:Type" content="preset" /><meta name="arma:PresetName" content="Ops &amp; more" /></head><body><table><tr data-type="ModContainer"><td data-type="DisplayName">CBA_A3</td><td><a href="https://steamcommunity.com/sharedfiles/filedetails/?id=450814997" data-type="Link">x</a></td></tr><tr data-type="DlcContainer"><td data-type="DisplayName">Contact</td><td><a href="https://store.steampowered.com/app/1021790">y</a></td></tr></table></body></html>"#;
    let alpha = b"<>/=\"' &;#x0123456789abcdefamp;lt;tr td a href?id=data-type ModContainerDisplayName\n";
    hammer(html, b"<html><table><tr data-type=\"ModContainer\">", alpha, 3000, 31, &mut |b| {
        let _ = super::preset::read_html(b);
        let t = text(b);
        let _ = super::mods::parse_preset(&t);
        let _ = super::mods::decode_entities(&t);
        let _ = super::missions::decode_uri(&t);
    });
    let p2 = br#"{"version":2,"name":"Ops","mods":[{"id":"steam:450814997","name":"CBA"},{"id":"local:C:\\mods\\@x","name":"x"}],"dlcs":["1021790"]}"#;
    hammer(p2, b"{\"mods\":[", b"{}[]\":,0123456789steam:local:\\idnameversiondlcs ", 3000, 32, &mut |b| {
        let _ = super::preset::read_preset2(&text(b), "Ops");
    });
    // Steam's files: libraryfolders.vdf and appworkshop_107410.acf; a mod's mod.cpp and meta.cpp.
    let vdf = b"\"libraryfolders\" { \"0\" { \"path\" \"C:\\\\Steam\" } \"1\" { \"path\" \"D:\\\\Lib\" } }\n\"WorkshopItemDetails\" { \"450814997\" { \"timeupdated\" \"1700000000\" \"manifest\" \"12\" } } name = \"CBA\"; publishedid = 450814997; \xc4\xb0";
    hammer(vdf, b"\"WorkshopItemDetails\" { \"450814997\" {", b"\"{} path\\:Workshop450814997timeupdatedmanifest=;name\xc4\xb0", 3000, 33, &mut |b| {
        let t = text(b);
        let _ = super::game::vdf_paths(&t);
        let _ = super::moddetail::acf_item(&t, "450814997");
        let _ = super::moddetail::cpp_field(&t, "name");
    });
    // %XX escapes cut in the middle of a character.
    for s in ["%", "%e", "%e9", "%C3", "%C3%", "%C3%A", "%F0%9F%98", "%ZZ", "a%2", "%%%%"] {
        let _ = super::missions::decode_uri(s);
    }
    for s in ["&", "&#", "&#x", "&#x110000;", "&#99999999999999999999;", "&#xFFFFFFFFFF;", "&amp", "&#55296;"] {
        let _ = super::mods::decode_entities(s);
    }
}

#[test]
fn json_shaped_files_and_replies_never_panic() {
    let release = br#"{"tag_name":"v0.7.0","name":"0.7.0","body":"notes","prerelease":false,"draft":false,"assets":[{"name":"EEM-0.7.0.zip","browser_download_url":"https://github.com/x/y/releases/download/v0.7.0/EEM-0.7.0.zip","size":123,"digest":"sha256:0000000000000000000000000000000000000000000000000000000000000000"}]}"#;
    let index = br#"{"schema":1,"addons":[{"id":"x","name":"X","workshopId":"450814997","for":["@CBA_A3"],"status":"official","url":"https://github.com/x/y"}]}"#;
    let required = br#"[{"key":"@CBA_A3","name":"CBA","workshopId":"450814997"},"@ace",{"workshopId":12}]"#;
    let alpha = b"{}[]\":,0123456789.-tag_namev0.7.assetsnamebrowser_download_urlhttps://sizedigestsha256addonsidworkshopIdfor@";
    let mut f = |b: &[u8]| {
        let t = text(b);
        let v = json::parse(&t).unwrap_or(Value::Null);
        let _ = super::update::parse_release(&v);
        let _ = super::mods::parse_required(&v);
        let _ = super::compat::parse(&t, Path::new("index.json"));
        let _ = super::update::parse_version(&t);
        let _ = super::update::sums_entry(&t, "EEM-0.7.0.zip");
        let _ = super::tunnel::parse_pin(&t);
        let _ = super::url::Url::parse(&t);
        let _ = super::url::openable(&t);
        let _ = super::console::me(&v);
        let _ = super::console::live(&v);
        let _ = super::console::accounts(&v);
        let _ = super::console::marks(&v);
        let _ = super::console::renamed(&v);
        let _ = super::admin::git(&v);
    };
    hammer(release, b"{\"assets\":[", alpha, 2000, 41, &mut f);
    hammer(index, b"{\"addons\":[", alpha, 2000, 42, &mut f);
    hammer(required, b"[", alpha, 2000, 43, &mut f);
    for v in ["", ".", "0.", "v", "1.2.3.4.5", "99999999999.1", "0.7.0-rc.1+x", "\u{663}.1", "-1.0"] {
        let _ = super::update::parse_version(v);
    }
}

#[test]
fn markdown_never_panics() {
    let md = "# Title\n\n- [a](b.md#c) **bold** `code`\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```\nx\n```\n> note\n![img](x.png)\n<a id=\"x\"></a>\n";
    let alpha = b"#-*_`[]()!|>:\n <a id=\"\"></a>.md1.\\";
    hammer(md.as_bytes(), b"| a |\n|", alpha, 4000, 51, &mut |b| {
        let _ = super::markdown::parse(&text(b));
    });
}

#[test]
fn files_on_this_pc_never_panic() {
    // Each file the app reads at start, written with random content: a default comes back.
    let d = std::env::temp_dir().join(format!("eem-native-fuzzfiles-{}", super::sys::random_hex(4)));
    std::fs::create_dir_all(&d).unwrap();
    let mut r = Rng(61);
    let alpha = b"{}[]\":,0123456789.-truefalsenullportstateownerserverarmaDirnamecolor\\";
    for round in 0..300 {
        let b = r.bytes(round % 300, alpha, round % 2 == 1);
        for f in ["launcher-settings.json", "launcher-identity.json", "app-native.json", "launcher-mods.json", "last-launch.json", "admin-remote.json"] {
            std::fs::write(d.join(f), &b).unwrap();
        }
        let _ = super::settings::read_settings(&d);
        let _ = super::settings::read_identity(&d);
        let _ = super::settings::read_prefs(&d);
        let _ = super::mods::read_state(&d);
        let _ = super::launch::read_last_launch(&d);
        std::fs::write(d.join("cache.json"), &b).unwrap();
        let _ = super::tunnel::read_cache(&d.join("cache.json"));
        let store = super::hosting::Store::new(d.join("h"));
        std::fs::create_dir_all(d.join("h")).unwrap();
        std::fs::write(store.file(), &b).unwrap();
        let _ = store.read();
    }
    let _ = std::fs::remove_dir_all(&d);
}
