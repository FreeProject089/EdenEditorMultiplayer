// EEM desktop shell (Tauri v2).
//
// The shell is a native window, a tray icon and a supervisor. All the product logic stays in the
// launcher (launcher/src, plain JavaScript once bundled), which runs as a SIDECAR:
//
//     runtime/node.exe  eem-launcher.js  --no-app --port N --parent-pid <this pid>
//
// node.exe is the official build, signed by the OpenJS Foundation (copied as it is, not rebuilt and not
// patched: the previous EEM.exe was a Node single executable, i.e. node.exe with a blob injected by
// postject, which has no valid signature left). The shell shows a native splash, waits for
// /api/ping and /api/startup, then loads http://127.0.0.1:<port>/ in the window. The page is served by
// the launcher itself, so its origin lock, CSRF token and CSP are untouched; it gets no Tauri IPC.
//
// `EEM.exe --eem-server ...` (what the extension and the old shortcuts run) is handled before any
// window exists: the same sidecar bundle, started as the session server, tied to this process.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, RunEvent, Url, WebviewWindowBuilder, WindowEvent};

const VERSION: &str = env!("CARGO_PKG_VERSION");
const DEFAULT_PORT: u16 = 8181;

struct Backend {
    port: u16,
    /// None when an EEM launcher of the same version already answered on the port (it is reused, never stopped).
    child: Mutex<Option<Child>>,
    done: Mutex<bool>,
}

// ---------------------------------------------------------------------------------------------
// files

/// The folders that can hold runtime/ and eem-launcher.js: next to the exe (installer, portable folder), then the Tauri resource dir.
fn roots(app: Option<&AppHandle>) -> Vec<PathBuf> {
    let mut v = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(d) = exe.parent() {
            v.push(d.to_path_buf());
            v.push(d.join("resources"));
        }
    }
    if let Some(a) = app {
        if let Ok(r) = a.path().resource_dir() {
            v.push(r);
        }
    }
    v
}

fn find_runtime(app: Option<&AppHandle>) -> Result<(PathBuf, PathBuf), String> {
    let node_name = if cfg!(windows) { "node.exe" } else { "node" };
    for r in roots(app) {
        let node = r.join("runtime").join(node_name);
        let js = r.join("eem-launcher.js");
        if node.is_file() && js.is_file() {
            return Ok((node, js));
        }
    }
    Err(format!(
        "The EEM service files are missing (runtime/{} and eem-launcher.js next to EEM.exe). Reinstall EEM.",
        node_name
    ))
}

fn data_dir() -> PathBuf {
    let base = if cfg!(windows) {
        std::env::var_os("LOCALAPPDATA").map(PathBuf::from)
    } else {
        std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local").join("share")))
    };
    base.unwrap_or_else(std::env::temp_dir).join("EEM")
}

fn sidecar_log() -> Option<(std::fs::File, std::fs::File, PathBuf)> {
    let dir = data_dir();
    std::fs::create_dir_all(&dir).ok()?;
    let p = dir.join("app-sidecar.log");
    let f = std::fs::File::create(&p).ok()?;
    let g = f.try_clone().ok()?;
    Some((f, g, p))
}

fn tail_log(p: &Path) -> String {
    let s = std::fs::read_to_string(p).unwrap_or_default();
    let lines: Vec<&str> = s.lines().rev().take(8).collect();
    lines.into_iter().rev().collect::<Vec<_>>().join("\n")
}

// ---------------------------------------------------------------------------------------------
// a minimal HTTP/1.1 client for 127.0.0.1 (std only: the shell has no HTTP dependency)

fn http(port: u16, method: &str, path: &str, extra: &[(&str, String)], body: Option<&str>, timeout: Duration) -> Option<(u16, String)> {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let mut s = TcpStream::connect_timeout(&addr, timeout).ok()?;
    s.set_read_timeout(Some(timeout)).ok()?;
    s.set_write_timeout(Some(timeout)).ok()?;
    let mut req = format!("{} {} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n", method, path, port);
    for (k, v) in extra {
        req.push_str(&format!("{}: {}\r\n", k, v));
    }
    if let Some(b) = body {
        req.push_str(&format!("Content-Type: application/json\r\nContent-Length: {}\r\n", b.len()));
    }
    req.push_str("\r\n");
    if let Some(b) = body {
        req.push_str(b);
    }
    s.write_all(req.as_bytes()).ok()?;
    let mut raw = Vec::new();
    let _ = s.read_to_end(&mut raw);
    let text = String::from_utf8_lossy(&raw).to_string();
    let status = text.split_whitespace().nth(1)?.parse::<u16>().ok()?;
    let body = text.split("\r\n\r\n").nth(1).unwrap_or("").to_string();
    Some((status, body))
}

