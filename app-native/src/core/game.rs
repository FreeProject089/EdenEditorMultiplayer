//! Steam, Arma 3 and the EEM copy the game loads. Read-only. Port of launcher/src/steam.ts and armafind.ts.
use super::{paths, sys};
use std::path::{Path, PathBuf};

/// The published Workshop item, in ONE place: tools/workshop.cjs reads it from this line for the steamcmd .vdf, the
/// app's links in ui/mod.rs are tested against it, and the frozen launcher's copy too (tests/launcher_steam.test.ts).
pub const WORKSHOP_ID: &str = "3848662766";
pub const ARMA_APP_ID: &str = "107410";
pub const ARMA_EXE: &str = "arma3_x64.exe";

pub fn workshop_url(id: &str) -> String {
    if (3..=20).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_digit()) {
        format!(
            "https://steamcommunity.com/sharedfiles/filedetails/?id={}",
            id
        )
    } else {
        String::new()
    }
}

fn is_dir(p: &Path) -> bool {
    p.is_dir()
}

/// Steam's install folders from the registry, existing only.
pub fn steam_roots_from_registry() -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    for (k, n) in [
        ("HKCU\\Software\\Valve\\Steam", "SteamPath"),
        ("HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam", "InstallPath"),
        ("HKLM\\SOFTWARE\\Valve\\Steam", "InstallPath"),
    ] {
        if let Some(v) = sys::reg_value(k, n) {
            let p = PathBuf::from(v.replace('/', "\\"));
            if is_dir(&p) && !out.iter().any(|x| paths::lower(x) == paths::lower(&p)) {
                out.push(p);
            }
        }
    }
    if !cfg!(windows) {
        // Native Steam (~/.steam/steam is usually a link to ~/.local/share/Steam), then Flatpak and Snap.
        // Compared after resolving links, or the one library would be listed twice.
        let mut seen: Vec<PathBuf> = Vec::new();
        for d in LINUX_STEAM_ROOTS {
            let p = paths::home().join(d);
            let real = std::fs::canonicalize(&p).unwrap_or_else(|_| p.clone());
            if is_dir(&p) && !seen.contains(&real) {
                seen.push(real);
                out.push(p);
            }
        }
    }
    out
}

/// Where Steam lives on Linux, relative to $HOME: native, Flatpak, Snap.
pub const LINUX_STEAM_ROOTS: &[&str] = &[
    ".steam/steam",
    ".local/share/Steam",
    ".var/app/com.valvesoftware.Steam/.local/share/Steam",
    ".var/app/com.valvesoftware.Steam/.steam/steam",
    "snap/steam/common/.local/share/Steam",
];

/// The Windows %LOCALAPPDATA% that Arma sees under Proton on Linux:
/// `<library>/steamapps/compatdata/107410/pfx/drive_c/users/steamuser/AppData/Local`. The extension reads its
/// launch orders there and the game writes its RPT files there, so the app must use this folder, not its own.
/// None until Proton has made the prefix (the game was started once through Steam): creating it ourselves
/// would make Proton believe the prefix exists and skip setting it up. The library that holds Arma wins.
pub fn proton_local_app_data(roots: &[PathBuf]) -> Option<PathBuf> {
    let libs = libraries(roots);
    let arma_first = libs
        .iter()
        .filter(|l| {
            l.join("steamapps")
                .join("common")
                .join("Arma 3")
                .join(ARMA_EXE)
                .is_file()
        })
        .chain(libs.iter());
    for lib in arma_first {
        let user = lib
            .join("steamapps")
            .join("compatdata")
            .join(ARMA_APP_ID)
            .join("pfx")
            .join("drive_c")
            .join("users")
            .join("steamuser");
        if user.is_dir() {
            return Some(user.join("AppData").join("Local"));
        }
    }
    None
}

/// The "path" entries of a libraryfolders.vdf (at most 32).
pub fn vdf_paths(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = text;
    while out.len() < 32 {
        let Some(i) = rest.find("\"path\"") else {
            break;
        };
        rest = &rest[i + 6..];
        let t = rest.trim_start();
        if !t.starts_with('"') {
            continue;
        }
        let body = &t[1..];
        let Some(end) = body.find('"') else { break };
        out.push(body[..end].replace("\\\\", "\\"));
        rest = &body[end + 1..];
    }
    out
}

