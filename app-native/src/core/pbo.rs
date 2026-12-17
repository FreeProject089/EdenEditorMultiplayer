//! PBO files read without unpacking: the header (file names) and the root config, rapified (config.bin)
//! or text (config.cpp). Nothing in a PBO is run; sizes are capped so a hostile file cannot exhaust memory.
use std::io::{BufRead, Read, Seek, SeekFrom};
use std::path::Path;

const HEADER_MAX: usize = 4 * 1024 * 1024;
const CONFIG_MAX: u64 = 8 * 1024 * 1024;
/// "Vers" as packing method: the first, nameless header entry that opens the property list
/// (prefix, product, ...), a run of strings closed by an empty one.
const VERS: u32 = 0x5665_7273;

pub struct Entry {
    pub name: String,
    pub packing: u32,
    pub size: u32,
}

fn cstr(r: &mut impl BufRead, budget: &mut usize) -> Option<String> {
    let mut v = Vec::new();
    let n = r
        .take((*budget).min(1024) as u64)
        .read_until(0, &mut v)
        .ok()?;
    *budget = budget.checked_sub(n)?;
    if v.last() != Some(&0) {
        return None;
    }
    v.pop();
    Some(v.iter().map(|&c| c as char).collect())
}

fn u32le(r: &mut impl Read, budget: &mut usize) -> Option<u32> {
    let mut b = [0u8; 4];
    r.read_exact(&mut b).ok()?;
    *budget = budget.checked_sub(4)?;
    Some(u32::from_le_bytes(b))
}

/// The file list of a PBO and the offset where the data starts.
pub fn header(r: &mut (impl BufRead + Seek)) -> Option<(Vec<Entry>, u64)> {
    let mut budget = HEADER_MAX;
    let mut out = Vec::new();
    loop {
        // Each entry: name, then packing, original size, reserved, timestamp, data size.
        // A nameless entry ends the list, unless it is the leading "Vers" one.
        let name = cstr(r, &mut budget)?;
        let v: Vec<u32> = (0..5)
            .map(|_| u32le(r, &mut budget))
            .collect::<Option<_>>()?;
        if name.is_empty() {
            if v[0] == VERS && out.is_empty() {
                while cstr(r, &mut budget).map(|s| !s.is_empty())? {}
                continue;
            }
            break;
        }
        out.push(Entry {
            name,
            packing: v[0],
            size: v[4],
        });
        if out.len() > 100_000 {
            return None;
        }
    }
    let pos = r.stream_position().ok()?;
    Some((out, pos))
}

/// The root config of a PBO, as stored (rapified or text). None when it is absent, packed or too large.
pub fn root_config(file: &Path) -> Option<Vec<u8>> {
    let f = std::fs::File::open(file).ok()?;
    let mut r = std::io::BufReader::new(f);
    let (entries, mut pos) = header(&mut r)?;
    // The data blocks follow the header in the same order, back to back.
    for e in entries {
        let lower = e.name.to_ascii_lowercase();
        if (lower == "config.bin" || lower == "config.cpp")
            && e.packing == 0
            && (e.size as u64) <= CONFIG_MAX
        {
            let mut data = vec![0u8; e.size as usize];
            r.seek(SeekFrom::Start(pos)).ok()?;
            r.read_exact(&mut data).ok()?;
            return Some(data);
        }
        pos += e.size as u64;
    }
    None
}

