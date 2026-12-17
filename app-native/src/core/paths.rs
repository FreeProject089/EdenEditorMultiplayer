//! Where EEM keeps its files. Same locations as the Node app and the extension.
use std::path::{Path, PathBuf};

fn env_path(k: &str) -> Option<PathBuf> {
    std::env::var_os(k)
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
}

pub fn home() -> PathBuf {
    env_path("USERPROFILE")
        .or_else(|| env_path("HOME"))
        .unwrap_or_else(std::env::temp_dir)
}

/// %LOCALAPPDATA% on Windows; elsewhere the XDG data folder.
pub fn local_app_data() -> PathBuf {
    if cfg!(windows) {
        env_path("LOCALAPPDATA").unwrap_or_else(|| home().join("AppData").join("Local"))
    } else {
        env_path("XDG_DATA_HOME").unwrap_or_else(|| home().join(".local").join("share"))
    }
}

/// %LOCALAPPDATA%\EEM: hosting.json, intents\, tools\, cloudflared.sha256.json, admin.token.
/// EEM_HOME wins, as in server/src/envfile.ts.
pub fn eem_home() -> PathBuf {
    if let Some(h) = env_path("EEM_HOME") {
        return h;
    }
    if cfg!(windows) {
        local_app_data().join("EEM")
    } else {
        env_path("XDG_CONFIG_HOME")
            .unwrap_or_else(|| home().join(".config"))
            .join("eem")
    }
}

/// The app's data folder (launcher-settings.json, launcher-mods.json, logs): EEM_DATA, else ~/EEM/data on
/// Windows (where the 0.6 launcher kept it) and $XDG_DATA_HOME/EEM/data (~/.local/share/EEM/data) elsewhere,
/// next to the app's hosting.json and reports.
pub fn data_dir() -> PathBuf {
    if let Some(d) = env_path("EEM_DATA") {
        return d;
    }
    if cfg!(windows) {
        home().join("EEM").join("data")
    } else {
        local_app_data().join("EEM").join("data")
    }
}

/// %LOCALAPPDATA% as the GAME sees it. On Windows it is ours. On Linux Arma is a Windows program run by
/// Proton, so its %LOCALAPPDATA% is a folder inside Steam's prefix for the game
/// (game::proton_local_app_data). Until Proton has made that prefix (Arma never started through Steam) there
/// is no such folder: our own data folder stands in, and an order written there is never seen by the game.
pub fn game_local_app_data() -> PathBuf {
    if cfg!(windows) {
        return local_app_data();
    }
    super::game::proton_local_app_data(&super::game::steam_roots_from_registry())
        .unwrap_or_else(local_app_data)
}

/// Always <game %LOCALAPPDATA%>\EEM\intents, even when EEM_HOME moves eem_home(): the extension reads
/// this exact folder and has no EEM_HOME (nor does the launcher), so following it here would
/// launch the game with no order to read.
pub fn intents_dir() -> PathBuf {
    game_local_app_data().join("EEM").join("intents")
}

/// The folder with the game's RPT files.
pub fn rpt_dir() -> PathBuf {
    game_local_app_data().join("Arma 3")
}

pub fn exe_dir() -> PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(Path::to_path_buf))
        .unwrap_or_default()
}

/// The repository root when the app runs from app-native/target/<profile>/, else None.
pub fn repo_root() -> Option<PathBuf> {
    let mut d = exe_dir();
    for _ in 0..4 {
        if d.join("version.json").is_file() && d.join("theme").is_dir() {
            return Some(d);
        }
        d = d.parent()?.to_path_buf();
    }
    None
}

/// A UNC or device path (\\host\share, \\?\, \\.\): never touched (it would send NTLM credentials to that host).
pub fn is_unc(p: &str) -> bool {
    let b = p.as_bytes();
    b.len() >= 2 && (b[0] == b'\\' || b[0] == b'/') && (b[1] == b'\\' || b[1] == b'/')
}