/// Every Steam root plus every library its libraryfolders.vdf names (existing, deduplicated).
pub fn libraries(roots: &[PathBuf]) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    let mut add = |p: PathBuf| {
        if is_dir(&p) && !out.iter().any(|x| paths::lower(x) == paths::lower(&p)) {
            out.push(p);
        }
    };
    for r in roots {
        add(r.clone());
        let text = paths::read_head(&r.join("steamapps").join("libraryfolders.vdf"), 256 * 1024);
        for p in vdf_paths(&text) {
            add(PathBuf::from(p));
        }
    }
    out
}

#[cfg(windows)]
pub fn steam_exe(roots: &[PathBuf]) -> Option<PathBuf> {
    roots
        .iter()
        .map(|r| r.join("steam.exe"))
        .find(|e| e.is_file())
}

/// The Steam launcher on Linux: `steam` on PATH (distribution package), the Flatpak export, then a root's
/// own steam.sh. Each takes the same `-applaunch 107410 ...` arguments.
#[cfg(not(windows))]
pub fn steam_exe(roots: &[PathBuf]) -> Option<PathBuf> {
    let on_path = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).collect::<Vec<_>>())
        .unwrap_or_default()
        .into_iter()
        .map(|d| d.join("steam"));
    let flatpak = [
        PathBuf::from("/var/lib/flatpak/exports/bin/com.valvesoftware.Steam"),
        paths::home().join(".local/share/flatpak/exports/bin/com.valvesoftware.Steam"),
    ];
    on_path
        .chain(flatpak)
        .chain(roots.iter().map(|r| r.join("steam.sh")))
        .find(|e| e.is_file())
}

pub fn steam_arma(roots: &[PathBuf]) -> Option<PathBuf> {
    libraries(roots)
        .into_iter()
        .map(|l| l.join("steamapps").join("common").join("Arma 3"))
        .find(|d| d.join(ARMA_EXE).is_file())
}

#[derive(Clone, Debug, PartialEq)]
pub struct ArmaInstall {
    pub dir: PathBuf,
    pub source: &'static str,
    pub steam_main: bool,
}

/// Every Arma 3 on this PC: Bohemia registry, Steam libraries, then the usual folders of the given drives.
pub fn find_arma_all(roots: &[PathBuf], drives: &[String]) -> Vec<ArmaInstall> {
    let mut out: Vec<ArmaInstall> = Vec::new();
    let main_common = roots
        .first()
        .map(|r| paths::lower(&r.join("steamapps").join("common")));
    let mut add = |d: PathBuf, source: &'static str| {
        if out.iter().any(|x| paths::lower(&x.dir) == paths::lower(&d))
            || !d.join(ARMA_EXE).is_file()
        {
            return;
        }
        let steam_main = main_common
            .as_ref()
            .map(|m| paths::lower(&d).starts_with(m.as_str()))
            .unwrap_or(false);
        out.push(ArmaInstall {
            dir: d,
            source,
            steam_main,
        });
    };
    for k in [
        "HKLM\\SOFTWARE\\WOW6432Node\\Bohemia Interactive\\Arma 3",
        "HKLM\\SOFTWARE\\Bohemia Interactive\\Arma 3",
    ] {
        if let Some(v) = sys::reg_value(k, "main") {
            add(PathBuf::from(v), "bohemia-registry");
        }
    }
    for lib in libraries(roots) {
        add(lib.join("steamapps").join("common").join("Arma 3"), "steam");
    }
    for dr in drives {
        let base = PathBuf::from(format!("{}\\", dr.trim_end_matches('\\')));
        for sub in [
            &["SteamLibrary", "steamapps", "common", "Arma 3"][..],
            &["Steam", "steamapps", "common", "Arma 3"],
            &[
                "Program Files (x86)",
                "Steam",
                "steamapps",
                "common",
                "Arma 3",
            ],
            &["Games", "Arma 3"],
            &["Arma 3"],
        ] {
            let mut p = base.clone();
            for s in sub {
                p.push(s);
            }
            add(p, "drive-scan");
        }
    }
    out.sort_by_key(|a| !a.steam_main);
    out
}