fn ping(port: u16) -> Option<String> {
    let (st, body) = http(port, "GET", "/api/ping", &[], None, Duration::from_millis(800))?;
    if st == 200 && body.contains("\"ok\":true") {
        Some(body)
    } else {
        None
    }
}

/// POST with the Origin + CSRF token the launcher demands of every mutation.
fn post(port: u16, path: &str, body: &str) -> Option<(u16, String)> {
    let (_, page) = http(port, "GET", "/", &[], None, Duration::from_secs(3))?;
    let key = "name=\"eem-csrf\" content=\"";
    let i = page.find(key)? + key.len();
    let token: String = page[i..].chars().take_while(|c| c.is_ascii_hexdigit()).collect();
    if token.is_empty() {
        return None;
    }
    http(
        port,
        "POST",
        path,
        &[("Origin", format!("http://127.0.0.1:{}", port)), ("x-eem-csrf", token)],
        Some(body),
        Duration::from_secs(20),
    )
}

fn server_running(port: u16) -> bool {
    http(port, "GET", "/api/net", &[], None, Duration::from_secs(2))
        .map(|(_, b)| b.contains("\"running\":true"))
        .unwrap_or(false)
}

struct ArmaWatch {
    /// Bumped by the launcher each time the Arma it followed exits (GET /api/arma/watch).
    seq: u64,
    /// The setting "Bring this window back when Arma closes" (on unless turned off).
    restore: bool,
}

/// `{"running":false,"following":false,"closedAt":...,"seq":2,"restore":true}` without a JSON dependency.
fn arma_watch(port: u16) -> Option<ArmaWatch> {
    let (st, body) = http(port, "GET", "/api/arma/watch", &[], None, Duration::from_millis(1500))?;
    if st != 200 {
        return None;
    }
    let key = "\"seq\":";
    let i = body.find(key)? + key.len();
    let seq: u64 = body[i..].chars().take_while(|c| c.is_ascii_digit()).collect::<String>().parse().ok()?;
    Some(ArmaWatch { seq, restore: !body.contains("\"restore\":false") })
}

/// Arma closed: a minimised or tray-hidden window comes back to the front so the person sees "Arma 3 closed".
fn restore_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let minimised = w.is_minimized().unwrap_or(false);
        let hidden = !w.is_visible().unwrap_or(true);
        if minimised || hidden {
            let _ = w.show();
            let _ = w.unminimize();
            let _ = w.set_focus();
        }
    }
}

fn port_free(port: u16) -> bool {
    TcpListener::bind(("127.0.0.1", port)).is_ok()
}

// ---------------------------------------------------------------------------------------------
// the sidecar

#[cfg(windows)]
fn no_window(c: &mut Command) {
    use std::os::windows::process::CommandExt;
    c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
}
#[cfg(not(windows))]
fn no_window(_c: &mut Command) {}

#[cfg(windows)]
fn tie_to_this_process(child: &Child) {
    // The session server must not outlive the shell (or the game that started it): kill-on-close job object.
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Foundation::HANDLE;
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
        AssignProcessToJobObject(job, child.as_raw_handle() as HANDLE);
        // the handle is intentionally kept open until this process ends
    }
}
#[cfg(not(windows))]
fn tie_to_this_process(_child: &Child) {}

fn launcher_command(node: &Path, js: &Path, rest: &[String]) -> Command {
    let mut c = Command::new(node);
    c.arg(js).args(rest);
    c.env("EEM_APP_EXE", std::env::current_exe().unwrap_or_default());
    // The launcher shows the shell's own version (About) from this, not from its own constant.
    c.env("EEM_APP_VERSION", VERSION);
    if let Some(d) = js.parent() {
        c.current_dir(d);
    }
    no_window(&mut c);
    c
}

