//! Off the UI thread: every disk read, process start and network call. The UI sends Jobs and drains Msgs each frame.
use super::model::{ArmaInfo, LauncherPreset, Model, PresetView, Toast};
use super::tr::{t, tf};
use super::Action;
use crate::core::{compat, game, hosting, missions, mods, net, paths, settings, sys};
use eframe::egui;
use std::path::PathBuf;
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;

pub enum Msg {
    Loaded(Box<Loaded>),
    Hosting {
        h: hosting::Hosting,
        stale: bool,
        arma_running: bool,
        /// The launch order file is still waiting for the game (core::progress).
        order_pending: bool,
    },
    Mods {
        state: mods::State,
        found: Option<Vec<mods::Discovered>>,
        /// A full scan re-reads the terrains too: a mod added or removed may carry one.
        terrains: Option<Vec<mods::Terrain>>,
    },
    Settings(settings::Settings),
    Identity(settings::Identity),
    Arma(ArmaInfo),
    Toast(String, bool),
    Busy(Option<String>),
    Server(super::model::ServerView),
    Diag(super::model::Diag),
    Report(Result<PathBuf, String>),
    ReportPlan(
        crate::core::report::Options,
        Vec<crate::core::report::PlanRow>,
        Option<PathBuf>,
    ),
    ServerState {
        ours: bool,
        binary: Option<PathBuf>,
        version: String,
    },
    Sessions(Vec<super::model::SessionRow>, String),
    LogHandle(crate::core::server::Log),
    Clipboard(String),
    /// Arma started from here, with the order it was given.
    Launched(crate::core::progress::Launch),
    /// An order sent to an Arma already running.
    OrderSent(crate::core::progress::Launch),
    Preview(Box<PresetView>),
    /// A result shown next to the control that asked for it: (area, text, bad).
    Inline(&'static str, String, bool),
    /// A mod folder changed on disk since the last scan.
    ModsChanged,
    ModDetail(String, Box<crate::core::moddetail::Detail>),
    /// The mission the user browsed to: its id, or why Eden cannot open it from there.
    MissionPicked(Result<String, String>),
    /// The local server and its own token, for the Sessions tab.
    AdminLocal(Result<crate::core::admin::Conn, String>),
    AdminSaved(Option<(String, String)>),
    /// The update check's answer; None forgets it (after an update, the old answer is stale).
    Update(Option<Result<(String, crate::core::update::Plan), String>>),
    /// A launch refused because mods it needs are not installed (empty: cleared).
    LaunchBlocked(Vec<crate::core::deps::Need>),
    /// A join held before Arma starts: the session or the server turns newcomers away (empty: cleared).
    JoinGate(String),
    /// A session export finished: the file written, or why not.
    Exported(Result<std::path::PathBuf, String>),
    /// An addon import finished: its folder and name, or why not.
    /// What GET /admin/api/server answered (None: no answer) and the data folder of our own server.
    ServerInfo(Option<crate::core::admin::ServerInfo>, Option<PathBuf>),
    /// The admin key asked to be shown (None: there is none to show).
    AdminToken(Option<String>),
    /// The connection to this PC's server with its admin key, for the Server page's console blocks
    /// (None: no server runs here).
    LocalConn(Option<crate::core::admin::Conn>),
    /// An addon import: what was imported (the folder or zip given), then (new folder, addon name) or why not.
    AddonImported(String, Result<(String, String), String>),
}

pub struct Loaded {
    pub data_dir: PathBuf,
    pub settings: settings::Settings,
    pub identity: settings::Identity,
    pub arma: ArmaInfo,
    pub mods: mods::State,
    pub found: Vec<mods::Discovered>,
    pub terrains: Vec<mods::Terrain>,
    pub missions: Vec<missions::Mission>,
    pub missions_profile: String,
    pub compat: Result<compat::Index, compat::LoadError>,
    pub unofficial: Vec<compat::Addon>,
    pub addon_dirs: Vec<String>,
    pub addons_root: PathBuf,
    /// The licence notice was never shown for this licence (settings::LICENCE_ID).
    pub licence_pending: bool,
    pub addon_pbos: Vec<String>,
    pub lan_ips: Vec<String>,
    pub launcher_presets: Vec<LauncherPreset>,
}

#[derive(Clone)]
pub struct Job {
    pub action: Action,
    pub settings: settings::Settings,
    pub mods: mods::State,
    pub lang: usize,
}

type Repaint = Arc<Mutex<Option<egui::Context>>>;

#[derive(Clone)]
pub struct Out {
    tx: Sender<Msg>,
    repaint: Repaint,
    /// The folders the last mod scan read; the poll thread watches their mtimes.
    pub sources: Arc<Mutex<Option<mods::Sources>>>,
}
impl Out {
    pub fn send(&self, m: Msg) {
        let _ = self.tx.send(m);
        if let Some(c) = self.repaint.lock().ok().and_then(|g| g.clone()) {
            c.request_repaint();
        }
    }
    pub fn toast(&self, text: String, bad: bool) {
        if bad {
            crate::core::applog::line(&format!("error: {}", text));
        }
        self.send(Msg::Toast(text, bad));
    }
    pub fn inline(&self, area: &'static str, text: String, bad: bool) {
        if !text.is_empty() {
            crate::core::applog::line(&format!("{} {}: {}", area, if bad { "error" } else { "ok" }, text));
        }
        self.send(Msg::Inline(area, text, bad));
    }
}

pub struct Worker {
    jobs: Sender<Job>,
    thread: Option<std::thread::JoinHandle<()>>,
    rx: Receiver<Msg>,
    repaint: Repaint,
    data: PathBuf,
    lang: usize,
}

impl Worker {
    pub fn start(data: PathBuf, lang: usize) -> Worker {
        let (tx, rx) = channel::<Msg>();
        let (jobs, job_rx) = channel::<Job>();
        let repaint: Repaint = Arc::new(Mutex::new(None));
        let out = Out {
            tx,
            repaint: repaint.clone(),
            sources: Arc::new(Mutex::new(None)),
        };
        let poll_out = out.clone();
        let d = data.clone();
        let thread = std::thread::Builder::new()
            .name("eem-jobs".into())
            .spawn(move || {
                let mut st = super::jobs::State::new(d.clone(), out.clone());
                st.reload(lang);
                while let Ok(job) = job_rx.recv() {
                    st.run(job);
                }
                st.shutdown();
            })
            .expect("worker thread");
        std::thread::Builder::new()
            .name("eem-poll".into())
            .spawn(move || poll_loop(poll_out))
            .expect("poll thread");
        Worker {
            jobs,
            thread: Some(thread),
            rx,
            repaint,
            data,
            lang,
        }
    }

