//! Operating-system helpers: random bytes, process start (hidden, detached, in a kill-on-close job), liveness.
use std::path::Path;
use std::process::{Child, Command, Stdio};

/// Bytes from the operating system's CSPRNG.
pub fn random_bytes(n: usize) -> Vec<u8> {
    let mut out = vec![0u8; n];
    #[cfg(windows)]
    unsafe {
        // RtlGenRandom, which advapi32 only exports under this name.
        #[link(name = "advapi32")]
        extern "system" {
            #[link_name = "SystemFunction036"]
            fn rtl_gen_random(buf: *mut u8, len: u32) -> u8;
        }
        if rtl_gen_random(out.as_mut_ptr(), n as u32) == 0 {
            panic!("no OS random source");
        }
    }
    #[cfg(not(windows))]
    {
        use std::io::Read;
        std::fs::File::open("/dev/urandom")
            .and_then(|mut f| f.read_exact(&mut out))
            .expect("no OS random source");
    }
    out
}

pub fn random_hex(n: usize) -> String {
    eem_common::crypto::hex(&random_bytes(n))
}

#[cfg(windows)]
pub fn hide_window(c: &mut Command) {
    use std::os::windows::process::CommandExt;
    c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
}
#[cfg(not(windows))]
pub fn hide_window(_c: &mut Command) {}

/// Steam counts a game as running while a process with its SteamAppId environment lives:
/// children of this app never inherit it.
pub fn strip_steam_env(c: &mut Command) {
    for (k, _) in std::env::vars_os() {
        if k.to_string_lossy()
            .to_ascii_lowercase()
            .starts_with("steam")
        {
            c.env_remove(&k);
        }
    }
}

/// A program that must outlive this app and stay out of its job (Arma, steam.exe, explorer, a browser).
pub fn spawn_detached(exe: &Path, args: &[String], cwd: Option<&Path>) -> std::io::Result<u32> {
    let mk = |breakaway: bool| {
        let mut c = Command::new(exe);
        c.args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        if let Some(d) = cwd {
            c.current_dir(d);
        }
        strip_steam_env(&mut c);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            // DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP, and CREATE_BREAKAWAY_FROM_JOB when the job allows it.
            let mut f = 0x0000_0008 | 0x0000_0200;
            if breakaway {
                f |= 0x0100_0000;
            }
            c.creation_flags(f);
        }
        #[cfg(unix)]
        {
            let _ = breakaway;
            use std::os::unix::process::CommandExt;
            c.process_group(0);
        }
        c.spawn()
    };
    // Breakaway is refused (access denied) when the job we run in does not allow it; the
    // program then starts inside that job, which still beats not starting at all.
    let child = match mk(true) {
        Ok(c) => c,
        Err(_) => mk(false)?,
    };
    Ok(child.id())
}

/// A child that must die with this app (the session server, cloudflared).
pub fn spawn_owned(mut c: Command) -> std::io::Result<Child> {
    hide_window(&mut c);
    strip_steam_env(&mut c);
    let child = c.spawn()?;
    tie_to_this_process(&child);
    Ok(child)
}

#[cfg(windows)]
pub fn tie_to_this_process(child: &Child) {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::System::JobObjects::*;
    unsafe {
        let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if job.is_null() {
            return;
        }
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &info as *const _ as *const core::ffi::c_void,
            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        );
        AssignProcessToJobObject(job, child.as_raw_handle() as _);
        // The job handle stays open until this process ends: closing it is what kills the child.
    }
}
#[cfg(not(windows))]
pub fn tie_to_this_process(_child: &Child) {}

/// Is this pid a live process?
pub fn pid_alive(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::Foundation::{CloseHandle, STILL_ACTIVE};
        use windows_sys::Win32::System::Threading::{
            GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
        };
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if h.is_null() {
            // Error 5, access denied (another user's or an elevated process), still means it exists.
            return std::io::Error::last_os_error().raw_os_error() == Some(5);
        }
        let mut code = 0u32;
        let ok = GetExitCodeProcess(h, &mut code) != 0;
        CloseHandle(h);
        ok && code == STILL_ACTIVE as u32
    }
    #[cfg(not(windows))]
    {
        Path::new(&format!("/proc/{}", pid)).exists()
    }
}

