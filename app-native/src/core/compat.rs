//! Mod compatibility as addons/README.md defines it for the app:
//! the official index (build/addons-index.json and its copies, key `mods`), and the unofficial addons found on
//! this PC (a mod folder whose addons/*.pbo declares `CfgEEMCompat`, details from its root addon.json).
//! PBOs are only read: their header and their config entry. Nothing in them is run.
use super::paths;
use eem_common::json::{self, Value};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Status {
    Works,
    Partly,
    No,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Origin {
    Official,
    /// Found in this mod folder (Workshop item, local mod or a folder added in Settings).
    Unofficial(PathBuf),
}

#[derive(Clone, Debug, PartialEq)]
pub struct Addon {
    pub id: String,
    pub name: String,
    pub version: String,
    pub authors: Vec<String>,
    pub target: String,
    pub workshop_id: String,
    pub steam_url: String,
    pub source: String,
    /// The mod's own source code (github.com only), when the addon gives it.
    pub mod_source: String,
    /// "editor" | "content" | ""
    pub role: String,
    /// 1 automatic attributes, 2 sheet, 3 bridge; 0 unknown.
    pub tier: u8,
    pub status: Status,
    pub notes_en: String,
    pub notes_fr: String,
    pub min_eem: String,
    pub carries_code: bool,
    pub origin: Origin,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Index {
    pub rows: Vec<Addon>,
    pub updated: String,
    pub source: PathBuf,
}

#[derive(Clone, Debug, PartialEq)]
pub enum LoadError {
    /// No index file anywhere the app looks.
    Missing,
    /// A file exists but holds no usable list.
    Unreadable(PathBuf),
}

pub fn candidates() -> Vec<PathBuf> {
    let mut v = Vec::new();
    for var in ["EEM_ADDONS_INDEX", "EEM_COMPAT_INDEX"] {
        if let Some(p) = std::env::var_os(var) {
            v.push(PathBuf::from(p));
        }
    }
    let exe = paths::exe_dir();
    v.push(exe.join("addons-index.json"));
    v.push(exe.join("compat-index.json"));
    if let Some(r) = paths::repo_root() {
        v.push(r.join("build").join("addons-index.json"));
        v.push(r.join("build").join("compat-index.json"));
        v.push(r.join("site").join("data").join("addons.json"));
    }
    v
}

pub fn load() -> Result<Index, LoadError> {
    let mut bad = None;
    for p in candidates() {
        let Some(text) = paths::read_text(&p) else {
            continue;
        };
        match parse(&text, &p) {
            Some(i) => return Ok(i),
            None => bad = bad.or(Some(p)),
        }
    }
    Err(bad.map(LoadError::Unreadable).unwrap_or(LoadError::Missing))
}

fn first_str(e: &Value, keys: &[&str]) -> String {
    keys.iter()
        .find_map(|k| e.str_of(k).filter(|s| !s.trim().is_empty()))
        .unwrap_or("")
        .trim()
        .to_string()
}

fn digits(e: &Value, keys: &[&str]) -> String {
    for k in keys {
        let s = match e.get(k) {
            Value::Str(s) => s.clone(),
            Value::Num(n) if n.fract() == 0.0 && *n > 0.0 => format!("{}", *n as u64),
            _ => continue,
        };
        if (5..=12).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit()) {
            return s;
        }
    }
    String::new()
}

fn notes_of(v: &Value) -> (String, String) {
    match v {
        Value::Str(s) => (s.clone(), s.clone()),
        Value::Arr(a) => {
            let s = a
                .iter()
                .filter_map(|x| x.as_str())
                .collect::<Vec<_>>()
                .join("\n\n");
            (s.clone(), s)
        }
        Value::Obj(_) => {
            let en = v.str_of("en").unwrap_or("").to_string();
            let fr = v
                .str_of("fr")
                .map(|s| s.to_string())
                .unwrap_or_else(|| en.clone());
            (en, fr)
        }
        _ => (String::new(), String::new()),
    }
}

fn status_of(word: &str) -> Status {
    match word.trim().to_lowercase().as_str() {
        "partial" | "partly" | "limited" => Status::Partly,
        "unsupported" | "broken" | "no" | "incompatible" => Status::No,
        _ => Status::Works,
    }
}

/// Only https links on the hosts the contract accepts are kept: a link from an unofficial addon is never trusted blindly.
fn safe_link(url: &str, hosts: &[&str]) -> String {
    let u = url.trim();
    let host = u
        .strip_prefix("https://")
        .and_then(|r| r.split(['/', '?', '#']).next())
        .unwrap_or("");
    if hosts.iter().any(|h| host.eq_ignore_ascii_case(h))
        && !u.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        u.to_string()
    } else {
        String::new()
    }
}