/// `EEM.exe --eem-server ...`: run the bundled session server, no window.
fn run_server_mode(rest: Vec<String>) -> ! {
    #[cfg(windows)]
    unsafe {
        // GUI-subsystem exe: attach to the console it was started from, so `--host` prints there.
        windows_sys::Win32::System::Console::AttachConsole(windows_sys::Win32::System::Console::ATTACH_PARENT_PROCESS);
    }
    let (node, js) = match find_runtime(None) {
        Ok(x) => x,
        Err(e) => {
            eprintln!("{}", e);
            std::process::exit(2);
        }
    };
    let mut args = vec!["--eem-server".to_string()];
    args.extend(rest);
    let mut c = launcher_command(&node, &js, &args);
    c.stdin(Stdio::null());
    let mut child = match c.spawn() {
        Ok(ch) => ch,
        Err(e) => {
            eprintln!("cannot start the server: {}", e);
            std::process::exit(2);
        }
    };
    tie_to_this_process(&child);
    let code = child.wait().ok().and_then(|s| s.code()).unwrap_or(1);
    std::process::exit(code);
}

/// "0.6.0" -> [0, 6, 0]. None for anything that is not a dotted number (never a guess).
fn parse_ver(v: &str) -> Option<[u32; 3]> {
    let mut out = [0u32; 3];
    let core = v.trim().trim_start_matches('v').split(|c| c == '-' || c == '+').next()?;
    let parts: Vec<&str> = core.split('.').collect();
    if parts.is_empty() || parts.len() > 3 {
        return None;
    }
    for (i, p) in parts.iter().enumerate() {
        out[i] = p.parse::<u32>().ok()?;
    }
    Some(out)
}

/// The "launcher" version in a /api/ping body (`{"ok":true,"launcher":"0.6.0",...}`), without a JSON dependency.
fn ping_version(body: &str) -> Option<String> {
    let key = "\"launcher\":\"";
    let i = body.find(key)? + key.len();
    let v: String = body[i..].chars().take_while(|c| *c != '"').take(32).collect();
    if v.is_empty() { None } else { Some(v) }
}

/// Is the EEM answering with this ping body the same version as this shell, or a newer one?
fn same_or_newer(body: &str) -> bool {
    match (ping_version(body).as_deref().and_then(parse_ver), parse_ver(VERSION)) {
        (Some(theirs), Some(ours)) => theirs >= ours,
        _ => false,
    }
}

/// An OLDER EEM still running (an installed 0.4.9 app in the tray, a service left on its port) answers in place of
/// this one: the single-instance plugin is keyed on the identifier (com.eem.app), not the version, so starting this
/// EEM.exe would only bring the old window to the front. Ask every older EEM on the usual ports to leave, and wait
/// until it is gone, BEFORE the plugin runs. A same-version or newer EEM is left alone (it is reused / shown).
fn replace_older(preferred: u16) {
    let ours = match parse_ver(VERSION) {
        Some(v) => v,
        None => return,
    };
    let mut asked: Vec<u16> = Vec::new();
    for p in preferred..preferred.saturating_add(10) {
        let body = match ping(p) {
            Some(b) => b,
            None => continue,
        };
        let theirs = ping_version(&body);
        let older = theirs.as_deref().and_then(parse_ver).map(|t| t < ours).unwrap_or(false);
        if older {
            eprintln!("EEM {} answers on port {}: asking it to leave for {}", theirs.unwrap_or_default(), p, VERSION);
            let _ = post(p, "/api/quit", "{}");
            asked.push(p);
        }
    }
    if asked.is_empty() {
        return;
    }
    // The old service exits ~150 ms after /api/quit; its shell notices within a second (its watch loop) and exits too.
    let t0 = Instant::now();
    while t0.elapsed() < Duration::from_secs(8) && asked.iter().any(|p| ping(*p).is_some()) {
        std::thread::sleep(Duration::from_millis(200));
    }
    std::thread::sleep(Duration::from_millis(1800));
}

fn choose_port(preferred: u16) -> (u16, bool) {
    if let Some(body) = ping(preferred) {
        if same_or_newer(&body) {
            return (preferred, true); // the same (or a newer) EEM is already serving: just show it, never an older one
        }
    }
    if port_free(preferred) {
        return (preferred, false);
    }
    for p in (preferred + 1)..(preferred + 40) {
        if port_free(p) {
            return (p, false);
        }
    }
    (preferred, false)
}

// ---------------------------------------------------------------------------------------------
// window + tray