    pub fn send(&mut self, action: Action, m: &Model) {
        let _ = self.jobs.send(Job {
            action,
            settings: m.settings.clone(),
            mods: m.mods.clone(),
            lang: self.lang,
        });
    }

    /// Close the job channel so the job thread stops the server and tunnel it owns, and wait for it a little.
    /// Past `limit` the thread is left behind and ends with the process.
    pub fn shutdown(mut self, limit: Duration) {
        let (dead, _) = channel::<Job>();
        drop(std::mem::replace(&mut self.jobs, dead));
        if let Some(h) = self.thread.take() {
            let t0 = std::time::Instant::now();
            while !h.is_finished() && t0.elapsed() < limit {
                std::thread::sleep(Duration::from_millis(20));
            }
            if h.is_finished() {
                let _ = h.join();
            }
        }
    }

    pub fn set_lang(&mut self, l: usize) {
        self.lang = l;
    }

    pub fn save_prefs(
        &mut self,
        lang: &str,
        theme: &str,
        shortcuts: &std::collections::BTreeMap<String, String>,
        addon_dirs: &[String],
        play: &std::collections::BTreeMap<String, String>,
    ) {
        let mut p = settings::read_prefs(&self.data);
        p.play = play.clone();
        p.lang = lang.into();
        p.theme = theme.into();
        p.shortcuts = shortcuts.clone();
        p.addon_dirs = addon_dirs.to_vec();
        p.first_run_done = true;
        let _ = settings::write_prefs(&self.data, &p);
    }

    /// The licence notice was seen: not shown again until the licence changes.
    pub fn licence_seen(&mut self) {
        let mut p = settings::read_prefs(&self.data);
        p.licence_seen = settings::LICENCE_ID.into();
        let _ = settings::write_prefs(&self.data, &p);
    }

