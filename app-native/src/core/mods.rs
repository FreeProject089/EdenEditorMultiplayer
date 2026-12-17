//! Mods: every source Arma uses (game folder, !Workshop, Steam libraries, BI launcher data), the enabled set
//! (launcher-mods.json, shared with the Node app), Arma 3 Launcher presets, terrains. Port of mods.ts,
//! modsources.ts and server/src/armamods.ts. A -mod= entry always comes from the disk scan, never from stored text.
use super::{game, paths};
use eem_common::json::{self, Obj, Value};
use std::path::{Path, PathBuf};

const MAX_MODS: usize = 512;

#[derive(Clone, Debug, PartialEq)]
pub struct Discovered {
    pub key: String,
    pub name: String,
    pub source: &'static str,
    pub origin: &'static str,
    pub folder: String,
    pub workshop_id: String,
    pub path: PathBuf,
    pub arg: String,
    pub size_bytes: u64,
    pub is_eem: bool,
}

/// Can this go into -mod=? `;` is the list separator there, and the rest could break quoting.
pub fn arg_safe(s: &str) -> bool {
    !s.is_empty()
        && s.len() < 400
        && !s.contains([';', '"', '\r', '\n', '\0', '<', '>', '|', '&', '`', '$'])
}

fn looks_like_mod(d: &Path) -> bool {
    d.join("addons").is_dir() || d.join("Addons").is_dir()
}

fn cpp_field(text: &str, field: &str) -> String {
    // ASCII lower case only: it keeps every byte where it is, so an index found in `low` is one in
    // `text`. to_lowercase() moved them ("İ" grows by a byte) and a mod.cpp with one closed the app.
    let low = text.to_ascii_lowercase();
    let mut from = 0;
    while let Some(i) = low[from..].find(field) {
        let at = from + i;
        let before_ok = at == 0 || low[..at].ends_with(|c: char| c.is_whitespace() || c == ';');
        let rest = text[at + field.len()..].trim_start();
        if before_ok {
            if let Some(r) = rest.strip_prefix('=') {
                if let Some(r) = r.trim_start().strip_prefix('"') {
                    if let Some(e) = r.find('"') {
                        return r[..e].trim().to_string();
                    }
                }
            }
        }
        from = at + field.len();
    }
    String::new()
}

fn name_of(dir: &Path, fallback: &str) -> (String, String) {
    let meta = paths::read_head(&dir.join("meta.cpp"), 8192);
    let cpp = paths::read_head(&dir.join("mod.cpp"), 8192);
    let low = meta.to_ascii_lowercase(); // byte for byte, as in cpp_field
    let mut id = String::new();
    if let Some(i) = low.find("publishedid") {
        let r = meta[i + 11..].trim_start();
        if let Some(r) = r.strip_prefix('=') {
            let d: String = r
                .trim_start()
                .chars()
                .take_while(|c| c.is_ascii_digit())
                .take(20)
                .collect();
            if !d.is_empty() && !d.bytes().all(|b| b == b'0') {
                id = d;
            }
        }
    }
    let n = cpp_field(&meta, "name");
    let n = if n.is_empty() {
        cpp_field(&cpp, "name")
    } else {
        n
    };
    (
        if n.is_empty() {
            fallback.to_string()
        } else {
            n
        },
        id,
    )
}

fn child_mods(dir: &Path) -> Vec<PathBuf> {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut v: Vec<PathBuf> = rd
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.file_name()
                .map(|n| n.to_string_lossy().starts_with('@'))
                .unwrap_or(false)
                && p.is_dir()
                && looks_like_mod(p)
        })
        .collect();
    v.sort();
    v
}

// Stops after 4000 files: the size is a hint in the list, not worth a long walk of a huge mod.
fn dir_size(dir: &Path) -> u64 {
    let mut total = 0;
    let mut files = 0;
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&d) else {
            continue;
        };
        for e in rd.flatten() {
            if files >= 4000 {
                return total;
            }
            match e.file_type() {
                Ok(t) if t.is_dir() => stack.push(e.path()),
                Ok(_) => {
                    total += e.metadata().map(|m| m.len()).unwrap_or(0);
                    files += 1;
                }
                Err(_) => {}
            }
        }
    }
    total
}

fn steam_root_of_game(arma: &Path) -> Option<PathBuf> {
    let parts: Vec<_> = arma.components().collect();
    let i = parts.iter().rposition(|c| {
        c.as_os_str()
            .to_string_lossy()
            .eq_ignore_ascii_case("steamapps")
    })?;
    (i > 0).then(|| parts[..i].iter().collect())
}

#[derive(Clone, Debug, PartialEq)]
pub struct Sources {
    pub arma_dir: PathBuf,
    pub steam_roots: Vec<PathBuf>,
    pub launcher_dir: Option<PathBuf>,
    /// Addon folders the app lists (imported copies and folders added by hand): mods like any other,
    /// so an addon is switched on in the Mods list and goes on the -mod= line from there.
    pub extra: Vec<PathBuf>,
}

