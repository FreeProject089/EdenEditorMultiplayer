//! "Import an addon": a copy of a local folder or zip, kept in the app's own folder (EEM_HOME\addons).
//! Checked before anything lands there: the folder must hold addons\*.pbo declaring CfgEEMCompat (what
//! makes it an EEM addon, core::compat), must not be EEM itself, and every name in a zip must stay inside
//! its folder. An imported addon is listed as not official and is never put on the -mod= line by this:
//! the person switches its mod on like any other. Nothing in it is run here.
use super::{compat, paths, sys, update};
use std::path::{Path, PathBuf};

const MAX_FILES: usize = 20_000;
const MAX_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const MAX_ZIP: u64 = 512 * 1024 * 1024;

#[derive(Clone, Debug, PartialEq)]
pub enum ImportErr {
    NotFound,
    /// No addons\*.pbo declaring CfgEEMCompat.
    NotAddon,
    /// The folder holds eem.pbo: EEM itself.
    IsEem,
    TooLarge,
    BadZip(String),
    /// A zip entry that would land outside its folder (`\\`, `:`, a leading `/`, `.` or `..`).
    UnsafeName(String),
    /// A folder of that name is already imported.
    Exists(String),
    /// The item, or its addons\ folder, is a link or junction.
    Link,
    Io(String),
}

impl ImportErr {
    pub fn key(&self) -> &'static str {
        match self {
            ImportErr::NotFound => "app.addons.err.notFound",
            ImportErr::NotAddon => "app.addons.err.notAddon",
            ImportErr::IsEem => "app.addons.err.isEem",
            ImportErr::TooLarge => "app.addons.err.tooLarge",
            ImportErr::BadZip(_) => "app.addons.err.badZip",
            ImportErr::UnsafeName(_) => "app.addons.err.unsafeName",
            ImportErr::Exists(_) => "app.addons.err.exists",
            ImportErr::Link => "app.addons.err.link",
            ImportErr::Io(_) => "app.addons.err.io",
        }
    }

    /// The refusal code the game's extension sends for the same case (docs/dev/mod-compat.md,
    /// "addons-folder"), so a log or a report reads the same from both sides.
    pub fn code(&self) -> &'static str {
        match self {
            ImportErr::NotFound => "not-found",
            ImportErr::NotAddon => "not-addon",
            ImportErr::IsEem => "is-eem",
            ImportErr::TooLarge => "too-large",
            ImportErr::BadZip(_) => "bad-zip",
            ImportErr::UnsafeName(_) => "unsafe-name",
            ImportErr::Exists(_) => "exists",
            ImportErr::Link => "link",
            ImportErr::Io(_) => "io",
        }
    }
}

/// The folder the game uses: always %LOCALAPPDATA%\EEM\addons, whatever EEM_HOME says.
pub fn game_addons_dir() -> PathBuf {
    paths::local_app_data().join("EEM").join("addons")
}

/// Every folder addons are listed from: the app's own, then the game's when it is another one.
pub fn addon_roots() -> Vec<PathBuf> {
    let mut v = vec![addons_dir()];
    let g = game_addons_dir();
    if paths::lower(&g) != paths::lower(&v[0]) {
        v.push(g);
    }
    v
}

fn is_link(p: &Path) -> bool {
    std::fs::symlink_metadata(p).map(|m| m.file_type().is_symlink()).unwrap_or(false)
}

/// Holds addons\eem.pbo: EEM itself, never imported as an addon.
fn holds_eem(dir: &Path) -> bool {
    dir.join("addons").join("eem.pbo").is_file()
}

/// Where imported addons are kept.
pub fn addons_dir() -> PathBuf {
    paths::eem_home().join("addons")
}

/// "@Name" from a folder or zip name: letters, digits, `_ - .` only, so it is safe on a -mod= line.
fn folder_name(raw: &str) -> String {
    let s: String = raw
        .trim_start_matches('@')
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.' { c } else { '_' })
        .take(60)
        .collect();
    let s = s.trim_matches(['.', '_']).to_string();
    format!("@{}", if s.is_empty() { "addon" } else { &s })
}