/// The Arma this program runs under (<Arma 3>\!Workshop\@EEM\bin, or a Steam library copy), returned
/// as the path of arma3_x64.exe.
pub fn arma_from_exe_path(exe: &Path) -> Option<PathBuf> {
    let s = exe.to_string_lossy();
    if s.is_empty() || paths::is_unc(&s) {
        return None;
    }
    let parts: Vec<String> = exe
        .components()
        .map(|c| c.as_os_str().to_string_lossy().to_string())
        .collect();
    let mut cands: Vec<PathBuf> = Vec::new();
    if let Some(ws) = parts
        .iter()
        .position(|p| p.eq_ignore_ascii_case("!workshop"))
    {
        if ws > 0 {
            cands.push(parts[..ws].iter().collect());
        }
    }
    for i in 0..parts.len().saturating_sub(2) {
        if parts[i].eq_ignore_ascii_case("steamapps")
            && parts[i + 1].eq_ignore_ascii_case("common")
            && parts[i + 2].eq_ignore_ascii_case("arma 3")
        {
            cands.push(parts[..i + 3].iter().collect());
        }
    }
    cands
        .into_iter()
        .map(|c| c.join(ARMA_EXE))
        .find(|x| x.is_file())
}

/// A chosen Arma folder is valid when it is a local directory holding the exe (UNC refused before any stat).
pub fn arma_dir_ok(dir: &str) -> bool {
    !paths::is_unc(dir) && Path::new(dir).is_dir() && Path::new(dir).join(ARMA_EXE).is_file()
}

#[derive(Clone, Debug, PartialEq)]
pub struct EemCopy {
    pub kind: &'static str,
    pub dir: PathBuf,
    pub has_dll: bool,
    pub version: String,
    pub signed: bool,
}

/// versionStr = "x.y.z" from an uncompressed PBO.
pub fn pbo_version(pbo: &Path) -> String {
    let Ok(b) = std::fs::read(pbo) else {
        return String::new();
    };
    let text: String = b.iter().map(|&c| c as char).collect();
    let Some(i) = text.find("versionStr") else {
        return String::new();
    };
    let rest = text[i + 10..].trim_start();
    let Some(rest) = rest.strip_prefix('=') else {
        return String::new();
    };
    let rest = rest.trim_start();
    let Some(rest) = rest.strip_prefix('"') else {
        return String::new();
    };
    let v: String = rest.chars().take_while(|c| *c != '"').take(32).collect();
    if v.starts_with(|c: char| c.is_ascii_digit())
        && v.chars()
            .all(|c| c.is_ascii_alphanumeric() || ".+-".contains(c))
    {
        v
    } else {
        String::new()
    }
}

pub fn copy_at(kind: &'static str, dir: &Path) -> Option<EemCopy> {
    let pbo = dir.join("addons").join("eem.pbo");
    if !pbo.is_file() {
        return None;
    }
    let signed = std::fs::read_dir(dir.join("addons"))
        .map(|r| {
            r.flatten().any(|e| {
                let n = e.file_name().to_string_lossy().to_lowercase();
                n.starts_with("eem.pbo.") && n.ends_with(".bisign")
            })
        })
        .unwrap_or(false);
    Some(EemCopy {
        kind,
        dir: dir.to_path_buf(),
        has_dll: dir.join("EEM_x64.dll").is_file(),
        version: pbo_version(&pbo),
        signed,
    })
}

/// Every EEM copy on this PC, each folder once: the Workshop copy (from each Steam library, or a
/// !Workshop link), the @EEM in each Arma folder found, and the copy this app came with (EEM.exe in
/// its root or its bin folder, a dev build included). Anything that is not the Workshop item is "local".
pub fn find_copies(roots: &[PathBuf], arma_dirs: &[PathBuf], exe: Option<&Path>) -> Vec<EemCopy> {
    let mut copies: Vec<EemCopy> = Vec::new();
    let key = |d: &Path| paths::lower(&std::fs::canonicalize(d).unwrap_or_else(|_| d.to_path_buf()));
    let add = |c: Option<EemCopy>, copies: &mut Vec<EemCopy>| {
        if let Some(c) = c {
            let k = key(&c.dir);
            if !copies.iter().any(|x| key(&x.dir) == k) {
                copies.push(c);
            }
        }
    };
    for lib in libraries(roots) {
        let ws = lib.join("steamapps").join("workshop").join("content").join(ARMA_APP_ID).join(WORKSHOP_ID);
        add(copy_at("workshop", &ws), &mut copies);
    }
    for a in arma_dirs {
        add(copy_at("local", &a.join("@EEM")), &mut copies);
        // !Workshop holds links named after each mod, not after its id: only the resolved path
        // says which one is EEM.
        if let Ok(rd) = std::fs::read_dir(a.join("!Workshop")) {
            for e in rd.flatten() {
                let p = e.path();
                let real = std::fs::canonicalize(&p).unwrap_or(p.clone());
                if real.to_string_lossy().ends_with(WORKSHOP_ID) {
                    add(copy_at("workshop", &p), &mut copies);
                }
            }
        }
    }
    if let Some(dir) = exe.and_then(|e| e.parent()) {
        let root = if dir.join("addons").join("eem.pbo").is_file() { Some(dir) } else { dir.parent() };
        if let Some(r) = root {
            let ws = r.components().any(|c| c.as_os_str() == WORKSHOP_ID);
            add(copy_at(if ws { "workshop" } else { "local" }, r), &mut copies);
        }
    }
    copies
}