/// Every mod in every source, in this order: game folder, !Workshop links, Steam libraries, BI launcher
/// data. The first source to find a mod (same Workshop id or same real path) keeps it; later ones
/// only fill in a missing id or size.
pub fn discover_all(o: &Sources) -> Vec<Discovered> {
    let mut out: Vec<Discovered> = Vec::new();
    let key_of =
        |p: &Path| paths::lower(&std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf()));
    let add = |out: &mut Vec<Discovered>,
               name: String,
               source: &'static str,
               origin: &'static str,
               folder: String,
               id: String,
               path: PathBuf,
               arg: String,
               size: u64| {
        if out.len() >= MAX_MODS {
            return;
        }
        let pk = key_of(&path);
        if let Some(e) = out
            .iter_mut()
            .find(|e| (!id.is_empty() && e.workshop_id == id) || key_of(&e.path) == pk)
        {
            if e.workshop_id.is_empty() && !id.is_empty() {
                e.workshop_id = id.clone();
                e.key = id;
            }
            if e.size_bytes == 0 {
                e.size_bytes = size;
            }
            return;
        }
        let is_eem = path.join("addons").join("eem.pbo").is_file();
        let key = if !id.is_empty() {
            id.clone()
        } else if !folder.is_empty() {
            folder.clone()
        } else {
            name.clone()
        };
        out.push(Discovered {
            key,
            name,
            source,
            origin,
            folder,
            workshop_id: id,
            path,
            arg,
            size_bytes: size,
            is_eem,
        });
    };
    let arma = &o.arma_dir;
    for full in child_mods(arma) {
        let folder = full.file_name().unwrap().to_string_lossy().to_string();
        if !arg_safe(&folder) {
            continue;
        }
        let (n, _) = name_of(&full, &folder);
        add(
            &mut out,
            n,
            "local",
            "game",
            folder.clone(),
            String::new(),
            full,
            folder,
            0,
        );
    }
    let ws_links = arma.join("!Workshop");
    for full in child_mods(&ws_links) {
        let folder = full.file_name().unwrap().to_string_lossy().to_string();
        // The link is named after the mod; its target folder is named after the Workshop id.
        let real = std::fs::canonicalize(&full).unwrap_or(full.clone());
        let (n, idm) = name_of(&real, &folder);
        let base = real
            .file_name()
            .map(|x| x.to_string_lossy().to_string())
            .unwrap_or_default();
        let id = if !base.is_empty() && base.len() <= 20 && base.bytes().all(|b| b.is_ascii_digit())
        {
            base
        } else {
            idm
        };
        let arg = format!("!Workshop\\{}", folder);
        if !arg_safe(&arg) {
            continue;
        }
        add(
            &mut out,
            n,
            "workshop",
            "workshop-link",
            String::new(),
            id,
            real,
            arg,
            0,
        );
    }
    let mut roots: Vec<PathBuf> = Vec::new();
    if let Some(r) = steam_root_of_game(arma) {
        roots.push(r);
    }
    roots.extend(o.steam_roots.iter().cloned());
    for lib in game::libraries(&roots) {
        let content = lib
            .join("steamapps")
            .join("workshop")
            .join("content")
            .join(game::ARMA_APP_ID);
        let Ok(rd) = std::fs::read_dir(&content) else {
            continue;
        };
        let mut ids: Vec<String> = rd
            .flatten()
            .map(|e| e.file_name().to_string_lossy().to_string())
            .collect();
        ids.sort();
        for id in ids {
            if id.is_empty() || id.len() > 20 || !id.bytes().all(|b| b.is_ascii_digit()) {
                continue;
            }
            let full = content.join(&id);
            if !full.is_dir() || !looks_like_mod(&full) {
                continue;
            }
            let (n, _) = name_of(&full, &id);
            let arg = full.to_string_lossy().to_string();
            add(
                &mut out,
                n,
                "workshop",
                "steam-library",
                String::new(),
                id,
                full,
                arg,
                0,
            );
        }
    }
    if let Some(ld) = o.launcher_dir.as_ref().filter(|d| d.is_dir()) {
        let read = |f: &str| {
            paths::read_text(&ld.join(f))
                .and_then(|t| json::parse(&t).ok())
                .unwrap_or(Value::Null)
        };
        let steam = read("Steam.json");
        for x in steam
            .get("Extensions")
            .as_arr()
            .map(|a| a.iter().take(MAX_MODS).collect::<Vec<_>>())
            .unwrap_or_default()
        {
            let id = x
                .str_of("Id")
                .and_then(|s| s.strip_prefix("steam:"))
                .filter(|s| !s.is_empty() && s.len() <= 20 && s.bytes().all(|b| b.is_ascii_digit()))
                .unwrap_or("")
                .to_string();
            let p = x.str_of("ExtensionPath").unwrap_or("");
            let dn = x
                .str_of("DisplayName")
                .or(x.str_of("ModMetadataName"))
                .unwrap_or("")
                .to_string();
            let sz = x
                .get("FileSystemSpaceRequired")
                .as_f64()
                .unwrap_or(0.0)
                .max(0.0) as u64;
            if !id.is_empty() {
                if let Some(k) = out.iter_mut().find(|e| e.workshop_id == id) {
                    if k.size_bytes == 0 {
                        k.size_bytes = sz;
                    }
                    if !dn.is_empty() && k.name == k.workshop_id {
                        k.name = dn.clone();
                    }
                    continue;
                }
            }
            let pp = PathBuf::from(p);
            if p.is_empty() || !pp.is_dir() || !looks_like_mod(&pp) || !arg_safe(p) {
                continue;
            }
            let name = if dn.is_empty() {
                pp.file_name()
                    .map(|x| x.to_string_lossy().to_string())
                    .unwrap_or_default()
            } else {
                dn
            };
            add(
                &mut out,
                name,
                "workshop",
                "bi-launcher",
                String::new(),
                id,
                pp.clone(),
                p.to_string(),
                sz,
            );
        }
        let local = read("Local.json");
        for f in ["autodetectionDirectories", "userDirectories"] {
            for d in local
                .get(f)
                .as_arr()
                .map(|a| a.iter().take(32).cloned().collect::<Vec<_>>())
                .unwrap_or_default()
            {
                let dir = path_field(&d);
                let dp = PathBuf::from(&dir);
                if dir.is_empty() || !dp.is_dir() {
                    continue;
                }
                let list = if looks_like_mod(&dp) {
                    vec![dp]
                } else {
                    child_mods(&dp)
                };
                for m in list {
                    let s = m.to_string_lossy().to_string();
                    if !arg_safe(&s) {
                        continue;
                    }
                    let (n, _) = name_of(
                        &m,
                        &m.file_name()
                            .map(|x| x.to_string_lossy().to_string())
                            .unwrap_or_default(),
                    );
                    add(
                        &mut out,
                        n,
                        "launcher",
                        "bi-launcher-folder",
                        String::new(),
                        String::new(),
                        m,
                        s,
                        0,
                    );
                }
            }
        }
        for d in local
            .get("knownLocalMods")
            .as_arr()
            .map(|a| a.iter().take(MAX_MODS).cloned().collect::<Vec<_>>())
            .unwrap_or_default()
        {
            let dir = path_field(&d);
            let dp = PathBuf::from(&dir);
            if dir.is_empty() || !dp.is_dir() || !looks_like_mod(&dp) || !arg_safe(&dir) {
                continue;
            }
            let (n, _) = name_of(
                &dp,
                &dp.file_name()
                    .map(|x| x.to_string_lossy().to_string())
                    .unwrap_or_default(),
            );
            add(
                &mut out,
                n,
                "launcher",
                "bi-launcher-local",
                String::new(),
                String::new(),
                dp,
                dir.clone(),
                0,
            );
        }
    }
    for dp in o.extra.iter().take(96) {
        let s = dp.to_string_lossy().to_string();
        if !dp.is_absolute() || !dp.is_dir() || !looks_like_mod(dp) || !arg_safe(&s) {
            continue;
        }
        let folder = dp
            .file_name()
            .map(|x| x.to_string_lossy().to_string())
            .unwrap_or_default();
        let (n, _) = name_of(dp, &folder);
        add(&mut out, n, "local", "addon-folder", folder, String::new(), dp.clone(), s, 0);
    }
    for m in out.iter_mut() {
        if m.size_bytes == 0 {
            m.size_bytes = cached_size(&m.path);
        }
    }
    out
}

fn stamp_of(dir: &Path) -> i64 {
    paths::mtime_ms(dir)
        .max(paths::mtime_ms(&dir.join("addons")))
        .max(paths::mtime_ms(&dir.join("Addons")))
}

