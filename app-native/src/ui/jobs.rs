//! The job thread: owns what lives longer than one click (the server and tunnel processes) and runs each Action.
use super::model::{Diag, PresetView, Probe, SessionRow};
use super::tr::{t, tf};
use super::worker::{self, Job, Msg, Out};
use super::{Action, HostMode};
use crate::core::access;
use crate::core::admin::Secret;
use crate::core::url::Url;
use crate::core::{
    game, hosting, intent, launch, missions, mods, net, paths, preset, server, settings, sys,
    tunnel, update,
};
use eem_common::json::{Obj, Value};
use std::path::{Path, PathBuf};
use std::time::Duration;

const READY: Duration = Duration::from_secs(10);
const SHORT: Duration = Duration::from_secs(4);

pub struct State {
    pub data: PathBuf,
    pub out: Out,
    pub lang: usize,
    lan: server::Lan,
    tunnel: Option<tunnel::Running>,
    /// The user said the port is forwarded to the server here (public_address).
    forwarded: bool,
    /// The last Host / Join / Eden job, for "Start anyway" after a refusal for missing mods.
    last_launch: Option<Job>,
    /// Set while that job runs again: the missing-mods check is skipped once, at the user's word.
    skip_deps: bool,
    /// Set while a join runs again after the gates question (core::access::join_warning): asked once.
    skip_gate: bool,
    /// Settings for the session the game is about to make (script sharing, required mods), with the
    /// time asked and the session already there then (so an old one is not taken for the new one).
    host_extras: Option<(crate::core::admin::HostExtras, i64, String)>,
}

impl State {
    pub fn new(data: PathBuf, out: Out) -> State {
        let lan = server::Lan::new(hosting::Store::default_store(), data.clone());
        State {
            data,
            out,
            lang: 0,
            lan,
            tunnel: None,
            forwarded: false,
            last_launch: None,
            skip_deps: false,
            skip_gate: false,
            host_extras: None,
        }
    }

    pub fn reload(&mut self, lang: usize) {
        self.lang = lang;
        let l = worker::load_all(&self.data, &self.out.sources);
        self.out.send(Msg::Loaded(Box::new(l)));
        self.out.send(Msg::LogHandle(self.lan.log.clone()));
        self.out.send(Msg::AdminSaved(read_remembered(&self.data)));
        self.send_server();
    }

    pub fn shutdown(&mut self) {
        self.stop_tunnel();
        self.lan.stop();
    }

    pub fn run(&mut self, job: Job) {
        self.lang = job.lang;
        let l = self.lang;
        if matches!(job.action, Action::Host { start_arma: true, .. } | Action::Join { .. } | Action::Eden { .. }) {
            self.last_launch = Some(job.clone());
            self.out.send(Msg::LaunchBlocked(Vec::new()));
            self.out.send(Msg::JoinGate(String::new()));
        }
        match job.action {
            Action::JoinAnyway => {
                if let Some(j) = self.last_launch.clone() {
                    self.skip_gate = true;
                    self.run(j);
                    self.skip_gate = false;
                }
            }
            Action::LaunchAnyway => {
                if let Some(j) = self.last_launch.clone() {
                    self.skip_deps = true;
                    self.run(j);
                    self.skip_deps = false;
                }
            }
            Action::Reload => self.reload(l),
            Action::SaveSettings(s) => match settings::write_settings(&self.data, &s) {
                Ok(()) => {
                    self.out
                        .send(Msg::Settings(settings::read_settings(&self.data)));
                    self.out.send(Msg::Arma(worker::arma_info(&s)));
                    self.out.toast(t(l, "app.settings.saved").into(), false);
                }
                Err(e) => worker::fail(&self.out, l, &e.to_string()),
            },
            Action::SaveIdentity(i) => match settings::write_identity(&self.data, &i) {
                Ok(()) => self
                    .out
                    .send(Msg::Identity(settings::read_identity(&self.data))),
                Err(e) => worker::fail(&self.out, l, &e.to_string()),
            },
            Action::SaveMods => {
                if let Err(e) = mods::write_state(&self.data, &job.mods) {
                    worker::fail(&self.out, l, &e.to_string());
                }
            }
            Action::RescanMods => {
                let loaded = worker::load_all(&self.data, &self.out.sources);
                let _ = mods::write_state(&self.data, &loaded.mods);
                self.out.send(Msg::Mods {
                    state: loaded.mods,
                    found: Some(loaded.found),
                    terrains: Some(loaded.terrains),
                });
                self.out.toast(t(l, "app.mods.rescanned").into(), false);
            }
            Action::PickPreset => {
                if let Some(p) = sys::pick_file(
                    t(l, "app.preset.open"),
                    &[("Arma 3 Launcher preset", "*.html;*.htm;*.preset2")],
                ) {
                    self.open_preset(&p);
                }
            }
            Action::OpenPreset(p) => self.open_preset(&p),
            Action::ExportPreset => self.export_preset(&job.mods),
            Action::OpenUrl(u) => {
                if !crate::core::url::openable(&u) || !sys::open_external(&u)
                {
                    self.out.toast(tf(l, "app.err.cannotOpen", &[&u]), true);
                }
            }
            Action::OpenConsole(u) => {
                let ok = crate::core::url::Url::parse(&u).map(|x| x.scheme == "http" || x.scheme == "https").unwrap_or(false) && u.contains("/admin/#sessions/");
                if !ok || !sys::open_external(&u) {
                    self.out.toast(tf(l, "app.err.cannotOpen", &["/admin/"]), true);
                }
            }
            Action::OpenPath(p) => {
                if !p.exists() || !sys::open_external(&p.to_string_lossy()) {
                    self.out
                        .toast(tf(l, "app.err.cannotOpen", &[&p.to_string_lossy()]), true);
                }
            }
            Action::DetectArma => {
                let mut s = job.settings.clone();
                let info = worker::arma_info(&settings::Settings {
                    arma_dir: None,
                    ..s.clone()
                });
                match info.dir.clone() {
                    Some(d) => {
                        s.arma_dir = Some(d.to_string_lossy().to_string());
                        self.out.send(Msg::Settings(s));
                        self.out.send(Msg::Arma(info));
                    }
                    None => self.out.toast(t(l, "app.arma.notFound").into(), true),
                }
            }
            Action::ModDetail {
                key,
                dir,
                workshop_id,
                others,
            } => {
                // Its own thread: a large mod's headers take a moment and must not wait behind a launch.
                let out = self.out.clone();
                let _ = std::thread::Builder::new()
                    .name("eem-moddetail".into())
                    .spawn(move || {
                        let d = crate::core::moddetail::read(&dir, &workshop_id, &others);
                        out.send(Msg::ModDetail(key, Box::new(d)));
                    });
            }
            Action::PickMission => {
                let Some(p) = sys::pick_file(
                    t(l, "app.missions.browse"),
                    &[("Arma 3 mission", "mission.sqm;*.pbo")],
                ) else {
                    return;
                };
                let mut all = missions::list(&missions::documents_dirs()).missions;
                if let Some(a) = worker::arma_info(&job.settings).dir {
                    all.extend(missions::game_missions(&a));
                }
                let r = match missions::locate(&p, &all) {
                    Some(id) => Ok(id),
                    None => Err(t(l, "app.missions.outside").to_string()),
                };
                self.out.send(Msg::MissionPicked(r));
            }
            Action::AdminLocal => {
                let port = self.lan.port().or_else(|| self.live_port());
                let token = self.lan.admin_token();
                let r = match (port, token) {
                    (Some(p), Some(tk)) => Ok(crate::core::admin::Conn {
                        base: format!("http://127.0.0.1:{}", p),
                        auth: crate::core::admin::Auth::Token(tk),
                    }),
                    (None, _) => Err(t(l, "app.adm.localOff").to_string()),
                    (_, None) => Err(t(l, "app.adm.noLocalToken").to_string()),
                };
                self.out.send(Msg::AdminLocal(r));
            }
            Action::AdminRemember(v) => {
                let f = self.data.join("admin-remote.json");
                match v {
                    Some((url, tk)) => {
                        let body = eem_common::json::stringify(&Value::Obj(
                            Obj::new()
                                .with("url", url.as_str())
                                .with("token", tk.0.as_str()),
                        ));
                        if paths::write_atomic(&f, body.as_bytes()).is_ok() {
                            paths::restrict(&f);
                        }
                    }
                    None => {
                        let _ = std::fs::remove_file(&f);
                    }
                }
                self.out.send(Msg::AdminSaved(read_remembered(&self.data)));
            }
            other => self.run_more(other, job.settings, job.mods),
        }
    }