/// The pid of the program listening on TCP `port` (IPv4, any address), when Windows says.
#[cfg(windows)]
pub fn listener_pid(port: u16) -> Option<u32> {
    use windows_sys::Win32::NetworkManagement::IpHelper::*;
    use windows_sys::Win32::Networking::WinSock::AF_INET;
    // SAFETY: the buffer is sized by the first call and u32-aligned; rows are read within dwNumEntries.
    unsafe {
        let mut size: u32 = 0;
        GetExtendedTcpTable(std::ptr::null_mut(), &mut size, 0, AF_INET as u32, TCP_TABLE_OWNER_PID_LISTENER, 0);
        for _ in 0..3 {
            let mut buf: Vec<u32> = vec![0; size as usize / 4 + 64];
            size = (buf.len() * 4) as u32;
            let rc = GetExtendedTcpTable(buf.as_mut_ptr() as *mut _, &mut size, 0, AF_INET as u32, TCP_TABLE_OWNER_PID_LISTENER, 0);
            if rc == 122 {
                continue; // ERROR_INSUFFICIENT_BUFFER: the table grew in between
            }
            if rc != 0 {
                return None;
            }
            let t = &*(buf.as_ptr() as *const MIB_TCPTABLE_OWNER_PID);
            let rows = std::slice::from_raw_parts(t.table.as_ptr(), t.dwNumEntries as usize);
            // dwLocalPort holds the port in network order in its low 16 bits.
            return rows
                .iter()
                .find(|r| u16::from_be(r.dwLocalPort as u16) == port)
                .map(|r| r.dwOwningPid);
        }
        None
    }
}
#[cfg(not(windows))]
pub fn listener_pid(_port: u16) -> Option<u32> {
    None
}

/// The file name of a process's program (`eem-server.exe`), when it can be read.
#[cfg(windows)]
pub fn process_image(pid: u32) -> Option<String> {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::*;
    // SAFETY: the handle is closed on every path; the name buffer's size is passed in and back.
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if h.is_null() {
            return None;
        }
        let mut buf = [0u16; 1024];
        let mut n = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, buf.as_mut_ptr(), &mut n) != 0;
        CloseHandle(h);
        let full = ok.then(|| String::from_utf16_lossy(&buf[..n as usize]))?;
        full.rsplit(['\\', '/']).next().map(String::from)
    }
}
#[cfg(not(windows))]
pub fn process_image(pid: u32) -> Option<String> {
    let exe = std::fs::read_link(format!("/proc/{}/exe", pid)).ok()?;
    exe.file_name().map(|n| n.to_string_lossy().to_string())
}