    pub fn poll(&mut self, m: &mut Model, ctx: &egui::Context) {
        if let Ok(mut g) = self.repaint.lock() {
            if g.is_none() {
                *g = Some(ctx.clone());
            }
        }
        while let Ok(msg) = self.rx.try_recv() {
            apply(m, msg);
        }
    }
}

pub fn apply(m: &mut Model, msg: Msg) {
    match msg {
        Msg::Loaded(b) => {
            let b = *b;
            m.loaded = true;
            m.data_dir = b.data_dir;
            m.rpt_dir = crate::core::paths::rpt_dir();
            m.settings = b.settings;
            m.identity = b.identity;
            m.arma = b.arma;
            m.mods = b.mods;
            m.found = b.found;
            m.terrains = b.terrains;
            m.missions = b.missions;
            m.missions_profile = b.missions_profile;
            m.compat = b.compat;
            m.unofficial = b.unofficial;
            m.addon_dirs = b.addon_dirs;
            m.addons_root = b.addons_root;
            m.licence_pending = b.licence_pending;
            m.addon_pbos = b.addon_pbos;
            m.lan_ips = b.lan_ips;
            m.launcher_presets = b.launcher_presets;
            m.mods_scanning = false;
        }
        Msg::Hosting {
            h,
            stale,
            arma_running,
            order_pending,
        } => {
            m.hosting = h;
            m.hosting_stale = stale;
            m.arma.running = arma_running;
            m.order_pending = order_pending;
        }
        Msg::Mods { state, found, terrains } => {
            m.mods = state;
            if let Some(f) = found {
                m.found = f;
                // Details and pictures were read from the folders that were there before.
                m.mod_details.clear();
                m.mod_pictures.clear();
            }
            if let Some(t) = terrains {
                m.terrains = t;
            }
            m.mods_scanning = false;
        }
        Msg::Settings(s) => m.settings = s,
        Msg::Identity(i) => m.identity = i,
        Msg::Arma(a) => m.arma = a,
        Msg::Toast(text, bad) => m.toast = Some(Toast::new(text, bad)),
        Msg::Busy(b) => m.busy = b,
        Msg::Server(s) => m.server = s,
        Msg::Diag(d) => m.diag = d,
        Msg::Report(r) => {
            m.report_building = false;
            match r {
                Ok(p) => {
                    m.report_path = Some(p);
                    m.inline.remove("report");
                }
                Err(e) => {
                    m.inline.insert("report", (e, true));
                }
            }
        }
        Msg::ReportPlan(o, rows, perf) => {
            m.report_plan = Some((o, rows));
            m.report_perf = perf;
        }
        Msg::ServerState {
            ours,
            binary,
            version,
        } => {
            m.server.ours = ours;
            m.server.binary = binary;
            m.server.version = version;
        }
        Msg::ServerInfo(i, d) => {
            m.server.info = i;
            m.server.data_dir = d;
        }
        Msg::AdminToken(t) => m.server.token_shown = t,
        Msg::LocalConn(c) => m.srv.offer(c),
        Msg::Sessions(rows, err) => {
            m.server.sessions = rows;
            m.server.sessions_error = err;
        }
        Msg::LogHandle(h) => m.log_handle = Some(h),
        Msg::Clipboard(s) => m.clipboard = Some(s),
        Msg::Launched(p) => {
            m.launched_arma = true;
            m.order_pending = true;
            m.progress = Some(p);
        }
        Msg::OrderSent(p) => {
            m.order_pending = true;
            m.progress = Some(p);
        }
        Msg::Preview(v) => m.preview = Some(*v),
        Msg::Inline(area, text, bad) => {
            if text.is_empty() {
                m.inline.remove(area);
            } else {
                m.inline.insert(area, (text, bad));
            }
        }
        Msg::ModsChanged => m.mods_changed = true,
        Msg::ModDetail(k, d) => {
            m.mod_details.insert(k, Some(std::sync::Arc::from(d)));
        }
        Msg::MissionPicked(r) => m.mission_picked = Some(r),
        Msg::AdminLocal(Ok(c)) => m.admin.offered = Some(c),
        Msg::AdminLocal(Err(e)) => m.admin.note = Some((e, true)),
        Msg::AdminSaved(s) => m.admin.saved = s,
        Msg::Update(u) => m.update = u,
        Msg::LaunchBlocked(v) => m.launch_blocked = v,
        Msg::JoinGate(s) => m.join_gate = (!s.is_empty()).then_some(s),
        Msg::Exported(r) => m.admin.export = Some(r),
        Msg::AddonImported(src, r) => {
            let ok = r.is_ok();
            let text = match &r {
                Ok((_, name)) => super::tr::tf(super::tr::ui_lang(), "app.addons.imported", &[name]),
                Err(e) => e.clone(),
            };
            m.toast = Some(super::model::Toast::new(text.clone(), !ok));
            m.addon_result(&src, ok, text);
            if let Ok((dir, _)) = r {
                m.queued.push(super::Action::AddAddonDir(dir));
            }
        }
    }
}

// One tick every 1.5 s: server and tunnel state each tick, Arma's process every 3 ticks (4.5 s),
// the mod folders' signature every 10 (15 s). Only a change is sent, so an idle app costs the
// UI nothing. The first signature of a new set of folders is the baseline, not a change.
fn poll_loop(out: Out) {
    let store = hosting::Store::default_store();
    let mut last: Option<(hosting::Hosting, bool, bool, bool)> = None;
    let mut arma = false;
    let mut sig: Option<(mods::Sources, i64)> = None;
    for tick in 0u64.. {
        if tick % 10 == 5 {
            let src = out.sources.lock().ok().and_then(|g| g.clone());
            if let Some(src) = src {
                let now = mods::scan_signature(&src);
                if matches!(&sig, Some((s, v)) if *s == src && *v != now) {
                    out.send(Msg::ModsChanged);
                }
                sig = Some((src, now));
            }
        }
        let (h, stale) = store.live(sys::pid_alive, net::local_health);
        if tick % 3 == 0 {
            arma = cfg!(windows) && game::arma_running();
        }
        // The launch order still there (a small file, read only while it exists).
        let order = crate::core::intent::pending(&crate::core::paths::intents_dir(), "");
        let now = (h.clone(), stale, arma, order);
        if last.as_ref() != Some(&now) {
            out.send(Msg::Hosting {
                h,
                stale,
                arma_running: arma,
                order_pending: order,
            });
            last = Some(now);
        }
        std::thread::sleep(Duration::from_millis(1500));
    }
}

/// Everything the first screen needs, read once at start and on F5.
pub fn load_all(data: &std::path::Path, sources: &Mutex<Option<mods::Sources>>) -> Loaded {
    let settings = settings::read_settings(data);
    let identity = settings::read_identity(data);
    let arma = arma_info(&settings);
    let mut state = mods::read_state(data);
    let src = arma.dir.as_ref().map(|d| mods::Sources {
        arma_dir: d.clone(),
        steam_roots: game::steam_roots_from_registry(),
        launcher_dir: launcher_dir(),
        extra: addon_folders(&settings::read_prefs(data).addon_dirs),
    });
    let found = src.as_ref().map(mods::discover_all).unwrap_or_default();
    if let Ok(mut g) = sources.lock() {
        *g = src;
    }
    mods::merge(&mut state, &found);
    let terrains = mods::scan_terrains(arma.dir.as_deref(), &found);
    let prefs = settings::read_prefs(data);
    let mod_dirs: Vec<PathBuf> = found.iter().map(|d| d.path.clone()).collect();
    let extra = addon_folders(&prefs.addon_dirs);
    let unofficial = compat::scan(&mod_dirs, &extra);
    let addon_pbos: Vec<String> = arma
        .eem
        .as_ref()
        .and_then(|e| std::fs::read_dir(e.dir.join("addons")).ok())
        .map(|r| {
            r.flatten()
                .filter_map(|e| e.file_name().to_str().map(str::to_ascii_lowercase))
                .filter_map(|n| {
                    n.strip_prefix("eem_addon_")
                        .and_then(|x| x.strip_suffix(".pbo"))
                        .map(str::to_string)
                })
                .collect()
        })
        .unwrap_or_default();
    let listing = missions::list(&missions::documents_dirs());
    let mut all_missions = listing.missions;
    if let Some(a) = arma.dir.as_deref() {
        all_missions.extend(missions::game_missions(a));
    }
    let missions_profile = listing
        .profiles
        .iter()
        .find(|(_, _, a)| *a)
        .map(|(p, _, _)| p.profile_name.clone())
        .unwrap_or_default();
    Loaded {
        data_dir: data.to_path_buf(),
        settings,
        identity,
        arma,
        mods: state,
        found,
        terrains,
        missions: all_missions,
        missions_profile,
        compat: compat::load(),
        unofficial,
        licence_pending: settings::licence_pending(&prefs),
        addon_dirs: prefs.addon_dirs,
        addons_root: crate::core::addon_import::addons_dir(),
        addon_pbos,
        lan_ips: net::lan_ips(),
        launcher_presets: launcher_presets(),
    }
}

/// The official launcher's own presets (.preset2), counted, newest first. Read only.
pub fn launcher_presets() -> Vec<LauncherPreset> {
    crate::core::preset::launcher_presets(&crate::core::preset::launcher_dir())
        .into_iter()
        .take(12)
        .map(|(name, file)| LauncherPreset {
            mods: crate::core::preset::load(&file)
                .map(|p| p.mods.len())
                .unwrap_or(0),
            name,
            file,
        })
        .collect()
}

/// The mods on disk right now, from the folders of the last scan.
pub fn found_now(sources: &Mutex<Option<mods::Sources>>) -> Vec<mods::Discovered> {
    let src = sources.lock().ok().and_then(|g| g.clone());
    src.as_ref().map(mods::discover_all).unwrap_or_default()
}

/// The addon folders the app lists, as mod folders: absolute paths to folders that exist.
pub fn addon_folders(dirs: &[String]) -> Vec<PathBuf> {
    addon_folders_in(dirs, &crate::core::addon_import::addon_roots())
}

/// The folders added by hand, then every folder directly inside each addons folder (`roots`: the app's,
/// and the game's %LOCALAPPDATA%\EEM\addons when EEM_HOME moves the app's): an addon the game unpacked
/// there is listed without the app having imported it. Names starting with "." (`.zips`, `.import-*`),
/// links and junctions, and anything that is not a folder are skipped, as the game skips them.
pub fn addon_folders_in(dirs: &[String], roots: &[PathBuf]) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = dirs.iter().map(PathBuf::from).filter(|p| p.is_absolute() && p.is_dir()).collect();
    for root in roots {
        let mut found: Vec<PathBuf> = std::fs::read_dir(root)
            .map(|rd| {
                rd.flatten()
                    // A link or junction reports as a link here, not a folder: skipped.
                    .filter(|e| e.file_type().map(|t| t.is_dir() && !t.is_symlink()).unwrap_or(false))
                    .filter(|e| !e.file_name().to_string_lossy().starts_with('.'))
                    .map(|e| e.path())
                    .take(64)
                    .collect()
            })
            .unwrap_or_default();
        found.sort();
        for f in found {
            let fl = crate::core::paths::lower(&f);
            if !out.iter().any(|o| crate::core::paths::lower(o) == fl) {
                out.push(f);
            }
        }
    }
    out
}