/// Folder sizes kept for the life of the process, keyed by path and the folder's (and addons\'s) mtime.
fn cached_size(dir: &Path) -> u64 {
    use std::collections::HashMap;
    use std::sync::{Mutex, OnceLock};
    static SIZES: OnceLock<Mutex<HashMap<String, (i64, u64)>>> = OnceLock::new();
    let key = paths::lower(dir);
    let stamp = stamp_of(dir);
    let map = SIZES.get_or_init(|| Mutex::new(HashMap::new()));
    if let Some((s, n)) = map.lock().ok().and_then(|g| g.get(&key).copied()) {
        if s == stamp {
            return n;
        }
    }
    let n = dir_size(dir);
    if let Ok(mut g) = map.lock() {
        g.insert(key, (stamp, n));
    }
    n
}

/// A cheap fingerprint of the folders a scan reads (their mtimes): it changes when a mod is added or removed.
pub fn scan_signature(o: &Sources) -> i64 {
    let mut dirs = vec![o.arma_dir.clone(), o.arma_dir.join("!Workshop")];
    let mut roots: Vec<PathBuf> = steam_root_of_game(&o.arma_dir).into_iter().collect();
    roots.extend(o.steam_roots.iter().cloned());
    for lib in game::libraries(&roots) {
        dirs.push(
            lib.join("steamapps")
                .join("workshop")
                .join("content")
                .join(game::ARMA_APP_ID),
        );
    }
    if let Some(l) = &o.launcher_dir {
        dirs.push(l.join("Steam.json"));
        dirs.push(l.join("Local.json"));
    }
    dirs.iter().fold(0i64, |acc, d| {
        acc.wrapping_mul(31).wrapping_add(paths::mtime_ms(d))
    })
}

fn path_field(v: &Value) -> String {
    if let Some(s) = v.as_str() {
        return s.to_string();
    }
    for k in [
        "Path",
        "path",
        "Directory",
        "directory",
        "FullPath",
        "ExtensionPath",
    ] {
        if let Some(s) = v.str_of(k).filter(|s| !s.is_empty()) {
            return s.to_string();
        }
    }
    String::new()
}

// The enabled set: launcher-mods.json, shared with the Node app, so both read and write the same v1 shape.