/// What the app says about the copy it chose, so an older one is never launched without a word.
#[derive(Clone, Debug, PartialEq, Default)]
pub struct EemNote {
    /// A copy found with a higher version than the chosen one.
    pub newer: Option<EemCopy>,
    /// The chosen copy's version could not be read while another's could.
    pub unknown: bool,
    /// "Local copy" is set and the local copy picked earlier is gone: the newest local one is used.
    pub pick_gone: bool,
    /// "Local copy" is set and there is none: the newest copy is used.
    pub no_local: bool,
}

fn rank(c: &EemCopy) -> (bool, [u32; 4], bool) {
    let v = super::update::parse_version(&c.version);
    // A copy without its DLL cannot reach the server: it only wins when no copy has one.
    (c.has_dll, v.unwrap_or([0; 4]), c.kind == "workshop")
}

/// The copy Play loads, from those found. By default the newest version (read from each copy's
/// eem.pbo, never from folder dates; a copy whose version cannot be read ranks last, a tie goes to
/// the Workshop copy, which Steam keeps current). With `local_first`, a local copy: the one picked
/// (`pick`, a folder) when it is still there, else the newest local one. The note says when another
/// copy is newer, so the choice is always visible.
pub fn pick_copy(copies: &[EemCopy], local_first: bool, pick: &str) -> (Option<usize>, EemNote) {
    let mut note = EemNote::default();
    let best = |idx: &mut dyn Iterator<Item = usize>| idx.max_by(|&a, &b| rank(&copies[a]).cmp(&rank(&copies[b])).then(b.cmp(&a)));
    let mut chosen = None;
    if local_first {
        let picked = (!pick.is_empty())
            .then(|| copies.iter().position(|c| c.kind == "local" && paths::lower(&c.dir) == paths::lower(Path::new(pick))))
            .flatten();
        note.pick_gone = !pick.is_empty() && picked.is_none();
        chosen = picked.or_else(|| best(&mut (0..copies.len()).filter(|&i| copies[i].kind == "local")));
        note.no_local = chosen.is_none() && !copies.is_empty();
    }
    let chosen = chosen.or_else(|| best(&mut (0..copies.len())));
    if let Some(i) = chosen {
        let mine = &copies[i].version;
        let known = super::update::parse_version(mine).is_some();
        note.newer = copies
            .iter()
            .filter(|c| super::update::newer(&c.version, mine))
            .max_by_key(|c| super::update::parse_version(&c.version))
            .cloned();
        note.unknown = !known && copies.iter().any(|c| super::update::parse_version(&c.version).is_some());
    }
    (chosen, note)
}

/// find_copies then pick_copy: the copy the game loads, every copy found, and what to say about it.
pub fn choose_eem(
    roots: &[PathBuf],
    arma_dirs: &[PathBuf],
    exe: Option<&Path>,
    local_first: bool,
    pick: &str,
) -> (Option<EemCopy>, Vec<EemCopy>, EemNote) {
    let copies = find_copies(roots, arma_dirs, exe);
    let (i, note) = pick_copy(&copies, local_first, pick);
    (i.map(|i| copies[i].clone()), copies, note)
}

/// A folder as the app shows it: its last three parts, so a user name in the path stays off screen
/// (and out of screenshots). "D:\SteamLibrary\steamapps\common\Arma 3\@EEM" -> "...\common\Arma 3\@EEM".
pub fn short_dir(p: &Path) -> String {
    let parts: Vec<String> = p
        .components()
        .filter(|c| matches!(c, std::path::Component::Normal(_)))
        .map(|c| c.as_os_str().to_string_lossy().to_string())
        .collect();
    let sep = if p.to_string_lossy().contains('/') && !p.to_string_lossy().contains('\\') { "/" } else { "\\" };
    if parts.len() <= 3 {
        return p.to_string_lossy().to_string();
    }
    format!("...{}{}", sep, parts[parts.len() - 3..].join(sep))
}