/// End a process. Only called on a pid checked to be an EEM server (server::Lan::stop_foreign).
#[cfg(windows)]
pub fn terminate(pid: u32) -> bool {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{OpenProcess, TerminateProcess, PROCESS_TERMINATE};
    // SAFETY: the handle is closed after use.
    unsafe {
        let h = OpenProcess(PROCESS_TERMINATE, 0, pid);
        if h.is_null() {
            return false;
        }
        let ok = TerminateProcess(h, 1) != 0;
        CloseHandle(h);
        ok
    }
}
#[cfg(not(windows))]
pub fn terminate(pid: u32) -> bool {
    std::process::Command::new("kill")
        .arg(pid.to_string())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

/// Is a process with this image name running? Windows: tasklist (argv only). Linux: any process whose
/// command line names it, which covers a Windows game under Proton: Wine's process and Proton's own
/// `proton waitforexitandrun .../arma3_x64.exe` wrapper both carry the exe path.
#[cfg(not(windows))]
pub fn image_running(name: &str) -> bool {
    let want = name.to_ascii_lowercase();
    let Ok(rd) = std::fs::read_dir("/proc") else {
        return false;
    };
    rd.flatten()
        .filter(|e| e.file_name().to_string_lossy().bytes().all(|b| b.is_ascii_digit()))
        .any(|e| {
            let raw = std::fs::read(e.path().join("cmdline")).unwrap_or_default();
            raw.split(|b| *b == 0).any(|arg| {
                let a = String::from_utf8_lossy(arg).to_ascii_lowercase();
                a.rsplit(['/', '\\']).next() == Some(want.as_str())
            })
        })
}

#[cfg(windows)]
pub fn image_running(name: &str) -> bool {
    let mut c = Command::new(system_dir().join("tasklist.exe"));
    c.args([
        "/FI",
        &format!("IMAGENAME eq {}", name),
        "/NH",
        "/FO",
        "CSV",
    ]);
    hide_window(&mut c);
    c.output()
        .map(|o| {
            String::from_utf8_lossy(&o.stdout)
                .to_lowercase()
                .contains(&name.to_lowercase())
        })
        .unwrap_or(false)
}

/// The Windows system folder (C:\Windows\System32) from the kernel, never from PATH: a helper started
/// by bare name is looked up in the current folder and PATH first, where anything can sit.
#[cfg(windows)]
pub fn system_dir() -> std::path::PathBuf {
    use std::os::windows::ffi::OsStringExt;
    #[link(name = "kernel32")]
    extern "system" {
        fn GetSystemDirectoryW(buf: *mut u16, size: u32) -> u32;
    }
    let mut buf = vec![0u16; 520];
    let n = unsafe { GetSystemDirectoryW(buf.as_mut_ptr(), buf.len() as u32) } as usize;
    if n == 0 || n >= buf.len() {
        return std::path::PathBuf::from("C:\\Windows\\System32");
    }
    std::path::PathBuf::from(std::ffi::OsString::from_wide(&buf[..n]))
}
#[cfg(not(windows))]
pub fn system_dir() -> std::path::PathBuf {
    std::path::PathBuf::from("/usr/bin")
}

/// What open_external may hand to the system: an http(s) URL with no space, quote or control
/// character, or a folder that exists. Anything else (a file, which explorer would RUN with its default
/// handler, a missing path, another scheme) is refused. A folder is checked on its resolved target, so a
/// junction (the Arma launcher's !Workshop entries are junctions) is fine as long as it leads to a folder.
#[derive(Debug, PartialEq)]
pub enum External {
    Url(String),
    Folder(std::path::PathBuf),
}
pub fn external_target(target: &str) -> Option<External> {
    if target.starts_with("http://") || target.starts_with("https://") {
        let clean = target.bytes().all(|b| b > 0x20 && b != b'"' && b != 0x7f);
        return clean.then(|| External::Url(target.to_string()));
    }
    if target.is_empty() || target.bytes().any(|b| b < 0x20) {
        return None;
    }
    let real = std::fs::canonicalize(target).ok()?;
    if !std::fs::metadata(&real).ok()?.is_dir() {
        return None;
    }
    // explorer.exe does not take the \\?\ form canonicalize gives back.
    let s = real.to_string_lossy().to_string();
    let plain = if let Some(r) = s.strip_prefix("\\\\?\\UNC\\") {
        format!("\\\\{}", r)
    } else {
        s.strip_prefix("\\\\?\\").unwrap_or(&s).to_string()
    };
    Some(External::Folder(std::path::PathBuf::from(plain)))
}

/// Open a URL (http/https only) or a folder (folders only) with the system's own handler.
pub fn open_external(target: &str) -> bool {
    let Some(t) = external_target(target) else {
        return false;
    };
    if cfg!(windows) {
        // rundll32 with an argv, as the launcher does, and no shell: `cmd /c start` would read a
        // `&` in the URL as the start of another command. Both by full path, never through PATH.
        let sys = system_dir();
        let (exe, args): (std::path::PathBuf, Vec<String>) = match t {
            External::Url(u) => (
                sys.join("rundll32.exe"),
                vec!["url.dll,FileProtocolHandler".into(), u],
            ),
            External::Folder(d) => (
                sys.parent().unwrap_or(&sys).join("explorer.exe"),
                vec![d.to_string_lossy().to_string()],
            ),
        };
        spawn_detached(&exe, &args, None).is_ok()
    } else {
        let arg = match t {
            External::Url(u) => u,
            External::Folder(d) => d.to_string_lossy().to_string(),
        };
        spawn_detached(Path::new("xdg-open"), &[arg], None).is_ok()
    }
}

/// `reg query <key> /v <name>`: a REG_SZ value, or None.
pub fn reg_value(key: &str, name: &str) -> Option<String> {
    if !cfg!(windows) {
        return None;
    }
    let mut c = Command::new(system_dir().join("reg.exe"));
    c.args(["query", key, "/v", name]);
    hide_window(&mut c);
    let out = c.output().ok()?;
    let text = String::from_utf8_lossy(&out.stdout).to_string();
    for line in text.lines() {
        let l = line.trim_start();
        if l.len() > name.len() && l[..name.len()].eq_ignore_ascii_case(name) {
            if let Some(i) = l.find("REG_SZ") {
                let v = l[i + 6..].trim();
                if !v.is_empty() {
                    return Some(v.to_string());
                }
            }
        }
    }
    None
}

/// A file chosen in the system's open dialog, or None (cancelled, or no dialog on this system).
#[cfg(windows)]
pub fn pick_file(title: &str, filters: &[(&str, &str)]) -> Option<std::path::PathBuf> {
    use std::os::windows::ffi::OsStringExt;
    use windows_sys::Win32::UI::Controls::Dialogs::*;
    let wide = |s: &str| s.encode_utf16().collect::<Vec<u16>>();
    let mut filter: Vec<u16> = Vec::new();
    for (name, pat) in filters {
        filter.extend(wide(name));
        filter.push(0);
        filter.extend(wide(pat));
        filter.push(0);
    }
    filter.push(0);
    let mut title_w = wide(title);
    title_w.push(0);
    let mut buf = vec![0u16; 4096];
    unsafe {
        let mut ofn: OPENFILENAMEW = std::mem::zeroed();
        ofn.lStructSize = std::mem::size_of::<OPENFILENAMEW>() as u32;
        ofn.lpstrFilter = filter.as_ptr();
        ofn.lpstrFile = buf.as_mut_ptr();
        ofn.nMaxFile = buf.len() as u32;
        ofn.lpstrTitle = title_w.as_ptr();
        ofn.Flags = OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR | OFN_EXPLORER;
        if GetOpenFileNameW(&mut ofn) == 0 {
            return None;
        }
    }
    let n = buf.iter().position(|c| *c == 0).unwrap_or(0);
    (n > 0).then(|| std::path::PathBuf::from(std::ffi::OsString::from_wide(&buf[..n])))
}
/// Linux: zenity (GNOME and most desktops), else kdialog (KDE). With neither installed there is no dialog
/// and the answer is None, as for a cancel.
#[cfg(not(windows))]
fn dialog(zenity: &[&str], kdialog: &[&str]) -> Option<std::path::PathBuf> {
    for (exe, args) in [("zenity", zenity), ("kdialog", kdialog)] {
        let Ok(out) = Command::new(exe).args(args).stderr(Stdio::null()).output() else {
            continue; // not installed: try the next one
        };
        let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
        return (out.status.success() && !s.is_empty()).then(|| std::path::PathBuf::from(s));
    }
    None
}
#[cfg(not(windows))]
pub fn pick_file(title: &str, _filters: &[(&str, &str)]) -> Option<std::path::PathBuf> {
    let home = super::paths::home().to_string_lossy().to_string();
    dialog(
        &["--file-selection", "--title", title],
        &["--getopenfilename", &home, "--title", title],
    )
}

/// A folder chosen in the system's folder dialog, or None (cancelled, or no dialog on this system).
#[cfg(windows)]
pub fn pick_folder(title: &str) -> Option<std::path::PathBuf> {
    use std::os::windows::ffi::OsStringExt;
    use windows_sys::Win32::UI::Shell::*;
    let mut title_w: Vec<u16> = title.encode_utf16().collect();
    title_w.push(0);
    let mut name = vec![0u16; 260];
    let mut buf = vec![0u16; 1024];
    unsafe {
        // The folder dialog needs COM on the calling thread (the job thread, which has no window loop).
        windows_sys::Win32::System::Com::CoInitializeEx(
            std::ptr::null(),
            (windows_sys::Win32::System::Com::COINIT_APARTMENTTHREADED | windows_sys::Win32::System::Com::COINIT_DISABLE_OLE1DDE) as u32,
        );
        let mut bi: BROWSEINFOW = std::mem::zeroed();
        bi.pszDisplayName = name.as_mut_ptr();
        bi.lpszTitle = title_w.as_ptr();
        bi.ulFlags = BIF_RETURNONLYFSDIRS | BIF_NEWDIALOGSTYLE;
        let pidl = SHBrowseForFolderW(&bi);
        if pidl.is_null() {
            return None;
        }
        let ok = SHGetPathFromIDListW(pidl, buf.as_mut_ptr());
        ILFree(pidl);
        if ok == 0 {
            return None;
        }
    }
    let n = buf.iter().position(|c| *c == 0).unwrap_or(0);
    (n > 0).then(|| std::path::PathBuf::from(std::ffi::OsString::from_wide(&buf[..n])))
}
#[cfg(not(windows))]
pub fn pick_folder(title: &str) -> Option<std::path::PathBuf> {
    let home = super::paths::home().to_string_lossy().to_string();
    dialog(
        &["--file-selection", "--directory", "--title", title],
        &["--getexistingdirectory", &home, "--title", title],
    )
}

/// A file dialog can be shown: always on Windows, zenity or kdialog elsewhere.
pub fn has_file_dialog() -> bool {
    cfg!(windows)
        || ["zenity", "kdialog"].iter().any(|t| {
            Command::new(t).arg("--version").stdout(Stdio::null()).stderr(Stdio::null()).status().is_ok()
        })
}

/// A path chosen in the system's save dialog (overwrite asked by the dialog), or None.
#[cfg(windows)]
pub fn save_file(
    title: &str,
    default_name: &str,
    filters: &[(&str, &str)],
    ext: &str,
) -> Option<std::path::PathBuf> {
    use std::os::windows::ffi::OsStringExt;
    use windows_sys::Win32::UI::Controls::Dialogs::*;
    let wide = |s: &str| s.encode_utf16().collect::<Vec<u16>>();
    let mut filter: Vec<u16> = Vec::new();
    for (name, pat) in filters {
        filter.extend(wide(name));
        filter.push(0);
        filter.extend(wide(pat));
        filter.push(0);
    }
    filter.push(0);
    let mut title_w = wide(title);
    title_w.push(0);
    let mut ext_w = wide(ext);
    ext_w.push(0);
    let mut buf = vec![0u16; 4096];
    for (i, c) in default_name.encode_utf16().take(200).enumerate() {
        buf[i] = c;
    }
    unsafe {
        let mut ofn: OPENFILENAMEW = std::mem::zeroed();
        ofn.lStructSize = std::mem::size_of::<OPENFILENAMEW>() as u32;
        ofn.lpstrFilter = filter.as_ptr();
        ofn.lpstrFile = buf.as_mut_ptr();
        ofn.nMaxFile = buf.len() as u32;
        ofn.lpstrTitle = title_w.as_ptr();
        ofn.lpstrDefExt = ext_w.as_ptr();
        ofn.Flags = OFN_OVERWRITEPROMPT | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR | OFN_EXPLORER;
        if GetSaveFileNameW(&mut ofn) == 0 {
            return None;
        }
    }
    let n = buf.iter().position(|c| *c == 0).unwrap_or(0);
    (n > 0).then(|| std::path::PathBuf::from(std::ffi::OsString::from_wide(&buf[..n])))
}
#[cfg(not(windows))]
pub fn save_file(
    title: &str,
    default_name: &str,
    _filters: &[(&str, &str)],
    _ext: &str,
) -> Option<std::path::PathBuf> {
    let start = super::paths::home().join(default_name).to_string_lossy().to_string();
    dialog(
        &[
            "--file-selection",
            "--save",
            "--confirm-overwrite",
            "--title",
            title,
            "--filename",
            default_name,
        ],
        &["--getsavefilename", &start, "--title", title],
    )
}

#[cfg(test)]
mod tests {
    use super::{external_target, External};

    // explorer.exe opens a FILE with its default handler: an .exe or .bat named in a report or a mod
    // folder would run. Only folders (and plain http(s)) pass.
    #[test]
    fn open_external_takes_only_folders_and_web_urls() {
        let dir = std::env::temp_dir().join(format!("eem-openpath-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("run-me.bat");
        std::fs::write(&file, "echo hi").unwrap();
        match external_target(&dir.to_string_lossy()) {
            Some(External::Folder(p)) => {
                assert!(p.is_dir());
                assert!(!p.to_string_lossy().starts_with("\\\\?\\"));
            }
            other => panic!("a folder was refused: {:?}", other),
        }
        assert_eq!(external_target(&file.to_string_lossy()), None);
        assert_eq!(external_target(&dir.join("missing").to_string_lossy()), None);
        assert_eq!(external_target(""), None);
        assert_eq!(external_target("file:///C:/Windows/System32/calc.exe"), None);
        assert_eq!(external_target("ms-settings:"), None);
        assert_eq!(external_target("https://a.example/x y"), None);
        assert_eq!(external_target("https://a.example/\"x"), None);
        assert_eq!(
            external_target("https://ko-fi.com/freeproject?a=1&b=2"),
            Some(External::Url("https://ko-fi.com/freeproject?a=1&b=2".into()))
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(windows)]
    #[test]
    fn helpers_come_from_the_system_folder() {
        let d = super::system_dir();
        assert!(d.is_absolute() && d.join("reg.exe").is_file() && d.join("tasklist.exe").is_file());
        assert!(d.parent().unwrap().join("explorer.exe").is_file());
    }
}

/// Minutes to add to UTC for this PC's local time now (+60 in Paris in winter), daylight saving included.
#[cfg(windows)]
pub fn utc_offset_min() -> i32 {
    use windows_sys::Win32::System::Time::{GetTimeZoneInformation, TIME_ZONE_INFORMATION};
    unsafe {
        let mut z: TIME_ZONE_INFORMATION = std::mem::zeroed();
        let r = GetTimeZoneInformation(&mut z);
        // UTC = local + bias; 2 is TIME_ZONE_ID_DAYLIGHT, 0xFFFFFFFF an error.
        let extra = match r {
            2 => z.DaylightBias,
            0xFFFF_FFFF => return 0,
            _ => z.StandardBias,
        };
        -(z.Bias + extra)
    }
}
#[cfg(not(windows))]
pub fn utc_offset_min() -> i32 {
    Command::new("date")
        .arg("+%z")
        .stderr(Stdio::null())
        .output()
        .ok()
        .and_then(|o| parse_utc_offset(&String::from_utf8_lossy(&o.stdout)))
        .unwrap_or(0)
}

/// "+0100" or "-0330" (date +%z) in minutes.
pub fn parse_utc_offset(s: &str) -> Option<i32> {
    let s = s.trim();
    let (sign, rest) = match s.as_bytes().first()? {
        b'+' => (1, &s[1..]),
        b'-' => (-1, &s[1..]),
        _ => return None,
    };
    let digits: String = rest.chars().filter(|c| *c != ':').collect();
    if digits.len() != 4 || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let h: i32 = digits[..2].parse().ok()?;
    let m: i32 = digits[2..].parse().ok()?;
    (h <= 14 && m < 60).then_some(sign * (h * 60 + m))
}

#[cfg(test)]
mod offset_tests {
    #[test]
    fn local_offsets_read_as_minutes() {
        assert_eq!(super::parse_utc_offset("+0100\n"), Some(60));
        assert_eq!(super::parse_utc_offset("-0330"), Some(-210));
        assert_eq!(super::parse_utc_offset("+05:45"), Some(345));
        assert_eq!(super::parse_utc_offset("0100"), None);
        assert_eq!(super::parse_utc_offset("+2500"), None);
        let now = super::utc_offset_min();
        assert!((-840..=840).contains(&now) && now % 15 == 0, "this PC: {now}");
    }
}