#[derive(Clone, Debug, PartialEq)]
pub struct Entry {
    pub folder: String,
    pub name: String,
    pub workshop_id: String,
    pub source: String,
    pub enabled: bool,
}
impl Entry {
    pub fn key(&self) -> String {
        if !self.workshop_id.is_empty() {
            self.workshop_id.clone()
        } else if !self.folder.is_empty() {
            self.folder.clone()
        } else {
            self.name.clone()
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Set {
    pub name: String,
    pub keys: Vec<String>,
    pub updated_at: f64,
}

#[derive(Clone, Debug, PartialEq, Default)]
pub struct State {
    pub updated_at: f64,
    pub mods: Vec<Entry>,
    pub extra_args: Vec<String>,
    pub sets: Vec<Set>,
}

fn folder_ok(f: &str) -> bool {
    f.starts_with('@')
        && f.len() > 1
        && f[1..]
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_. -".contains(&b))
}
fn id_ok(i: &str) -> bool {
    !i.is_empty() && i.len() <= 20 && i.bytes().all(|b| b.is_ascii_digit())
}
fn clean_key(k: &str) -> Option<String> {
    let t: String = k.trim().chars().take(200).collect();
    (!t.is_empty() && !t.contains([';', '&', '|', '`', '$', '>', '<'])).then_some(t)
}
pub fn clean_set_name(n: &str) -> String {
    n.chars()
        .filter(|c| (*c as u32) >= 0x20 && *c != '\u{7f}')
        .collect::<String>()
        .trim()
        .chars()
        .take(40)
        .collect()
}

pub fn state_file(data: &Path) -> PathBuf {
    data.join("launcher-mods.json")
}

pub fn read_state(data: &Path) -> State {
    let Some(j) = paths::read_text(&state_file(data)).and_then(|t| json::parse(&t).ok()) else {
        return State::default();
    };
    if j.get("v").as_f64() != Some(1.0) {
        return State::default();
    }
    let mods = j
        .get("mods")
        .as_arr()
        .map(|a| {
            a.iter()
                .take(MAX_MODS)
                .filter_map(|o| {
                    let name: String = o
                        .str_of("name")
                        .unwrap_or("")
                        .trim()
                        .chars()
                        .take(160)
                        .collect();
                    if name.is_empty() {
                        return None;
                    }
                    let f = o.str_of("folder").unwrap_or("").trim().to_string();
                    let id = o.str_of("workshopId").unwrap_or("");
                    Some(Entry {
                        folder: if folder_ok(&f) { f } else { String::new() },
                        name,
                        workshop_id: if id_ok(id) { id.into() } else { String::new() },
                        source: if o.str_of("source") == Some("steam") {
                            "steam".into()
                        } else {
                            "local".into()
                        },
                        enabled: o.get("enabled").as_bool() != Some(false),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    let extra_args = j
        .get("extraArgs")
        .as_arr()
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str())
                .map(|x| x.trim().chars().take(64).collect::<String>())
                .filter(|x| !x.is_empty() && !x.contains([';', '&', '|', '`', '$', '>', '<']))
                .take(16)
                .collect()
        })
        .unwrap_or_default();
    State {
        updated_at: j.get("updatedAt").as_f64().unwrap_or(0.0),
        mods,
        extra_args,
        sets: read_sets(j.get("activationSets")),
    }
}

fn read_sets(v: &Value) -> Vec<Set> {
    let mut out: Vec<Set> = Vec::new();
    for item in v
        .as_arr()
        .map(|a| a.iter().take(32).collect::<Vec<_>>())
        .unwrap_or_default()
    {
        let name = clean_set_name(item.str_of("name").unwrap_or(""));
        if name.is_empty()
            || out
                .iter()
                .any(|s| s.name.to_lowercase() == name.to_lowercase())
        {
            continue;
        }
        let keys = item
            .get("keys")
            .as_arr()
            .map(|a| {
                a.iter()
                    .filter_map(|k| k.as_str())
                    .filter_map(clean_key)
                    .take(512)
                    .collect()
            })
            .unwrap_or_default();
        out.push(Set {
            name,
            keys,
            updated_at: item.get("updatedAt").as_f64().unwrap_or(0.0),
        });
    }
    out
}

pub fn write_state(data: &Path, st: &State) -> std::io::Result<()> {
    let mods: Vec<Value> = st
        .mods
        .iter()
        .map(|m| {
            Value::Obj(
                Obj::new()
                    .with("folder", m.folder.as_str())
                    .with("name", m.name.as_str())
                    .with("workshopId", m.workshop_id.as_str())
                    .with("source", m.source.as_str())
                    .with("enabled", m.enabled),
            )
        })
        .collect();
    let sets: Vec<Value> = st
        .sets
        .iter()
        .map(|s| {
            Value::Obj(
                Obj::new()
                    .with("name", s.name.as_str())
                    .with(
                        "keys",
                        Value::Arr(s.keys.iter().map(|k| Value::from(k.as_str())).collect()),
                    )
                    .with("updatedAt", s.updated_at),
            )
        })
        .collect();
    let v = Value::Obj(
        Obj::new()
            .with("v", 1)
            .with("updatedAt", paths::now_ms())
            .with("mods", Value::Arr(mods))
            .with(
                "extraArgs",
                Value::Arr(
                    st.extra_args
                        .iter()
                        .map(|a| Value::from(a.as_str()))
                        .collect(),
                ),
            )
            .with("activationSets", Value::Arr(sets)),
    );
    paths::write_atomic(&state_file(data), json::stringify_pretty(&v).as_bytes())
}

/// New discoveries are added switched off; the user's choices are kept; vanished mods stay listed.
pub fn merge(st: &mut State, found: &[Discovered]) {
    let key = |w: &str, f: &str, n: &str| {
        if !w.is_empty() {
            format!("w:{}", w)
        } else if !f.is_empty() {
            format!("f:{}", f.to_lowercase())
        } else {
            format!("n:{}", n.to_lowercase())
        }
    };
    for d in found.iter().take(MAX_MODS) {
        if d.is_eem {
            continue;
        }
        let folder = if folder_ok(&d.folder) {
            d.folder.clone()
        } else {
            String::new()
        };
        let name = if d.name.is_empty() {
            d.key.clone()
        } else {
            d.name.clone()
        };
        let k = key(&d.workshop_id, &folder, &name);
        if let Some(e) = st
            .mods
            .iter_mut()
            .find(|m| key(&m.workshop_id, &m.folder, &m.name) == k)
        {
            e.name = name;
            continue;
        }
        st.mods.push(Entry {
            folder,
            name,
            workshop_id: d.workshop_id.clone(),
            source: if d.workshop_id.is_empty() {
                "local".into()
            } else {
                "steam".into()
            },
            enabled: false,
        });
    }
    st.mods.truncate(MAX_MODS);
}

/// How the views name one entry: its Workshop id, else its folder, else its name.
pub fn key_of(e: &Entry) -> String {
    [&e.workshop_id, &e.folder, &e.name]
        .into_iter()
        .find(|s| !s.is_empty())
        .cloned()
        .unwrap_or_default()
}

pub fn find_disk<'a>(list: &'a [Discovered], m: &Entry) -> Option<&'a Discovered> {
    if !m.workshop_id.is_empty() {
        if let Some(d) = list.iter().find(|d| d.workshop_id == m.workshop_id) {
            return Some(d);
        }
    }
    if !m.folder.is_empty() {
        if let Some(d) = list
            .iter()
            .find(|d| !d.folder.is_empty() && d.folder.eq_ignore_ascii_case(&m.folder))
        {
            return Some(d);
        }
    }
    list.iter()
        .find(|d| d.workshop_id.is_empty() && d.folder.is_empty() && d.name == m.name)
}

fn dup_name(n: &str) -> String {
    n.to_lowercase()
        .trim_start_matches('@')
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect()
}

/// The -mod= value: EEM first (the copy chosen), then each enabled mod found on disk, once.
/// Returns (arg, on the command line, enabled but not installed).
pub fn mod_arg(eem: &str, st: &State, found: &[Discovered]) -> (String, usize, Vec<Entry>) {
    let mut args = vec![eem.to_string()];
    let mut names: Vec<(String, String)> = Vec::new();
    let mut missing = Vec::new();
    for m in st.mods.iter().filter(|m| m.enabled) {
        let Some(d) = find_disk(found, m) else {
            missing.push(m.clone());
            continue;
        };
        let k = d.arg.to_lowercase();
        // EEM itself is already first, and the autotest build (@EEM-TEST) never loads next to it.
        if d.is_eem
            || ["@eem-test", "@eem_test", "@eemtest"].contains(&k.as_str())
            || args.iter().any(|a| a.to_lowercase() == k)
        {
            continue;
        }
        let dn = dup_name(&d.name);
        if !dn.is_empty()
            && names.iter().any(|(n, w)| {
                *n == dn && (w.is_empty() || d.workshop_id.is_empty() || *w == d.workshop_id)
            })
        {
            continue;
        }
        names.push((dn, d.workshop_id.clone()));
        args.push(d.arg.clone());
    }
    let n = args.len() - 1;
    (args.join(";"), n, missing)
}

/// One row of a session's `requiredMods`, as the server's join answer gives it.
#[derive(Clone, Debug, PartialEq)]
pub struct Required {
    pub name: String,
    pub workshop_id: String,
}

/// The server's `requiredMods` array, cleaned: 128 rows at most, a name (`name`, else `mod`), a
/// numeric Workshop id or none. These names come from another machine: they only ever pick a mod
/// found on this disk, they never reach the command line themselves.
pub fn parse_required(v: &Value) -> Vec<Required> {
    let mut out = Vec::new();
    for m in v
        .as_arr()
        .map(|a| a.iter().take(128).collect::<Vec<_>>())
        .unwrap_or_default()
    {
        let name: String = m
            .str_of("name")
            .filter(|s| !s.trim().is_empty())
            .or(m.str_of("mod"))
            .unwrap_or("")
            .trim()
            .chars()
            .take(160)
            .collect();
        let id = m.str_of("workshopId").unwrap_or("");
        let workshop_id = if id_ok(id) { id.to_string() } else { String::new() };
        if !name.is_empty() || !workshop_id.is_empty() {
            out.push(Required { name, workshop_id });
        }
    }
    out
}

/// Add the session's required mods that this PC has to a -mod= line built by mod_arg: matched by
/// Workshop id, else by name (folder, mod name or folder on disk, case and `@` ignored). Returns the
/// new line and the names of the ones not found here. EEM itself and anything already on the line
/// (by path or by name, so a Workshop copy and a local copy never both load) is left alone.
pub fn add_required(line: &str, req: &[Required], found: &[Discovered]) -> (String, Vec<String>) {
    let mut args: Vec<String> = line
        .split(';')
        .filter(|s| !s.is_empty())
        .map(String::from)
        .collect();
    let on_line = |args: &[String], d: &Discovered| args.iter().any(|a| a.eq_ignore_ascii_case(&d.arg));
    let mut names: Vec<String> = found
        .iter()
        .filter(|d| on_line(&args, d))
        .map(|d| dup_name(&d.name))
        .filter(|n| !n.is_empty())
        .collect();
    let mut missing = Vec::new();
    for r in req {
        let want = dup_name(&r.name);
        if ["eem", "eemtest"].contains(&want.as_str()) {
            continue;
        }
        let by_id = (!r.workshop_id.is_empty())
            .then(|| found.iter().find(|d| d.workshop_id == r.workshop_id))
            .flatten();
        let hit = by_id.or_else(|| {
            (!want.is_empty())
                .then(|| {
                    found.iter().find(|d| {
                        let base = d
                            .path
                            .file_name()
                            .map(|x| x.to_string_lossy().to_string())
                            .unwrap_or_default();
                        [d.name.as_str(), d.folder.as_str(), base.as_str()]
                            .iter()
                            .any(|n| dup_name(n) == want)
                    })
                })
                .flatten()
        });
        let Some(d) = hit else {
            missing.push(if r.name.is_empty() { r.workshop_id.clone() } else { r.name.clone() });
            continue;
        };
        let dn = dup_name(&d.name);
        let test_build = ["@eem-test", "@eem_test", "@eemtest"].contains(&d.arg.to_lowercase().as_str());
        if d.is_eem || test_build || on_line(&args, d) || (!dn.is_empty() && names.contains(&dn)) {
            continue;
        }
        names.push(dn);
        args.push(d.arg.clone());
    }
    (args.join(";"), missing)
}

// Arma 3 Launcher presets (the HTML file the launcher exports).

#[derive(Clone, Debug, PartialEq)]
pub struct PresetMod {
    pub name: String,
    pub workshop_id: String,
    pub source: &'static str,
}

pub fn decode_entities(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        let tail = &rest[i..];
        // An entity is short, so look for its ';' in the first 12 bytes only. Cut on a char boundary:
        // "&" followed by a CJK mod name puts byte 12 inside a character, and the slice panicked.
        let cut = (0..=tail.len().min(12)).rev().find(|&k| tail.is_char_boundary(k)).unwrap_or(0);
        let end = tail[..cut].find(';');
        let ent = end.map(|e| &tail[1..e]);
        let rep: Option<String> = ent.and_then(|e| match e {
            "lt" => Some("<".into()),
            "gt" => Some(">".into()),
            "quot" => Some("\"".into()),
            "apos" => Some("'".into()),
            "nbsp" => Some(" ".into()),
            "amp" => Some("&".into()),
            _ if e.starts_with("#x") || e.starts_with("#X") => u32::from_str_radix(&e[2..], 16)
                .ok()
                .and_then(char::from_u32)
                .map(String::from),
            _ if e.starts_with('#') => e[1..]
                .parse::<u32>()
                .ok()
                .and_then(char::from_u32)
                .map(String::from),
            _ => None,
        });
        match (rep, end) {
            (Some(r), Some(e)) => {
                out.push_str(&r);
                rest = &tail[e + 1..];
            }
            _ => {
                out.push('&');
                rest = &tail[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// Parse a preset export (core::preset::read_html); Err(reason) when the content is not one.
pub fn parse_preset(content: &str) -> Result<Vec<PresetMod>, String> {
    use super::preset::{self, ReadError, Source};
    match preset::read_html(content.as_bytes()) {
        Ok(p) => Ok(p
            .mods
            .into_iter()
            .map(|m| PresetMod {
                name: m.name,
                workshop_id: m.workshop_id,
                source: match m.source {
                    Source::Steam => "steam",
                    Source::Local => "local",
                    Source::Unknown => "unknown",
                },
            })
            .collect()),
        Err(ReadError::Empty) => Err("empty".into()),
        Err(ReadError::TooLarge) => Err("too-large".into()),
        Err(ReadError::NotPreset) => Err("not-a-preset".into()),
        Err(ReadError::Truncated) => Err("truncated".into()),
    }
}
/// Add the mods of a preset to the state, switched on (the user imported them to play with them).
pub fn import_preset(st: &mut State, list: &[PresetMod]) -> usize {
    let mut n = 0;
    for p in list.iter().take(MAX_MODS) {
        let id = if id_ok(&p.workshop_id) {
            p.workshop_id.clone()
        } else {
            String::new()
        };
        let hit = st.mods.iter_mut().find(|m| {
            (!id.is_empty() && m.workshop_id == id)
                || (id.is_empty()
                    && m.workshop_id.is_empty()
                    && m.name.eq_ignore_ascii_case(&p.name))
        });
        match hit {
            Some(m) => m.enabled = true,
            None => st.mods.push(Entry {
                folder: String::new(),
                name: p.name.clone(),
                workshop_id: id,
                source: if p.source == "steam" {
                    "steam".into()
                } else {
                    "local".into()
                },
                enabled: true,
            }),
        }
        n += 1;
    }
    n
}

pub fn save_set(st: &mut State, name: &str) -> Result<(), String> {
    let clean = clean_set_name(name);
    if clean.is_empty() {
        return Err("empty".into());
    }
    let keys: Vec<String> = st
        .mods
        .iter()
        .filter(|m| m.enabled)
        .map(|m| m.key())
        .filter_map(|k| clean_key(&k))
        .take(512)
        .collect();
    st.sets
        .retain(|s| s.name.to_lowercase() != clean.to_lowercase());
    st.sets.insert(
        0,
        Set {
            name: clean,
            keys,
            updated_at: paths::now_ms() as f64,
        },
    );
    st.sets.truncate(32);
    Ok(())
}

pub fn apply_set(st: &mut State, name: &str) -> bool {
    let Some(set) = st
        .sets
        .iter()
        .find(|s| s.name.eq_ignore_ascii_case(name.trim()))
        .cloned()
    else {
        return false;
    };
    for m in st.mods.iter_mut() {
        m.enabled = set.keys.contains(&m.key());
    }
    true
}

/// The .wrp names in a PBO header, read without unpacking (a terrain PBO is gigabytes). Only the first
/// 256 KiB are read: a .wrp listed past that in a huge header is missed.
pub fn pbo_worlds(file: &Path) -> Vec<String> {
    use std::io::Read;
    let mut buf = Vec::new();
    if std::fs::File::open(file)
        .and_then(|f| f.take(256 * 1024).read_to_end(&mut buf))
        .is_err()
    {
        return Vec::new();
    }
    let n = buf.len();
    let mut pos = 0usize;
    let mut out = Vec::new();
    let cstr = |pos: &mut usize| -> Option<String> {
        let end = buf[*pos..].iter().position(|b| *b == 0)? + *pos;
        let s: String = buf[*pos..end].iter().map(|&c| c as char).collect();
        *pos = end + 1;
        Some(s)
    };
    for _ in 0..8192 {
        if pos >= n {
            break;
        }
        let Some(name) = cstr(&mut pos) else { break };
        if pos + 20 > n {
            break;
        }
        let method = u32::from_le_bytes([buf[pos], buf[pos + 1], buf[pos + 2], buf[pos + 3]]);
        pos += 20;
        if name.is_empty() {
            if method != 0x5665_7273 {
                break;
            }
            for _ in 0..64 {
                match cstr(&mut pos) {
                    Some(k) if !k.is_empty() => {
                        if cstr(&mut pos).is_none() {
                            break;
                        }
                    }
                    _ => break,
                }
            }
            continue;
        }
        let base = name.rsplit(['\\', '/']).next().unwrap_or("");
        if let Some(w) = base
            .strip_suffix(".wrp")
            .or_else(|| base.strip_suffix(".WRP"))
        {
            if !w.is_empty() {
                out.push(w.to_string());
            }
        }
    }
    out
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum TerrainGroup {
    Base,
    Dlc,
    Mod,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Terrain {
    pub world: String,
    pub group: TerrainGroup,
    /// The DLC name, or the providing mod's name.
    pub label: String,
    /// The providing mod as the mod list keys it (Workshop id, else folder); empty for the game and DLC.
    pub mod_key: String,
    pub workshop_id: String,
}

impl Terrain {
    pub fn official(world: &str, dlc: &str) -> Terrain {
        let group = if dlc == "Arma 3" {
            TerrainGroup::Base
        } else {
            TerrainGroup::Dlc
        };
        Terrain {
            world: world.into(),
            group,
            label: dlc.into(),
            mod_key: String::new(),
            workshop_id: String::new(),
        }
    }
}

/// Creator DLC folders in the game directory: Eden lists their terrains like official ones.
pub const CDLC_FOLDERS: [&str; 7] = ["gm", "vn", "ws", "spe", "csla", "ef", "rf"];

/// Port of launcher/src/mods.ts scanTerrains: the official terrains, the Creator DLC folders, the @ folders next
/// to the game, then every discovered mod. Only PBO headers are read; one row per world name.
pub fn scan_terrains(arma: Option<&Path>, found: &[Discovered]) -> Vec<Terrain> {
    let mut out: Vec<Terrain> = game::OFFICIAL_TERRAINS
        .iter()
        .map(|(w, d)| Terrain::official(w, d))
        .collect();
    let mut scanned: Vec<String> = Vec::new();
    let mut scan = |dir: &Path, t: Terrain, out: &mut Vec<Terrain>| {
        let key = paths::lower(dir);
        if scanned.contains(&key) {
            return;
        }
        scanned.push(key);
        let Some(addons) = std::fs::read_dir(dir)
            .ok()
            .and_then(|rd| {
                rd.flatten().find(|e| {
                    e.file_name()
                        .to_string_lossy()
                        .eq_ignore_ascii_case("addons")
                })
            })
            .map(|e| e.path())
        else {
            return;
        };
        let Ok(rd) = std::fs::read_dir(&addons) else {
            return;
        };
        let mut pbos: Vec<PathBuf> = rd
            .flatten()
            .map(|e| e.path())
            .filter(|p| {
                p.extension()
                    .map(|x| x.eq_ignore_ascii_case("pbo"))
                    .unwrap_or(false)
            })
            .collect();
        pbos.sort();
        for p in pbos.iter().take(400) {
            for w in pbo_worlds(p) {
                if game::world_ok(&w) && !out.iter().any(|x| x.world.eq_ignore_ascii_case(&w)) {
                    out.push(Terrain {
                        world: w,
                        ..t.clone()
                    });
                }
            }
        }
    };
    if let Some(a) = arma {
        let mut entries: Vec<String> = std::fs::read_dir(a)
            .map(|rd| {
                rd.flatten()
                    .map(|e| e.file_name().to_string_lossy().to_string())
                    .collect()
            })
            .unwrap_or_default();
        entries.sort();
        for e in &entries {
            if CDLC_FOLDERS.contains(&e.to_ascii_lowercase().as_str()) {
                let t = Terrain {
                    world: String::new(),
                    group: TerrainGroup::Dlc,
                    label: format!("Creator DLC ({})", e),
                    mod_key: String::new(),
                    workshop_id: String::new(),
                };
                scan(&a.join(e), t, &mut out);
            }
        }
        for e in entries.iter().filter(|e| e.starts_with('@')) {
            let hit = found.iter().find(|d| d.folder.eq_ignore_ascii_case(e));
            let t = Terrain {
                world: String::new(),
                group: TerrainGroup::Mod,
                label: hit.map(|d| d.name.clone()).unwrap_or_else(|| e.clone()),
                mod_key: hit.map(|d| d.key.clone()).unwrap_or_else(|| e.clone()),
                workshop_id: hit.map(|d| d.workshop_id.clone()).unwrap_or_default(),
            };
            scan(&a.join(e), t, &mut out);
        }
    }
    for d in found
        .iter()
        .filter(|d| !d.is_eem && !d.path.as_os_str().is_empty())
    {
        let label = if !d.name.is_empty() {
            d.name.clone()
        } else if !d.folder.is_empty() {
            d.folder.clone()
        } else {
            d.path
                .file_name()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_default()
        };
        let t = Terrain {
            world: String::new(),
            group: TerrainGroup::Mod,
            label,
            mod_key: d.key.clone(),
            workshop_id: d.workshop_id.clone(),
        };
        scan(&d.path, t, &mut out);
    }
    out
}

#[cfg(test)]
mod tests {
    /// A mod.cpp with a letter whose lower case is longer ("İ" is 2 bytes, "i̇" is 3): positions found
    /// in the lower-cased text must not index the original one (a panic is an abort in the app).
    /// It reads byte for byte.
    #[test]
    fn a_mod_cpp_with_a_growing_letter_is_read_not_a_crash() {
        let t = "dir = \"İİİİ\"; name = \"Şehir İzmir\"; picture = \"x.paa\";";
        assert_eq!(cpp_field(t, "name"), "Şehir İzmir");
        assert_eq!(cpp_field(t, "picture"), "x.paa");
        for t in ["İ", "İname", "İİİİİİİİİİİİname = \"x", "ẞẞẞ name=\"y\""] {
            let _ = cpp_field(t, "name");
        }
    }

    use super::*;

    #[test]
    fn entities_next_to_cjk_names_do_not_panic() {
        // "&ab " is 4 bytes, then 3-byte characters: byte 12 falls inside the fourth one.
        let name = "&ab \u{65e5}\u{672c}\u{8a9e}\u{6a21}\u{7d44}";
        assert_eq!(decode_entities(name), name);
        assert_eq!(
            decode_entities("&amp;\u{65e5}\u{672c} &lt;\u{8a9e}&gt;"),
            "&\u{65e5}\u{672c} <\u{8a9e}>"
        );
        for cut in 0..name.len() {
            if name.is_char_boundary(cut) {
                let _ = decode_entities(&name[cut..]);
            }
        }
    }

    #[test]
    fn terrains_from_game_dlc_and_mods_one_row_each() {
        use crate::core::pbo::tests::make_pbo;
        let root = std::env::temp_dir().join(format!(
            "eem-native-terrains-{}",
            crate::core::sys::random_hex(4)
        ));
        let arma = root.join("Arma 3");
        let pbo = |dir: &Path, name: &str, wrp: &str| {
            std::fs::create_dir_all(dir.join("addons")).unwrap();
            std::fs::write(
                dir.join("addons").join(name),
                make_pbo(&[
                    (&format!("{}\\{}.wrp", name, wrp), b"x"),
                    ("config.bin", b"y"),
                ]),
            )
            .unwrap();
        };
        pbo(
            &arma.join("gm"),
            "gm_weferlingen.pbo",
            "gm_weferlingen_summer",
        );
        pbo(&arma.join("@Local Map"), "map.pbo", "localmap");
        pbo(&arma.join("@Dup"), "dup.pbo", "Chernarus");
        let ws = root.join("workshop").join("1234567890");
        pbo(&ws, "lythium.pbo", "lythium");
        pbo(&ws, "chern.pbo", "chernarus");
        std::fs::create_dir_all(arma.join("@NoTerrain").join("addons")).unwrap();
        let found = vec![Discovered {
            key: "1234567890".into(),
            name: "Lythium".into(),
            source: "workshop",
            origin: "steam-library",
            folder: String::new(),
            workshop_id: "1234567890".into(),
            path: ws.clone(),
            arg: ws.to_string_lossy().to_string(),
            size_bytes: 0,
            is_eem: false,
        }];
        let list = scan_terrains(Some(&arma), &found);
        let by = |w: &str| {
            list.iter()
                .find(|t| t.world.eq_ignore_ascii_case(w))
                .cloned()
        };
        assert_eq!(by("Altis").unwrap().group, TerrainGroup::Base);
        assert_eq!(by("Tanoa").unwrap().group, TerrainGroup::Dlc);
        let gm = by("gm_weferlingen_summer").expect("a Creator DLC terrain");
        assert_eq!(
            (gm.group, gm.label.as_str()),
            (TerrainGroup::Dlc, "Creator DLC (gm)")
        );
        assert_eq!(by("localmap").unwrap().label, "@Local Map");
        let ly = by("lythium").expect("a Workshop terrain");
        assert_eq!(
            (
                ly.label.as_str(),
                ly.workshop_id.as_str(),
                ly.mod_key.as_str()
            ),
            ("Lythium", "1234567890", "1234567890")
        );
        assert_eq!(
            list.iter()
                .filter(|t| t.world.eq_ignore_ascii_case("chernarus"))
                .count(),
            1,
            "one row per terrain"
        );
        assert!(
            !scan_terrains(None, &[])
                .iter()
                .any(|t| t.world == "lythium"),
            "no invented terrain"
        );
        let _ = std::fs::remove_dir_all(&root);
    }
    const FIXTURE: &str = include_str!("../../../tests/fixtures/arma3_launcher_preset.html");

    #[test]
    fn reads_a_real_launcher_preset() {
        let p = parse_preset(FIXTURE).expect("a real preset export");
        assert_eq!(
            p.iter().map(|m| m.workshop_id.as_str()).collect::<Vec<_>>(),
            vec!["450814997", "463939057", "894678801", "843577117", ""]
        );
        assert_eq!(p[3].name, "RHSUSAF & RHSAFRF <3", "entities decoded");
        assert_eq!(p[4].source, "local");
        assert!(
            !p.iter()
                .any(|m| m.name.contains("Contact") || m.name.contains("Mobilization")),
            "DLC rows are not mods"
        );
        assert!(
            parse_preset(&FIXTURE.replace("content=\"preset\"", "content=\"list\"")).is_ok(),
            "arma:Type=list"
        );
        assert!(
            parse_preset(&FIXTURE.replace(
                "<meta name=\"arma:Type\" content=\"preset\" />",
                "<meta content=\"preset\" name=\"arma:Type\"/>"
            ))
            .is_ok(),
            "attribute order"
        );
        assert_eq!(
            parse_preset("<html><body>hello</body></html>").unwrap_err(),
            "not-a-preset"
        );
    }

    #[test]
    fn mod_line_from_disk_only_eem_first_no_duplicates() {
        let root = std::env::temp_dir().join(format!(
            "eem-native-mods-{}",
            crate::core::sys::random_hex(4)
        ));
        for m in ["@CBA_A3", "@ace", "@EEM"] {
            std::fs::create_dir_all(root.join(m).join("addons")).unwrap();
        }
        std::fs::write(root.join("@EEM").join("addons").join("eem.pbo"), b"").unwrap();
        std::fs::write(root.join("@CBA_A3").join("mod.cpp"), "name = \"CBA_A3\";").unwrap();
        let found = discover_all(&Sources {
            arma_dir: root.clone(),
            steam_roots: vec![],
            launcher_dir: None,
            extra: vec![],
        });
        assert_eq!(found.len(), 3);
        let mut st = State::default();
        merge(&mut st, &found);
        assert!(
            st.mods.iter().all(|m| !m.enabled),
            "new discoveries are off"
        );
        assert!(
            !st.mods.iter().any(|m| m.folder == "@EEM"),
            "EEM is not a mod row"
        );
        for m in st.mods.iter_mut() {
            m.enabled = true;
        }
        import_preset(
            &mut st,
            &[
                PresetMod {
                    name: "CBA_A3".into(),
                    workshop_id: "450814997".into(),
                    source: "steam",
                },
                PresetMod {
                    name: "Ghost".into(),
                    workshop_id: "1".into(),
                    source: "steam",
                },
            ],
        );
        let (arg, n, missing) = mod_arg("@EEM", &st, &found);
        assert_eq!(arg, "@EEM;@CBA_A3;@ace");
        assert_eq!(n, 2);
        assert_eq!(
            missing
                .iter()
                .map(|m| m.workshop_id.as_str())
                .collect::<Vec<_>>(),
            vec!["450814997", "1"],
            "imported but not installed: listed with their Workshop ids"
        );
        save_set(&mut st, "Night ops").unwrap();
        for m in st.mods.iter_mut() {
            m.enabled = false;
        }
        assert!(apply_set(&mut st, "night OPS"));
        assert_eq!(st.mods.iter().filter(|m| m.enabled).count(), 4);
        write_state(&root, &st).unwrap();
        let back = read_state(&root);
        assert_eq!(back.mods, st.mods);
        assert_eq!(back.sets.len(), 1);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn worlds_from_a_pbo_header() {
        let mut b: Vec<u8> = Vec::new();
        b.extend_from_slice(b"\0");
        b.extend_from_slice(&0x5665_7273u32.to_le_bytes());
        b.extend_from_slice(&[0u8; 16]);
        b.extend_from_slice(b"prefix\0x\\y\0\0");
        for n in ["config.bin", "x\\world\\Chernarus.wrp"] {
            b.extend_from_slice(n.as_bytes());
            b.push(0);
            b.extend_from_slice(&[0u8; 20]);
        }
        b.extend_from_slice(b"\0");
        b.extend_from_slice(&[0u8; 20]);
        let f = std::env::temp_dir().join(format!(
            "eem-native-pbo-{}.pbo",
            crate::core::sys::random_hex(4)
        ));
        std::fs::write(&f, &b).unwrap();
        assert_eq!(pbo_worlds(&f), vec!["Chernarus"]);
        let _ = std::fs::remove_file(&f);
    }
    fn disc(name: &str, folder: &str, id: &str, arg: &str) -> Discovered {
        Discovered {
            key: if id.is_empty() { folder.into() } else { id.into() },
            name: name.into(),
            source: if id.is_empty() { "local" } else { "workshop" },
            origin: "game",
            folder: folder.into(),
            workshop_id: id.into(),
            path: PathBuf::from(arg),
            arg: arg.into(),
            size_bytes: 0,
            is_eem: false,
        }
    }

    // A join adds the session's required mods this PC has, even when the user left them off, and
    // names the ones it does not have. Names from the server never reach the line themselves.
    #[test]
    fn a_join_adds_the_sessions_required_mods_found_here() {
        let v = json::parse(r#"[{"name":"@CBA_A3","workshopId":"450814997"},{"mod":"ace"},{"name":"@EEM"},{"name":"Ghost;-init=x","workshopId":"12;3"},{"name":"  "},{"name":"@RHS"}]"#).unwrap();
        let req = parse_required(&v);
        assert_eq!(req.len(), 5, "the blank row is dropped");
        assert_eq!(req[3].workshop_id, "", "a malformed Workshop id is dropped");
        let found = vec![
            disc("CBA_A3", "", "450814997", "C:/ws/450814997"),
            disc("ace", "@ace", "", "@ace"),
            disc("RHS", "@RHS", "", "@RHS"),
        ];
        let (line, missing) = add_required("@EEM;@RHS", &req, &found);
        assert_eq!(line, "@EEM;@RHS;C:/ws/450814997;@ace", "RHS already on the line is not added twice");
        assert_eq!(missing, vec!["Ghost;-init=x".to_string()], "named, never put on the line");
        let (same, none) = add_required("@EEM", &[], &found);
        assert_eq!((same.as_str(), none.len()), ("@EEM", 0));
    }

    /// One mod on disk twice: the same Workshop item in two Steam libraries, and a local copy of it
    /// with the same name. The line carries it once, the first copy found; a different mod that
    /// only shares a name with a Workshop id of its own is not a copy and stays.
    #[test]
    fn two_copies_of_one_mod_go_on_the_line_once() {
        let lib1 = r"D:\Steam\steamapps\workshop\content\107410\450814997";
        let lib2 = r"E:\SteamLibrary\steamapps\workshop\content\107410\450814997";
        let list = vec![
            disc("CBA_A3", "", "450814997", lib1),
            disc("CBA_A3", "", "450814997", lib2),
            disc("CBA_A3", "@CBA_A3", "", "@CBA_A3"),
            disc("Fake Mod", "", "111", r"D:\w\111"),
            disc("Fake Mod", "", "222", r"D:\w\222"),
        ];
        let mut st = State::default();
        merge(&mut st, &list);
        for m in st.mods.iter_mut() {
            m.enabled = true;
        }
        let (arg, n, missing) = mod_arg("@EEM", &st, &list);
        assert_eq!(arg, format!("@EEM;{};D:\\w\\111;D:\\w\\222", lib1), "{}", arg);
        assert_eq!(n, 3);
        assert!(missing.is_empty());
        // The State lists the Workshop item once, whatever the number of copies.
        assert_eq!(st.mods.iter().filter(|m| m.workshop_id == "450814997").count(), 1);
    }

    // Ported from tests/armamods.test.ts: the folder scan, the -mod= line and the entity decoder.
    #[test]
    fn the_node_mod_line_vectors_hold_here() {
        assert_eq!(decode_entities("a &amp; b"), "a & b");
        assert_eq!(decode_entities("&lt;x&gt;"), "<x>");
        assert_eq!(decode_entities("&#65;&#66;"), "AB");
        assert_eq!(decode_entities("&#x41;"), "A");
        assert_eq!(decode_entities("&amp;lt;"), "&lt;", "decoded once, not twice");

        let tmp = std::env::temp_dir();
        assert!(!crate::core::game::arma_dir_ok(&tmp.to_string_lossy()), "a temp dir is not an Arma folder");
        let root = tmp.join(format!("eem-native-arma-{}", crate::core::sys::random_hex(4)));
        let none = discover_all(&Sources { arma_dir: root.join("missing"), steam_roots: vec![], launcher_dir: None, extra: vec![] });
        assert!(none.is_empty());
        std::fs::create_dir_all(root.join("@FakeMod").join("addons")).unwrap();
        std::fs::write(root.join(crate::core::game::ARMA_EXE), b"MZ").unwrap();
        assert!(crate::core::game::arma_dir_ok(&root.to_string_lossy()));
        std::fs::write(root.join("@FakeMod").join("addons").join("f.pbo"), b"x").unwrap();
        std::fs::write(root.join("@FakeMod").join("mod.cpp"), "version = \"1.2.3\";\nname = \"Fake Mod\";\nauthor = \"x\";\n").unwrap();
        std::fs::create_dir_all(root.join("@EmptyDir")).unwrap();
        std::fs::write(root.join("@notafolder"), b"x").unwrap();
        let found = discover_all(&Sources { arma_dir: root.clone(), steam_roots: vec![], launcher_dir: None, extra: vec![] });
        assert_eq!(found.len(), 1, "only the folder with addons/ is a mod: {:?}", found);
        assert_eq!((found[0].folder.as_str(), found[0].name.as_str()), ("@FakeMod", "Fake Mod"));

        // EEM first, the autotest build never next to it, duplicates once.
        let mut list = found.clone();
        list.push(disc("EEM test", "@EEM-TEST", "", "@EEM-TEST"));
        list.push(disc("ACE", "@ACE", "", "@ACE"));
        list.push(disc("ace", "@ace", "", "@ace"));
        let mut st = State::default();
        merge(&mut st, &list);
        for m in st.mods.iter_mut() {
            m.enabled = true;
        }
        let (arg, _, _) = mod_arg("@EEM", &st, &list);
        assert_eq!(arg, "@EEM;@FakeMod;@ACE");
        // Nothing that could end the list or start another argument reaches the line.
        for bad in ["a;rm -rf /", "x\"y", "a|b", "a&b", "$(x)", ""] {
            assert!(!arg_safe(bad), "{bad}");
        }
        assert!(arg_safe("@Good") && arg_safe(r"D:\SteamLibrary\steamapps\workshop\content\107410\450814997"));
        let _ = std::fs::remove_dir_all(&root);
    }
}