#[derive(Clone, Debug, PartialEq)]
pub enum Val {
    Str(String),
    Num(f64),
    Arr(Vec<Val>),
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Class {
    pub name: String,
    pub parent: String,
    pub classes: Vec<Class>,
    pub values: Vec<(String, Val)>,
}

impl Class {
    pub fn class(&self, name: &str) -> Option<&Class> {
        self.classes
            .iter()
            .find(|c| c.name.eq_ignore_ascii_case(name))
    }
    pub fn value(&self, name: &str) -> Option<&Val> {
        self.values
            .iter()
            .find(|(n, _)| n.eq_ignore_ascii_case(name))
            .map(|(_, v)| v)
    }
    pub fn strings(&self, name: &str) -> Vec<String> {
        match self.value(name) {
            Some(Val::Arr(a)) => a
                .iter()
                .filter_map(|v| {
                    if let Val::Str(s) = v {
                        Some(s.clone())
                    } else {
                        None
                    }
                })
                .collect(),
            Some(Val::Str(s)) => vec![s.clone()],
            _ => Vec::new(),
        }
    }
}

/// A config, rapified or text.
pub fn parse_config(data: &[u8]) -> Option<Class> {
    if data.starts_with(b"\0raP") {
        Rap {
            b: data,
            depth: 0,
            seen: std::collections::HashSet::new(),
        }
        .root()
    } else {
        Text::new(data).root()
    }
}

struct Rap<'a> {
    b: &'a [u8],
    depth: usize,
    /// Body offsets already read. Inheritance is only a name here (never followed), but a class
    /// entry carries the offset of its body, and a crafted file can point two entries at one body,
    /// or a body back at its ancestor. The depth cap stops the cycle; it does not stop 200,000
    /// entries per level sharing one body, which multiplies to forever. The binarizer writes every
    /// body once, so a second visit means the file is not one of its outputs.
    seen: std::collections::HashSet<usize>,
}

impl Rap<'_> {
    fn root(&mut self) -> Option<Class> {
        // "\0raP", two u32 (0 and 8), the enum table offset; the root class body starts at 16.
        let mut c = Class::default();
        self.body(16, &mut c)?;
        Some(c)
    }
    fn cstr(&self, at: &mut usize) -> Option<String> {
        let end = self.b.get(*at..)?.iter().position(|&x| x == 0)? + *at;
        let s = self.b[*at..end].iter().map(|&c| c as char).collect();
        *at = end + 1;
        Some(s)
    }
    /// The compressed count: 7 bits per byte, high bit set when another byte follows.
    fn cint(&self, at: &mut usize) -> Option<usize> {
        let mut v = 0usize;
        for shift in (0..35).step_by(7) {
            let x = *self.b.get(*at)?;
            *at += 1;
            v |= ((x & 0x7f) as usize) << shift;
            if x & 0x80 == 0 {
                return Some(v);
            }
        }
        None
    }
    fn u32(&self, at: &mut usize) -> Option<u32> {
        let s = self.b.get(*at..*at + 4)?;
        *at += 4;
        Some(u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
    }
    /// 0 string, 1 float, 2 int, 4 variable name (read as a string), 6 int64.
    fn scalar(&self, kind: u8, at: &mut usize) -> Option<Val> {
        match kind {
            0 | 4 => self.cstr(at).map(Val::Str),
            1 => self.u32(at).map(|x| Val::Num(f32::from_bits(x) as f64)),
            2 => self.u32(at).map(|x| Val::Num(x as i32 as f64)),
            6 => {
                let s = self.b.get(*at..*at + 8)?;
                *at += 8;
                Some(Val::Num(i64::from_le_bytes(s.try_into().ok()?) as f64))
            }
            _ => None,
        }
    }
    fn array(&self, at: &mut usize, depth: usize) -> Option<Vec<Val>> {
        let n = self.cint(at)?;
        if n > 1_000_000 || depth > 16 {
            return None;
        }
        let mut v = Vec::with_capacity(n.min(1024));
        for _ in 0..n {
            let k = *self.b.get(*at)?;
            *at += 1;
            v.push(if k == 3 {
                Val::Arr(self.array(at, depth + 1)?)
            } else {
                self.scalar(k, at)?
            });
        }
        Some(v)
    }
    fn body(&mut self, off: usize, c: &mut Class) -> Option<()> {
        self.depth += 1;
        if self.depth > 64 || !self.seen.insert(off) {
            return None;
        }
        let mut at = off;
        c.parent = self.cstr(&mut at)?;
        let n = self.cint(&mut at)?;
        // Entry kinds: 0 class (with the offset of its body), 1 value, 2 array, 3 external
        // class (`class X;`), 4 delete, 5 array `+=` (a 4-byte flag before the name).
        for _ in 0..n.min(200_000) {
            let kind = *self.b.get(at)?;
            at += 1;
            match kind {
                0 => {
                    let name = self.cstr(&mut at)?;
                    let o = self.u32(&mut at)? as usize;
                    let mut k = Class {
                        name,
                        ..Default::default()
                    };
                    if o < self.b.len() {
                        self.body(o, &mut k)?;
                    }
                    c.classes.push(k);
                }
                1 => {
                    let sub = *self.b.get(at)?;
                    at += 1;
                    let name = self.cstr(&mut at)?;
                    let v = self.scalar(sub, &mut at)?;
                    c.values.push((name, v));
                }
                2 => {
                    let name = self.cstr(&mut at)?;
                    let v = self.array(&mut at, 0)?;
                    c.values.push((name, Val::Arr(v)));
                }
                3 | 4 => {
                    let name = self.cstr(&mut at)?;
                    if kind == 3 {
                        c.classes.push(Class {
                            name,
                            ..Default::default()
                        });
                    }
                }
                5 => {
                    at += 4;
                    let name = self.cstr(&mut at)?;
                    let v = self.array(&mut at, 0)?;
                    c.values.push((name, Val::Arr(v)));
                }
                _ => return None,
            }
        }
        self.depth -= 1;
        Some(())
    }
}

