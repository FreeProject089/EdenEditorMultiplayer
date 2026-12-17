//! Starting Arma 3: the argv the launcher's play() builds, and the Steam or direct start.
use super::{deps, game, mods, sys};
use std::path::{Path, PathBuf};

/// Flags a saved extra-argument list may carry. Arma loads code from -mod=, -init=, -par=, -config=: a closed list.
const ALLOWED: &[(&str, &str)] = &[
    ("-nosplash", "-noSplash"),
    ("-skipintro", "-skipIntro"),
    ("-nopause", "-noPause"),
    ("-nopauseaudio", "-noPauseAudio"),
    ("-window", "-window"),
    ("-showscripterrors", "-showScriptErrors"),
    ("-nologs", "-noLogs"),
    ("-editor", "-editor"),
    ("-enableht", "-enableHT"),
    ("-hugepages", "-hugePages"),
];

pub struct Plan {
    pub argv: Vec<String>,
    pub dropped: Vec<String>,
}

/// -noSplash -skipIntro -noPause, the allowed extra flags, -window only when windowed, then -editor -world=<w|empty>
/// when Eden opens directly, then -mod=, then -name=<profile> for a second instance. Never -useBE / -beservice.
/// A saved -editor or -world= is ignored: only `auto_eden` and `world` decide those.
pub fn build_argv(
    extra: &[String],
    windowed: bool,
    auto_eden: bool,
    world: &str,
    mod_arg: &str,
    second_profile: Option<&str>,
) -> Plan {
    let mut argv: Vec<String> = Vec::new();
    let mut dropped = Vec::new();
    let push = |a: &str, argv: &mut Vec<String>| {
        if !argv.iter().any(|x| x.eq_ignore_ascii_case(a)) {
            argv.push(a.to_string());
        }
    };
    for f in ["-noSplash", "-skipIntro", "-noPause"] {
        push(f, &mut argv);
    }
    for a in extra {
        let low = a.to_lowercase();
        if low == "-window" && !windowed {
            continue;
        }
        if low == "-editor" || low.starts_with("-world=") {
            continue;
        }
        match ALLOWED.iter().find(|(k, _)| *k == low) {
            Some((_, canon)) => push(canon, &mut argv),
            None => dropped.push(a.chars().take(80).collect()),
        }
    }
    if windowed {
        push("-window", &mut argv);
    }
    if auto_eden {
        argv.push("-editor".into());
        let w = if game::world_ok(world) {
            world
        } else {
            "empty"
        };
        argv.push(format!("-world={}", w));
    }
    if !mod_arg.is_empty() {
        argv.push(format!("-mod={}", mod_arg));
    }
    if let Some(p) = second_profile {
        argv.push(format!("-name={}", p));
    }
    Plan { argv, dropped }
}

/// What goes on -mod=, and what was left out because this PC does not have it.
pub struct ModValue {
    pub arg: String,
    /// Enabled in the Mods list, not on disk.
    pub missing: Vec<mods::Entry>,
    /// Required by the session being joined, not on disk.
    pub session_missing: Vec<String>,
    /// Needed by a mod on the line (its PBOs require them: core::deps) and not installed.
    pub deps_missing: Vec<deps::Need>,
    /// Added to the line because a mod on it needs them.
    pub deps_added: Vec<String>,
}