    /// Read a preset and show it for review; nothing changes until the user applies it.
    fn open_preset(&mut self, p: &Path) {
        let l = self.lang;
        let ext_ok = p
            .extension()
            .map(|x| {
                ["html", "htm", "preset2"]
                    .iter()
                    .any(|e| x.eq_ignore_ascii_case(e))
            })
            .unwrap_or(false);
        if !ext_ok || !p.is_file() {
            self.out.inline(
                "preset",
                tf(l, "app.mods.refused", &[t(l, "app.mods.refused.file")]),
                true,
            );
            return;
        }
        match preset::load(p) {
            Ok(ps) => {
                let found = worker::found_now(&self.out.sources);
                self.out.send(Msg::Inline("preset", String::new(), false));
                self.out
                    .send(Msg::Preview(Box::new(PresetView::build(ps, p, &found))));
            }
            Err(e) => self.out.inline("preset", t(l, e.key()).to_string(), true),
        }
    }

    /// Write the current selection as a launcher preset where the user chose.
    fn export_preset(&mut self, st: &mods::State) {
        let l = self.lang;
        let found = worker::found_now(&self.out.sources);
        let items = preset::from_state(st, &found);
        let name = t(l, "app.preset.exportName");
        let Some(file) = sys::save_file(
            t(l, "app.preset.export"),
            &format!("{}.html", name),
            &[("Arma 3 Launcher preset", "*.html")],
            "html",
        ) else {
            return;
        };
        let stem = file
            .file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_else(|| name.to_string());
        match std::fs::write(&file, preset::write_html(&stem, &items, &[])) {
            Ok(()) => self.out.inline(
                "preset",
                tf(
                    l,
                    "app.preset.exported",
                    &[&items.len().to_string(), &file.to_string_lossy()],
                ),
                false,
            ),
            Err(e) => self
                .out
                .inline("preset", tf(l, "app.err.failed", &[&e.to_string()]), true),
        }
    }

    /// Download one export of a session and write it where the user says. The save dialog opens in
    /// the default folder; with no dialog on this system (Linux without zenity or kdialog) the file
    /// goes straight to that folder.
    fn session_export(&mut self, base: &str, auth: crate::core::admin::Auth, sid: &str, title: &str, kind: crate::core::admin::Export) {
        use crate::core::admin;
        let l = self.lang;
        let conn = admin::Conn { base: base.to_string(), auth };
        let dir = admin::exports_dir();
        let name = kind.file_name(title, sid, crate::core::paths::now_ms() + sys::utc_offset_min() as i64 * 60_000);
        let _ = std::fs::create_dir_all(&dir);
        let filter = match kind {
            admin::Export::Mission => ("Eden mission (mission.sqm)", "*.sqm"),
            admin::Export::History => ("Web page", "*.html"),
            admin::Export::Backup => ("EEM history (JSON)", "*.json"),
        };
        let chosen = if cfg!(windows) || sys::has_file_dialog() {
            match sys::save_file(t(l, "app.adm.export.title"), &dir.join(&name).to_string_lossy(), &[filter], kind.ext()) {
                Some(f) => Some(f),
                None => return, // cancelled
            }
        } else {
            None
        };
        self.busy(Some("app.busy.export"));
        let body = conn.download(&kind.path(sid));
        self.busy(None);
        let r = match body {
            Err(e) => Err(if e.code == "code-withheld" {
                t(l, "app.adm.export.withheld").to_string()
            } else if let Some(k) = access::read_err_key(&e) {
                // The code alone, from another machine, on a locked or listed session.
                t(l, k).to_string()
            } else if e.code == "forbidden" || e.code == "http-403" {
                t(l, "app.adm.export.forbidden").to_string()
            } else {
                tf(l, "app.err.failed", &[if e.message.is_empty() { &e.code } else { &e.message }])
            }),
            Ok(b) => match chosen {
                Some(f) => std::fs::write(&f, &b).map(|_| f).map_err(|e| tf(l, "app.err.failed", &[&e.to_string()])),
                None => admin::write_export(&dir, &name, &b).map_err(|e| tf(l, "app.err.failed", &[&e.to_string()])),
            },
        };
        crate::core::applog::line(&match &r {
            Ok(f) => format!("export {:?} saved: {}", kind, f.to_string_lossy()),
            Err(e) => format!("export {:?} failed: {}", kind, e),
        });
        self.out.send(Msg::Exported(r));
    }

    fn import_addon(&mut self, src: &Path) {
        let l = self.lang;
        let r = crate::core::addon_import::import(src, &crate::core::addon_import::addons_dir());
        crate::core::applog::line(&format!(
            "addon import {}: {}",
            src.to_string_lossy(),
            match &r {
                Ok(x) => format!("ok {}", x.0.to_string_lossy()),
                Err(e) => format!("refused {} {:?}", e.code(), e),
            }
        ));
        self.out.send(Msg::AddonImported(src.to_string_lossy().to_string(), match r {
            Ok((dir, a)) => Ok((dir.to_string_lossy().to_string(), a.name)),
            Err(e) => Err(t(l, e.key()).to_string()),
        }));
    }