/// A text config.cpp after the preprocessor would have run: `#` lines and comments are skipped, macros are not
/// expanded (a value built by a macro reads as its raw words).
struct Text {
    t: Vec<char>,
    i: usize,
}

impl Text {
    fn new(data: &[u8]) -> Text {
        Text {
            t: String::from_utf8_lossy(data).chars().collect(),
            i: 0,
        }
    }
    fn skip(&mut self) {
        loop {
            while self.i < self.t.len() && self.t[self.i].is_whitespace() {
                self.i += 1;
            }
            if self.peek_str("//") || (self.peek() == Some('#') && self.at_line_start()) {
                while self.i < self.t.len() && self.t[self.i] != '\n' {
                    self.i += 1;
                }
            } else if self.peek_str("/*") {
                self.i += 2;
                while self.i < self.t.len() && !self.peek_str("*/") {
                    self.i += 1;
                }
                self.i = (self.i + 2).min(self.t.len());
            } else {
                return;
            }
        }
    }
    fn at_line_start(&self) -> bool {
        self.t[..self.i]
            .iter()
            .rev()
            .take_while(|c| **c != '\n')
            .all(|c| c.is_whitespace())
    }
    fn peek(&self) -> Option<char> {
        self.t.get(self.i).copied()
    }
    fn peek_str(&self, s: &str) -> bool {
        s.chars()
            .enumerate()
            .all(|(k, c)| self.t.get(self.i + k) == Some(&c))
    }
    fn word(&mut self) -> String {
        self.skip();
        let st = self.i;
        while self.i < self.t.len() && (self.t[self.i].is_alphanumeric() || self.t[self.i] == '_') {
            self.i += 1;
        }
        self.t[st..self.i].iter().collect()
    }
    fn eat(&mut self, c: char) -> bool {
        self.skip();
        if self.peek() == Some(c) {
            self.i += 1;
            true
        } else {
            false
        }
    }
    fn root(&mut self) -> Option<Class> {
        let mut c = Class::default();
        self.entries(&mut c, 0)?;
        Some(c)
    }
    fn scalar(&mut self) -> Val {
        self.skip();
        if self.peek() == Some('"') {
            self.i += 1;
            let mut s = String::new();
            while let Some(c) = self.peek() {
                self.i += 1;
                if c == '"' {
                    if self.peek() == Some('"') {
                        self.i += 1;
                        s.push('"');
                        continue;
                    }
                    break;
                }
                s.push(c);
            }
            return Val::Str(s);
        }
        let st = self.i;
        while let Some(c) = self.peek() {
            if c == ';' || c == ',' || c == '}' || c == '\n' {
                break;
            }
            self.i += 1;
        }
        let raw: String = self.t[st..self.i]
            .iter()
            .collect::<String>()
            .trim()
            .to_string();
        raw.parse::<f64>().map(Val::Num).unwrap_or(Val::Str(raw))
    }
    fn array(&mut self, depth: usize) -> Option<Vec<Val>> {
        if depth > 16 || !self.eat('{') {
            return None;
        }
        let mut v = Vec::new();
        loop {
            self.skip();
            match self.peek()? {
                '}' => {
                    self.i += 1;
                    return Some(v);
                }
                ',' => self.i += 1,
                '{' => v.push(Val::Arr(self.array(depth + 1)?)),
                // A `;` inside braces (`x[] = {;}`) is not a value and scalar() does not move past
                // it: this loop would push empty strings until memory ran out (an abort). Skipped,
                // like a comma; and any value that reads nothing moves on by one character.
                ';' => self.i += 1,
                _ => {
                    let st = self.i;
                    v.push(self.scalar());
                    if self.i == st {
                        self.i += 1;
                    }
                }
            }
        }
    }
    fn entries(&mut self, c: &mut Class, depth: usize) -> Option<()> {
        if depth > 64 {
            return None;
        }
        loop {
            self.skip();
            match self.peek() {
                None => return Some(()),
                Some('}') => return Some(()),
                Some(';') => {
                    self.i += 1;
                    continue;
                }
                _ => {}
            }
            let w = self.word();
            if w.is_empty() {
                self.i += 1;
                continue;
            }
            if w == "class" {
                let name = self.word();
                let mut k = Class {
                    name,
                    ..Default::default()
                };
                if self.eat(':') {
                    k.parent = self.word();
                }
                if self.eat('{') {
                    self.entries(&mut k, depth + 1)?;
                    self.eat('}');
                }
                self.eat(';');
                c.classes.push(k);
            } else if w == "delete" {
                self.word();
                self.eat(';');
            } else if self.eat('[') {
                self.eat(']');
                self.eat('+');
                self.eat('=');
                let v = self.array(0).unwrap_or_default();
                self.eat(';');
                c.values.push((w, Val::Arr(v)));
            } else if self.eat('=') {
                let v = self.scalar();
                self.eat(';');
                c.values.push((w, v));
            } else {
                self.eat(';');
            }
        }
    }
}

