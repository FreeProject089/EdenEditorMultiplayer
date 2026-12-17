//! What the Mods tab shows about one mod, read from its folder only: mod.cpp / meta.cpp, the PBO headers and
//! root configs, the signature files, Steam's own Workshop manifest. Nothing is fetched and nothing is run.
use super::png::Image;
use super::{paa, paths, pbo};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

#[derive(Clone, Debug, PartialEq)]
pub enum Steam {
    /// Not a Steam Workshop item, or Steam's manifest says nothing about it.
    Unknown,
    /// Steam has the latest version on disk; the time is Steam's own (ms).
    Current(i64),
    /// Steam knows a newer version than the one on disk: it downloads it when Steam runs.
    UpdatePending,
}

pub struct Detail {
    pub author: String,
    pub overview: String,
    pub url: String,
    /// Newest PBO on disk (ms).
    pub updated: i64,
    pub pbos: usize,
    pub unsigned: usize,
    pub keys: Vec<String>,
    /// The mods it needs, one row per mod (core::deps): installed ones point into the providers given.
    pub requires: Vec<super::deps::Need>,
    pub picture: Option<Image>,
    pub steam: Steam,
}

impl Detail {
    /// Signed for multiplayer: every PBO has a .bisign and the mod ships at least one key.
    pub fn signed(&self) -> bool {
        self.pbos > 0 && self.unsigned == 0 && !self.keys.is_empty()
    }
}

/// `field = "value";` from a mod.cpp or meta.cpp, with `""` unescaped. Statements are split on `;`,
/// so a `;` inside a quoted value cuts it short. Good enough for these files; not a config parser.
pub(crate) fn cpp_field(text: &str, field: &str) -> String {
    for line in text.split(';') {
        let t = line.trim();
        let Some(rest) = t
            .get(..field.len())
            .filter(|x| x.eq_ignore_ascii_case(field))
            .map(|_| &t[field.len()..])
        else {
            continue;
        };
        let Some(v) = rest.trim_start().strip_prefix('=') else {
            continue;
        };
        let v = v.trim();
        return v
            .strip_prefix('"')
            .and_then(|x| x.strip_suffix('"'))
            .unwrap_or(v)
            .replace("\"\"", "\"")
            .trim()
            .to_string();
    }
    String::new()
}

fn pbo_files(dir: &Path) -> Vec<PathBuf> {
    let addons = ["addons", "Addons"]
        .iter()
        .map(|a| dir.join(a))
        .find(|d| d.is_dir());
    let Some(a) = addons else { return Vec::new() };
    let mut v: Vec<PathBuf> = std::fs::read_dir(&a)
        .map(|rd| {
            rd.flatten()
                .map(|e| e.path())
                .filter(|p| {
                    p.extension()
                        .map(|x| x.eq_ignore_ascii_case("pbo"))
                        .unwrap_or(false)
                })
                .take(2000)
                .collect()
        })
        .unwrap_or_default();
    v.sort();
    v
}

/// CfgPatches names and requirements of a mod, kept for the life of the process per folder and mtime.
pub fn mod_patches(dir: &Path) -> (Vec<String>, Vec<String>) {
    static CACHE: OnceLock<Mutex<HashMap<String, (i64, Vec<String>, Vec<String>)>>> =
        OnceLock::new();
    let key = paths::lower(dir);
    let stamp = paths::mtime_ms(dir).max(paths::mtime_ms(&dir.join("addons")));
    let map = CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Some((s, a, b)) = map.lock().ok().and_then(|g| g.get(&key).cloned()) {
        if s == stamp {
            return (a, b);
        }
    }
    let mut names: Vec<String> = Vec::new();
    let mut req: Vec<String> = Vec::new();
    for f in pbo_files(dir) {
        let (n, r) = pbo::patches(&f);
        names.extend(n);
        for x in r {
            if !req.iter().any(|y| y.eq_ignore_ascii_case(&x)) {
                req.push(x);
            }
        }
    }
    req.retain(|r| !names.iter().any(|n| n.eq_ignore_ascii_case(r)));
    if let Ok(mut g) = map.lock() {
        g.insert(key, (stamp, names.clone(), req.clone()));
    }
    (names, req)
}