/// Add what the mods on a -mod= line need (core::deps): an installed dependency goes on the line, a
/// missing one is returned. Providers: every mod found, the Creator DLC folders of the game (a mod
/// can need gm_core), and EEM. Returns the line, the names added, and the missing ones.
pub fn add_dependencies(
    line: &str,
    eem: Option<&Path>,
    arma_dir: &Path,
    found: &[mods::Discovered],
) -> (String, Vec<String>, Vec<deps::Need>) {
    let mut args: Vec<String> = line.split(';').filter(|s| !s.is_empty()).map(String::from).collect();
    let mut prov: Vec<deps::Provider> = found
        .iter()
        .filter(|d| !d.is_eem)
        .map(|d| deps::Provider { name: d.name.clone(), workshop_id: d.workshop_id.clone(), path: d.path.clone(), arg: d.arg.clone() })
        .collect();
    for f in mods::CDLC_FOLDERS {
        let d = arma_dir.join(f);
        if d.join("addons").is_dir() || d.join("Addons").is_dir() {
            prov.push(deps::Provider { name: format!("Creator DLC ({})", f), workshop_id: String::new(), path: d, arg: f.to_string() });
        }
    }
    let mut selected: Vec<usize> = prov
        .iter()
        .enumerate()
        .filter(|(_, p)| args.iter().any(|a| a.eq_ignore_ascii_case(&p.arg)))
        .map(|(i, _)| i)
        .collect();
    if let (Some(e), Some(first)) = (eem, args.first().cloned()) {
        prov.push(deps::Provider { name: "EEM".into(), workshop_id: String::new(), path: e.to_path_buf(), arg: first });
        selected.push(prov.len() - 1);
    }
    let (add, missing) = deps::resolve(&selected, &prov);
    let mut names = Vec::new();
    for i in add {
        if mods::arg_safe(&prov[i].arg) && !args.iter().any(|a| a.eq_ignore_ascii_case(&prov[i].arg)) {
            args.push(prov[i].arg.clone());
            names.push(prov[i].name.clone());
        }
    }
    (args.join(";"), names, missing)
}

/// The -mod= value: the EEM copy first, then the enabled mods found on disk (mods::mod_arg), then the
/// session's required mods this PC has but the user left switched off (mods::add_required). Without
/// them the game would meet a mission full of classes it does not know.
pub fn mod_value(
    eem: Option<&Path>,
    arma_dir: &Path,
    st: &mods::State,
    found: &[mods::Discovered],
    required: &[mods::Required],
) -> ModValue {
    let eem_arg = match eem {
        Some(d) => match d.strip_prefix(arma_dir) {
            Ok(rel) => rel.to_string_lossy().to_string(),
            Err(_) => d.to_string_lossy().to_string(),
        },
        None => String::new(),
    };
    let (arg, _n, missing) = mods::mod_arg(&eem_arg, st, found);
    let (arg, session_missing) = mods::add_required(&arg, required, found);
    let (arg, deps_added, deps_missing) = add_dependencies(&arg, eem, arma_dir, found);
    ModValue {
        arg: for_game(&arg, cfg!(windows)),
        missing,
        session_missing,
        deps_missing,
        deps_added,
    }
}

/// The -mod= list as the game reads it. Under Proton the game is a Windows program: a Linux absolute path
/// (a Workshop folder outside the game folder) means nothing to it, while Proton's prefix maps drive Z: to
/// "/". So /home/a/x becomes Z:\home\a\x. Paths relative to the game folder (@EEM) pass unchanged.
/// The -mod= value of the last Arma this app started, with the time (last-launch.json in the data
/// folder). An Arma started by hand leaves nothing here, so its mods are unknown.
pub fn write_last_launch(data: &Path, mod_arg: &str, now_ms: i64) {
    let v = eem_common::json::Value::Obj(eem_common::json::Obj::new().with("mod", mod_arg).with("at", now_ms as f64));
    let _ = std::fs::create_dir_all(data);
    let _ = std::fs::write(data.join("last-launch.json"), eem_common::json::stringify(&v));
}

pub fn read_last_launch(data: &Path) -> Option<(String, i64)> {
    let j = eem_common::json::parse(&super::paths::read_text(&data.join("last-launch.json"))?).ok()?;
    Some((j.str_of("mod")?.to_string(), j.get("at").as_f64().unwrap_or(0.0) as i64))
}