/// Every config of a PBO, the root one and those in its folders: the game reads a config.bin or
/// config.cpp at any depth (CUP Terrains - Core declares most of its patches in sub-folders, CBA some).
/// Stored (unpacked) ones only, 4000 at most, 64 MB in all.
pub fn all_configs(file: &Path) -> Vec<Vec<u8>> {
    let mut out = Vec::new();
    let Ok(f) = std::fs::File::open(file) else { return out };
    let mut r = std::io::BufReader::new(f);
    let Some((entries, mut pos)) = header(&mut r) else { return out };
    let mut budget: u64 = 64 * 1024 * 1024;
    for e in entries {
        let lower = e.name.to_ascii_lowercase().replace('/', "\\");
        let base = lower.rsplit('\\').next().unwrap_or("");
        if (base == "config.bin" || base == "config.cpp")
            && e.packing == 0
            && (e.size as u64) <= CONFIG_MAX.min(budget)
            && out.len() < 4000
        {
            let mut data = vec![0u8; e.size as usize];
            if r.seek(SeekFrom::Start(pos)).is_ok() && r.read_exact(&mut data).is_ok() {
                budget -= e.size as u64;
                out.push(data);
            }
        }
        pos += e.size as u64;
    }
    out
}

/// CfgPatches of a PBO, from all its configs: the patch class names it adds and the addons they require.
pub fn patches(file: &Path) -> (Vec<String>, Vec<String>) {
    let mut names: Vec<String> = Vec::new();
    let mut req: Vec<String> = Vec::new();
    for data in all_configs(file) {
        let Some(root) = parse_config(&data) else { continue };
        let Some(p) = root.class("CfgPatches") else { continue };
        let (n, r) = patches_of(p);
        names.extend(n);
        for x in r {
            if !req.iter().any(|y| y.eq_ignore_ascii_case(&x)) {
                req.push(x);
            }
        }
    }
    (names, req)
}

fn patches_of(p: &Class) -> (Vec<String>, Vec<String>) {
    let names = p.classes.iter().map(|c| c.name.clone()).collect();
    let mut req: Vec<String> = Vec::new();
    for c in &p.classes {
        // skipWhenMissingDependencies = 1: the game skips this patch, silently, when what it requires is
        // missing (the optional compatibility parts of Zeus Enhanced, ACE...). Not a requirement then.
        let optional = c.values.iter().any(|(k, v)| {
            k.eq_ignore_ascii_case("skipWhenMissingDependencies")
                && matches!(v, Val::Num(n) if *n != 0.0)
        });
        if optional {
            continue;
        }
        for r in c.strings("requiredAddons") {
            if !req.iter().any(|x| x.eq_ignore_ascii_case(&r)) {
                req.push(r);
            }
        }
    }
    (names, req)
}