/// How the game is started: "steam" or "direct", and why (an i18n key).
pub fn launch_plan(
    mode: &str,
    steam_exe: bool,
    second: bool,
    blocked: bool,
    foreign: bool,
) -> (&'static str, &'static str) {
    plan_for(cfg!(windows), mode, steam_exe, second, blocked, foreign)
}

/// launch_plan for a given system. Off Windows the game is a Windows program run by Proton, which only
/// Steam starts: there is no direct start, whatever the setting (launch::start refuses one with a reason).
fn plan_for(
    windows: bool,
    mode: &str,
    steam_exe: bool,
    second: bool,
    blocked: bool,
    foreign: bool,
) -> (&'static str, &'static str) {
    if !windows {
        return if steam_exe {
            ("steam", "app.launch.why.steam")
        } else {
            ("direct", "app.launch.why.nosteam")
        };
    }
    if foreign && steam_exe && mode != "direct" {
        return ("direct", "app.launch.why.foreign");
    }
    if second {
        return ("direct", "app.launch.why.second");
    }
    if mode == "direct" {
        return ("direct", "app.launch.why.setting");
    }
    if !steam_exe {
        return ("direct", "app.launch.why.nosteam");
    }
    if blocked && mode != "steam" {
        return ("direct", "app.launch.why.battleye");
    }
    ("steam", "app.launch.why.steam")
}

/// steam.exe arguments: -applaunch 107410 -noLauncher <game args>. -useBE / -beservice never pass:
/// with BattlEye on, the EEM extension is not loaded (see rpt_block_hint).
pub fn steam_args(game: &[String]) -> Vec<String> {
    let mut out = vec![
        "-applaunch".to_string(),
        ARMA_APP_ID.to_string(),
        "-noLauncher".to_string(),
    ];
    out.extend(
        game.iter()
            .filter(|a| {
                let l = a.to_lowercase();
                l != "-usebe" && l != "-beservice" && l != "-nolauncher"
            })
            .cloned(),
    );
    out
}

/// The newest RPT showed the extension blocked (BattlEye): the next start bypasses Steam.
pub fn rpt_block_hint(rpt_dir: &Path) -> bool {
    let Some(f) = newest_rpt(rpt_dir) else {
        return false;
    };
    let tail = String::from_utf8_lossy(&paths::read_tail(&f, 1024 * 1024)).to_lowercase();
    tail.contains("call extension 'eem' could not be loaded")
}

pub fn newest_rpt(dir: &Path) -> Option<PathBuf> {
    std::fs::read_dir(dir)
        .ok()?
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.extension()
                .map(|x| x.eq_ignore_ascii_case("rpt"))
                .unwrap_or(false)
        })
        .max_by_key(|p| paths::mtime_ms(p))
}

pub fn arma_running() -> bool {
    sys::image_running(ARMA_EXE)
}

/// Fixed drives, for the explicit "search all drives" action.
pub fn fixed_drives() -> Vec<String> {
    let mut out = Vec::new();
    if cfg!(windows) {
        for c in b'C'..=b'Z' {
            let d = format!("{}:\\", c as char);
            if Path::new(&d).is_dir() {
                out.push(format!("{}:", c as char));
            }
        }
    }
    out
}

pub const OFFICIAL_TERRAINS: &[(&str, &str)] = &[
    ("Altis", "Arma 3"),
    ("Stratis", "Arma 3"),
    ("Malden", "Arma 3: Malden"),
    ("Tanoa", "Arma 3: Apex"),
    ("Enoch", "Arma 3: Contact"),
    ("VR", "Arma 3"),
];