    /// Actions that need the server, the tunnel or Arma.
    fn run_more(&mut self, a: Action, s: settings::Settings, m: mods::State) {
        let l = self.lang;
        match a {
            Action::StartServer => {
                self.out.inline("server", String::new(), false);
                self.busy(Some("app.busy.server"));
                let r = self.ensure_server(&s);
                self.busy(None);
                match r {
                    Ok(port) => {
                        // A new server knows nothing of what the last one was told.
                        self.public_address(&s, self.forwarded);
                        self.out.inline(
                            "server",
                            tf(l, "app.server.started", &[&port.to_string()]),
                            false,
                        );
                        self.refresh_sessions();
                    }
                    Err(e) => self.out.inline("server", e, true),
                }
                self.send_server();
            }
            Action::StopServer => {
                self.stop_tunnel();
                if self.lan.ours() {
                    self.lan.stop();
                    self.out
                        .inline("server", t(l, "app.server.stopped").into(), false);
                } else {
                    // Someone else's server (the game's): the user asked, after a warning, to end it.
                    self.lan.stop();
                    match self.lan.stop_foreign() {
                        Ok(_) => self
                            .out
                            .inline("server", t(l, "app.server.stopped").into(), false),
                        Err(e) => {
                            let msg = match e.as_str() {
                                "not-running" => t(l, "app.server.stopped").to_string(),
                                "refused" => t(l, "app.server.stopErr.refused").to_string(),
                                x if x.starts_with("not-eem:") => {
                                    tf(l, "app.server.stopErr.notEem", &[&x[8..]])
                                }
                                _ => t(l, "app.server.stopErr.unknown").to_string(),
                            };
                            self.out.inline("server", msg, e != "not-running");
                        }
                    }
                }
                self.send_server();
                self.refresh_sessions();
            }
            Action::RestartServer => {
                if self.lan.ours() {
                    self.out.inline("server", String::new(), false);
                    self.busy(Some("app.busy.restart"));
                    self.lan.stop();
                    let r = self.ensure_server(&s);
                    self.busy(None);
                    match r {
                        Ok(port) => self.out.inline("server", tf(l, "app.server.restarted", &[&port.to_string()]), false),
                        Err(e) => self.out.inline("server", e, true),
                    }
                    self.send_server();
                    self.refresh_sessions();
                }
            }
            Action::ShowAdminToken => self.out.send(Msg::AdminToken(self.lan.admin_token())),
            Action::RefreshSessions => self.refresh_sessions(),
            Action::CopyAdminToken => match self.lan.admin_token() {
                Some(tok) => {
                    self.out.send(Msg::Clipboard(tok));
                    self.out.toast(t(l, "app.server.tokenCopied").into(), false);
                }
                None => self.out.toast(t(l, "app.server.noToken").into(), true),
            },
            Action::OpenAdmin => match self.lan.port().or_else(|| self.live_port()) {
                Some(port) => {
                    if !sys::open_external(&format!("http://127.0.0.1:{}/admin/", port)) {
                        self.out
                            .toast(tf(l, "app.err.cannotOpen", &["/admin/"]), true);
                    }
                }
                None => self.out.toast(t(l, "app.mirror.none").into(), true),
            },
            Action::Host {
                mode,
                title,
                public,
                max_players,
                password,
                start_arma,
                mission,
                extras,
            } => {
                self.out.inline("host", String::new(), false);
                let before = self.lan.store.read().session.id;
                self.host_extras = (!extras.is_default()).then(|| (extras.clone(), crate::core::paths::now_ms(), before));
                self.busy(Some("app.busy.host"));
                let r = self.host(
                    &s,
                    &m,
                    mode,
                    &title,
                    public,
                    max_players,
                    &password,
                    start_arma,
                    &mission,
                    &extras,
                );
                self.busy(None);
                if let Err(e) = r {
                    self.out.inline("host", e, true);
                }
                self.send_server();
            }
            Action::Join { input, password, seat } => {
                self.out.inline("join", String::new(), false);
                self.busy(Some("app.busy.join"));
                let r = self.join(&s, &m, &input, &password, seat.as_ref());
                self.busy(None);
                if let Err(e) = r {
                    self.out.inline("join", e, true);
                }
            }
            Action::Eden { world, mission } => {
                self.out.inline("eden", String::new(), false);
                self.busy(Some("app.busy.arma"));
                let r = self.eden(&s, &m, &world, &mission);
                self.busy(None);
                if let Err(e) = r {
                    self.out.inline("eden", e, true);
                }
            }
            Action::Diagnose => self.diagnose(&s),
            Action::StartTunnel => {
                self.out.inline("server", String::new(), false);
                self.busy(Some("app.busy.tunnel"));
                // Declared before the server starts: it reads EEM_TUNNEL once (core/server.rs).
                self.lan.tunnel = true;
                let r = self
                    .ensure_server(&s)
                    .and_then(|port| self.ensure_tunnel(port));
                self.busy(None);
                if let Err(e) = r {
                    self.out.inline("server", e, true);
                }
                self.send_server();
            }
            Action::SessionExport { base, auth, sid, title, kind } => self.session_export(&base, auth, &sid, &title, kind),
            Action::PickAddonZip => {
                if let Some(f) = sys::pick_file(t(l, "app.addons.importZip"), &[("Zip", "*.zip")]) {
                    self.import_addon(&f);
                }
            }
            Action::PickAddonFolder => {
                if let Some(f) = sys::pick_folder(t(l, "app.addons.pickFolder")) {
                    self.import_addon(&f);
                }
            }
            Action::ImportAddon(src) => self.import_addon(&src),
            Action::OpenFolder(dir) => {
                // The addons folder is made on first use; a folder that is not there yet would not open.
                if dir == crate::core::addon_import::addons_dir() {
                    let _ = std::fs::create_dir_all(&dir);
                }
                if !sys::open_external(&dir.to_string_lossy()) {
                    self.out.toast(tf(l, "app.err.cannotOpen", &[&dir.to_string_lossy()]), true);
                }
            }
            Action::StopTunnel => {
                self.stop_tunnel();
                self.send_server();
            }
            Action::Forwarded(on) => self.public_address(&s, on),
            Action::OpenFirewallSettings => {
                if !cfg!(windows) {
                    return worker::not_here(&self.out, l);
                }
                let win = std::env::var_os("SystemRoot")
                    .map(PathBuf::from)
                    .unwrap_or_else(|| PathBuf::from("C:\\Windows"));
                let args = [
                    "/name",
                    "Microsoft.WindowsFirewall",
                    "/page",
                    "pageConfigureApps",
                ]
                .map(String::from);
                if sys::spawn_detached(&win.join("System32").join("control.exe"), &args, None)
                    .is_err()
                {
                    self.out
                        .toast(tf(l, "app.err.cannotOpen", &["control.exe"]), true);
                }
            }
            Action::ReportPlan(o) => {
                use crate::core::report::Backend;
                let b = crate::core::report::Shared {
                    data: self.data.clone(),
                    lang: crate::gen::i18n::LANGS[l].to_string(),
                };
                let perf = b.perf_capture();
                self.out.send(Msg::ReportPlan(o.clone(), b.plan(&o), perf));
            }
            Action::BuildReport(o) => {
                use crate::core::report::Backend;
                self.busy(Some("app.busy.report"));
                let r = crate::core::report::Shared {
                    data: self.data.clone(),
                    lang: crate::gen::i18n::LANGS[l].to_string(),
                }
                .build(&o, &self.lan.log_lines());
                self.busy(None);
                if r.is_ok() {
                    self.out.toast(t(l, "app.report.ready").into(), false);
                }
                self.out.send(Msg::Report(
                    r.map_err(|e| tf(l, "app.report.failed", &[&e])),
                ));
            }
            Action::CheckUpdate(facts) => {
                self.out.inline("update", String::new(), false);
                self.busy(Some("app.busy.updateCheck"));
                let r = check_update(l, &facts);
                self.busy(None);
                self.out.send(Msg::Update(Some(r)));
            }
            Action::InstallUpdate(update::Plan::Replace {
                version,
                zip,
                hash,
                target,
            }) => {
                self.out.inline("update", String::new(), false);
                self.out
                    .send(Msg::Busy(Some(tf(l, "app.busy.updateInstall", &[&version]))));
                let r = update::run(
                    &version,
                    &zip,
                    &hash,
                    &target,
                    &self.data.join("updates"),
                    &game::arma_running,
                    &mut |_| {},
                );
                self.busy(None);
                match r {
                    Ok(()) => {
                        self.out.send(Msg::Update(None));
                        self.out
                            .inline("update", tf(l, "app.update.done", &[&version]), false);
                        // Re-read the mod copies: the version shown everywhere is the new folder's.
                        self.reload(l);
                    }
                    Err(f) => self.out.inline("update", fail_text(l, &f, &version, &zip.name), true),
                }
            }
            _ => {}
        }
    }

    fn busy(&self, key: Option<&str>) {
        self.out
            .send(Msg::Busy(key.map(|k| t(self.lang, k).to_string())));
    }

    fn live_port(&self) -> Option<u16> {
        let (h, stale) = self.lan.store.live(sys::pid_alive, net::local_health);
        (!stale && h.server.state == "running" && h.server.port > 0).then_some(h.server.port)
    }

    fn send_server(&mut self) {
        let ours = self.lan.ours();
        let port = self.lan.port().or_else(|| self.live_port());
        let version = port
            .and_then(|p| net::get_json(&format!("http://127.0.0.1:{}/v1/info", p), SHORT).ok())
            .and_then(|(_, j)| j.str_of("serverVersion").map(String::from))
            .unwrap_or_default();
        self.out.send(Msg::ServerState {
            ours,
            binary: server::find_binary(),
            version,
        });
    }

    /// One server per PC (server::Lan): ours, or the one already running. Returns its port.
    fn ensure_server(&mut self, s: &settings::Settings) -> Result<u16, String> {
        let l = self.lang;
        let wanted = if s.lan_port >= 1024 { s.lan_port } else { 8090 };
        match self.lan.start(wanted, None, READY) {
            Ok(server::Outcome::Started { port, moved_from }) => {
                if let Some(from) = moved_from {
                    // Say who holds the port when Windows tells: "Port 8090 is used by x.exe".
                    let msg = match server::Lan::port_holder(from) {
                        Some((_, img)) if !img.is_empty() => tf(
                            l,
                            "app.server.movedBy",
                            &[&from.to_string(), &img, &port.to_string()],
                        ),
                        _ => tf(
                            l,
                            "app.server.moved",
                            &[&from.to_string(), &port.to_string()],
                        ),
                    };
                    self.out.toast(msg, false);
                }
                Ok(port)
            }
            Ok(server::Outcome::Attached { port, .. }) => Ok(port),
            Err((code, detail)) => Err(match code.as_str() {
                "no-server-binary" => t(l, "app.server.noBinary").to_string(),
                "lan-firewall" => tf(l, "app.server.firewall", &[&wanted.to_string()]),
                "lan-no-free-port" => tf(l, "app.server.noPort", &[&wanted.to_string()]),
                _ => tf(l, "app.err.failed", &[&detail]),
            }),
        }
    }