fn steam_url(id: &str) -> String {
    if id.is_empty() {
        String::new()
    } else {
        format!(
            "https://steamcommunity.com/sharedfiles/filedetails/?id={}",
            id
        )
    }
}

/// One entry of the index or of an addon.json.
pub fn addon_of(e: &Value, origin: Origin) -> Option<Addon> {
    e.as_obj()?;
    let name: String = first_str(e, &["name", "title"]).chars().take(80).collect();
    if name.is_empty() {
        return None;
    }
    let workshop_id = digits(e, &["workshopId", "workshop_id"]);
    let nv = ["notes", "note"]
        .iter()
        .map(|k| e.get(k))
        .find(|v| !matches!(v, Value::Null))
        .cloned()
        .unwrap_or(Value::Null);
    let (notes_en, notes_fr) = notes_of(&nv);
    let mut steam = safe_link(
        &first_str(e, &["steamUrl", "url"]),
        &["steamcommunity.com", "github.com"],
    );
    if steam.is_empty() {
        steam = steam_url(&workshop_id);
    }
    Some(Addon {
        id: first_str(e, &["id"]).chars().take(40).collect(),
        name,
        version: first_str(e, &["version"]).chars().take(20).collect(),
        authors: e
            .get("authors")
            .as_arr()
            .map(|a| {
                a.iter()
                    .filter_map(|x| x.as_str())
                    .take(8)
                    .map(|s| s.chars().take(60).collect())
                    .collect()
            })
            .unwrap_or_default(),
        target: first_str(e, &["target"]).chars().take(80).collect(),
        workshop_id,
        steam_url: steam,
        source: safe_link(&first_str(e, &["source"]), &["github.com"]),
        mod_source: safe_link(&first_str(e, &["modSource"]), &["github.com"]),
        role: match first_str(e, &["role"]).as_str() {
            r @ ("editor" | "content") => r.to_string(),
            _ => String::new(),
        },
        tier: e
            .get("tier")
            .as_f64()
            .filter(|t| (1.0..=3.0).contains(t))
            .map(|t| t as u8)
            .unwrap_or(0),
        status: status_of(&first_str(e, &["status"])),
        notes_en,
        notes_fr,
        min_eem: first_str(e, &["minEem"]).chars().take(20).collect(),
        carries_code: e.get("carriesCode").as_bool() == Some(true),
        origin,
    })
}

pub fn parse(text: &str, source: &Path) -> Option<Index> {
    let data = json::parse(text).ok()?;
    let arr = if data.as_arr().is_some() {
        data.clone()
    } else {
        data.get("mods").clone()
    };
    let mut rows: Vec<Addon> = arr
        .as_arr()
        .map(|a| a.as_slice())
        .unwrap_or(&[])
        .iter()
        .take(2000)
        .filter_map(|e| addon_of(e, Origin::Official))
        .collect();
    if rows.is_empty() {
        return None;
    }
    rows.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    let updated: String = ["updated", "generated", "date"]
        .iter()
        .find_map(|k| data.str_of(k))
        .filter(|s| s.starts_with("20"))
        .unwrap_or("")
        .chars()
        .take(10)
        .collect();
    Some(Index {
        rows,
        updated,
        source: source.to_path_buf(),
    })
}

// Unofficial addons. The PBO reading below is the least needed to reach one config entry, with a
// byte budget so a hostile or broken file cannot make it read forever.

const PBO_HEADER_MAX: usize = 4 * 1024 * 1024;
const CONFIG_MAX: u64 = 16 * 1024 * 1024;

fn cstr(r: &mut impl Read, budget: &mut usize) -> Option<String> {
    let mut v = Vec::new();
    let mut b = [0u8; 1];
    loop {
        r.read_exact(&mut b).ok()?;
        *budget = budget.checked_sub(1)?;
        if b[0] == 0 {
            return Some(String::from_utf8_lossy(&v).to_string());
        }
        v.push(b[0]);
    }
}

fn u32le(r: &mut impl Read, budget: &mut usize) -> Option<u32> {
    let mut b = [0u8; 4];
    r.read_exact(&mut b).ok()?;
    *budget = budget.checked_sub(4)?;
    Some(u32::from_le_bytes(b))
}