/// Import `src` (a mod folder or a .zip holding one) into `root`. Returns the new folder and its addon.
pub fn import(src: &Path, root: &Path) -> Result<(PathBuf, compat::Addon), ImportErr> {
    if !src.exists() && !is_link(src) {
        return Err(ImportErr::NotFound);
    }
    if is_link(src) || (src.is_dir() && is_link(&src.join("addons"))) {
        return Err(ImportErr::Link);
    }
    std::fs::create_dir_all(root).map_err(|e| ImportErr::Io(e.to_string()))?;
    let staging = root.join(format!(".import-{}", sys::random_hex(6)));
    let r = (|| {
        let (name, staged) = if src.is_file() {
            stage_zip(src, &staging)?
        } else {
            // Checked where it is first: a folder that is not an addon is not copied at all.
            if holds_eem(src) {
                return Err(ImportErr::IsEem);
            }
            compat::scan_folder(src).ok_or(ImportErr::NotAddon)?;
            let name = folder_name(&src.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default());
            let dest = staging.join(&name);
            let mut budget = (MAX_FILES, MAX_BYTES);
            copy_tree(src, &dest, &mut budget)?;
            (name, dest)
        };
        if holds_eem(&staged) {
            return Err(ImportErr::IsEem);
        }
        let addon = compat::scan_folder(&staged).ok_or(ImportErr::NotAddon)?;
        let target = root.join(&name);
        if target.exists() {
            return Err(ImportErr::Exists(name));
        }
        std::fs::rename(&staged, &target).map_err(|e| ImportErr::Io(e.to_string()))?;
        let addon = compat::Addon { origin: compat::Origin::Unofficial(target.clone()), ..addon };
        Ok((target, addon))
    })();
    let _ = std::fs::remove_dir_all(&staging);
    r
}

fn copy_tree(from: &Path, to: &Path, budget: &mut (usize, u64)) -> Result<(), ImportErr> {
    std::fs::create_dir_all(to).map_err(|e| ImportErr::Io(e.to_string()))?;
    let rd = std::fs::read_dir(from).map_err(|e| ImportErr::Io(e.to_string()))?;
    for e in rd.flatten() {
        let t = e.file_type().map_err(|e| ImportErr::Io(e.to_string()))?;
        // Links are skipped: they could point anywhere on the disk.
        if t.is_symlink() {
            continue;
        }
        let dest = to.join(e.file_name());
        if t.is_dir() {
            copy_tree(&e.path(), &dest, budget)?;
        } else {
            let n = e.metadata().map(|m| m.len()).unwrap_or(0);
            if budget.0 == 0 || n > budget.1 {
                return Err(ImportErr::TooLarge);
            }
            budget.0 -= 1;
            budget.1 -= n;
            std::fs::copy(e.path(), &dest).map_err(|e| ImportErr::Io(e.to_string()))?;
        }
    }
    Ok(())
}

/// A name that stays inside the folder it is written to and means there what it says (no device
/// name, no trailing dot or space: eem_common::names), as path segments.
fn safe_segments(name: &str) -> Option<Vec<&str>> {
    eem_common::names::segments(name).ok()
}

