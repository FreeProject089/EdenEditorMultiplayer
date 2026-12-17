//! The Eden missions saved on this PC, per Arma profile. Read-only: nothing here writes, renames or deletes.
//! Port of launcher/src/missions.ts (same ids: "<profile or .>/<Name>.<World>").
use super::paths;
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, PartialEq)]
pub struct Mission {
    pub id: String,
    pub kind: Kind,
    /// A packed .pbo: listed, never unpacked here.
    pub pbo: bool,
    pub path: PathBuf,
    pub profile: String,
    pub profile_name: String,
    pub folder: String,
    pub name: String,
    pub world: String,
    pub modified: i64,
    pub size_kb: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Kind {
    /// <profile>\missions: Eden's own saves.
    Missions,
    /// <profile>\mpmissions: exported multiplayer saves, also listed by Eden's Open dialog.
    MpMissions,
    /// MPMissions in the game folder: packed scenarios, not in Eden's Open dialog.
    Game,
}

impl Mission {
    /// Eden can open it from its Open dialog: a folder in a profile, not a .pbo.
    pub fn editable(&self) -> bool {
        self.kind != Kind::Game && !self.pbo
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Profile {
    pub profile: String,
    pub profile_name: String,
    pub dir: PathBuf,
    pub last_used: i64,
}

const MAX_MISSIONS: usize = 500;

/// Where "Documents" may be: OneDrive backup moves it, and Arma follows the move.
pub fn documents_dirs() -> Vec<PathBuf> {
    let home = paths::home();
    let mut out = vec![
        home.join("Documents"),
        home.join("OneDrive").join("Documents"),
    ];
    if let Some(od) = std::env::var_os("OneDrive") {
        out.push(PathBuf::from(od).join("Documents"));
    }
    out.dedup();
    out
}

/// %XX decoding as decodeURIComponent; an invalid sequence leaves the text as it is.
pub fn decode_uri(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let h = if i + 2 < b.len() {
                std::str::from_utf8(&b[i + 1..i + 3])
                    .ok()
                    .and_then(|x| u8::from_str_radix(x, 16).ok())
            } else {
                None
            };
            match h {
                Some(v) => {
                    out.push(v);
                    i += 3;
                }
                None => return s.to_string(),
            }
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).unwrap_or_else(|_| s.to_string())
}

fn last_profile_write(dir: &Path) -> Option<i64> {
    let rd = std::fs::read_dir(dir).ok()?;
    let mut last = 0;
    for e in rd.flatten() {
        if e.file_name()
            .to_string_lossy()
            .to_lowercase()
            .ends_with(".arma3profile")
        {
            last = last.max(paths::mtime_ms(&e.path()));
        }
    }
    Some(last)
}

/// Arma names a profile folder (and a mission folder) percent-encoded: "John Doe" is John%20Doe on disk.
/// `profile` keeps the folder name, which is what ids and the game use; `profile_name` is for display.
pub fn profiles(docs: &[PathBuf]) -> Vec<Profile> {
    let mut out: Vec<Profile> = Vec::new();
    for d in docs {
        let def = d.join("Arma 3");
        if def.exists() && !out.iter().any(|p| p.profile.is_empty()) {
            out.push(Profile {
                profile: String::new(),
                profile_name: String::new(),
                last_used: last_profile_write(&def).unwrap_or(0),
                dir: def,
            });
        }
        let others = d.join("Arma 3 - Other Profiles");
        let Ok(rd) = std::fs::read_dir(&others) else {
            continue;
        };
        let mut names: Vec<String> = rd
            .flatten()
            .map(|e| e.file_name().to_string_lossy().to_string())
            .collect();
        names.sort();
        for n in names {
            if n.is_empty()
                || n.chars().count() > 64
                || n.contains(['\\', '/', ':', '*', '?', '"', '<', '>', '|'])
                || out.iter().any(|p| p.profile == n)
            {
                continue;
            }
            let dir = others.join(&n);
            let Some(last) = last_profile_write(&dir) else {
                continue;
            };
            out.push(Profile {
                profile_name: decode_uri(&n),
                profile: n,
                dir,
                last_used: last,
            });
        }
    }
    out
}

fn split_folder(n: &str) -> Option<(String, String)> {
    let i = n.rfind('.')?;
    let (name, world) = (&n[..i], &n[i + 1..]);
    let ok_world = !world.is_empty()
        && world.len() <= 40
        && world
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_');
    let ok_name = !name.is_empty() && name.chars().count() <= 120;
    (ok_world && ok_name).then(|| (name.to_string(), world.to_string()))
}

pub fn missions_of(p: &Profile) -> Vec<Mission> {
    let pid = if p.profile.is_empty() {
        "."
    } else {
        &p.profile
    };
    let mut out = scan_dir(
        &p.dir.join("missions"),
        Kind::Missions,
        &format!("{}/", pid),
        p,
    );
    out.extend(scan_dir(
        &p.dir.join("mpmissions"),
        Kind::MpMissions,
        &format!("{}/mp/", pid),
        p,
    ));
    out.sort_by(|a, b| b.modified.cmp(&a.modified));
    out
}

/// The game folder's MPMissions: packed scenarios that ship with the game or a server.
pub fn game_missions(arma: &Path) -> Vec<Mission> {
    let p = Profile {
        profile: String::new(),
        profile_name: String::new(),
        dir: arma.to_path_buf(),
        last_used: 0,
    };
    let mut out = scan_dir(&arma.join("MPMissions"), Kind::Game, "game/", &p);
    for m in out.iter_mut() {
        m.profile_name.clear();
    }
    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    out
}

fn scan_dir(dir: &Path, kind: Kind, id_prefix: &str, p: &Profile) -> Vec<Mission> {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for e in rd.flatten() {
        let n = e.file_name().to_string_lossy().to_string();
        let path = dir.join(&n);
        let (stem, pbo) = match n
            .len()
            .checked_sub(4)
            .filter(|&i| n.is_char_boundary(i) && n[i..].eq_ignore_ascii_case(".pbo"))
        {
            Some(i) => (&n[..i], true),
            None => (n.as_str(), false),
        };
        let Some((name, world)) = split_folder(stem) else {
            continue;
        };
        let probe = if pbo {
            path.clone()
        } else {
            path.join("mission.sqm")
        };
        let Ok(md) = std::fs::metadata(&probe) else {
            continue;
        };
        if !md.is_file() {
            continue;
        }
        out.push(Mission {
            id: format!("{}{}", id_prefix, n),
            kind,
            pbo,
            path,
            profile: p.profile.clone(),
            profile_name: p.profile_name.clone(),
            folder: n.clone(),
            name: decode_uri(&name),
            world,
            modified: paths::mtime_ms(&probe),
            size_kb: md.len().div_ceil(1024),
        });
        if out.len() >= MAX_MISSIONS {
            break;
        }
    }
    out
}

/// Where a folder or file the user picked sits in the listing: its id, or None when Eden cannot open it from there.
pub fn locate(picked: &Path, all: &[Mission]) -> Option<String> {
    let dir = if picked
        .file_name()
        .map(|n| n.eq_ignore_ascii_case("mission.sqm"))
        .unwrap_or(false)
    {
        picked.parent()?
    } else {
        picked
    };
    let want = paths::lower(dir);
    all.iter()
        .find(|m| paths::lower(&m.path) == want)
        .map(|m| m.id.clone())
}

pub struct Listing {
    pub active: String,
    pub profiles: Vec<(Profile, usize, bool)>,
    pub missions: Vec<Mission>,
}

/// The active profile (written last) first, then the others.
pub fn list(docs: &[PathBuf]) -> Listing {
    let ps = profiles(docs);
    let act = ps.iter().max_by_key(|p| p.last_used).cloned();
    let mut sorted = ps.clone();
    sorted.sort_by(|a, b| {
        let aa = Some(a) == act.as_ref();
        let bb = Some(b) == act.as_ref();
        bb.cmp(&aa).then(b.last_used.cmp(&a.last_used))
    });
    let mut missions = Vec::new();
    let mut counts = Vec::new();
    for p in sorted {
        let ms = missions_of(&p);
        let is_act = Some(&p) == act.as_ref();
        counts.push((p.clone(), ms.len(), is_act));
        for m in ms {
            if missions.len() < MAX_MISSIONS {
                missions.push(m);
            }
        }
    }
    Listing {
        active: act.map(|p| p.profile).unwrap_or_default(),
        profiles: counts,
        missions,
    }
}

/// Resolve an id against the listing: never a path from the caller.
pub fn resolve(id: &str, docs: &[PathBuf]) -> Option<Mission> {
    if id.len() > 200 {
        return None;
    }
    list(docs).missions.into_iter().find(|m| m.id == id)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn lists_profiles_and_missions_read_only() {
        let docs = std::env::temp_dir().join(format!(
            "eem-native-missions-{}",
            crate::core::sys::random_hex(4)
        ));
        let def = docs.join("Arma 3");
        let other = docs.join("Arma 3 - Other Profiles").join("John%20Doe");
        for (d, n) in [
            (&def, "Raid.Altis"),
            (&other, "Op%20Night.Tanoa"),
            (&other, "NoSqm.Stratis"),
            (&other, "bad name"),
        ] {
            std::fs::create_dir_all(d.join("missions").join(n)).unwrap();
        }
        std::fs::write(
            def.join("missions").join("Raid.Altis").join("mission.sqm"),
            "version=54;",
        )
        .unwrap();
        std::fs::write(
            other
                .join("missions")
                .join("Op%20Night.Tanoa")
                .join("mission.sqm"),
            "x",
        )
        .unwrap();
        std::fs::create_dir_all(def.join("mpmissions").join("Coop.Malden")).unwrap();
        std::fs::write(
            def.join("mpmissions")
                .join("Coop.Malden")
                .join("mission.sqm"),
            "x",
        )
        .unwrap();
        std::fs::write(def.join("mpmissions").join("Packed.Altis.pbo"), "pbo").unwrap();
        std::fs::write(def.join("Arma3.Arma3Profile"), "a").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(30));
        std::fs::write(other.join("John%20Doe.Arma3Profile"), "b").unwrap();
        let l = list(&[docs.clone()]);
        assert_eq!(l.active, "John%20Doe", "the profile written last is active");
        assert_eq!(
            l.missions.len(),
            4,
            "folders with a mission.sqm, and packed missions"
        );
        assert_eq!(l.missions[0].id, "John%20Doe/Op%20Night.Tanoa");
        let mp = l
            .missions
            .iter()
            .find(|m| m.id == "./mp/Coop.Malden")
            .expect("mpmissions listed");
        assert!(mp.kind == Kind::MpMissions && mp.editable());
        let packed = l.missions.iter().find(|m| m.pbo).expect("a .pbo listed");
        assert_eq!(
            (
                packed.name.as_str(),
                packed.world.as_str(),
                packed.editable()
            ),
            ("Packed", "Altis", false)
        );
        assert_eq!(
            locate(
                &def.join("mpmissions")
                    .join("Coop.Malden")
                    .join("mission.sqm"),
                &l.missions
            )
            .as_deref(),
            Some("./mp/Coop.Malden")
        );
        assert_eq!(locate(&docs.join("elsewhere"), &l.missions), None);
        let arma = docs.join("game");
        std::fs::create_dir_all(arma.join("MPMissions")).unwrap();
        std::fs::write(arma.join("MPMissions").join("Escape.Tanoa.pbo"), "p").unwrap();
        let g = game_missions(&arma);
        assert_eq!(
            (g.len(), g[0].kind, g[0].editable(), g[0].id.as_str()),
            (1, Kind::Game, false, "game/Escape.Tanoa.pbo")
        );
        assert_eq!(l.missions[0].name, "Op Night");
        assert_eq!(l.missions[0].profile_name, "John Doe");
        assert!(l.missions.iter().any(|m| m.id == "./Raid.Altis"));
        assert_eq!(
            resolve("./Raid.Altis", &[docs.clone()]).unwrap().world,
            "Altis"
        );
        assert!(resolve("../../etc/passwd", &[docs.clone()]).is_none());
        assert_eq!(decode_uri("a%2"), "a%2");
        let _ = std::fs::remove_dir_all(&docs);
    }
}