pub fn launcher_dir() -> Option<PathBuf> {
    let p = paths::local_app_data().join("Arma 3 Launcher");
    p.is_dir().then_some(p)
}

/// Every Arma install found, the one used first: the folder set in Settings (if it holds the game),
/// then the one this exe sits under, then whatever Steam and the fixed drives turn up.
pub fn arma_info(s: &settings::Settings) -> ArmaInfo {
    let roots = game::steam_roots_from_registry();
    let mut all: Vec<PathBuf> = Vec::new();
    if let Some(d) = s.arma_dir.as_ref().filter(|d| game::arma_dir_ok(d)) {
        all.push(PathBuf::from(d));
    }
    if let Some(a) = std::env::current_exe()
        .ok()
        .and_then(|e| game::arma_from_exe_path(&e))
        .and_then(|x| x.parent().map(|p| p.to_path_buf()))
    {
        if !all.contains(&a) {
            all.push(a);
        }
    }
    for i in game::find_arma_all(&roots, &game::fixed_drives()) {
        if !all.iter().any(|x| paths::lower(x) == paths::lower(&i.dir)) {
            all.push(i.dir);
        }
    }
    let dir = all.first().cloned();
    let exe = std::env::current_exe().ok();
    let (eem, copies, note) = game::choose_eem(&roots, &all, exe.as_deref(), s.eem_copy == "local", &s.eem_local);
    ArmaInfo {
        dir,
        all,
        steam_exe: game::steam_exe(&roots).is_some(),
        eem,
        eem_copies: copies,
        eem_note: note,
        running: cfg!(windows) && game::arma_running(),
    }
}