/// Unpack the mod folder of a zip: the shallowest folder with addons/*.pbo (the zip's root itself when
/// it holds addons/ directly). Every name is checked before anything is written.
fn stage_zip(zip: &Path, staging: &Path) -> Result<(String, PathBuf), ImportErr> {
    let len = std::fs::metadata(zip).map(|m| m.len()).unwrap_or(0);
    if len > MAX_ZIP {
        return Err(ImportErr::TooLarge);
    }
    let bytes = std::fs::read(zip).map_err(|e| ImportErr::Io(e.to_string()))?;
    let entries = update::read_zip(&bytes).map_err(|e| ImportErr::BadZip(format!("{:?}", e)))?;
    let mut files: Vec<(Vec<&str>, &[u8])> = Vec::new();
    for e in &entries {
        let segs = safe_segments(&e.name).ok_or_else(|| ImportErr::UnsafeName(e.name.clone()))?;
        if let Some(d) = &e.data {
            files.push((segs, d));
        }
    }
    // Two entries Windows sees as one file (addons/x.pbo, addons/X.PBO): the second would replace the first.
    let joined: Vec<String> = files.iter().map(|(s, _)| s.join("/")).collect();
    if let Some(r) = eem_common::names::repeated(joined.iter().map(String::as_str)) {
        return Err(ImportErr::UnsafeName(r.to_string()));
    }
    let base = files
        .iter()
        .filter_map(|(s, _)| {
            let n = s.len();
            (n >= 2 && s[n - 2].eq_ignore_ascii_case("addons") && s[n - 1].to_ascii_lowercase().ends_with(".pbo")).then(|| s[..n - 2].to_vec())
        })
        .min_by_key(|p| p.len())
        .ok_or(ImportErr::NotAddon)?;
    let raw = base.last().map(|s| s.to_string()).unwrap_or_else(|| zip.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default());
    let name = folder_name(&raw);
    let dest = staging.join(&name);
    for (segs, data) in &files {
        if segs.len() <= base.len() || segs[..base.len()] != base[..] {
            continue;
        }
        let p = segs[base.len()..].iter().fold(dest.clone(), |p, s| p.join(s));
        if let Some(dir) = p.parent() {
            std::fs::create_dir_all(dir).map_err(|e| ImportErr::Io(e.to_string()))?;
        }
        std::fs::write(&p, data).map_err(|e| ImportErr::Io(e.to_string()))?;
    }
    Ok((name, dest))
}

/// Delete an imported copy. Only a folder directly inside `root`: anything else is left alone.
pub fn remove(dir: &Path, root: &Path) -> bool {
    let (Ok(d), Ok(r)) = (std::fs::canonicalize(dir), std::fs::canonicalize(root)) else { return false };
    if d.parent() != Some(r.as_path()) {
        return false;
    }
    std::fs::remove_dir_all(&d).is_ok()
}