fn splash(app: &AppHandle, js: &str) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.eval(js);
    }
}
fn js_str(s: &str) -> String {
    format!("'{}'", s.replace('\\', "\\\\").replace('\'', "\\'").replace('\n', "\\n").replace('\r', ""))
}
// English unless EEM_LANG=fr is set explicitly: never the system locale (LANG / LC_ALL), like the app.
fn fr() -> bool {
    std::env::var("EEM_LANG").map(|l| l.starts_with("fr")).unwrap_or(false)
}

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

/// Graceful stop: ask the launcher to leave (it stops the managed LAN server), then make sure.
fn shutdown(app: &AppHandle) {
    let b = match app.try_state::<Backend>() {
        Some(b) => b,
        None => return,
    };
    {
        let mut d = b.done.lock().unwrap();
        if *d {
            return;
        }
        *d = true;
    }
    let mut guard = b.child.lock().unwrap();
    if let Some(mut child) = guard.take() {
        let _ = post(b.port, "/api/quit", "{}");
        let t0 = Instant::now();
        while t0.elapsed() < Duration::from_secs(3) {
            if let Ok(Some(_)) = child.try_wait() {
                return;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        let _ = child.kill();
        let _ = child.wait();
    }
}

fn boot(app: AppHandle, passthrough: Vec<String>, preferred: u16) {
    let say = |en: &str, frs: &str| splash(&app, &format!("window.setStatus&&setStatus({})", js_str(if fr() { frs } else { en })));
    let fail = |msg: &str| splash(&app, &format!("window.setError&&setError({})", js_str(msg)));

    let (node, js) = match find_runtime(Some(&app)) {
        Ok(x) => x,
        Err(e) => return fail(&e),
    };
    say("Starting the EEM service…", "Démarrage du service EEM…");
    let (port, reused) = choose_port(preferred);
    let mut log_path = PathBuf::new();
    let mut child: Option<Child> = None;
    if !reused {
        let mut args: Vec<String> = vec!["--no-app".into(), "--port".into(), port.to_string(), "--parent-pid".into(), std::process::id().to_string()];
        args.extend(passthrough);
        let mut c = launcher_command(&node, &js, &args);
        c.stdin(Stdio::null());
        match sidecar_log() {
            Some((o, e, p)) => {
                c.stdout(Stdio::from(o)).stderr(Stdio::from(e));
                log_path = p;
            }
            None => {
                c.stdout(Stdio::null()).stderr(Stdio::null());
            }
        }
        match c.spawn() {
            Ok(ch) => child = Some(ch),
            Err(e) => return fail(&format!("Cannot start {}: {}", node.display(), e)),
        }
    }
    app.manage(Backend { port, child: Mutex::new(child), done: Mutex::new(false) });

    // wait for /api/ping; watch the child so a crash is reported instead of waiting for nothing
    let t0 = Instant::now();
    loop {
        if ping(port).is_some() {
            break;
        }
        {
            let b = app.state::<Backend>();
            let mut g = b.child.lock().unwrap();
            if let Some(ch) = g.as_mut() {
                if let Ok(Some(st)) = ch.try_wait() {
                    return fail(&format!("The EEM service stopped ({}).\n{}", st, tail_log(&log_path)));
                }
            }
        }
        if t0.elapsed() > Duration::from_secs(40) {
            return fail(&format!("The EEM service did not answer on port {}.\n{}", port, tail_log(&log_path)));
        }
        std::thread::sleep(Duration::from_millis(120));
    }
    say("Checking the server and the firewall…", "Vérification du serveur et du pare-feu…");
    // /api/startup starts the checks; give quick ones a moment so the window opens straight on the app
    let mut ready = false;
    let t1 = Instant::now();
    while t1.elapsed() < Duration::from_millis(1500) {
        if let Some((_, b)) = http(port, "GET", "/api/startup", &[], None, Duration::from_secs(3)) {
            if b.contains("\"phase\":\"ready\"") {
                ready = true;
                break;
            }
        }
        std::thread::sleep(Duration::from_millis(250));
    }
    let page = if ready { "" } else { "boot.html" };
    if let Ok(u) = Url::parse(&format!("http://127.0.0.1:{}/{}", port, page)) {
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.navigate(u);
        }
    }

    // keep watching: if the service dies while the app runs, leave (nothing works without it)
    let mut arma_seq: Option<u64> = None;
    let mut tick: u32 = 0;
    loop {
        std::thread::sleep(Duration::from_millis(1000));
        let b = app.state::<Backend>();
        if *b.done.lock().unwrap() {
            return;
        }
        // Every 2 s: has the Arma this app follows exited? Then bring the window back (the setting allows it).
        tick = tick.wrapping_add(1);
        if tick % 2 == 0 {
            if let Some(w) = arma_watch(port) {
                match arma_seq {
                    Some(prev) if w.seq > prev && w.restore => restore_main(&app),
                    _ => {}
                }
                arma_seq = Some(w.seq);
            }
        }
        let gone = {
            let mut g = b.child.lock().unwrap();
            match g.as_mut() {
                Some(ch) => matches!(ch.try_wait(), Ok(Some(_))),
                None => ping(port).is_none(), // reused launcher
            }
        };
        if gone {
            app.exit(0);
            return;
        }
    }
}

fn open_external(url: &str) {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return;
    }
    let mut c = if cfg!(windows) {
        let mut c = Command::new("rundll32.exe");
        c.args(["url.dll,FileProtocolHandler", url]);
        c
    } else {
        let mut c = Command::new("xdg-open");
        c.arg(url);
        c
    };
    no_window(&mut c);
    let _ = c.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn();
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if let Some(i) = args.iter().position(|a| a == "--eem-server") {
        let mut rest = args.clone();
        rest.remove(i);
        run_server_mode(rest);
    }
    // launcher flags the shell understands: --port N, --arma PATH, --server URL (the rest is dropped)
    let mut preferred = DEFAULT_PORT;
    let mut passthrough: Vec<String> = Vec::new();
    let mut it = args.iter();
    while let Some(a) = it.next() {
        match a.as_str() {
            "--port" => {
                if let Some(p) = it.next().and_then(|v| v.parse::<u16>().ok()) {
                    preferred = p;
                }
            }
            "--arma" | "--server" => {
                if let Some(v) = it.next() {
                    passthrough.push(a.clone());
                    passthrough.push(v.clone());
                }
            }
            _ => {}
        }
    }

    // Before the single-instance plugin: an older EEM must not swallow this start (see replace_older).
    replace_older(preferred);

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .setup(move |app| {
            let handle = app.handle().clone();
            let (open, start, stop, quit) = if fr() {
                ("Ouvrir EEM", "Démarrer le serveur", "Arrêter le serveur", "Quitter")
            } else {
                ("Open EEM", "Start server", "Stop server", "Quit")
            };
            let menu = Menu::with_items(
                &handle,
                &[
                    &MenuItem::with_id(&handle, "open", open, true, None::<&str>)?,
                    &PredefinedMenuItem::separator(&handle)?,
                    &MenuItem::with_id(&handle, "start", start, true, None::<&str>)?,
                    &MenuItem::with_id(&handle, "stop", stop, true, None::<&str>)?,
                    &PredefinedMenuItem::separator(&handle)?,
                    &MenuItem::with_id(&handle, "quit", quit, true, None::<&str>)?,
                ],
            )?;
            let mut tray = TrayIconBuilder::with_id("eem")
                .tooltip("EEM — Eden Editor Multiplayer")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, ev| match ev.id().as_ref() {
                    "open" => show_main(app),
                    "quit" => app.exit(0),
                    id @ ("start" | "stop") => {
                        let action = if id == "start" { "start" } else { "stop" };
                        if let Some(b) = app.try_state::<Backend>() {
                            let port = b.port;
                            std::thread::spawn(move || {
                                let _ = post(port, "/api/net/lan", &format!("{{\"action\":\"{}\"}}", action));
                            });
                        }
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, ev| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = ev {
                        show_main(tray.app_handle());
                    }
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(&handle)?;

            // The window is created here (tauri.conf.json: "create": false) so that links the page opens in a
            // new window go to the system browser instead of a second, un-themed webview.
            let cfg = app.config().app.windows.first().cloned().expect("window config");
            WebviewWindowBuilder::from_config(&handle, &cfg)?
                .on_new_window(|url, _features| {
                    open_external(url.as_str());
                    NewWindowResponse::Deny
                })
                .build()?;

            let h2 = handle.clone();
            std::thread::spawn(move || boot(h2, passthrough, preferred));
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                // Hosting a session: closing the window keeps the server running, in the tray.
                if let Some(b) = window.app_handle().try_state::<Backend>() {
                    if server_running(b.port) {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building the EEM app");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            shutdown(handle);
        }
    });
}