pub fn not_here(out: &Out, lang: usize) {
    out.toast(t(lang, "app.err.notOnThisPlatform").to_string(), true);
}

pub fn fail(out: &Out, lang: usize, e: &str) {
    out.toast(tf(lang, "app.err.failed", &[e]), true);
}

#[cfg(test)]
mod addon_folder_tests {
    use super::*;

    // An addon folder the game's panel copied into the addons folder is listed like an imported one; a
    // folder also added by hand is listed once, and a staging folder or a stray file is not listed.
    #[test]
    fn the_addons_folder_is_listed_without_an_import() {
        let t = std::env::temp_dir().join(format!("eem-native-addfold-{}", crate::core::sys::random_hex(4)));
        let root = t.join("addons");
        for d in ["@FromGame", "@Imported", ".import-0a1b2c"] {
            std::fs::create_dir_all(root.join(d).join("addons")).unwrap();
        }
        std::fs::write(root.join("notes.txt"), "x").unwrap();
        let by_hand = t.join("elsewhere").join("@Mine");
        std::fs::create_dir_all(&by_hand).unwrap();
        let dirs = vec![by_hand.to_string_lossy().to_string(), root.join("@Imported").to_string_lossy().to_string(), "relative\\path".into()];
        let got = addon_folders_in(&dirs, &[root.clone()]);
        assert_eq!(got, vec![by_hand.clone(), root.join("@Imported"), root.join("@FromGame")]);
        assert_eq!(addon_folders_in(&[], &[t.join("missing")]), Vec::<PathBuf>::new());
        let _ = std::fs::remove_dir_all(&t);
    }