/// The folder is one this app imported (inside `root`).
pub fn is_imported(dir: &Path, root: &Path) -> bool {
    match (std::fs::canonicalize(dir), std::fs::canonicalize(root)) {
        (Ok(d), Ok(r)) => d.parent() == Some(r.as_path()),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::pbo::tests::make_pbo;

    fn store_zip(files: &[(&str, &[u8])]) -> Vec<u8> {
        // A stored (method 0) zip: enough for read_zip.
        let mut out = Vec::new();
        let mut central = Vec::new();
        for (name, data) in files {
            let off = out.len() as u32;
            let crc = eem_common::report::crc32(data);
            let mut h = vec![0x50, 0x4b, 3, 4, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0];
            h.extend_from_slice(&crc.to_le_bytes());
            h.extend_from_slice(&(data.len() as u32).to_le_bytes());
            h.extend_from_slice(&(data.len() as u32).to_le_bytes());
            h.extend_from_slice(&(name.len() as u16).to_le_bytes());
            h.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(&h);
            out.extend_from_slice(name.as_bytes());
            out.extend_from_slice(data);
            let mut c = vec![0x50, 0x4b, 1, 2, 20, 0, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0];
            c.extend_from_slice(&crc.to_le_bytes());
            c.extend_from_slice(&(data.len() as u32).to_le_bytes());
            c.extend_from_slice(&(data.len() as u32).to_le_bytes());
            c.extend_from_slice(&(name.len() as u16).to_le_bytes());
            c.extend_from_slice(&[0; 12]);
            c.extend_from_slice(&off.to_le_bytes());
            c.extend_from_slice(name.as_bytes());
            central.extend_from_slice(&c);
        }
        let at = out.len() as u32;
        out.extend_from_slice(&central);
        let mut e = vec![0x50, 0x4b, 5, 6, 0, 0, 0, 0];
        e.extend_from_slice(&(files.len() as u16).to_le_bytes());
        e.extend_from_slice(&(files.len() as u16).to_le_bytes());
        e.extend_from_slice(&(central.len() as u32).to_le_bytes());
        e.extend_from_slice(&at.to_le_bytes());
        e.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&e);
        out
    }

    // An addon comes in from a folder or a zip, lands in the app's folder, and goes again; what is
    // not an addon, or a zip that tries to write outside its folder, leaves nothing behind.
    #[test]
    fn addons_are_imported_checked_and_removed() {
        let t = std::env::temp_dir().join(format!("eem-native-addimp-{}", sys::random_hex(4)));
        let root = t.join("home").join("addons");
        let compat_pbo = make_pbo(&[("config.cpp", b"class CfgPatches { class x { }; }; class CfgEEMCompat { };")]);
        let plain_pbo = make_pbo(&[("config.cpp", b"class CfgPatches { class y { }; };")]);

        let src = t.join("src").join("@My Addon");
        std::fs::create_dir_all(src.join("addons")).unwrap();
        std::fs::write(src.join("addons").join("x.pbo"), &compat_pbo).unwrap();
        std::fs::write(src.join("meta.cpp"), "name = \"My Addon\";").unwrap();
        let (dir, a) = import(&src, &root).unwrap();
        assert_eq!(dir, root.join("@My_Addon"));
        assert_eq!(a.name, "My Addon");
        assert_eq!(a.origin, compat::Origin::Unofficial(dir.clone()), "listed as not official");
        assert!(is_imported(&dir, &root));
        assert_eq!(import(&src, &root), Err(ImportErr::Exists("@My_Addon".into())));

        let other = t.join("src").join("@Plain");
        std::fs::create_dir_all(other.join("addons")).unwrap();
        std::fs::write(other.join("addons").join("y.pbo"), &plain_pbo).unwrap();
        assert_eq!(import(&other, &root), Err(ImportErr::NotAddon));

        let z = t.join("pack.zip");
        std::fs::write(&z, store_zip(&[("pack/@Zipped/addons/x.pbo", &compat_pbo), ("pack/@Zipped/readme.txt", b"hi"), ("pack/notes.txt", b"x")])).unwrap();
        let (zd, _) = import(&z, &root).unwrap();
        assert_eq!(zd, root.join("@Zipped"));
        assert!(zd.join("readme.txt").is_file() && !root.join("notes.txt").exists());

        let evil = t.join("evil.zip");
        std::fs::write(&evil, store_zip(&[("@E/addons/x.pbo", &compat_pbo), ("../../outside.txt", b"x")])).unwrap();
        assert_eq!(import(&evil, &root), Err(ImportErr::UnsafeName("../../outside.txt".into())));
        assert_eq!(import(&evil, &root).unwrap_err().code(), "unsafe-name");
        assert!(!t.join("outside.txt").exists());

        // Names Windows reads as something else: a device (`@X/NUL` would report ok and write
        // nothing), and the same file twice once case is folded (the second would replace the first).
        for (i, files) in [
            vec![("@X/addons/x.pbo", &compat_pbo[..]), ("@X/NUL", &b"x"[..])],
            vec![("@X/addons/x.pbo", &compat_pbo[..]), ("@X/readme.txt.", &b"x"[..])],
            vec![("@X/addons/x.pbo", &compat_pbo[..]), ("@X/addons/X.PBO", &plain_pbo[..])],
        ]
        .into_iter()
        .enumerate()
        {
            let z = t.join(format!("names{}.zip", i));
            std::fs::write(&z, store_zip(&files)).unwrap();
            assert_eq!(import(&z, &root).unwrap_err().code(), "unsafe-name", "{:?}", files.iter().map(|f| f.0).collect::<Vec<_>>());
            assert!(!root.join("@X").exists());
        }

        let me = t.join("src").join("@EEM");
        std::fs::create_dir_all(me.join("addons")).unwrap();
        std::fs::write(me.join("addons").join("eem.pbo"), &compat_pbo).unwrap();
        assert_eq!(import(&me, &root), Err(ImportErr::IsEem), "EEM itself is never an addon");
        let junk = t.join("junk.zip");
        std::fs::write(&junk, b"not a zip").unwrap();
        let e = import(&junk, &root).unwrap_err();
        assert_eq!(e.code(), "bad-zip");
        assert_eq!(import(&t.join("gone"), &root).unwrap_err().code(), "not-found");
        assert_eq!(std::fs::read_dir(&root).unwrap().count(), 2, "no staging folder left behind");

        assert!(!remove(&src, &root), "a folder outside the app's own is never deleted");
        assert!(src.is_dir());
        assert!(remove(&dir, &root) && !dir.exists());
        let _ = std::fs::remove_dir_all(&t);
    }
}