fn picture(dir: &Path, cpp: &str) -> Option<Image> {
    let mut cands: Vec<PathBuf> = Vec::new();
    for f in ["picture", "logo", "logoSmall", "logoOver"] {
        let v = cpp_field(cpp, f);
        if v.is_empty() || v.contains("..") {
            continue;
        }
        let rel = v.trim_start_matches(['\\', '/']).replace('/', "\\");
        let base = rel.rsplit('\\').next().unwrap_or("").to_string();
        cands.push(dir.join(&rel));
        cands.push(dir.join(&base));
        // "\@Mod\logo.paa" is relative to the game folder: the part after the mod folder name.
        if let Some((_, tail)) = rel.split_once('\\') {
            cands.push(dir.join(tail));
        }
    }
    for f in [
        "logo.paa",
        "logo_ca.paa",
        "mod.paa",
        "preview.png",
        "logo.png",
    ] {
        cands.push(dir.join(f));
    }
    for c in cands {
        let Ok(md) = std::fs::metadata(&c) else {
            continue;
        };
        if !md.is_file() || md.len() > 8 * 1024 * 1024 {
            continue;
        }
        let Ok(bytes) = std::fs::read(&c) else {
            continue;
        };
        let ext = c
            .extension()
            .map(|x| x.to_string_lossy().to_ascii_lowercase())
            .unwrap_or_default();
        let img = if ext == "paa" {
            paa::decode(&bytes, 256)
        } else if ext == "png" {
            super::png::decode(&bytes)
        } else {
            None
        };
        if img.is_some() {
            return img;
        }
    }
    None
}

/// Steam's record of a Workshop item: (time updated in ms, the manifest on disk, the newest manifest Steam knows).
pub fn acf_item(text: &str, id: &str) -> Option<(i64, String, String)> {
    let start = text.find("\"WorkshopItemDetails\"")?;
    let body = &text[start..];
    let at = body.find(&format!("\"{}\"", id))?;
    let block = &body[at..];
    let open = block.find('{')?;
    let close = block[open..].find('}')? + open;
    let inner = &block[open + 1..close];
    let field = |k: &str| -> String {
        inner
            .lines()
            .find_map(|l| {
                let mut parts = l.split('"').filter(|s| !s.trim().is_empty());
                (parts.next()? == k).then(|| parts.next().unwrap_or("").to_string())
            })
            .unwrap_or_default()
    };
    let t = field("timeupdated").parse::<i64>().unwrap_or(0) * 1000;
    Some((t, field("manifest"), field("latest_manifest")))
}

fn steam_state(dir: &Path, workshop_id: &str) -> Steam {
    if workshop_id.is_empty() {
        return Steam::Unknown;
    }
    // <library>\steamapps\workshop\content\107410\<id> -> <library>\steamapps\workshop\appworkshop_107410.acf
    let acf = dir
        .parent()
        .and_then(|p| p.parent())
        .and_then(|p| p.parent())
        .map(|w| w.join("appworkshop_107410.acf"));
    let Some(text) = acf.and_then(|f| paths::read_text(&f)) else {
        return Steam::Unknown;
    };
    match acf_item(&text, workshop_id) {
        Some((_, m, latest)) if !latest.is_empty() && !m.is_empty() && latest != m => {
            Steam::UpdatePending
        }
        Some((t, _, _)) if t > 0 => Steam::Current(t),
        _ => Steam::Unknown,
    }
}