    // The addons folder as the game leaves it (docs/dev/mod-compat.md, "addons-folder"): a zip it unpacked
    // into @Harbor_Tools, the zip itself moved to .zips, a staging folder of its own, a zip still waiting
    // for Check again. The app lists and reads @Harbor_Tools as a not-official addon and nothing else.
    #[test]
    fn an_addon_the_game_unpacked_is_seen_by_the_app() {
        use crate::core::compat;
        let t = std::env::temp_dir().join(format!("eem-native-gamefold-{}", crate::core::sys::random_hex(4)));
        let app_root = t.join("home").join("addons");
        let game_root = t.join("lad").join("EEM").join("addons");
        let pbo = crate::core::pbo::tests::make_pbo(&[("config.cpp", b"class CfgPatches { class harbor { }; }; class CfgEEMCompat { class harbor { }; };")]);
        let item = game_root.join("@Harbor_Tools");
        std::fs::create_dir_all(item.join("addons")).unwrap();
        std::fs::write(item.join("addons").join("harbor.pbo"), &pbo).unwrap();
        std::fs::write(item.join("addon.json"), r#"{"name":"Harbor Tools","version":"1.2.0","authors":["Hanna"],"role":"editor"}"#).unwrap();
        std::fs::create_dir_all(game_root.join(".zips")).unwrap();
        std::fs::write(game_root.join(".zips").join("harbor.zip"), b"PK").unwrap();
        std::fs::create_dir_all(game_root.join(".import-9f3e2a").join("@Half").join("addons")).unwrap();
        std::fs::write(game_root.join(".import-9f3e2a").join("@Half").join("addons").join("harbor.pbo"), &pbo).unwrap();
        std::fs::write(game_root.join("waiting.zip"), b"PK").unwrap();
        // A folder whose config names only CfgEEMCompatOfficial: listed as a folder, not read as an addon.
        let official_only = game_root.join("@NotOurs");
        std::fs::create_dir_all(official_only.join("addons")).unwrap();
        let other = crate::core::pbo::tests::make_pbo(&[("config.cpp", b"class CfgPatches { class n { }; }; class CfgEEMCompatOfficial { };")]);
        std::fs::write(official_only.join("addons").join("n.pbo"), &other).unwrap();

        let got = addon_folders_in(&[], &[app_root.clone(), game_root.clone()]);
        assert_eq!(got, vec![item.clone(), official_only.clone()], "the two folders of the game's folder, nothing dotted, no zip");
        let found = compat::scan(&[], &got);
        assert!(!found.iter().any(|a| a.origin == compat::Origin::Unofficial(official_only.clone())), "CfgEEMCompat is a whole word");
        let a = found.iter().find(|a| a.origin == compat::Origin::Unofficial(item.clone())).expect("read as an addon");
        assert_eq!((a.name.as_str(), a.version.as_str()), ("Harbor Tools", "1.2.0"));
        let _ = std::fs::remove_dir_all(&t);
    }
}