/// Whether a PBO's root config declares `CfgEEMCompat` (and not only `CfgEEMCompatOfficial`).
pub fn pbo_declares_compat(file: &Path) -> bool {
    let Ok(f) = std::fs::File::open(file) else {
        return false;
    };
    let mut r = std::io::BufReader::new(f);
    let mut budget = PBO_HEADER_MAX;
    let mut entries: Vec<(String, u32, u32)> = Vec::new();
    loop {
        let Some(name) = cstr(&mut r, &mut budget) else {
            return false;
        };
        let vals: Option<Vec<u32>> = (0..5).map(|_| u32le(&mut r, &mut budget)).collect();
        let Some(v) = vals else { return false };
        // An empty name ends the header, except the first entry with packing 0x56657273 ("sreV" on disk):
        // that one is followed by key/value strings up to an empty one (prefix, product...).
        if name.is_empty() {
            if v[0] == 0x5665_7273 {
                while cstr(&mut r, &mut budget)
                    .map(|s| !s.is_empty())
                    .unwrap_or(false)
                {}
                continue;
            }
            break;
        }
        entries.push((name, v[0], v[4]));
        if entries.len() > 100_000 {
            return false;
        }
    }
    let Ok(mut pos) = r.stream_position() else {
        return false;
    };
    // Data follows the header in entry order. A compressed config (packing != 0) is not unpacked,
    // so such a mod is simply not detected.
    for (name, packing, size) in entries {
        let lower = name.to_ascii_lowercase();
        if (lower == "config.bin" || lower == "config.cpp")
            && packing == 0
            && (size as u64) <= CONFIG_MAX
        {
            let mut data = vec![0u8; size as usize];
            if r.seek(SeekFrom::Start(pos)).is_err() || r.read_exact(&mut data).is_err() {
                return false;
            }
            return declares(&data);
        }
        pos += size as u64;
    }
    false
}

fn declares(cfg: &[u8]) -> bool {
    let pat = b"CfgEEMCompat";
    cfg.windows(pat.len()).enumerate().any(|(i, w)| {
        w == pat && {
            let next = cfg.get(i + pat.len()).copied().unwrap_or(0);
            !(next.is_ascii_alphanumeric() || next == b'_')
                && (i == 0 || !(cfg[i - 1].is_ascii_alphanumeric() || cfg[i - 1] == b'_'))
        }
    })
}

fn meta_field(text: &str, key: &str) -> String {
    text.lines()
        .find_map(|l| {
            let t = l.trim();
            let rest = t
                .strip_prefix(key)?
                .trim_start()
                .strip_prefix('=')?
                .trim()
                .trim_end_matches(';')
                .trim();
            Some(rest.trim_matches('"').to_string())
        })
        .unwrap_or_default()
}

/// The unofficial addon a mod folder carries, if any.
pub fn scan_folder(dir: &Path) -> Option<Addon> {
    let addons = dir.join("addons");
    let pbos: Vec<PathBuf> = std::fs::read_dir(&addons)
        .ok()?
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.extension()
                .map(|x| x.eq_ignore_ascii_case("pbo"))
                .unwrap_or(false)
        })
        .collect();
    if pbos.iter().any(|p| {
        p.file_name()
            .map(|n| n.eq_ignore_ascii_case("eem.pbo"))
            .unwrap_or(false)
    }) {
        return None;
    }
    if !pbos.iter().take(400).any(|p| pbo_declares_compat(p)) {
        return None;
    }
    let origin = Origin::Unofficial(dir.to_path_buf());
    let from_json = paths::read_text(&dir.join("addon.json"))
        .filter(|t| t.len() < 256 * 1024)
        .and_then(|t| json::parse(&t).ok())
        .and_then(|v| addon_of(&v, origin.clone()));
    if let Some(a) = from_json {
        return Some(a);
    }
    let meta = paths::read_text(&dir.join("meta.cpp")).unwrap_or_default();
    let mut name = meta_field(&meta, "name");
    if name.is_empty() {
        name = dir
            .file_name()
            .map(|s| s.to_string_lossy().trim_start_matches('@').to_string())
            .unwrap_or_default();
    }
    let id = meta_field(&meta, "publishedid");
    let id = if id.bytes().all(|b| b.is_ascii_digit()) && id.len() >= 5 {
        id
    } else {
        String::new()
    };
    Some(Addon {
        id: String::new(),
        name,
        version: String::new(),
        authors: Vec::new(),
        target: String::new(),
        steam_url: steam_url(&id),
        workshop_id: id,
        source: String::new(),
        mod_source: String::new(),
        role: String::new(),
        tier: 0,
        status: Status::Works,
        notes_en: String::new(),
        notes_fr: String::new(),
        min_eem: String::new(),
        carries_code: false,
        origin,
    })
}