#[cfg(test)]
pub mod tests {
    /// `x[] = {;}` in a mod's config.cpp: an array reader that stands still on the `;` fills memory
    /// until the app aborts. The `;` is skipped and the rest of the file still reads.
    #[test]
    fn a_semicolon_inside_an_array_is_skipped_not_a_hang() {
        let c = parse_config(b"class A { x[] = {;}; y = 1; }; class B {};").unwrap();
        assert_eq!(c.class("A").unwrap().value("x"), Some(&Val::Arr(vec![])));
        assert!(c.class("A").is_some() && c.class("B").is_some());
        assert_eq!(c.class("A").unwrap().value("y"), Some(&Val::Num(1.0)));
        let _ = parse_config(b"x[] = {1, ;");
        let _ = parse_config(b"x[] = {1 ; 2}");
    }

    use super::*;

    /// A PBO with these files (name, data), stored without packing.
    pub fn make_pbo(files: &[(&str, &[u8])]) -> Vec<u8> {
        let mut b = Vec::new();
        b.push(0);
        b.extend_from_slice(&VERS.to_le_bytes());
        b.extend_from_slice(&[0u8; 16]);
        b.extend_from_slice(b"prefix\0x\\mod\0\0");
        for (n, d) in files {
            b.extend_from_slice(n.as_bytes());
            b.push(0);
            b.extend_from_slice(&0u32.to_le_bytes());
            b.extend_from_slice(&(d.len() as u32).to_le_bytes());
            b.extend_from_slice(&0u32.to_le_bytes());
            b.extend_from_slice(&0u32.to_le_bytes());
            b.extend_from_slice(&(d.len() as u32).to_le_bytes());
        }
        b.push(0);
        b.extend_from_slice(&[0u8; 20]);
        for (_, d) in files {
            b.extend_from_slice(d);
        }
        b
    }

    /// A rapified config: class CfgPatches { class <patch> { requiredAddons[] = {<req>...}; }; };
    pub fn rap_patches(patch: &str, req: &[&str]) -> Vec<u8> {
        let mut b = b"\0raP".to_vec();
        b.extend_from_slice(&0u32.to_le_bytes());
        b.extend_from_slice(&8u32.to_le_bytes());
        b.extend_from_slice(&0u32.to_le_bytes());
        // root body at 16: parent "", 1 entry: class CfgPatches -> offset A
        let root_len = 1 + 1 + 1 + "CfgPatches".len() + 1 + 4;
        let a = 16 + root_len;
        let cfg_len = 1 + 1 + 1 + patch.len() + 1 + 4;
        let p = a + cfg_len;
        b.push(0);
        b.push(1);
        b.push(0);
        b.extend_from_slice(b"CfgPatches\0");
        b.extend_from_slice(&(a as u32).to_le_bytes());
        b.push(0);
        b.push(1);
        b.push(0);
        b.extend_from_slice(patch.as_bytes());
        b.push(0);
        b.extend_from_slice(&(p as u32).to_le_bytes());
        b.push(0);
        b.push(2);
        b.push(2);
        b.extend_from_slice(b"requiredAddons\0");
        b.push(req.len() as u8);
        for r in req {
            b.push(0);
            b.extend_from_slice(r.as_bytes());
            b.push(0);
        }
        b.push(1);
        b.push(0);
        b.extend_from_slice(b"name\0");
        b.extend_from_slice(b"My mod\0");
        b
    }

    /// Rapified header, then `bodies` laid end to end from offset 16.
    fn rap_raw(bodies: &[Vec<u8>]) -> Vec<u8> {
        let mut b = b"\0raP".to_vec();
        b.extend_from_slice(&0u32.to_le_bytes());
        b.extend_from_slice(&8u32.to_le_bytes());
        b.extend_from_slice(&0u32.to_le_bytes());
        for x in bodies {
            b.extend_from_slice(x);
        }
        b
    }
    /// A class body: parent name, then one class entry per (name, body offset).
    fn rap_body(parent: &str, entries: &[(&str, u32)]) -> Vec<u8> {
        let mut b = parent.as_bytes().to_vec();
        b.push(0);
        b.push(entries.len() as u8);
        for (n, o) in entries {
            b.push(0);
            b.extend_from_slice(n.as_bytes());
            b.push(0);
            b.extend_from_slice(&o.to_le_bytes());
        }
        b
    }