/// Two -mod= values load the same mods: same entries in any order, case and slashes aside.
pub fn same_mods(a: &str, b: &str) -> bool {
    let set = |s: &str| {
        let mut v: Vec<String> = s
            .split(';')
            .map(|m| m.trim().trim_end_matches(['\\', '/']).replace('/', "\\").to_lowercase())
            .filter(|m| !m.is_empty())
            .collect();
        v.sort();
        v.dedup();
        v
    };
    set(a) == set(b)
}

pub fn for_game(mod_list: &str, windows: bool) -> String {
    if windows {
        return mod_list.to_string();
    }
    mod_list
        .split(';')
        .map(|m| {
            if m.starts_with('/') {
                format!("Z:{}", m.replace('/', "\\"))
            } else {
                m.to_string()
            }
        })
        .collect::<Vec<_>>()
        .join(";")
}

#[derive(Debug, PartialEq)]
pub enum Via {
    Steam(PathBuf),
    Direct(PathBuf),
}

/// Start the game detached. Steam is given -applaunch so the game keeps its Steam overlay and Workshop updates.
/// Through Steam the pid returned is steam.exe's, not the game's.
pub fn start(via: &Via, arma_dir: &Path, argv: &[String]) -> std::io::Result<u32> {
    match via {
        // Linux: the order file goes into Proton's prefix (paths::intents_dir), which exists only once the game
        // ran there. Before that the order would land in a folder the game never reads: refuse and say why.
        Via::Steam(_) if !cfg!(windows) && game::proton_local_app_data(&game::steam_roots_from_registry()).is_none() => {
            Err(std::io::Error::new(
                std::io::ErrorKind::NotFound,
                "start Arma 3 once from Steam first: Proton has not made its prefix yet, and EEM writes its launch order there",
            ))
        }
        Via::Steam(steam) => sys::spawn_detached(steam, &game::steam_args(argv), None),
        // Off Windows, arma3_x64.exe is not a program the system can run: only Steam starts it, in Proton.
        Via::Direct(exe) if !cfg!(windows) && is_windows_exe(exe) => Err(std::io::Error::new(
            std::io::ErrorKind::Unsupported,
            "Arma 3 runs through Steam (Proton) on Linux, and Steam was not found",
        )),
        Via::Direct(exe) => sys::spawn_detached(exe, argv, Some(arma_dir)),
    }
}

/// Windows' limit for a whole command line (CreateProcess): 32,767 characters, the closing null
/// included. Past it the game does not start at all, and Steam's -applaunch drops what it cannot
/// pass. About 437 Workshop mods under a usual Steam library path reach it.
pub const CMDLINE_MAX: usize = 32_766;

/// The length of the command line Windows gets for `exe` and `args`, quoted the way the standard
/// library quotes them (std::sys::windows::args): the program always in quotes, an argument in quotes
/// when it is empty or holds a space or a tab, a quote escaped with the backslashes before it doubled.
pub fn command_line_len(exe: &Path, args: &[String]) -> usize {
    let mut n = exe.as_os_str().encode_wide_len() + 2;
    for a in args {
        n += 1;
        let quoted = a.is_empty() || a.contains(' ') || a.contains('\t');
        let mut slashes = 0usize;
        for ch in a.chars() {
            n += ch.len_utf16();
            match ch {
                '\\' => slashes += 1,
                '"' => {
                    n += slashes + 1;
                    slashes = 0;
                }
                _ => slashes = 0,
            }
        }
        if quoted {
            n += slashes + 2;
        }
    }
    n
}

trait WideLen {
    fn encode_wide_len(&self) -> usize;
}
impl WideLen for std::ffi::OsStr {
    fn encode_wide_len(&self) -> usize {
        self.to_string_lossy().encode_utf16().count()
    }
}

/// Refuse a start whose command line Windows would not take: Err(its length). Measured on what
/// `start` really runs: steam.exe with -applaunch and the game's arguments, or the game itself.
pub fn check_command_line(via: &Via, argv: &[String]) -> Result<(), usize> {
    let n = match via {
        Via::Steam(steam) => command_line_len(steam, &game::steam_args(argv)),
        Via::Direct(exe) => command_line_len(exe, argv),
    };
    if n > CMDLINE_MAX {
        Err(n)
    } else {
        Ok(())
    }
}