/// Unofficial addons in the mod folders found on this PC and in the folders added in Settings.
pub fn scan(mod_dirs: &[PathBuf], extra: &[PathBuf]) -> Vec<Addon> {
    let mut seen: Vec<String> = Vec::new();
    let mut out = Vec::new();
    for d in mod_dirs.iter().chain(extra) {
        let key = paths::lower(d);
        if seen.iter().any(|s| *s == key) {
            continue;
        }
        seen.push(key);
        if let Some(a) = scan_folder(d) {
            out.push(a);
        }
    }
    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pbo(files: &[(&str, &[u8])]) -> Vec<u8> {
        let mut b = Vec::new();
        b.push(0);
        b.extend_from_slice(&0x5665_7273u32.to_le_bytes());
        b.extend_from_slice(&[0; 16]);
        b.extend_from_slice(b"prefix\0x\0\0");
        for (n, d) in files {
            b.extend_from_slice(n.as_bytes());
            b.push(0);
            b.extend_from_slice(&0u32.to_le_bytes());
            b.extend_from_slice(&(d.len() as u32).to_le_bytes());
            b.extend_from_slice(&[0; 8]);
            b.extend_from_slice(&(d.len() as u32).to_le_bytes());
        }
        b.extend_from_slice(&[0; 21]);
        for (_, d) in files {
            b.extend_from_slice(d);
        }
        b
    }

    #[test]
    fn index_contract() {
        let p = Path::new("x.json");
        assert!(parse("not json", p).is_none());
        assert!(parse(r#"{"mods":[]}"#, p).is_none());
        let i = parse(r#"{"format":2,"official":true,"mods":[{"id":"deformer","name":"Deformer","version":"1.0.0","authors":["EEM contributors"],"target":"GF_Deformer","workshopId":"2822758266","steamUrl":"https://steamcommunity.com/sharedfiles/filedetails/?id=2822758266","source":"https://github.com/x/y/tree/main/addons/deformer","modSource":"https://github.com/m/src","role":"content","tier":3,"status":"partial","notes":{"en":"A","fr":"B"},"minEem":"0.7.0","carriesCode":true},{"name":"Evil","steamUrl":"https://evil.example/x","source":"javascript:alert(1)","modSource":"https://evil.example/m"}]}"#, p).unwrap();
        let d = &i.rows[0];
        assert_eq!(
            (
                d.name.as_str(),
                d.tier,
                d.status,
                d.role.as_str(),
                d.carries_code,
                d.notes_fr.as_str()
            ),
            ("Deformer", 3, Status::Partly, "content", true, "B")
        );
        assert_eq!(d.origin, Origin::Official);
        assert!(
            i.rows[1].steam_url.is_empty()
                && i.rows[1].source.is_empty()
                && i.rows[1].mod_source.is_empty()
        );
        assert_eq!(i.rows[0].mod_source, "https://github.com/m/src");
    }

    #[test]
    fn repo_index_reads() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
        let a = read_file(&root.join("build").join("addons-index.json"));
        let b = read_file(&root.join("site").join("data").join("addons.json"));
        if let (Some(a), Some(b)) = (a, b) {
            assert_eq!(a.rows, b.rows);
            assert!(a.rows.iter().all(|r| !r.notes_en.is_empty() || r.tier > 0));
        }
    }

    fn read_file(p: &Path) -> Option<Index> {
        parse(&paths::read_text(p)?, p)
    }

    #[test]
    fn unofficial_scan() {
        let base = std::env::temp_dir().join(format!("eem-compat-{}", std::process::id()));
        let with = base.join("@MyMod");
        let without = base.join("@Other");
        let official_only = base.join("@Off");
        for d in [&with, &without, &official_only] {
            std::fs::create_dir_all(d.join("addons")).unwrap();
        }
        std::fs::write(
            with.join("addons").join("mymod_eem.pbo"),
            pbo(&[
                ("readme.txt", b"hello"),
                ("config.cpp", b"class CfgEEMCompat { class MyMod {}; };"),
            ]),
        )
        .unwrap();
        std::fs::write(with.join("addon.json"), r#"{"id":"mymod","name":"My Mod","target":"MyMod","workshopId":"123456789","source":"https://github.com/a/b","role":"content","status":"partial","notes":{"en":"Sizes sync."}}"#).unwrap();
        std::fs::write(
            without.join("addons").join("other.pbo"),
            pbo(&[("config.cpp", b"class CfgPatches {};")]),
        )
        .unwrap();
        std::fs::write(
            official_only.join("addons").join("x.pbo"),
            pbo(&[("config.bin", b"\0raP\0CfgEEMCompatOfficial\0")]),
        )
        .unwrap();
        std::fs::write(without.join("addons").join("broken.pbo"), b"\0\0").unwrap();
        let found = scan(
            &[
                with.clone(),
                without.clone(),
                official_only.clone(),
                with.clone(),
            ],
            &[],
        );
        assert_eq!(found.len(), 1);
        assert_eq!(
            (
                found[0].name.as_str(),
                found[0].status,
                found[0].origin.clone()
            ),
            ("My Mod", Status::Partly, Origin::Unofficial(with.clone()))
        );
        assert!(
            declares(b"x\0CfgEEMCompat\0y")
                && !declares(b"CfgEEMCompatOfficial")
                && !declares(b"MyCfgEEMCompat")
        );
        let _ = std::fs::remove_dir_all(&base);
    }
}