pub fn world_ok(w: &str) -> bool {
    !w.is_empty() && w.len() <= 40 && w.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn libraries_from_a_fake_steam_tree() {
        let root = std::env::temp_dir().join(format!("eem-native-steam-{}", sys::random_hex(4)));
        let lib2 = root.join("lib2");
        let arma = lib2.join("steamapps").join("common").join("Arma 3");
        std::fs::create_dir_all(root.join("steam").join("steamapps")).unwrap();
        std::fs::create_dir_all(&arma).unwrap();
        std::fs::write(arma.join(ARMA_EXE), b"").unwrap();
        let vdf = format!("\"libraryfolders\"\n{{\n\t\"0\"\n\t{{\n\t\t\"path\"\t\t\"{}\"\n\t}}\n\t\"1\"\n\t{{\n\t\t\"path\"\t\t\"{}\"\n\t}}\n}}\n", root.join("steam").display().to_string().replace('\\', "\\\\"), lib2.display().to_string().replace('\\', "\\\\"));
        std::fs::write(
            root.join("steam")
                .join("steamapps")
                .join("libraryfolders.vdf"),
            vdf,
        )
        .unwrap();
        let roots = vec![root.join("steam")];
        assert_eq!(libraries(&roots).len(), 2);
        assert_eq!(steam_arma(&roots).unwrap(), arma);
        let ws = lib2
            .join("steamapps")
            .join("workshop")
            .join("content")
            .join(ARMA_APP_ID)
            .join(WORKSHOP_ID);
        std::fs::create_dir_all(ws.join("addons")).unwrap();
        std::fs::write(
            ws.join("addons").join("eem.pbo"),
            b"..versionStr = \"0.7.0\";..",
        )
        .unwrap();
        std::fs::write(ws.join("EEM_x64.dll"), b"").unwrap();
        std::fs::create_dir_all(arma.join("@EEM").join("addons")).unwrap();
        std::fs::write(
            arma.join("@EEM").join("addons").join("eem.pbo"),
            b"versionStr=\"0.6.0\"",
        )
        .unwrap();
        let armas = vec![arma.clone()];
        let (c, all, note) = choose_eem(&roots, &armas, None, false, "");
        assert_eq!(c.as_ref().unwrap().kind, "workshop");
        assert_eq!(c.unwrap().version, "0.7.0");
        assert_eq!(all.len(), 2);
        assert_eq!(note, EemNote::default());
        // Local first: the game folder's copy, and the word that the Workshop one is newer.
        let (c, _, note) = choose_eem(&roots, &armas, None, true, "");
        assert_eq!(c.unwrap().kind, "local");
        assert_eq!(note.newer.unwrap().version, "0.7.0");
        // The app's own copy (EEM.exe in @EEM\bin) is the same folder: found once.
        let own = arma.join("@EEM").join("bin").join("EEM.exe");
        assert_eq!(choose_eem(&roots, &armas, Some(&own), true, "").1.len(), 2);
        let exe = arma
            .join("!Workshop")
            .join("@EEM")
            .join("bin")
            .join("EEM.exe");
        assert_eq!(arma_from_exe_path(&exe).unwrap(), arma.join(ARMA_EXE));
        let _ = std::fs::remove_dir_all(&root);
    }
    fn cp(kind: &'static str, dir: &str, v: &str, dll: bool) -> EemCopy {
        EemCopy { kind, dir: PathBuf::from(dir), has_dll: dll, version: v.into(), signed: false }
    }

    /// The newest version wins by default, wherever it is; a tie goes to the Workshop copy; an
    /// unreadable version ranks last; a copy without its DLL only when nothing else is there.
    #[test]
    fn the_newest_copy_is_loaded_by_default() {
        let ws = cp("workshop", r"D:\Steam\workshop\3848662766", "0.7.0", true);
        let old = cp("local", r"D:\Arma 3\@EEM", "0.6.0", true);
        let dev = cp("local", r"E:\EEM\build\@EEM", "0.7.1", true);
        let (i, n) = pick_copy(&[ws.clone(), old.clone()], false, "");
        assert_eq!((i, n.newer.clone()), (Some(0), None));
        let (i, n) = pick_copy(&[ws.clone(), old.clone(), dev.clone()], false, "");
        assert_eq!(i, Some(2), "a newer local build beats the Workshop copy");
        assert!(n.newer.is_none());
        let same = cp("local", r"D:\Arma 3\@EEM", "0.7.0", true);
        assert_eq!(pick_copy(&[same.clone(), ws.clone()], false, "").0, Some(1), "a tie: the Workshop copy");
        let blank = cp("local", r"D:\Arma 3\@EEM", "", true);
        let (i, n) = pick_copy(&[blank.clone(), old.clone()], false, "");
        assert_eq!(i, Some(1), "an unreadable version ranks last");
        assert!(!n.unknown);
        let (i, n) = pick_copy(&[blank.clone()], false, "");
        assert_eq!((i, n.unknown), (Some(0), false), "alone, it is used; there is nothing to compare");
        let nodll = cp("local", r"D:\Arma 3\@EEM", "0.9.0", false);
        let (i, n) = pick_copy(&[nodll.clone(), ws.clone()], false, "");
        assert_eq!(i, Some(1), "without its DLL a copy cannot reach the server");
        assert_eq!(n.newer.unwrap().version, "0.9.0", "and the newer one is still named");
        assert_eq!(pick_copy(&[], false, "").0, None);
    }

    /// Local first: the local copy picked earlier while it is there, else the newest local one;
    /// none at all falls back to the newest copy. Each case says what it did.
    #[test]
    fn local_first_names_its_copy_and_says_when_another_is_newer() {
        let ws = cp("workshop", r"D:\Steam\workshop\3848662766", "0.7.0", true);
        let old = cp("local", r"D:\Arma 3\@EEM", "0.6.0", true);
        let dev = cp("local", r"E:\EEM\build\@EEM", "0.7.1", true);
        let all = [ws.clone(), old.clone(), dev.clone()];
        let (i, n) = pick_copy(&all, true, "");
        assert_eq!(i, Some(2), "the newest local copy");
        assert!(n.newer.is_none() && !n.pick_gone && !n.no_local);
        let (i, n) = pick_copy(&all, true, r"d:\arma 3\@eem");
        assert_eq!(i, Some(1), "the one picked, whatever the case of its path");
        assert_eq!(n.newer.unwrap().version, "0.7.1", "and the newest copy found is named");
        let (i, n) = pick_copy(&all, true, r"C:\gone\@EEM");
        assert_eq!((i, n.pick_gone), (Some(2), true));
        let (i, n) = pick_copy(&[ws.clone()], true, "");
        assert_eq!((i, n.no_local), (Some(0), true));
        let blank = cp("local", r"D:\Arma 3\@EEM", "", true);
        let (i, n) = pick_copy(&[ws.clone(), blank], true, "");
        assert_eq!((i, n.unknown), (Some(1), true), "a local copy of unknown version beside a known one: said");
    }

    /// A mod folder built by tools/pack_pbo.py (EEM_REAL_MOD=<the @EEM folder>; skipped without it):
    /// the version the app reads from its eem.pbo is the one in version.json, and Play's chooser
    /// takes it as the copy the app came with. The updater refuses a copy whose version it cannot read.
    #[test]
    fn a_built_mod_reads_the_released_version() {
        let Ok(dir) = std::env::var("EEM_REAL_MOD") else { return };
        let dir = PathBuf::from(dir);
        let want = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../version.json")).unwrap();
        let want = want.split("\"addon\"").nth(1).and_then(|r| r.split('"').nth(1)).unwrap().to_string();
        let got = pbo_version(&dir.join("addons").join("eem.pbo"));
        println!("eem.pbo versionStr read by the app: {got:?} (version.json addon: {want:?})");
        assert_eq!(got, want);
        let (c, all, note) = choose_eem(&[], &[], Some(&dir.join("bin").join("EEM.exe")), false, "");
        assert_eq!(all.len(), 1);
        assert_eq!(c.unwrap().version, want);
        assert_eq!(note, EemNote::default());
    }

    #[test]
    fn a_folder_is_shown_by_its_last_parts() {
        if cfg!(windows) {
            assert_eq!(short_dir(Path::new(r"C:\Users\Pat\Games\Arma 3\@EEM")), r"...\Games\Arma 3\@EEM");
            assert_eq!(short_dir(Path::new(r"D:\Arma 3\@EEM")), r"D:\Arma 3\@EEM");
        }
        assert_eq!(short_dir(Path::new("/home/pat/.steam/Arma 3/@EEM")), ".../.steam/Arma 3/@EEM");
    }

    /// Every source at once: the main Steam library first, a second library, a drive scan, each Arma
    /// listed once even when two sources (or two spellings) name the same folder, folders without the
    /// exe skipped.
    #[cfg(windows)]
    #[test]
    fn every_arma_on_the_pc_is_listed_once_main_library_first() {
        let root = std::env::temp_dir().join(format!("eem-native-findall-{}", sys::random_hex(4)));
        let steam = root.join("steam");
        let lib2 = root.join("lib2");
        let drive = root.join("drive");
        let a_main = steam.join("steamapps").join("common").join("Arma 3");
        let a_lib2 = lib2.join("steamapps").join("common").join("Arma 3");
        let a_drive = drive.join("Games").join("Arma 3");
        for a in [&a_main, &a_lib2, &a_drive] {
            std::fs::create_dir_all(a).unwrap();
            std::fs::write(a.join(ARMA_EXE), b"").unwrap();
        }
        // A folder named like an install but without the exe is not one.
        std::fs::create_dir_all(drive.join("Arma 3")).unwrap();
        let esc = |p: &Path| p.display().to_string().replace('\\', "\\\\");
        let vdf = format!("\"libraryfolders\"\n{{\n\t\"0\"\n\t{{\n\t\t\"path\"\t\t\"{}\"\n\t}}\n\t\"1\"\n\t{{\n\t\t\"path\"\t\t\"{}\"\n\t}}\n}}\n", esc(&steam), esc(&lib2));
        std::fs::write(steam.join("steamapps").join("libraryfolders.vdf"), vdf).unwrap();
        // lib2 a second time in another case, and the drive given twice.
        let lib2_upper = PathBuf::from(lib2.display().to_string().to_uppercase());
        let d = drive.display().to_string();
        let all = find_arma_all(&[steam.clone(), lib2_upper], &[d.clone(), format!("{}\\", d)]);
        // The registry may list this PC's real Arma: only the planted tree is judged.
        let mine: Vec<&ArmaInstall> = all.iter().filter(|a| paths::lower(&a.dir).starts_with(&paths::lower(&root))).collect();
        assert_eq!(mine.len(), 3, "{:?}", mine);
        assert_eq!(paths::lower(&mine[0].dir), paths::lower(&a_main));
        assert!(mine[0].steam_main);
        assert_eq!(mine.iter().filter(|a| a.steam_main).count(), 1);
        assert!(mine.iter().any(|a| paths::lower(&a.dir) == paths::lower(&a_lib2) && a.source == "steam"));
        assert!(mine.iter().any(|a| paths::lower(&a.dir) == paths::lower(&a_drive) && a.source == "drive-scan"));
        let _ = std::fs::remove_dir_all(&root);
    }

    /// A network share is never taken as the Arma folder: refused before anything touches the path.
    #[test]
    fn a_unc_path_is_never_an_arma_folder() {
        for p in ["\\\\nas\\games\\Arma 3", "//nas/games/Arma 3", "\\/nas/x"] {
            assert!(paths::is_unc(p), "{}", p);
            assert!(!arma_dir_ok(p), "{}", p);
            assert_eq!(arma_from_exe_path(&Path::new(p).join("!Workshop").join("@EEM").join("bin").join("EEM.exe")), None, "{}", p);
        }
        for p in ["C:\\Arma 3", "/home/pat/Arma 3", "\\Arma 3", ""] {
            assert!(!paths::is_unc(p), "{}", p);
        }
    }
    #[test]
    fn proton_prefix_is_found_only_once_proton_made_it() {
        let root = std::env::temp_dir().join(format!("eem-native-proton-{}", sys::random_hex(4)));
        let lib = root.join("steam");
        std::fs::create_dir_all(lib.join("steamapps").join("common").join("Arma 3")).unwrap();
        std::fs::write(
            lib.join("steamapps").join("common").join("Arma 3").join(ARMA_EXE),
            b"",
        )
        .unwrap();
        let roots = vec![lib.clone()];
        // The game never ran: no prefix, and nothing is invented.
        assert_eq!(proton_local_app_data(&roots), None);
        let user = lib
            .join("steamapps/compatdata/107410/pfx/drive_c/users/steamuser");
        std::fs::create_dir_all(&user).unwrap();
        assert_eq!(
            proton_local_app_data(&roots).unwrap(),
            user.join("AppData").join("Local")
        );
        let _ = std::fs::remove_dir_all(&root);
    }
    #[test]
    fn launch_plan_and_steam_args() {
        assert_eq!(plan_for(true, "auto", true, false, false, false).0, "steam");
        assert_eq!(plan_for(true, "auto", false, false, false, false).0, "direct");
        assert_eq!(plan_for(true, "auto", true, true, false, false).0, "direct");
        assert_eq!(plan_for(true, "auto", true, false, true, false).0, "direct");
        assert_eq!(plan_for(true, "steam", true, false, true, false).0, "steam");
        assert_eq!(plan_for(true, "auto", true, false, false, true).0, "direct");
        // Linux: Proton is only reached through Steam, whatever the setting or the BattlEye hint.
        assert_eq!(plan_for(false, "direct", true, false, true, true).0, "steam");
        assert_eq!(plan_for(false, "auto", false, false, false, false).0, "direct");
        let a = steam_args(&["-useBE".into(), "-noSplash".into(), "-beservice".into()]);
        assert_eq!(a, vec!["-applaunch", "107410", "-noLauncher", "-noSplash"]);
        assert_eq!(workshop_url("12a"), "");
        assert!(workshop_url("450814997").ends_with("?id=450814997"));
    }
}