fn is_windows_exe(p: &Path) -> bool {
    p.extension()
        .map(|e| e.eq_ignore_ascii_case("exe"))
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mod_paths_under_proton() {
        let list = "@EEM;/home/u/.local/share/Steam/steamapps/workshop/content/107410/450814997";
        assert_eq!(for_game(list, true), list);
        assert_eq!(
            for_game(list, false),
            "@EEM;Z:\\home\\u\\.local\\share\\Steam\\steamapps\\workshop\\content\\107410\\450814997"
        );
    }

    #[test]
    fn argv_like_the_launcher() {
        let extra: Vec<String> = [
            "-window",
            "-showscripterrors",
            "-init=evil",
            "-useBE",
            "-world=Stratis",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        let p = build_argv(&extra, false, true, "Altis", "@EEM;@CBA_A3", None);
        assert_eq!(
            p.argv,
            vec![
                "-noSplash",
                "-skipIntro",
                "-noPause",
                "-showScriptErrors",
                "-editor",
                "-world=Altis",
                "-mod=@EEM;@CBA_A3"
            ]
        );
        assert_eq!(p.dropped, vec!["-init=evil", "-useBE"]);
        let w = build_argv(&[], true, true, "bad name", "", Some("EEM2"));
        assert_eq!(
            w.argv,
            vec![
                "-noSplash",
                "-skipIntro",
                "-noPause",
                "-window",
                "-editor",
                "-world=empty",
                "-name=EEM2"
            ]
        );
        let n = build_argv(&[], false, false, "Altis", "", None);
        assert!(!n
            .argv
            .iter()
            .any(|a| a == "-editor" || a.starts_with("-world=")));
    }

    // Process launch is checked against a stand-in executable, never the game.
    #[test]
    fn starts_a_fake_game_with_the_argv() {
        let dir = std::env::temp_dir().join(format!("eem-native-launch-{}", sys::random_hex(4)));
        std::fs::create_dir_all(&dir).unwrap();
        let out = dir.join("args.txt");
        #[cfg(windows)]
        let (exe, argv) = {
            let exe = PathBuf::from(
                std::env::var("ComSpec")
                    .unwrap_or_else(|_| "C:\\Windows\\System32\\cmd.exe".into()),
            );
            (
                exe,
                vec!["/c".to_string(), format!("echo started>{}", out.display())],
            )
        };
        #[cfg(not(windows))]
        let (exe, argv) = (
            PathBuf::from("/bin/sh"),
            vec![
                "-c".to_string(),
                format!("echo started > '{}'", out.display()),
            ],
        );
        let pid = start(&Via::Direct(exe), &dir, &argv).unwrap();
        assert!(pid > 0);
        let ok =
            super::super::hosting::wait_until(std::time::Duration::from_secs(10), || out.is_file());
        assert!(ok, "the stand-in ran");
        let _ = std::fs::remove_dir_all(&dir);
    }
    // The Ivanivka launch, end to end on fixture folders: the -mod= line gets the terrain's own
    // dependency (CUP Terrains - Core) and that one's (CBA), in that order; without the core installed
    // the line is left as it was and the core is named as missing.
    #[test]
    fn the_mod_line_carries_what_its_mods_need() {
        use crate::core::pbo::tests::{make_pbo, rap_patches};
        let root = std::env::temp_dir().join(format!("eem-native-launchdeps-{}", sys::random_hex(4)));
        let arma = root.join("Arma 3");
        let mk = |dir: &std::path::Path, patch: &str, req: &[&str]| {
            std::fs::create_dir_all(dir.join("addons")).unwrap();
            std::fs::write(dir.join("addons").join(format!("{}.pbo", patch)), make_pbo(&[("config.bin", &rap_patches(patch, req))])).unwrap();
        };
        let ws = root.join("workshop");
        mk(&ws.join("3316635810"), "ivanivka", &["CAStructures"]);
        mk(&ws.join("583496184"), "CAStructures", &["cba_main"]);
        mk(&ws.join("450814997"), "cba_main", &[]);
        mk(&arma.join("@EEM"), "eem_main", &[]);
        let d = |id: &str, name: &str| mods::Discovered {
            key: id.into(),
            name: name.into(),
            source: "workshop",
            origin: "steam-library",
            folder: String::new(),
            workshop_id: id.into(),
            path: ws.join(id),
            arg: ws.join(id).to_string_lossy().to_string(),
            size_bytes: 0,
            is_eem: false,
        };
        let found = vec![d("3316635810", "Ivanivka"), d("583496184", "CUP Terrains - Core"), d("450814997", "CBA_A3")];
        let line = format!("@EEM;{}", found[0].arg);
        let (out, added, missing) = add_dependencies(&line, Some(&arma.join("@EEM")), &arma, &found);
        assert_eq!(out, format!("{};{};{}", line, found[1].arg, found[2].arg));
        assert_eq!(added, vec!["CUP Terrains - Core", "CBA_A3"]);
        assert!(missing.is_empty());
        let (out, added, missing) = add_dependencies(&line, Some(&arma.join("@EEM")), &arma, &found[..1]);
        assert_eq!((out.as_str(), added.len()), (line.as_str(), 0));
        assert_eq!(missing.iter().map(|m| m.name.as_str()).collect::<Vec<_>>(), vec!["CUP Terrains - Core"]);
        let _ = std::fs::remove_dir_all(&root);
    }
    /// Two EEM copies on the PC, both switched on in Mods and one required by the session: the launch
    /// line carries exactly one, the copy chosen (the newest by default, the local one with "Local
    /// copy"), first; the other never rides along.
    #[test]
    fn the_launch_line_carries_the_chosen_copy_only() {
        use crate::core::game;
        let root = std::env::temp_dir().join(format!("eem-native-eemcopy-{}", sys::random_hex(4)));
        let arma = root.join("Arma 3");
        let ws = root.join("workshop").join(game::WORKSHOP_ID);
        for (dir, v) in [(&ws, "0.7.1"), (&arma.join("@EEM"), "0.6.0")] {
            std::fs::create_dir_all(dir.join("addons")).unwrap();
            std::fs::write(dir.join("addons").join("eem.pbo"), format!("..versionStr = \"{v}\";..")).unwrap();
            std::fs::write(dir.join("EEM_x64.dll"), b"").unwrap();
        }
        std::fs::create_dir_all(&arma).unwrap();
        // The workshop copy is the one this app came with (EEM.exe in its bin folder).
        let exe = ws.join("bin").join("EEM.exe");
        let copies = game::find_copies(&[], &[arma.clone()], Some(&exe));
        assert_eq!(copies.len(), 2);
        let disc = |c: &game::EemCopy| mods::Discovered {
            key: c.dir.to_string_lossy().into(),
            name: "Eden Editor Multiplayer".into(),
            source: c.kind,
            origin: "test",
            folder: c.dir.file_name().unwrap().to_string_lossy().into(),
            workshop_id: if c.kind == "workshop" { game::WORKSHOP_ID.into() } else { String::new() },
            path: c.dir.clone(),
            arg: c.dir.to_string_lossy().into(),
            size_bytes: 0,
            is_eem: true,
        };
        let found: Vec<mods::Discovered> = copies.iter().map(disc).collect();
        let st = mods::State {
            mods: vec![
                mods::Entry { folder: String::new(), name: "EEM".into(), workshop_id: game::WORKSHOP_ID.into(), source: "workshop".into(), enabled: true },
                mods::Entry { folder: "@EEM".into(), name: "EEM".into(), workshop_id: String::new(), source: "local".into(), enabled: true },
            ],
            ..Default::default()
        };
        let req = vec![mods::Required { name: "EEM".into(), workshop_id: game::WORKSHOP_ID.into() }];
        let eem_entries = |line: &str| line.split(';').filter(|e| e.contains(game::WORKSHOP_ID) || e.ends_with("@EEM")).map(String::from).collect::<Vec<_>>();
        for (local_first, want) in [(false, "0.7.1"), (true, "0.6.0")] {
            let (i, _) = game::pick_copy(&copies, local_first, "");
            let chosen = &copies[i.unwrap()];
            assert_eq!(chosen.version, want);
            let v = mod_value(Some(&chosen.dir), &arma, &st, &found, &req);
            let first = v.arg.split(';').next().unwrap().to_string();
            assert_eq!(eem_entries(&v.arg), vec![first.clone()], "one EEM on the line: {}", v.arg);
            assert!(chosen.dir.ends_with(&first) || first == chosen.dir.to_string_lossy(), "{first} is {:?}", chosen.dir);
            let argv = build_argv(&[], false, true, "Altis", &v.arg, None).argv;
            assert!(argv.iter().any(|a| a == &format!("-mod={}", v.arg)), "{argv:?}");
        }
        let _ = std::fs::remove_dir_all(&root);
    }
    /// A -mod= line of 450 Workshop folders under the usual Steam library is past what Windows takes
    /// on a command line: refused before anything starts, through Steam or directly; 400 pass.
    #[test]
    fn a_command_line_past_the_windows_limit_is_refused() {
        let lib = r"C:\Program Files (x86)\Steam\steamapps\workshop\content\107410";
        let line = |n: usize| {
            let mut v = vec!["@EEM".to_string()];
            v.extend((0..n).map(|i| format!(r"{}\{}", lib, 3_000_000_000u64 + i as u64)));
            v.join(";")
        };
        let steam = Via::Steam(PathBuf::from(r"C:\Program Files (x86)\Steam\steam.exe"));
        let direct = Via::Direct(PathBuf::from(r"C:\Program Files (x86)\Steam\steamapps\common\Arma 3\arma3_x64.exe"));
        for via in [&steam, &direct] {
            let ok = build_argv(&[], true, true, "Altis", &line(400), None).argv;
            assert_eq!(check_command_line(via, &ok), Ok(()), "{via:?}");
            let long = build_argv(&[], true, true, "Altis", &line(450), None).argv;
            let n = check_command_line(via, &long).expect_err("450 mods are too many");
            assert!(n > CMDLINE_MAX, "{n}");
        }
        // The measure is the one std builds: program quoted, a spaced argument quoted, a quote escaped.
        let exe = PathBuf::from(r"C:\a b\x.exe");
        assert_eq!(command_line_len(&exe, &[]), r#""C:\a b\x.exe""#.len());
        assert_eq!(command_line_len(&exe, &["-x".into(), "a b".into(), "".into()]), r#""C:\a b\x.exe" -x "a b" """#.len());
        assert_eq!(command_line_len(&exe, &[r#"say"hi\"#.into()]), r#""C:\a b\x.exe" say\"hi\"#.len());
        assert_eq!(command_line_len(&exe, &[r"dir with\".into()]), r#""C:\a b\x.exe" "dir with\\""#.len(), "a trailing backslash is doubled inside the quotes");
    }

    // A join sent to an Arma that is already running is only right when that Arma has the same mods.
    #[test]
    fn a_running_arma_is_reused_only_with_the_same_mods() {
        assert!(same_mods("@EEM;D:\\W\\450814997", "d:/w/450814997/;@eem"));
        assert!(!same_mods("@EEM;@CBA", "@EEM"));
        assert!(!same_mods("@EEM", "@EEM;@ACE"));
        let dir = std::env::temp_dir().join(format!("eem-native-last-{}", sys::random_hex(4)));
        assert_eq!(read_last_launch(&dir), None, "started by hand: unknown");
        write_last_launch(&dir, "@EEM;@CBA", 42);
        assert_eq!(read_last_launch(&dir), Some(("@EEM;@CBA".to_string(), 42)));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