/// Everything about one mod. `providers`: every installed mod, to name who provides what it needs.
pub fn read(dir: &Path, workshop_id: &str, providers: &[super::deps::Provider]) -> Detail {
    let cpp = paths::read_head(&dir.join("mod.cpp"), 16 * 1024);
    let meta = paths::read_head(&dir.join("meta.cpp"), 16 * 1024);
    let author = [cpp_field(&cpp, "author"), cpp_field(&meta, "author")]
        .into_iter()
        .find(|s| !s.is_empty())
        .unwrap_or_default();
    let overview = [cpp_field(&cpp, "overview"), cpp_field(&cpp, "tooltip")]
        .into_iter()
        .find(|s| !s.is_empty())
        .unwrap_or_default();
    let action = cpp_field(&cpp, "action");
    let url = if action.starts_with("https://")
        && !action.contains(char::is_whitespace)
        && action.len() < 300
    {
        action
    } else {
        String::new()
    };
    let files = pbo_files(dir);
    let updated = files.iter().map(|f| paths::mtime_ms(f)).max().unwrap_or(0);
    let unsigned = files
        .iter()
        .filter(|f| {
            let name = f
                .file_name()
                .map(|n| n.to_string_lossy().to_ascii_lowercase())
                .unwrap_or_default();
            let sigs = f.parent().and_then(|p| std::fs::read_dir(p).ok());
            !sigs
                .map(|rd| {
                    rd.flatten().any(|e| {
                        let n = e.file_name().to_string_lossy().to_ascii_lowercase();
                        n.starts_with(&name) && n.ends_with(".bisign")
                    })
                })
                .unwrap_or(false)
        })
        .count();
    let key_dirs: Vec<PathBuf> = std::fs::read_dir(dir)
        .map(|rd| {
            rd.flatten()
                .filter(|e| {
                    matches!(
                        e.file_name()
                            .to_string_lossy()
                            .to_ascii_lowercase()
                            .as_str(),
                        "keys" | "key"
                    )
                })
                .map(|e| e.path())
                .collect()
        })
        .unwrap_or_default();
    let keys: Vec<String> = key_dirs
        .iter()
        .filter_map(|k| std::fs::read_dir(k).ok())
        .flat_map(|rd| {
            rd.flatten()
                .map(|e| e.file_name().to_string_lossy().to_string())
                .collect::<Vec<_>>()
        })
        .filter(|n| n.to_ascii_lowercase().ends_with(".bikey"))
        .take(32)
        .collect();
    let requires = super::deps::needs(dir, providers);
    Detail {
        author,
        overview,
        url,
        updated,
        pbos: files.len(),
        unsigned,
        keys,
        requires,
        picture: picture(dir, &cpp),
        steam: steam_state(dir, workshop_id),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::pbo::tests::{make_pbo, rap_patches};

    #[test]
    fn detail_from_a_mod_folder() {
        let root = std::env::temp_dir().join(format!(
            "eem-native-moddetail-{}",
            crate::core::sys::random_hex(4)
        ));
        let lib = root.join("steamapps").join("workshop");
        let a = lib.join("content").join("107410").join("111");
        let cba = root.join("@CBA_A3");
        for d in [a.join("addons"), a.join("keys"), cba.join("addons")] {
            std::fs::create_dir_all(&d).unwrap();
        }
        std::fs::write(a.join("mod.cpp"), "name = \"Radios\";\nauthor = \"Osprey\";\noverview = \"Radios \"\"in\"\" Eden\";\naction = \"https://example.org/radios\";\npicture = \"\\@Radios\\logo.paa\";\n").unwrap();
        std::fs::write(
            a.join("addons").join("radio.pbo"),
            make_pbo(&[(
                "config.bin",
                &rap_patches("radio_core", &["cba_main", "A3_Data_F", "ghost_patch"]),
            )]),
        )
        .unwrap();
        std::fs::write(a.join("addons").join("radio.pbo.osprey.bisign"), b"sig").unwrap();
        std::fs::write(
            a.join("addons").join("extra.pbo"),
            make_pbo(&[("readme.txt", b"x")]),
        )
        .unwrap();
        std::fs::write(a.join("keys").join("osprey.bikey"), b"key").unwrap();
        std::fs::write(
            cba.join("addons").join("cba_main.pbo"),
            make_pbo(&[("config.bin", &rap_patches("cba_main", &[]))]),
        )
        .unwrap();
        std::fs::write(lib.join("appworkshop_107410.acf"), "\"AppWorkshop\"\n{\n\t\"WorkshopItemDetails\"\n\t{\n\t\t\"111\"\n\t\t{\n\t\t\t\"manifest\"\t\t\"5\"\n\t\t\t\"timeupdated\"\t\t\"1700000000\"\n\t\t\t\"latest_manifest\"\t\t\"6\"\n\t\t}\n\t}\n}\n").unwrap();
        let prov = |n: &str, id: &str, p: &PathBuf| super::super::deps::Provider { name: n.into(), workshop_id: id.into(), path: p.clone(), arg: String::new() };
        let d = read(&a, "111", &[prov("CBA_A3", "450814997", &cba), prov("Radios", "111", &a)]);
        assert_eq!(d.author, "Osprey");
        assert_eq!(d.overview, "Radios \"in\" Eden");
        assert_eq!(d.url, "https://example.org/radios");
        assert_eq!((d.pbos, d.unsigned), (2, 1), "extra.pbo has no signature");
        assert!(!d.signed());
        assert_eq!(d.keys, vec!["osprey.bikey"]);
        assert_eq!(
            d.requires.iter().map(|n| (n.name.as_str(), n.installed)).collect::<Vec<_>>(),
            vec![("ghost_patch", None), ("CBA_A3", Some(0))],
            "one row per mod, the missing one first; vanilla patches are left out"
        );
        assert!(d.picture.is_none(), "no picture on disk: placeholder");
        assert_eq!(d.steam, Steam::UpdatePending);
        assert_eq!(
            acf_item(
                &paths::read_text(&lib.join("appworkshop_107410.acf")).unwrap(),
                "111"
            )
            .unwrap()
            .0,
            1_700_000_000_000
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    /// Real mods, when this PC has the Steam Workshop folder of Arma 3: every mod whose mod.cpp names a
    /// .paa picture that exists must decode to a non-empty image.
    #[test]
    fn pictures_of_installed_workshop_mods_decode() {
        let roots = [
            std::env::var("EEM_WORKSHOP_DIR").unwrap_or_default(),
            r"C:\Program Files (x86)\Steam\steamapps\workshop\content\107410".to_string(),
        ];
        let Some(root) = roots.iter().map(PathBuf::from).find(|r| !r.as_os_str().is_empty() && r.is_dir()) else {
            eprintln!("no Arma 3 Workshop folder on this PC: skipped");
            return;
        };
        let (mut named, mut decoded, mut failed) = (0, 0, Vec::new());
        for e in std::fs::read_dir(&root).unwrap().flatten() {
            let dir = e.path();
            let Ok(cpp) = std::fs::read_to_string(dir.join("mod.cpp")) else { continue };
            let names_paa = ["picture", "logo"].iter().any(|f| {
                let v = cpp_field(&cpp, f);
                let base = v.rsplit(['\\', '/']).next().unwrap_or("").to_string();
                base.to_ascii_lowercase().ends_with(".paa") && dir.join(&base).is_file()
            });
            if !names_paa {
                continue;
            }
            named += 1;
            match picture(&dir, &cpp) {
                Some(img) if img.width > 0 && img.rgba.len() == (img.width * img.height * 4) as usize => decoded += 1,
                _ => failed.push(dir.display().to_string()),
            }
        }
        eprintln!("workshop pictures: {} named, {} decoded", named, decoded);
        assert!(failed.is_empty(), "pictures that did not decode: {:?}", failed);
    }
}