    #[test]
    fn rapified_cycles_and_shared_bodies_end() {
        // class A : B { class B : A -> the root body again }: a loop through body offsets.
        let root = rap_body("", &[("A", 0)]);
        let a = 16 + root.len() as u32;
        let root = rap_body("", &[("A", a)]);
        let cyc = rap_raw(&[root, rap_body("B", &[("B", 16)])]);
        assert!(parse_config(&cyc).is_none(), "a body that points back at an ancestor is refused");

        // Inheritance alone (A : B, B : A) is two names, never followed: it parses.
        let root = rap_body("", &[("A", 0), ("B", 0)]);
        let a = 16 + root.len() as u32;
        let body_a = rap_body("B", &[]);
        let b = a + body_a.len() as u32;
        let root = rap_body("", &[("A", a), ("B", b)]);
        let c = parse_config(&rap_raw(&[root, body_a, rap_body("A", &[])])).unwrap();
        assert_eq!(c.class("A").unwrap().parent, "B");
        assert_eq!(c.class("B").unwrap().parent, "A");

        // 40 levels of 100 entries sharing one body each: 100^40 classes if read as written
        // (100, because the count is a 7-bit varint and rap_body writes one byte).
        let mut bodies = Vec::new();
        let mut off = 16u32;
        for i in 0..40 {
            let next = off + rap_body("", &vec![("C", 0); 100]).len() as u32;
            let body = if i == 39 { rap_body("", &[]) } else { rap_body("", &vec![("C", next); 100]) };
            off += body.len() as u32;
            bodies.push(body);
        }
        let t = std::time::Instant::now();
        assert!(parse_config(&rap_raw(&bodies)).is_none(), "shared bodies are refused");
        assert!(t.elapsed().as_secs() < 2, "the refusal took {:?}", t.elapsed());
    }

    #[test]
    fn configs_rapified_and_text() {
        let rap = parse_config(&rap_patches("my_core", &["cba_main", "A3_Data_F"])).unwrap();
        let p = rap.class("cfgpatches").unwrap().class("my_core").unwrap();
        assert_eq!(p.strings("requiredAddons"), vec!["cba_main", "A3_Data_F"]);
        assert_eq!(p.value("name"), Some(&Val::Str("My mod".into())));
        let txt = b"#include \"x.hpp\"\n// note\nclass CfgPatches {\n class tfar_core : Base {\n units[] = {};\n requiredAddons[] = {\"cba_main\", \"A3_UI_F\"};\n name = \"TFAR \"\"core\"\"\";\n version = 1.5;\n };\n};\nclass CfgWorlds { class Altis; class Lythium : CAWorld { description = \"Lythium\"; }; };\n";
        let t = parse_config(txt).unwrap();
        let c = t.class("CfgPatches").unwrap().class("tfar_core").unwrap();
        assert_eq!(c.parent, "Base");
        assert_eq!(c.strings("requiredAddons"), vec!["cba_main", "A3_UI_F"]);
        assert_eq!(c.value("name"), Some(&Val::Str("TFAR \"core\"".into())));
        assert_eq!(c.value("version"), Some(&Val::Num(1.5)));
        assert_eq!(t.class("CfgWorlds").unwrap().classes.len(), 2);
        assert!(
            parse_config(b"\0raP\0\0\0\0").is_none(),
            "a truncated rapified config is refused"
        );
        let f = std::env::temp_dir().join(format!(
            "eem-native-pbo-{}.pbo",
            crate::core::sys::random_hex(4)
        ));
        std::fs::write(
            &f,
            make_pbo(&[
                ("readme.txt", b"hi"),
                ("config.bin", &rap_patches("x_main", &["cba_main"])),
            ]),
        )
        .unwrap();
        assert_eq!(
            patches(&f),
            (vec!["x_main".to_string()], vec!["cba_main".to_string()])
        );
        let _ = std::fs::remove_file(&f);
    }
}