/// Write `data` to `file` through a temp file and a rename, so a reader never sees half a file.
pub fn write_atomic(file: &Path, data: &[u8]) -> std::io::Result<()> {
    if let Some(d) = file.parent() {
        std::fs::create_dir_all(d)?;
    }
    let tmp = file.with_extension(format!("{}.tmp", std::process::id()));
    std::fs::write(&tmp, data)?;
    restrict(&tmp);
    match std::fs::rename(&tmp, file) {
        Ok(()) => Ok(()),
        Err(e) => {
            let _ = std::fs::remove_file(&tmp);
            Err(e)
        }
    }
}

#[cfg(unix)]
pub fn restrict(p: &Path) {
    use std::os::unix::fs::PermissionsExt;
    let _ = std::fs::set_permissions(p, std::fs::Permissions::from_mode(0o600));
}
#[cfg(not(unix))]
pub fn restrict(_p: &Path) {}

/// The most read_text reads. Its callers read small JSON and config files (settings, hosting.json,
/// an intent, the addons index, the Arma Launcher's Steam.json, a perf capture, a Steam .acf); the
/// largest seen is the Launcher's list of a few thousand mods, well under 1 MiB. Past this, the file
/// is not what the caller expects and is not read at all, rather than loaded whole into memory.
pub const MAX_TEXT: u64 = 16 * 1024 * 1024;

/// The file as text, minus the UTF-8 BOM that Notepad and PowerShell like to add. None for a file
/// over MAX_TEXT.
pub fn read_text(p: &Path) -> Option<String> {
    read_text_max(p, MAX_TEXT)
}

pub fn read_text_max(p: &Path, max: u64) -> Option<String> {
    use std::io::Read;
    let f = std::fs::File::open(p).ok()?;
    let mut buf = Vec::new();
    f.take(max + 1).read_to_end(&mut buf).ok()?;
    if buf.len() as u64 > max {
        return None;
    }
    let s = String::from_utf8(buf).ok()?;
    Some(s.strip_prefix('\u{feff}').map(str::to_string).unwrap_or(s))
}

/// The first `max` bytes of a file, as lossy UTF-8.
pub fn read_head(p: &Path, max: usize) -> String {
    use std::io::Read;
    let mut buf = Vec::new();
    if let Ok(f) = std::fs::File::open(p) {
        let _ = f.take(max as u64).read_to_end(&mut buf);
    }
    String::from_utf8_lossy(&buf).into_owned()
}

/// The last `max` bytes of a file.
pub fn read_tail(p: &Path, max: u64) -> Vec<u8> {
    use std::io::{Read, Seek, SeekFrom};
    let mut out = Vec::new();
    if let Ok(mut f) = std::fs::File::open(p) {
        let len = f.metadata().map(|m| m.len()).unwrap_or(0);
        let start = len.saturating_sub(max);
        if f.seek(SeekFrom::Start(start)).is_ok() {
            let _ = f.take(max).read_to_end(&mut out);
        }
    }
    out
}

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn mtime_ms(p: &Path) -> i64 {
    std::fs::metadata(p)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn lower(p: &Path) -> String {
    p.to_string_lossy().to_lowercase()
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_text_file_over_the_cap_is_not_read() {
        let d = std::env::temp_dir().join(format!("eem-native-readtext-{}", super::super::sys::random_hex(4)));
        std::fs::create_dir_all(&d).unwrap();
        let f = d.join("a.json");
        std::fs::write(&f, "\u{feff}{\"a\":1}").unwrap();
        assert_eq!(super::read_text_max(&f, 64).as_deref(), Some("{\"a\":1}"));
        std::fs::write(&f, "x".repeat(65)).unwrap();
        assert_eq!(super::read_text_max(&f, 64), None);
        assert_eq!(super::read_text_max(&f, 65).map(|s| s.len()), Some(65));
        let _ = std::fs::remove_dir_all(&d);
    }
}