    fn stop_tunnel(&mut self) {
        if let Some(mut r) = self.tunnel.take() {
            let _ = r.child.kill();
            let _ = r.child.wait();
            self.lan.tell_address("tunnel", "");
            self.lan.set_tunnel("stopped", "", "");
        }
    }

    /// The address typed in Settings is this server's own only while the user says the port is
    /// forwarded here. With a shared server it is somebody else's, and must never be told to ours.
    fn public_address(&mut self, s: &settings::Settings, forwarded: bool) {
        self.forwarded = forwarded;
        let url = if forwarded { settings::clean_public_url(&s.public_server_url) } else { String::new() };
        self.lan.tell_address("public", &url);
    }

    /// The pinned cloudflared, downloaded once if needed and only ever run when its SHA-256 matches.
    fn ensure_tunnel(&mut self, port: u16) -> Result<String, String> {
        let l = self.lang;
        if let Some(r) = self.tunnel.as_mut() {
            if matches!(r.child.try_wait(), Ok(None)) {
                let url = r.url.clone();
                // Again: the server may be a new one behind the same tunnel, and knows nothing of it.
                self.lan.tell_address("tunnel", &url);
                return Ok(url);
            }
            self.tunnel = None;
            // It died on its own: its name is not this server's any more, whatever comes next.
            self.lan.tell_address("tunnel", "");
        }
        if !cfg!(windows) {
            return Err(t(l, "app.err.notOnThisPlatform").into());
        }
        // Before any download: a server with no admin token stays off the internet.
        match tunnel::exposure(self.lan.ours(), port) {
            tunnel::Exposure::Allowed => {}
            tunnel::Exposure::NoToken => {
                return Err(tf(l, "app.tunnel.noToken", &[&port.to_string()]))
            }
            tunnel::Exposure::Unknown => {
                return Err(tf(l, "app.tunnel.authUnknown", &[&port.to_string()]))
            }
        }
        let pin = tunnel::load_pin().ok_or_else(|| t(l, "app.tunnel.noPin").to_string())?;
        let exe = match tunnel::next(&pin, &tunnel::search_dirs(), &tunnel::cache_file()) {
            tunnel::Next::Start(f) => f,
            tunnel::Next::Download { mismatch } => {
                if mismatch {
                    self.out.toast(t(l, "app.tunnel.mismatch").into(), true);
                }
                self.busy(Some("app.busy.download"));
                let out = self.out.clone();
                let lang = l;
                let mut last = 0u64;
                let r = tunnel::download(&pin, &mut |n| {
                    let mb = n / 1_048_576;
                    if mb >= last + 5 {
                        last = mb;
                        out.send(Msg::Busy(Some(tf(
                            lang,
                            "app.busy.downloadMb",
                            &[&mb.to_string()],
                        ))));
                    }
                });
                self.busy(Some("app.busy.tunnel"));
                r.map_err(|e| tf(l, "app.tunnel.downloadFailed", &[&e]))?
            }
        };
        self.lan.set_tunnel("starting", "", "");
        match tunnel::start(&exe, port) {
            Ok(r) => {
                let url = r.url.clone();
                self.tunnel = Some(r);
                self.lan.tell_address("tunnel", &url);
                self.lan.set_tunnel("up", &url, "");
                Ok(url)
            }
            Err((code, detail)) => {
                self.lan.set_tunnel("failed", "", &code);
                Err(tf(
                    l,
                    "app.tunnel.failed",
                    &[if detail.is_empty() { &code } else { &detail }],
                ))
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn host(
        &mut self,
        s: &settings::Settings,
        m: &mods::State,
        mode: HostMode,
        title: &str,
        public: bool,
        max: u32,
        password: &str,
        start_arma: bool,
        mission: &str,
        extras: &crate::core::admin::HostExtras,
    ) -> Result<(), String> {
        let l = self.lang;
        let server_url = match mode {
            HostMode::Shared => {
                // Same source as the launcher's remote mode: remoteUrl, else the published shared address.
                let u = if !s.remote_url.trim().is_empty() {
                    s.remote_url.trim().to_string()
                } else {
                    settings::clean_public_url(&s.public_server_url)
                };
                let ws = crate::core::url::server_ws(&u)
                    .ok_or_else(|| t(l, "app.host.sharedMissing").to_string())?;
                let http = Url::parse(&ws)
                    .map(|x| x.to_http().base())
                    .unwrap_or_default();
                net::health(&http, SHORT)
                    .map_err(|e| tf(l, "app.host.unreachable", &[&http, &e]))?;
                ws
            }
            // The host's own game always talks to the server on this PC. The tunnel and the
            // forwarded port are for everyone else.
            HostMode::Lan | HostMode::Tunnel | HostMode::Forward => {
                if mode == HostMode::Tunnel {
                    // Declared before the server starts: it reads EEM_TUNNEL once (core/server.rs).
                    self.lan.tunnel = true;
                }
                let port = self.ensure_server(s)?;
                self.public_address(s, mode == HostMode::Forward);
                if mode == HostMode::Tunnel {
                    self.busy(Some("app.busy.tunnel"));
                    self.ensure_tunnel(port)?;
                } else {
                    self.stop_tunnel();
                }
                format!("ws://127.0.0.1:{}", port)
            }
        };
        if !start_arma {
            self.out
                .inline("host", t(l, "app.host.serverReady").into(), false);
            return Ok(());
        }
        let ticket = if password.is_empty() {
            String::new()
        } else {
            self.ticket(&server_url, password)?
        };
        let id = settings::read_identity(&self.data);
        let (world, mission) = if mission.is_empty() {
            (
                if game::world_ok(&s.eden_world) {
                    s.eden_world.clone()
                } else {
                    String::new()
                },
                None,
            )
        } else {
            let mi = missions::resolve(mission, &missions::documents_dirs())
                .filter(|x| x.editable())
                .ok_or_else(|| t(l, "app.eden.missionGone").to_string())?;
            (
                mi.world.clone(),
                Some((mi.folder.clone(), mi.profile.clone())),
            )
        };
        let spec = intent::Spec {
            role: intent::Role::Host,
            server_url,
            session_id: String::new(),
            code: String::new(),
            world: world.clone(),
            auto_eden: s.auto_eden,
            second: false,
            title: if title.is_empty() {
                t(l, "app.host.namePh").to_string()
            } else {
                title.chars().take(64).collect()
            },
            visibility: if public {
                "public".into()
            } else {
                "private".into()
            },
            max_players: max.clamp(2, 64),
            mission,
            ticket,
            name: id.name,
            color: id.color,
            lang: s.eden_lang.clone(),
            allow_init: extras.allow_init,
            required_mods: extras.required.clone(),
            enforce_mods: extras.enforce,
            seat: None,
            invite: None,
        };
        self.start_arma(s, m, &world, &spec, &[])
    }

    /// Trade the session password for a one-shot ticket, so the order file the game reads never
    /// holds the password itself. Anything not shaped like `tkt_` + 24 hex is refused.
    fn ticket(&self, server_url: &str, password: &str) -> Result<String, String> {
        let l = self.lang;
        let http = Url::parse(server_url)
            .map(|u| u.to_http().base())
            .unwrap_or_default();
        let body = Value::Obj(Obj::new().with("password", password));
        let (st, j) = net::post_json(&format!("{}/v1/ticket", http), &body, None, SHORT)
            .map_err(|e| tf(l, "app.err.failed", &[&e]))?;
        let tk = j.str_of("ticket").unwrap_or("");
        let ok = st == 200
            && tk.len() == 28
            && tk.starts_with("tkt_")
            && tk[4..]
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
        if ok {
            Ok(tk.to_string())
        } else {
            Err(ticket_refusal(l, st, &j))
        }
    }

    fn join(
        &mut self,
        s: &settings::Settings,
        m: &mods::State,
        input: &str,
        password: &str,
        seat: Option<&intent::Seat>,
    ) -> Result<(), String> {
        let l = self.lang;
        let (addr, code) = parse_invite(input);
        let code = code.ok_or_else(|| t(l, "app.join.badInvite").to_string())?;
        let ws = match addr {
            Some(a) => a,
            None => format!(
                "ws://127.0.0.1:{}",
                self.lan
                    .port()
                    .or_else(|| self.live_port())
                    .ok_or_else(|| t(l, "app.join.noAddress").to_string())?
            ),
        };
        let http = Url::parse(&ws)
            .map(|u| u.to_http().base())
            .unwrap_or_default();
        let id = settings::read_identity(&self.data);
        let mut body = Obj::new()
            .with("name", id.name.as_str())
            .with("color", id.color.as_str())
            .with("code", code.as_str());
        if !password.is_empty() {
            body.set("password", password.into());
        }
        // A gated session answers its code only to whoever would get in: the seat this app holds,
        // or a list invite pasted with the address (checked, not spent).
        let invite = access::invite_in(input).map(Secret);
        if let Some(st) = seat.filter(|st| !st.client_id.is_empty() && !st.resume_token.is_empty()) {
            body.set("clientId", st.client_id.as_str().into());
            body.set("resumeToken", st.resume_token.as_str().into());
        }
        if let Some(i) = &invite {
            body.set("invite", i.0.as_str().into());
        }
        let (st, j) = net::post_json(
            &format!("{}/v1/join", http),
            &Value::Obj(body),
            None,
            Duration::from_secs(8),
        )
        .map_err(|e| tf(l, "app.host.unreachable", &[&http, &e]))?;
        // "missing-mods": the session enforces mods and this check never carries any (only the game
        // sends its own at the socket join). Not a refusal: the mods it names go on the -mod= line
        // like any required mod (start_arma), and the game's own join decides.
        let enforced = st == 200 && j.str_of("error") == Some("missing-mods");
        if !enforced && (st != 200 || j.get("error").as_str().is_some()) {
            let why = j
                .str_of("error")
                .map(String::from)
                .unwrap_or_else(|| format!("HTTP {}", st));
            return Err(match why.as_str() {
                "bad-password" | "password-required" | "wrong-password" => {
                    t(l, "app.join.password.wrong").to_string()
                }
                "unknown-session" | "unknown-code" | "not-found" => {
                    t(l, "app.join.unknown").to_string()
                }
                "banned" => match j.get("leftMs").as_f64() {
                    Some(ms) if ms > 0.0 => tf(l, "app.join.bannedLeft", &[&super::pages::left(l, ms as i64)]),
                    _ => t(l, "app.join.banned").to_string(),
                },
                "rate-limited" => t(l, "app.join.rate").to_string(),
                w => match access::err_key(&crate::core::admin::ApiErr { code: w.to_string(), message: String::new(), data: Value::Null }) {
                    Some(k) => t(l, k).to_string(),
                    None => tf(l, "app.err.failed", &[&why]),
                },
            });
        }
        let world = j
            .str_of("world")
            .filter(|w| game::world_ok(w))
            .unwrap_or("")
            .to_string();
        let required = mods::parse_required(j.get(if enforced { "missing" } else { "requiredMods" }));
        // Who may come in (core::access): a list invite pasted with the address, and a question
        // before Arma starts when the session or the server turns newcomers away. A member already
        // in comes back through the game's own slot, which the app cannot see: so it asks, it does
        // not refuse.
        if !self.skip_gate {
            if let Some(k) = access::join_warning(access::join_gates(&j), invite.is_some(), seat.is_some()) {
                self.out.send(Msg::JoinGate(t(l, k).to_string()));
                return Ok(());
            }
        }
        let ticket = if password.is_empty() {
            String::new()
        } else {
            self.ticket(&ws, password)?
        };
        let spec = intent::Spec {
            role: intent::Role::Join,
            server_url: ws,
            // The id the server answered; else, for the session this app imported with a seat kept
            // for it, the seat's own id when the invite carries that session's code.
            session_id: intent::join_session_id(j.str_of("sessionId"), seat, &code),
            // A gated session leaves its code out of the answer (empty) to a caller it would not let in:
            // the one typed stays.
            code: j.str_of("code").filter(|c| !c.trim().is_empty()).unwrap_or(&code).chars().take(16).collect(),
            world: world.clone(),
            auto_eden: s.auto_eden,
            second: false,
            title: String::new(),
            visibility: String::new(),
            max_players: 0,
            mission: None,
            ticket,
            name: id.name,
            color: id.color,
            lang: s.eden_lang.clone(),
            allow_init: false,
            required_mods: Vec::new(),
            enforce_mods: false,
            seat: seat.cloned(),
            invite,
        };
        self.start_arma(s, m, &world, &spec, &required)
    }

    fn eden(
        &mut self,
        s: &settings::Settings,
        m: &mods::State,
        world: &str,
        mission: &str,
    ) -> Result<(), String> {
        let l = self.lang;
        let (world, mission) = if mission.is_empty() {
            (world.to_string(), None)
        } else {
            let mi = missions::resolve(mission, &missions::documents_dirs())
                .ok_or_else(|| t(l, "app.eden.missionGone").to_string())?;
            (
                mi.world.clone(),
                Some((mi.folder.clone(), mi.profile.clone())),
            )
        };
        let id = settings::read_identity(&self.data);
        let spec = intent::Spec {
            role: intent::Role::Solo,
            server_url: String::new(),
            session_id: String::new(),
            code: String::new(),
            world: world.clone(),
            auto_eden: true,
            second: false,
            title: String::new(),
            visibility: String::new(),
            max_players: 0,
            mission,
            ticket: String::new(),
            name: id.name,
            color: id.color,
            lang: s.eden_lang.clone(),
            allow_init: false,
            required_mods: Vec::new(),
            enforce_mods: false,
            seat: None,
            invite: None,
        };
        self.start_arma(s, m, &world, &spec, &[])
    }

    /// Write the order the game reads, then start Arma: right mods, -editor -world=, never BattlEye.
    fn start_arma(
        &mut self,
        s: &settings::Settings,
        m: &mods::State,
        world: &str,
        spec: &intent::Spec,
        required: &[mods::Required],
    ) -> Result<(), String> {
        let l = self.lang;
        if !cfg!(windows) {
            return Err(t(l, "app.err.notOnThisPlatform").into());
        }
        let running = game::arma_running();
        let info = worker::arma_info(s);
        let arma_dir = info
            .dir
            .clone()
            .ok_or_else(|| t(l, "app.arma.notFound").to_string())?;
        let eem = info
            .eem
            .as_ref()
            .ok_or_else(|| t(l, "app.launch.noEem").to_string())?;
        let roots = game::steam_roots_from_registry();
        let found = mods::discover_all(&mods::Sources {
            arma_dir: arma_dir.clone(),
            steam_roots: roots.clone(),
            launcher_dir: worker::launcher_dir(),
            extra: worker::addon_folders(&settings::read_prefs(&self.data).addon_dirs),
        });
        let launch::ModValue {
            arg: mod_arg,
            missing,
            session_missing,
            deps_missing,
            deps_added,
        } = launch::mod_value(Some(&eem.dir), &arma_dir, m, &found, required);
        // A mod on the line needs one this PC does not have: Arma would stop at start with "Addon X
        // requires addon Y". Refused here, with the names and their Workshop pages, unless the user
        // already saw that and said start anyway.
        if !deps_missing.is_empty() && !self.skip_deps {
            let names: Vec<&str> = deps_missing.iter().take(4).map(|n| n.name.as_str()).collect();
            self.out.send(Msg::LaunchBlocked(deps_missing.clone()));
            return Err(tf(l, "app.launch.depsMissing", &[&names.join(", ")]));
        }
        // Arma already runs: an order written now is picked up by the open Eden within 5 s
        // (fn_intentPoll), so a join needs no restart, if that Arma has the mods this one needs.
        // Only the last Arma this app started is known; one started by hand is not guessed at.
        if running {
            return match launch::read_last_launch(&self.data) {
                Some((had, _)) if launch::same_mods(&had, &mod_arg) => {
                    if !intent::server_up(spec, net::local_health) {
                        return Err(tf(l, "app.launch.serverDown", &[&spec.server_url]));
                    }
                    intent::write(&paths::intents_dir(), "", spec, &self.data).map_err(|e| tf(l, "app.err.failed", &[&e]))?;
                    crate::core::applog::line(&format!("order sent to the running Arma: {} {}", spec.role.as_str(), spec.server_url));
                    self.out.send(Msg::OrderSent(progress_of(spec, true)));
                    self.out.toast(t(l, "app.launch.sentToRunning").into(), false);
                    Ok(())
                }
                Some(_) => Err(t(l, "app.launch.runningOtherMods").into()),
                None => Err(t(l, "app.launch.alreadyRunning").into()),
            };
        }
        let plan = launch::build_argv(
            &m.extra_args,
            s.windowed,
            spec.auto_eden,
            world,
            &mod_arg,
            None,
        );
        // The order file goes first, since the game reads it as it starts. A failed launch
        // removes it again, or an Arma started by hand in the next 15 minutes (intent::TTL_MS)
        // would act on an order nobody meant to send.
        // A host order names the server this PC really runs now. In the two-PC session of 14 December
        // the game got ws://127.0.0.1:8091 from an old setting while nothing listened there, and kept
        // dialling it.
        let steam = game::steam_exe(&roots);
        let foreign = game::steam_arma(&roots)
            .map(|a| paths::lower(&a) != paths::lower(&arma_dir))
            .unwrap_or(true);
        let (how, why) = game::launch_plan(
            &s.launch_via,
            steam.is_some(),
            false,
            game::rpt_block_hint(&paths::rpt_dir()),
            foreign,
        );
        let exe = arma_dir.join("arma3_x64.exe");
        let via = match (how, steam) {
            ("steam", Some(st)) => launch::Via::Steam(st),
            _ => launch::Via::Direct(exe),
        };
        // Past 32,767 characters Windows refuses the start outright (about 437 Workshop mods):
        // said here with the count, before any order is written.
        if let Err(n) = launch::check_command_line(&via, &plan.argv) {
            let mods = mod_arg.split(';').filter(|x| !x.is_empty()).count();
            return Err(tf(l, "app.launch.tooLong", &[&mods.to_string(), &n.to_string(), &launch::CMDLINE_MAX.to_string()]));
        }
        if !intent::server_up(spec, net::local_health) {
            return Err(tf(l, "app.launch.serverDown", &[&spec.server_url]));
        }
        intent::write(&paths::intents_dir(), "", spec, &self.data)
            .map_err(|e| tf(l, "app.err.failed", &[&e]))?;
        if let Err(e) = launch::start(&via, &arma_dir, &plan.argv) {
            intent::remove(&paths::intents_dir(), "");
            return Err(tf(l, "app.err.failed", &[&e.to_string()]));
        }
        log_launch(&self.data, &plan.argv);
        launch::write_last_launch(&self.data, &mod_arg, paths::now_ms());
        // Which EEM starts, from this scan (not the view's older one): in the log and in the toast,
        // with the warning when another copy found is newer. Never an older copy without a word.
        let copy_line = super::pages::launch_copy_words(l, eem, &info.eem_note);
        crate::core::applog::line(&format!("EEM copy: {} {} {}{}", eem.kind, if eem.version.is_empty() { "?" } else { &eem.version }, game::short_dir(&eem.dir), info.eem_note.newer.as_ref().map(|n| format!(" (newer found: {} {})", n.version, game::short_dir(&n.dir))).unwrap_or_default()));
        self.out.send(Msg::Launched(progress_of(spec, false)));
        let mut msg = format!("{} {} {}", t(l, "app.launch.started"), t(l, why), copy_line);
        if !missing.is_empty() {
            let names: Vec<&str> = missing.iter().take(4).map(|e| e.name.as_str()).collect();
            msg = format!(
                "{} {}",
                msg,
                tf(l, "app.launch.missing", &[&names.join(", ")])
            );
        }
        if !deps_added.is_empty() {
            let names: Vec<&str> = deps_added.iter().take(4).map(|s| s.as_str()).collect();
            msg = format!("{} {}", msg, tf(l, "app.launch.depsAdded", &[&names.join(", ")]));
        }
        if !session_missing.is_empty() {
            let names: Vec<&str> = session_missing.iter().take(4).map(|s| s.as_str()).collect();
            msg = format!(
                "{} {}",
                msg,
                tf(l, "app.launch.sessionMissing", &[&names.join(", ")])
            );
        }
        self.out.toast(msg, false);
        Ok(())
    }

    fn refresh_sessions(&mut self) {
        let l = self.lang;
        let Some(port) = self.lan.port().or_else(|| self.live_port()) else {
            self.out.send(Msg::Sessions(Vec::new(), String::new()));
            self.out.send(Msg::ServerInfo(None, None));
            self.out.send(Msg::LocalConn(None));
            return;
        };
        let tok = self.lan.admin_token();
        let Some(tok) = tok else {
            self.out
                .send(Msg::Sessions(Vec::new(), t(l, "app.server.noToken").into()));
            return;
        };
        let base = format!("http://127.0.0.1:{}", port);
        // Through admin::Conn: a refused key re-reads the key files once (a new admin key made in
        // the console or by the game), and a key still refused is not sent again.
        let conn = crate::core::admin::Conn { base: base.clone(), auth: crate::core::admin::Auth::Token(tok) };
        self.out.send(Msg::LocalConn(Some(conn.clone())));
        let get = |path: &str| conn.call_for("GET", path, None, SHORT);
        let over = match get("/admin/api/overview") {
            Ok((200, j)) => j,
            Ok((st, j)) => {
                let e = j.str_of("error").map(|e| format!("{} (HTTP {})", e, st)).unwrap_or_else(|| format!("HTTP {}", st));
                self.out.send(Msg::Sessions(Vec::new(), e));
                return;
            }
            Err(e) if e.message == crate::core::admin::KEY_STALE => {
                self.out.send(Msg::Sessions(Vec::new(), t(l, "app.server.keyStale").into()));
                return;
            }
            Err(e) => {
                self.out.send(Msg::Sessions(Vec::new(), e.message));
                return;
            }
        };
        let lobbies = get("/v1/sessions?all=1")
            .ok()
            .filter(|r| r.0 == 200)
            .map(|r| r.1)
            .unwrap_or(Value::Null);
        let info = get("/admin/api/server").ok().filter(|r| r.0 == 200).and_then(|r| crate::core::admin::server_info(&r.1));
        let data_dir = self.lan.ours().then(|| self.data.join("lan-server"));
        self.out.send(Msg::ServerInfo(info, data_dir));
        let key = conn.key().unwrap_or_default();
        self.apply_host_extras(&base, &key, &over);
        self.out
            .send(Msg::Sessions(session_rows(&over, &lobbies), String::new()));
    }

    /// Once the game has made the session asked from the Play page, set what it does not send itself.
    /// Ten minutes at most: a host that never reached Eden leaves nothing behind.
    fn apply_host_extras(&mut self, base: &str, tok: &str, over: &Value) {
        let Some((x, at, before)) = self.host_extras.clone() else { return };
        if crate::core::paths::now_ms() - at > 10 * 60_000 {
            self.host_extras = None;
            return;
        }
        let sid = self.lan.store.read().session.id;
        if !extras_target(&sid, &before, over) {
            return;
        }
        self.host_extras = None;
        let l = self.lang;
        let body = eem_common::json::stringify(&x.body(&sid));
        let r = net::request("POST", &format!("{}/admin/api/session/settings", base), &[("x-eem-admin", tok)], Some(&body), SHORT);
        match r.map(|r| (r.status, r.json())) {
            Ok((st, j)) if crate::core::admin::outcome(st, &j).is_ok() => {
                crate::core::applog::line(&format!("session {} settings set: scripts={} mods={} enforce={}", sid, x.allow_init, x.required.len(), x.enforce));
            }
            Ok((st, j)) => {
                let e = crate::core::admin::outcome(st, &j).err().map(|e| e.code).unwrap_or_default();
                self.out.toast(tf(l, "app.host.extrasFailed", &[&e]), true);
            }
            Err(e) => self.out.toast(tf(l, "app.host.extrasFailed", &[&e]), true),
        }
    }

    fn diagnose(&mut self, s: &settings::Settings) {
        let mut d = Diag {
            port_local: Probe::Pending,
            firewall: Probe::Pending,
            health: Probe::Pending,
            ..Diag::default()
        };
        self.out.send(Msg::Diag(d.clone()));
        let (h, _) = self.lan.store.live(sys::pid_alive, net::local_health);
        let port = self
            .lan
            .port()
            .or((h.server.port > 0).then_some(h.server.port))
            .unwrap_or(if s.lan_port >= 1024 { s.lan_port } else { 8090 });
        d.port_local = if net::port_open(port) {
            Probe::Yes
        } else {
            Probe::No
        };
        let (fw, detail) = firewall_rule();
        d.firewall = fw;
        d.firewall_detail = detail;
        let ip = h
            .server
            .lan_addrs
            .first()
            .cloned()
            .or_else(|| net::lan_ips().first().cloned());
        match ip {
            Some(ip) => {
                d.health_url = format!("http://{}:{}/v1/health", ip, port);
                d.health = if net::health(&format!("http://{}:{}", ip, port), SHORT).is_ok() {
                    Probe::Yes
                } else {
                    Probe::No
                };
            }
            None => d.health = Probe::No,
        }
        d.vpn_hint = h.mode != "tunnel" && h.mode != "shared";
        self.out.send(Msg::Diag(d));
    }
}

/// One request to GitHub for the latest release, then what this PC can do about it.
fn check_update(l: usize, facts: &update::Facts) -> Result<(String, update::Plan), String> {
    let r = net::request(
        "GET",
        update::LATEST_API,
        &[("Accept", "application/vnd.github+json")],
        None,
        Duration::from_secs(10),
    )
    .map_err(|e| tf(l, "app.update.unreachable", &[&e]))?;
    let rel = match r.status {
        200 => update::parse_release(&r.json()).ok_or_else(|| t(l, "app.update.badAnswer").to_string())?,
        404 => return Err(t(l, "app.update.noRelease").to_string()),
        s => return Err(tf(l, "app.update.unreachable", &[&format!("HTTP {}", s)])),
    };
    Ok((rel.version.clone(), update::plan(&rel, facts)))
}

fn fail_text(l: usize, f: &update::Fail, version: &str, zip: &str) -> String {
    use update::Fail;
    match f {
        Fail::Download(e) => tf(l, "app.update.fail.download", &[e]),
        Fail::HashMissing => tf(l, "app.update.fail.hashMissing", &[zip]),
        Fail::HashMismatch => t(l, "app.update.fail.hashMismatch").to_string(),
        Fail::BadZip(e) => tf(l, "app.update.fail.badZip", &[e]),
        Fail::WrongContent => tf(l, "app.update.fail.wrongContent", &[version]),
        Fail::ArmaRunning => t(l, "app.update.closeArma").to_string(),
        Fail::InUse(_) => t(l, "app.update.fail.inUse").to_string(),
        Fail::Io(e) => tf(l, "app.update.fail.io", &[e]),
    }
}

/// "ws://host:port CODE", "wss://x.trycloudflare.com/ABC123", or a bare code: (address, code).
pub fn parse_invite(input: &str) -> (Option<String>, Option<String>) {
    let mut url: Option<Url> = None;
    let mut code = None;
    for tok in input
        .split(|c: char| c.is_whitespace() || c == ',' || c == ';')
        .filter(|x| !x.is_empty())
    {
        let low = tok.to_lowercase();
        if ["ws://", "wss://", "http://", "https://"]
            .iter()
            .any(|p| low.starts_with(p))
        {
            if let Some(u) = Url::parse(tok) {
                // Without the endpoint a browser tab leaves on it: "/v1/health" once made HEALTH
                // the join code, and the real one beside it was never read.
                url = Url::parse(&u.to_ws().server_base());
            }
        } else if code.is_none() && code_ok(tok) {
            code = Some(tok.to_uppercase());
        }
    }
    // "wss://host/CODE": the last part of the path is the code when no code stands on its own.
    if let (Some(u), None) = (url.as_mut(), &code) {
        let path = u.path.trim_end_matches('/').to_string();
        let (rest, last) = path.rsplit_once('/').unwrap_or(("", ""));
        if code_ok(last) {
            code = Some(last.to_uppercase());
            u.path = format!("{}/", rest);
        }
    }
    (url.map(|u| u.base()), code)
}

fn code_ok(c: &str) -> bool {
    (4..=16).contains(&c.len()) && c.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

fn session_rows(over: &Value, lobbies: &Value) -> Vec<SessionRow> {
    let mut rows = Vec::new();
    for o in over
        .get("sessions")
        .as_arr()
        .map(|a| a.as_slice())
        .unwrap_or(&[])
    {
        let id = o.str_of("sessionId").unwrap_or("").to_string();
        let lob = lobbies
            .get("lobbies")
            .as_arr()
            .and_then(|a| {
                a.iter()
                    .find(|x| x.str_of("sessionId") == Some(id.as_str()))
                    .cloned()
            })
            .unwrap_or(Value::Null);
        let players = o
            .get("players")
            .as_arr()
            .map(|a| a.len() as u32)
            .or_else(|| o.get("players").as_f64().map(|n| n as u32))
            .unwrap_or(0);
        rows.push(SessionRow {
            id: id.clone(),
            title: lob
                .str_of("title")
                .or(o.str_of("title"))
                .unwrap_or("")
                .to_string(),
            code: o.str_of("code").unwrap_or("").to_string(),
            players,
            max_players: o
                .get("maxPlayers")
                .as_f64()
                .or(lob.get("maxPlayers").as_f64())
                .unwrap_or(0.0) as u32,
            visibility: lob.str_of("visibility").unwrap_or("").to_string(),
            locked: o
                .get("hasPassword")
                .as_bool()
                .or(lob.get("hasPassword").as_bool())
                .unwrap_or(false),
            rev: o.get("revision").as_f64().unwrap_or(0.0) as u64,
            members: o
                .get("players")
                .as_arr()
                .map(|a| {
                    a.iter()
                        .filter_map(|x| {
                            x.str_of("name").map(|n| super::model::Member {
                                name: n.chars().take(40).collect(),
                                role: x.str_of("role").unwrap_or("").to_string(),
                                connected: x.get("connected").as_bool() != Some(false),
                            })
                        })
                        .collect()
                })
                .unwrap_or_default(),
        });
    }
    rows
}

/// Inbound allow rule for eem-server.exe in the firewall policy (read only; the rules are not localized there).
fn firewall_rule() -> (Probe, String) {
    if !cfg!(windows) {
        return (Probe::Unknown, String::new());
    }
    let win = std::env::var_os("SystemRoot")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("C:\\Windows"));
    let mut c = std::process::Command::new(win.join("System32").join("reg.exe"));
    c.args(["query", "HKLM\\SYSTEM\\CurrentControlSet\\Services\\SharedAccess\\Parameters\\FirewallPolicy\\FirewallRules"]);
    sys::hide_window(&mut c);
    let Ok(out) = c.output() else {
        return (Probe::Unknown, String::new());
    };
    judge_firewall(&String::from_utf8_lossy(&out.stdout))
}

/// One active inbound block rule is enough for a No: in Windows Firewall a block beats any allow.
pub fn judge_firewall(text: &str) -> (Probe, String) {
    let mut allow = None;
    let mut block = false;
    for line in text.lines() {
        let low = line.to_lowercase();
        if !low.contains("eem-server") || !low.contains("dir=in") || !low.contains("active=true") {
            continue;
        }
        if low.contains("action=block") {
            block = true;
        } else if low.contains("action=allow") && allow.is_none() {
            allow = line
                .split('|')
                .find_map(|f| f.strip_prefix("Name="))
                .map(|n| n.chars().take(80).collect::<String>())
                .or(Some(String::new()));
        }
    }
    match (allow, block) {
        (_, true) => (Probe::No, "block".into()),
        (Some(n), false) => (Probe::Yes, n),
        (None, false) => (Probe::No, String::new()),
    }
}

fn log_launch(data: &Path, argv: &[String]) {
    crate::core::applog::line(&format!("start Arma: {}", argv.join(" ")));
    let line = format!("{} {}\n", intent::iso(paths::now_ms()), argv.join(" "));
    let _ = std::fs::create_dir_all(data);
    let _ = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(data.join("launches.log"))
        .and_then(|mut f| std::io::Write::write_all(&mut f, line.as_bytes()));
}

#[cfg(test)]
mod tests {
    use super::*;
    // The extras go to the session the game made after the host was asked, once the server lists it.
    #[test]
    fn host_extras_wait_for_the_new_session() {
        let over = eem_common::json::parse(r#"{"sessions":[{"sessionId":"old"},{"sessionId":"new"}]}"#).unwrap();
        assert!(extras_target("new", "old", &over));
        assert!(!extras_target("old", "old", &over), "the session there before is not the new one");
        assert!(!extras_target("", "old", &over), "the game has not made it yet");
        assert!(!extras_target("later", "old", &over), "named in hosting.json but not on the server yet");
    }

    #[test]
    fn invites() {
        assert_eq!(
            parse_invite("ws://192.168.1.24:8090 K7Q-42M"),
            (
                Some("ws://192.168.1.24:8090".into()),
                Some("K7Q-42M".into())
            )
        );
        assert_eq!(
            parse_invite("wss://abc-def.trycloudflare.com/k7q42m"),
            (
                Some("wss://abc-def.trycloudflare.com".into()),
                Some("K7Q42M".into())
            )
        );
        assert_eq!(parse_invite("  abc123 "), (None, Some("ABC123".into())));
        assert_eq!(parse_invite("http://10.0.0.2:8090").1, None);
        assert_eq!(parse_invite("<script>").1, None);
        // An endpoint left on the address is neither the code nor part of the server.
        let both = |a: &str, c: &str| (Some(a.to_string()), Some(c.to_string()));
        assert_eq!(parse_invite("wss://abc-def.trycloudflare.com/v1/health K7Q42M"), both("wss://abc-def.trycloudflare.com", "K7Q42M"));
        assert_eq!(parse_invite("https://abc-def.trycloudflare.com/v1/health").1, None);
        assert_eq!(parse_invite("https://x.org/proxy/v1/health K7Q42M"), both("wss://x.org/proxy", "K7Q42M"));
        assert_eq!(parse_invite("wss://x.org/proxy/K7Q42M"), both("wss://x.org/proxy", "K7Q42M"));
    }
    #[test]
    fn firewall_rules() {
        let allow = "    {A1}    REG_SZ    v2.31|Action=Allow|Active=TRUE|Dir=In|Protocol=6|Profile=Private|App=C:\\EEM\\bin\\eem-server.exe|Name=EEM server|\n";
        assert_eq!(judge_firewall(allow), (Probe::Yes, "EEM server".into()));
        let block = format!("{}    {{B}}    REG_SZ    v2.31|Action=Block|Active=TRUE|Dir=In|App=C:\\EEM\\bin\\eem-server.exe|Name=eem-server.exe|\n", allow);
        assert_eq!(judge_firewall(&block).0, Probe::No);
        assert_eq!(
            judge_firewall("v2.31|Action=Allow|Active=FALSE|Dir=In|App=eem-server.exe|").0,
            Probe::No
        );
    }
    #[test]
    fn sessions_merge() {
        let over = eem_common::json::parse(r#"{"sessions":[{"sessionId":"s1","code":"ABC123","players":[{"name":"Ana","role":"host"},{"name":"Bo","connected":false},{}],"maxPlayers":8,"revision":4,"hasPassword":true}]}"#).unwrap();
        let lob = eem_common::json::parse(
            r#"{"lobbies":[{"sessionId":"s1","title":"Op","visibility":"public"}]}"#,
        )
        .unwrap();
        let r = session_rows(&over, &lob);
        let members = vec![
            super::super::model::Member {
                name: "Ana".into(),
                role: "host".into(),
                connected: true,
            },
            super::super::model::Member {
                name: "Bo".into(),
                role: String::new(),
                connected: false,
            },
        ];
        assert_eq!(
            r[0],
            SessionRow {
                id: "s1".into(),
                title: "Op".into(),
                code: "ABC123".into(),
                players: 3,
                max_players: 8,
                visibility: "public".into(),
                locked: true,
                rev: 4,
                members
            }
        );
    }
}

/// The session to give the Play page's extras to: the one hosting.json names now, if it is new since
/// the host was asked and the server lists it.
fn extras_target(sid: &str, before: &str, over: &Value) -> bool {
    !sid.is_empty()
        && sid != before
        && over.get("sessions").as_arr().map(|a| a.iter().any(|s| s.str_of("sessionId") == Some(sid) || s.str_of("id") == Some(sid))).unwrap_or(false)
}

/// What the Play page follows after a launch (core::progress). The session can only be watched on
/// this PC's own server: an order naming 127.0.0.1 or one of this PC's LAN addresses.
fn progress_of(spec: &intent::Spec, to_running: bool) -> crate::core::progress::Launch {
    let local = crate::core::url::Url::parse(&spec.server_url)
        .map(|u| u.is_loopback() || net::lan_ips().iter().any(|ip| *ip == u.host))
        .unwrap_or(false);
    crate::core::progress::Launch {
        role: spec.role.as_str().to_string(),
        session_id: spec.session_id.clone(),
        code: spec.code.clone(),
        name: spec.name.clone(),
        local,
        to_running,
        at_ms: paths::now_ms(),
    }
}

/// The (url, token) the Sessions tab was asked to remember.
fn read_remembered(data: &Path) -> Option<(String, String)> {
    let j = eem_common::json::parse(&paths::read_text(&data.join("admin-remote.json"))?).ok()?;
    let u = j
        .str_of("url")
        .filter(|u| !u.is_empty() && u.len() <= 200)?;
    let tk = j
        .str_of("token")
        .filter(|t| !t.is_empty() && t.len() <= 200 && !t.contains(['\r', '\n']))?;
    let u = crate::core::url::clean_server_url(u).unwrap_or_else(|| u.to_string());
    Some((u, tk.to_string()))
}

/// Why the server gave no ticket, in words: its limits (core::admin::limit_key: `503 tickets-full`,
/// `408`), its brake on guesses (`429`), an empty or too long password, else the code it answered.
fn ticket_refusal(l: usize, st: u16, j: &Value) -> String {
    match crate::core::admin::outcome(st, j) {
        Err(e) => match (crate::core::admin::limit_key(&e), e.code.as_str()) {
            (Some(k), _) => t(l, k).into(),
            (None, "rate-limited" | "http-429") => t(l, "app.adm.err.rate").into(),
            (None, "bad-password") => t(l, "app.limit.password").into(),
            (None, c) => tf(l, "app.err.failed", &[c]),
        },
        Ok(_) => tf(l, "app.err.failed", &["ticket"]),
    }
}

#[cfg(test)]
mod ticket_tests {
    use eem_common::json;

    /// The server's answers to POST /v1/ticket, each in its own words, in both languages.
    #[test]
    fn a_refused_ticket_says_why() {
        for lang in 0..crate::gen::i18n::LANGS.len() {
            let full = super::ticket_refusal(lang, 503, &json::parse(r#"{"error":"tickets-full"}"#).unwrap());
            assert_eq!(full, crate::ui::t(lang, "app.limit.tickets"));
            let rate = super::ticket_refusal(lang, 429, &json::parse(r#"{"error":"rate-limited"}"#).unwrap());
            assert_eq!(rate, crate::ui::t(lang, "app.adm.err.rate"));
            let other = super::ticket_refusal(lang, 400, &json::parse(r#"{"error":"bad-json"}"#).unwrap());
            assert!(other.contains("bad-json"), "{other}");
            let pw = super::ticket_refusal(lang, 400, &json::parse(r#"{"error":"bad-password"}"#).unwrap());
            assert_eq!(pw, crate::ui::t(lang, "app.limit.password"));
        }
    }
}
