//! What the views show. Filled by the worker thread (ui/worker.rs) or by a fixture; the views never touch the disk.
use crate::core::{compat, game, hosting::Hosting, missions, mods, preset, settings};
use std::path::PathBuf;

#[derive(Clone, Debug, PartialEq)]
pub struct ArmaInfo {
    pub dir: Option<PathBuf>,
    pub all: Vec<PathBuf>,
    pub steam_exe: bool,
    pub eem: Option<game::EemCopy>,
    /// Every EEM copy found (game::find_copies), the chosen one among them.
    pub eem_copies: Vec<game::EemCopy>,
    /// What to say about the chosen copy: a newer one found, a picked one gone.
    pub eem_note: game::EemNote,
    pub running: bool,
}

#[derive(Clone, Debug, PartialEq, Default)]
pub struct SessionRow {
    pub id: String,
    pub title: String,
    pub code: String,
    pub players: u32,
    pub max_players: u32,
    pub visibility: String,
    pub locked: bool,
    pub rev: u64,
    pub members: Vec<Member>,
}

#[derive(Clone, Debug, PartialEq, Default)]
pub struct Member {
    pub name: String,
    pub role: String,
    pub connected: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Probe {
    Unknown,
    Pending,
    Yes,
    No,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Diag {
    pub port_local: Probe,
    pub firewall: Probe,
    pub firewall_detail: String,
    pub health_url: String,
    pub health: Probe,
    pub vpn_hint: bool,
}

impl Default for Diag {
    fn default() -> Self {
        Diag {
            port_local: Probe::Unknown,
            firewall: Probe::Unknown,
            firewall_detail: String::new(),
            health_url: String::new(),
            health: Probe::Unknown,
            vpn_hint: false,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct ServerView {
    /// This app owns the running server (it started it).
    pub ours: bool,
    pub binary: Option<PathBuf>,
    pub version: String,
    pub sessions: Vec<SessionRow>,
    pub sessions_error: String,
    pub log: Vec<String>,
    /// What the server says about itself (data folder, cap, uptime, damaged files), when it answered.
    pub info: Option<crate::core::admin::ServerInfo>,
    /// The data folder of the server this app started (the game's own is not known here).
    pub data_dir: Option<PathBuf>,
    /// The admin key, shown on request only and forgotten when hidden.
    pub token_shown: Option<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Toast {
    pub text: String,
    pub bad: bool,
    pub at: f64,
    /// The mod selection before a reversible change: the toast offers Undo.
    pub undo: Option<mods::State>,
}

impl Toast {
    pub fn new(text: impl Into<String>, bad: bool) -> Toast {
        Toast {
            text: text.into(),
            bad,
            at: -1.0,
            undo: None,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct PreviewRow {
    pub item: preset::Item,
    pub on: bool,
    /// Found on this PC (Workshop, !Workshop, a local mod folder, or an existing local: path).
    pub installed: bool,
}

/// A preset opened for review before it becomes the mod selection.
#[derive(Clone, Debug, PartialEq)]
pub struct PresetView {
    pub name: String,
    pub file: String,
    pub rows: Vec<PreviewRow>,
    pub dlcs: Vec<preset::Dlc>,
}

impl PresetView {
    pub fn build(
        p: preset::Preset,
        file: &std::path::Path,
        found: &[mods::Discovered],
    ) -> PresetView {
        let rows = p
            .mods
            .into_iter()
            .map(|mut it| {
                let hit = preset::resolve(&it, found);
                if it.name.is_empty() {
                    it.name = hit
                        .flatten()
                        .map(|d| d.name.clone())
                        .unwrap_or_else(|| it.workshop_id.clone());
                }
                PreviewRow {
                    installed: hit.is_some(),
                    on: true,
                    item: it,
                }
            })
            .collect();
        PresetView {
            name: p.name,
            file: file
                .file_name()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_default(),
            rows,
            dlcs: p.dlcs,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct LauncherPreset {
    pub name: String,
    pub file: PathBuf,
    pub mods: usize,
}

/// An address as a player's invite carries it: ws:// or wss://.
pub fn ws_form(u: &str) -> String {
    if let Some(r) = u.strip_prefix("https://") {
        format!("wss://{}", r.trim_end_matches('/'))
    } else if let Some(r) = u.strip_prefix("http://") {
        format!("ws://{}", r.trim_end_matches('/'))
    } else {
        u.trim_end_matches('/').to_string()
    }
}

pub struct Model {
    pub loaded: bool,
    pub version: String,
    pub data_dir: PathBuf,
    pub rpt_dir: PathBuf,
    pub settings: settings::Settings,
    pub identity: settings::Identity,
    pub hosting: Hosting,
    pub hosting_stale: bool,
    pub lan_ips: Vec<String>,
    pub arma: ArmaInfo,
    pub mods: mods::State,
    pub found: Vec<mods::Discovered>,
    pub mods_scanning: bool,
    pub terrains: Vec<mods::Terrain>,
    pub missions: Vec<missions::Mission>,
    pub missions_profile: String,
    pub compat: Result<compat::Index, compat::LoadError>,
    /// Unofficial addons found in the mod folders on this PC and in the folders added in Settings.
    pub unofficial: Vec<compat::Addon>,
    pub addon_dirs: Vec<String>,
    /// Where imported addons are copied (core::addon_import::addons_dir), read once at load.
    pub addons_root: PathBuf,
    /// What became of the last addons given (picked or dropped), newest first.
    pub addon_results: Vec<AddonResult>,
    /// The one-time licence notice is due (set at load only: fixtures and tests never show it unless asked).
    pub licence_pending: bool,
    /// Ids of the official addon PBOs next to the EEM copy (eem_addon_<id>.pbo).
    pub addon_pbos: Vec<String>,
    pub server: ServerView,
    pub diag: Diag,
    pub busy: Option<String>,
    pub toast: Option<Toast>,
    pub report_path: Option<PathBuf>,
    /// The options the plan was made for, and the plan.
    pub report_plan: Option<(
        crate::core::report::Options,
        Vec<crate::core::report::PlanRow>,
    )>,
    pub report_perf: Option<PathBuf>,
    pub report_building: bool,
    pub platform_arma: bool,
    pub log_handle: Option<crate::core::server::Log>,
    pub clipboard: Option<String>,
    /// Arma was started from here: when it exits the window comes back (Settings, restore_on_arma_exit).
    pub launched_arma: bool,
    /// The last launch from here and its steps (core::progress), until dismissed or Arma exits.
    pub progress: Option<crate::core::progress::Launch>,
    /// The launch order file is still waiting for the game.
    pub order_pending: bool,
    pub preview: Option<PresetView>,
    pub launcher_presets: Vec<LauncherPreset>,
    /// Results shown where the action was asked (area -> text, bad).
    pub inline: std::collections::BTreeMap<&'static str, (String, bool)>,
    /// A mod folder changed on disk: the shell asks for a rescan.
    pub mods_changed: bool,
    /// Mod details by mod key; None while the worker reads the folder.
    pub mod_details:
        std::collections::BTreeMap<String, Option<std::sync::Arc<crate::core::moddetail::Detail>>>,
    pub mod_pictures: std::collections::HashMap<String, eframe::egui::TextureHandle>,
    pub admin: super::admin_view::State,
    /// The Server page's console blocks: limits, a new admin key, the reset, accounts.
    pub srv: super::srv_admin::State,
    pub mission_picked: Option<Result<String, String>>,
    /// The last answer to "Check for updates": (latest version, what to do), or why it failed. None until asked.
    pub update: Option<Result<(String, crate::core::update::Plan), String>>,
    /// The last launch was refused: these mods are needed and not installed (core::deps).
    pub launch_blocked: Vec<crate::core::deps::Need>,
    /// A join held before Arma starts, with why (core::access::join_warning): "Join anyway" or not.
    pub join_gate: Option<String>,
    /// Actions an answer from the worker asks the UI to run next frame.
    pub queued: Vec<super::Action>,
}

impl Default for Model {
    fn default() -> Self {
        Model {
            loaded: false,
            version: env!("EEM_VERSION").to_string(),
            data_dir: PathBuf::new(),
            rpt_dir: PathBuf::new(),
            settings: settings::Settings::default(),
            identity: settings::Identity {
                name: String::new(),
                color: String::new(),
            },
            hosting: Hosting::default(),
            hosting_stale: false,
            lan_ips: Vec::new(),
            arma: ArmaInfo {
                dir: None,
                all: Vec::new(),
                steam_exe: false,
                eem: None,
                eem_copies: Vec::new(),
                eem_note: game::EemNote::default(),
                running: false,
            },
            mods: mods::State::default(),
            found: Vec::new(),
            mods_scanning: false,
            terrains: game::OFFICIAL_TERRAINS
                .iter()
                .map(|(w, l)| mods::Terrain::official(w, l))
                .collect(),
            missions: Vec::new(),
            missions_profile: String::new(),
            compat: Err(compat::LoadError::Missing),
            unofficial: Vec::new(),
            addon_dirs: Vec::new(),
            addons_root: PathBuf::new(),
            addon_results: Vec::new(),
            licence_pending: false,
            addon_pbos: Vec::new(),
            server: ServerView {
                ours: false,
                binary: None,
                version: String::new(),
                sessions: Vec::new(),
                sessions_error: String::new(),
                log: Vec::new(),
                info: None,
                data_dir: None,
                token_shown: None,
            },
            diag: Diag::default(),
            busy: None,
            toast: None,
            report_path: None,
            report_plan: None,
            report_perf: None,
            report_building: false,
            platform_arma: cfg!(windows),
            log_handle: None,
            clipboard: None,
            launched_arma: false,
            progress: None,
            order_pending: false,
            preview: None,
            launcher_presets: Vec::new(),
            inline: Default::default(),
            mods_changed: false,
            mod_details: Default::default(),
            mod_pictures: Default::default(),
            admin: Default::default(),
            srv: Default::default(),
            mission_picked: None,
            update: None,
            launch_blocked: Vec::new(),
            join_gate: None,
            queued: Vec::new(),
        }
    }
}

/// One addon given to the app: the file or folder's name, whether it was added, and the sentence that says so.
#[derive(Clone, Debug, PartialEq)]
pub struct AddonResult {
    pub source: String,
    pub ok: bool,
    pub text: String,
}

impl Model {
    /// Note what became of one addon given to the app (newest first, the last 8 kept).
    pub fn addon_result(&mut self, source: &str, ok: bool, text: String) {
        let name = std::path::Path::new(source)
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| source.to_string());
        self.addon_results.insert(0, AddonResult { source: name, ok, text });
        self.addon_results.truncate(8);
    }

    /// What the update check needs to know about this PC, from what the worker already read.
    pub fn update_facts(&self) -> crate::core::update::Facts {
        crate::core::update::Facts {
            app_version: self.version.clone(),
            copy: self.arma.eem.as_ref().map(|e| (e.kind.to_string(), e.dir.clone(), e.version.clone())),
            app_dir: crate::core::paths::exe_dir(),
            windows: cfg!(windows),
        }
    }
    pub fn server_running(&self) -> bool {
        self.hosting.server.state == "running" && !self.hosting_stale
    }
    /// The sidebar's session line (session_line).
    pub fn session_line(&self) -> Option<String> {
        session_line(self.server_running(), &self.hosting.session, &self.server.sessions)
    }
    /// What the app sees of a launch now (core::progress). The session is looked up on this PC's
    /// server only: by id, else by code; the player is in when a member with their name (the host,
    /// for a host order) is connected.
    pub fn progress_seen(&self, l: &crate::core::progress::Launch) -> crate::core::progress::Seen {
        let in_session = l.local.then(|| {
            self.server
                .sessions
                .iter()
                .find(|s| (!l.session_id.is_empty() && s.id == l.session_id) || (!l.code.is_empty() && s.code == l.code))
                .map(|s| {
                    s.members.iter().any(|m| m.connected && ((!l.name.is_empty() && m.name == l.name) || (l.role == "host" && m.role == "host")))
                })
                .unwrap_or(false)
        });
        crate::core::progress::Seen { arma_running: self.arma.running, order_pending: self.order_pending, in_session }
    }
    /// The live session's visibility, as the server lists it: Some(true) when public.
    pub fn session_public(&self) -> Option<bool> {
        let id = &self.hosting.session.id;
        self.server.sessions.iter().find(|s| !id.is_empty() && &s.id == id).map(|s| s.visibility == "public")
    }
    pub fn enabled_mods(&self) -> usize {
        self.mods.mods.iter().filter(|m| m.enabled).count()
    }
    pub fn missing_mods(&self) -> Vec<&mods::Entry> {
        self.mods
            .mods
            .iter()
            .filter(|m| m.enabled && mods::find_disk(&self.found, m).is_none())
            .collect()
    }
    /// Every address a player can join on, best first: the shared server (shared mode only), the
    /// tunnel, the forwarded public address, then ws://<lan ip>:<port> for each LAN address.
    pub fn addresses(&self) -> Vec<String> {
        let h = &self.hosting;
        let mut v = Vec::new();
        if h.tunnel.state == "up" && !h.tunnel.url.is_empty() {
            v.push(ws_form(&h.tunnel.url));
        }
        let public = crate::core::settings::clean_public_url(&self.settings.public_server_url);
        if !public.is_empty() && h.mode != "shared" && h.server.port > 0 {
            v.push(ws_form(&public));
        }
        if h.server.port > 0 {
            let ips = if h.server.lan_addrs.is_empty() {
                &self.lan_ips
            } else {
                &h.server.lan_addrs
            };
            for ip in ips {
                v.push(format!("ws://{}:{}", ip, h.server.port));
            }
        }
        if !h.shared_url.is_empty() && h.mode == "shared" {
            v.insert(0, h.shared_url.clone());
        }
        v
    }

    /// What another player pastes to join: the first address and the session code.
    pub fn invite(&self) -> Option<String> {
        let code = &self.hosting.session.code;
        if code.is_empty() || !self.server_running() {
            return None;
        }
        self.addresses()
            .into_iter()
            .next()
            .map(|a| format!("{} {}", a, code))
    }

    /// The rail states the layout check and the captures go through, set on the fixture's real
    /// signals (what session_line, the Arma watch and hosting.json give the rail): "nosession",
    /// "public", "private", "long" (a long title), "game-on", "game-off", "server-off", "server-game".
    pub const RAIL_STATES: [&'static str; 9] = ["nosession", "public", "private", "long", "longword", "game-on", "game-off", "server-off", "server-game"];
    /// Play with "Local copy" set and two local copies beside the Workshop one: the older local
    /// copy picked, so Play names it, offers the other, and says the Workshop copy is newer (layout
    /// test and shots; the paths are made up).
    pub fn stage_eem_local(&mut self) {
        let ws = self.arma.eem.clone().unwrap_or(game::EemCopy { kind: "workshop", dir: PathBuf::from("D:\\SteamLibrary\\steamapps\\workshop\\content\\107410\\3848662766"), has_dll: true, version: "0.7.0".into(), signed: true });
        let mut ws = ws;
        ws.version = "0.7.1".into();
        let game_copy = game::EemCopy { kind: "local", dir: PathBuf::from("D:\\SteamLibrary\\steamapps\\common\\Arma 3\\@EEM"), has_dll: true, version: "0.6.2".into(), signed: false };
        let dev = game::EemCopy { kind: "local", dir: PathBuf::from("E:\\Projects\\EEM\\build\\@EEM"), has_dll: true, version: "0.7.0".into(), signed: false };
        self.settings.eem_copy = "local".into();
        self.settings.eem_local = game_copy.dir.to_string_lossy().to_string();
        self.arma.eem_copies = vec![ws.clone(), game_copy.clone(), dev];
        let (i, note) = game::pick_copy(&self.arma.eem_copies, true, &self.settings.eem_local);
        self.arma.eem = i.map(|i| self.arma.eem_copies[i].clone());
        self.arma.eem_note = note;
    }

    pub fn stage_rail(&mut self, state: &str) {
        let id = self.hosting.session.id.clone();
        let set_vis = |m: &mut Model, v: &str| {
            if let Some(s) = m.server.sessions.iter_mut().find(|s| s.id == id) {
                s.visibility = v.into();
            }
        };
        match state {
            "nosession" => self.hosting.session = Default::default(),
            "public" => set_vis(self, "public"),
            "private" => set_vis(self, "private"),
            "long" => {
                set_vis(self, "private");
                if let Some(s) = self.server.sessions.iter_mut().find(|s| s.id == id) {
                    s.title = "Operation Harbor – Night convoy through Georgetown, full-scale field exercise".into();
                }
            }
            // One word longer than two lines: no space to break at, so the middle gives way.
            "longword" => {
                if let Some(s) = self.server.sessions.iter_mut().find(|s| s.id == id) {
                    s.title = "Operation_Harbor_Night_Convoy_Through_Georgetown_Full_Scale_Field_Exercise".into();
                }
            }
            "game-on" => self.arma.running = true,
            "game-off" => self.arma.running = false,
            "server-off" => {
                self.hosting.server.state = "stopped".into();
                self.hosting.owner.clear();
            }
            "server-game" => self.hosting.owner = "game".into(),
            _ => {}
        }
    }

    /// A first start: nothing running, nothing installed, no compatibility list.
    pub fn fixture_empty() -> Model {
        let mut m = Model::default();
        m.loaded = true;
        m.platform_arma = true;
        m.data_dir = PathBuf::from("C:\\Users\\%USER%\\EEM\\data");
        m.rpt_dir = PathBuf::from("C:\\Users\\%USER%\\AppData\\Local\\Arma 3");
        m
    }

    /// The fixture while an action runs, after a reversible change and after a failed one.
    pub fn fixture_feedback() -> Model {
        let mut m = Model::fixture();
        m.busy = Some(crate::ui::tr::t(0, "app.busy.join").to_string());
        m.toast = Some(Toast {
            undo: Some(m.mods.clone()),
            ..Toast::new("Selection replaced by the preset: 4 mods.", false)
        });
        m.inline.insert(
            "join",
            ("No session with this code on that server.".into(), true),
        );
        m
    }

    /// The Sessions tab with a merge that met conflicts.
    pub fn fixture_merge() -> Model {
        let mut m = Model::fixture();
        let f = eem_common::json::parse(include_str!("../../../tests/fixtures/console_api.json"))
            .unwrap_or(eem_common::json::Value::Null);
        let e = crate::core::admin::outcome(200, f.get("merge")).err();
        let conflicts = e
            .as_ref()
            .and_then(crate::core::admin::conflicts)
            .unwrap_or_default();
        m.admin.modal = Some(super::admin_view::Modal::Merge {
            from: "night".into(),
            into: "main".into(),
            conflicts,
            by_id: Vec::new(),
            by_kind: vec![("Object".into(), crate::core::admin::Side::Theirs)],
        });
        m
    }

    /// The fixture with a launcher preset opened for review.
    pub fn fixture_preview() -> Model {
        let mut m = Model::fixture();
        let item = |name: &str, id: &str| preset::Item {
            name: name.into(),
            source: preset::Source::Steam,
            workshop_id: id.into(),
            path: String::new(),
        };
        let p = preset::Preset {
            name: "Coop & night ops".into(),
            mods: vec![
                item("CBA_A3", "450814997"),
                item("ace", "463939057"),
                item("Task Force Arrowhead Radio", "894678801"),
                item("CUP Terrains - Core", "583496184"),
                item("Zeus Enhanced", "1779063631"),
            ],
            dlcs: vec![preset::Dlc {
                name: "Contact".into(),
                app_id: "1021790".into(),
            }],
        };
        let mut v = PresetView::build(p, std::path::Path::new("Coop night ops.html"), &m.found);
        v.rows[3].on = false;
        m.preview = Some(v);
        m.launcher_presets = vec![
            LauncherPreset {
                name: "FPV12".into(),
                file: PathBuf::from("FPV12.preset2"),
                mods: 52,
            },
            LauncherPreset {
                name: "Vanilla+".into(),
                file: PathBuf::from("Vanilla+.preset2"),
                mods: 4,
            },
        ];
        m
    }

    /// A believable state for the screenshots and the view tests: nothing read from this PC.
    pub fn fixture() -> Model {
        let mut m = Model::default();
        m.loaded = true;
        m.data_dir = PathBuf::from("C:\\Users\\%USER%\\EEM\\data");
        m.rpt_dir = PathBuf::from("C:\\Users\\%USER%\\AppData\\Local\\Arma 3");
        m.identity = settings::Identity {
            name: "Kestrel".into(),
            color: "#C8A040".into(),
        };
        m.settings.eden_world = "Altis".into();
        m.lan_ips = vec!["192.168.1.24".into()];
        m.addons_root = PathBuf::from("C:\\Users\\%USER%\\AppData\\Local\\EEM\\addons");
        m.hosting.owner = "app".into();
        m.hosting.pid = 4242;
        m.hosting.server.state = "running".into();
        m.hosting.server.port = 8090;
        m.hosting.server.lan_addrs = vec!["192.168.1.24".into()];
        m.hosting.mode = "lan".into();
        m.hosting.session = crate::core::hosting::Session {
            id: "s_7f3a".into(),
            code: "K7Q-42M".into(),
            title: "Operation Harbor".into(),
        };
        let arma = PathBuf::from("D:\\SteamLibrary\\steamapps\\common\\Arma 3");
        m.arma = ArmaInfo {
            dir: Some(arma.clone()),
            all: vec![arma.clone()],
            steam_exe: true,
            eem: Some(game::EemCopy {
                kind: "workshop",
                dir: PathBuf::from(
                    "D:\\SteamLibrary\\steamapps\\workshop\\content\\107410\\3848662766",
                ),
                has_dll: true,
                version: m.version.clone(),
                signed: true,
            }),
            eem_copies: Vec::new(),
            eem_note: game::EemNote::default(),
            running: false,
        };
        m.arma.eem_copies = m.arma.eem.iter().cloned().collect();
        let rows: &[(&str, &str, &str, bool, u64)] = &[
            ("CBA_A3", "450814997", "", true, 21_000_000),
            ("ace", "463939057", "", true, 410_000_000),
            ("3den Enhanced", "623475643", "", true, 9_400_000),
            ("RHSUSAF", "843577117", "", false, 3_900_000_000),
            ("RHSAFRF", "843425103", "", false, 4_200_000_000),
            ("Zeus Enhanced", "1779063631", "", true, 14_000_000),
            ("@my_local_addon", "", "@my_local_addon", false, 1_200_000),
        ];
        for (name, id, folder, on, size) in rows {
            m.mods.mods.push(mods::Entry {
                folder: folder.to_string(),
                name: name.to_string(),
                workshop_id: id.to_string(),
                source: if id.is_empty() {
                    "local".into()
                } else {
                    "steam".into()
                },
                enabled: *on,
            });
            m.found.push(mods::Discovered {
                key: if id.is_empty() {
                    folder.to_string()
                } else {
                    id.to_string()
                },
                name: name.to_string(),
                source: if id.is_empty() { "local" } else { "workshop" },
                origin: if id.is_empty() {
                    "game"
                } else {
                    "steam-library"
                },
                folder: folder.to_string(),
                workshop_id: id.to_string(),
                path: if id.is_empty() {
                    arma.join(folder)
                } else {
                    PathBuf::from(format!(
                        "D:\\SteamLibrary\\steamapps\\workshop\\content\\107410\\{}",
                        id
                    ))
                },
                arg: if id.is_empty() {
                    folder.to_string()
                } else {
                    format!(
                        "D:\\SteamLibrary\\steamapps\\workshop\\content\\107410\\{}",
                        id
                    )
                },
                size_bytes: *size,
                is_eem: false,
            });
        }
        m.mods.mods.push(mods::Entry {
            folder: String::new(),
            name: "Task Force Arrowhead Radio".into(),
            workshop_id: "894678801".into(),
            source: "steam".into(),
            enabled: true,
        });
        m.mods.sets = vec![mods::Set {
            name: "Coop night".into(),
            keys: vec!["450814997".into(), "463939057".into()],
            updated_at: 0.0,
        }];
        m.terrains.push(mods::Terrain {
            world: "Chernarus_2035".into(),
            group: mods::TerrainGroup::Mod,
            label: "CUP Terrains - Maps 2.0".into(),
            mod_key: "1981964169".into(),
            workshop_id: "1981964169".into(),
        });
        m.terrains.push(mods::Terrain {
            world: "gm_weferlingen_summer".into(),
            group: mods::TerrainGroup::Dlc,
            label: "Creator DLC (gm)".into(),
            mod_key: String::new(),
            workshop_id: String::new(),
        });
        let mission = |kind: missions::Kind, profile: &str, name: &str, world: &str, age_h: i64| {
            let folder = if kind == missions::Kind::Game {
                format!("{}.{}.pbo", name, world)
            } else {
                format!("{}.{}", name, world)
            };
            let pre = match kind {
                missions::Kind::Missions => {
                    format!("{}/", if profile.is_empty() { "." } else { profile })
                }
                missions::Kind::MpMissions => {
                    format!("{}/mp/", if profile.is_empty() { "." } else { profile })
                }
                missions::Kind::Game => "game/".into(),
            };
            missions::Mission {
                id: format!("{}{}", pre, folder),
                kind,
                pbo: kind == missions::Kind::Game,
                path: PathBuf::from(&folder),
                profile: profile.into(),
                profile_name: if kind == missions::Kind::Game {
                    String::new()
                } else if profile.is_empty() {
                    "Kestrel".into()
                } else {
                    profile.replace("%20", " ")
                },
                folder,
                name: name.replace('_', " "),
                world: world.into(),
                modified: 1_790_000_000_000 - age_h * 3_600_000,
                size_kb: 84,
            }
        };
        use missions::Kind::{Game, Missions, MpMissions};
        m.missions = vec![
            mission(Missions, "", "Operation_Harbor", "Altis", 2),
            mission(Missions, "", "Night_Raid", "Tanoa", 30),
            mission(MpMissions, "", "Coop_Convoy", "Malden", 200),
            mission(Missions, "", "Forest_Patrol", "Chernarus_2035", 90),
            mission(Missions, "Second%20Profile", "Test_Range", "Stratis", 500),
            mission(Game, "", "Escape", "Tanoa", 9000),
        ];
        m.missions_profile = "Kestrel".into();
        m.server = ServerView {
            ours: true,
            binary: Some(PathBuf::from("C:\\Program Files\\EEM\\bin\\eem-server.exe")),
            version: m.version.clone(),
            sessions: vec![
                SessionRow {
                    id: "s_7f3a".into(),
                    title: "Operation Harbor".into(),
                    code: "K7Q-42M".into(),
                    players: 3,
                    max_players: 8,
                    visibility: "private".into(),
                    locked: true,
                    rev: 412,
                    members: vec![
                        Member {
                            name: "Kestrel".into(),
                            role: "host".into(),
                            connected: true,
                        },
                        Member {
                            name: "Marlin".into(),
                            role: "member".into(),
                            connected: true,
                        },
                        Member {
                            name: "Osprey".into(),
                            role: "member".into(),
                            connected: false,
                        },
                    ],
                },
                SessionRow {
                    id: "s_19c0".into(),
                    title: "Training range".into(),
                    code: "P2D-9XR".into(),
                    players: 0,
                    max_players: 16,
                    visibility: "public".into(),
                    locked: false,
                    rev: 37,
                    members: Vec::new(),
                },
            ],
            sessions_error: String::new(),
            log: [
                "[12:04:11] EEM server 0.7.0 listening on 0.0.0.0:8090 (LAN)",
                "[12:04:11] data: C:\\Users\\%USER%\\EEM\\data\\lan-server",
                "[12:05:02] session s_7f3a created: Operation Harbor",
                "[12:05:40] join s_7f3a: Kestrel",
                "[12:07:13] join s_7f3a: Marlin",
                "[12:09:55] WARN slow client Marlin: 640 ms",
                "[12:10:20] join s_7f3a: Osprey",
            ]
            .iter()
            .map(|s| s.to_string())
            .collect(),
            info: Some(crate::core::admin::ServerInfo {
                data_bytes: 46_137_344,
                data_files: 212,
                used_bytes: 41_943_040,
                cap_bytes: Some(2_147_483_648),
                uptime_sec: 7_420,
                store_errors: Vec::new(),
                require_password: false,
            }),
            data_dir: Some(PathBuf::from("C:\\Users\\%USER%\\EEM\\data\\lan-server")),
            token_shown: None,
        };
        m.diag = Diag {
            port_local: Probe::Yes,
            firewall: Probe::Yes,
            firewall_detail: "EEM server".into(),
            health_url: "http://192.168.1.24:8090/v1/health".into(),
            health: Probe::Yes,
            vpn_hint: false,
        };
        m.admin = super::admin_view::State::fixture();
        m.srv = super::srv_admin::State::fixture();
        m.mod_details.insert(
            "463939057".into(),
            Some(std::sync::Arc::new(crate::core::moddetail::Detail {
                author: "ACE3 Team".into(),
                overview: "Open-source realism mod: medical, ballistics, interaction menu.".into(),
                url: String::new(),
                updated: 1_789_400_000_000,
                pbos: 120,
                unsigned: 0,
                keys: vec!["ace_3.18.2.bikey".into()],
                requires: vec![
                    crate::core::deps::Need { name: "CBA_A3".into(), workshop_id: "450814997".into(), installed: Some(0), patches: vec!["cba_main".into()] },
                    crate::core::deps::Need { name: "CUP Terrains - Core".into(), workshop_id: "583496184".into(), installed: None, patches: vec!["CAStructures".into()] },
                ],
                // Drawn here: a mod's own logo is copyrighted and not shipped in fixtures.
                picture: Some(fixture_logo()),
                steam: crate::core::moddetail::Steam::Current(1_789_500_000_000),
            })),
        );
        m.compat = compat::parse(
            include_str!("../../../site/data/addons.json"),
            std::path::Path::new("site/data/addons.json"),
        )
        .ok_or(compat::LoadError::Missing);
        m.addon_pbos = vec!["3den_enhanced".into(), "mp_object_scaler".into()];
        m.unofficial = vec![compat::Addon {
            id: "tfar_bridge".into(),
            name: "TFAR radios for EEM".into(),
            version: "0.3.1".into(),
            authors: vec!["Osprey".into()],
            target: "tfar_core".into(),
            workshop_id: "894678801".into(),
            steam_url: "https://steamcommunity.com/sharedfiles/filedetails/?id=894678801".into(),
            source: "https://github.com/example/tfar-eem".into(),
            mod_source: String::new(),
            role: "content".into(),
            tier: 2,
            status: compat::Status::Partly,
            notes_en: "Radio frequencies set in Eden sync.\n\nRadio presets saved in the profile stay on each PC.".into(),
            notes_fr: "Les fréquences réglées dans Eden se synchronisent.\n\nLes préréglages radio du profil restent sur chaque PC.".into(),
            min_eem: "0.7.0".into(),
            carries_code: false,
            origin: compat::Origin::Unofficial(PathBuf::from("D:\\SteamLibrary\\steamapps\\workshop\\content\\107410\\894678801")),
        }];
        m
    }
}

fn fixture_logo() -> crate::core::png::Image {
    let n = 128u32;
    let mut rgba = Vec::with_capacity((n * n * 4) as usize);
    for y in 0..n {
        for x in 0..n {
            let (dx, dy) = (x as f32 - 63.5, y as f32 - 63.5);
            let d = (dx * dx + dy * dy).sqrt();
            let px = if d > 62.0 {
                [24, 26, 30, 255]
            } else if d > 50.0 || (d < 30.0 && d > 22.0) {
                [196, 40, 40, 255]
            } else if dx.abs() < 5.0 || dy.abs() < 5.0 {
                [235, 235, 235, 255]
            } else {
                [40, 44, 52, 255]
            };
            rgba.extend_from_slice(&px);
        }
    }
    crate::core::png::Image { width: n, height: n, rgba }
}

/// The session this PC hosts and someone is still in, for the sidebar; None otherwise. hosting.json's
/// session block outlives the session (the game writes it and nobody clears it on leaving), so it is
/// only believed while this PC's server runs AND lists that session with a connected member. A game
/// that closes, a player who leaves, a server that stops: each makes this None at the next refresh.
pub fn session_line(server_running: bool, rec: &crate::core::hosting::Session, live: &[SessionRow]) -> Option<String> {
    if !server_running || rec.id.is_empty() {
        return None;
    }
    let row = live.iter().find(|s| s.id == rec.id)?;
    if !row.members.iter().any(|m| m.connected) {
        return None;
    }
    Some(if !row.title.is_empty() { row.title.clone() } else if !rec.title.is_empty() { rec.title.clone() } else { row.id.clone() })
}

#[cfg(test)]
mod session_line_tests {
    use super::*;
    use crate::core::hosting::Session;

    #[test]
    fn the_session_line_follows_the_real_state() {
        let rec = Session { id: "s1".into(), code: "ABC".into(), title: "Hanna - Altis".into() };
        let row = |connected: bool| SessionRow {
            id: "s1".into(),
            title: "Hanna - Altis".into(),
            members: vec![Member { name: "Hanna".into(), role: "host".into(), connected }],
            ..Default::default()
        };
        assert_eq!(session_line(true, &rec, &[row(true)]).as_deref(), Some("Hanna - Altis"));
        assert_eq!(session_line(false, &rec, &[row(true)]), None, "server stopped");
        assert_eq!(session_line(true, &rec, &[row(false)]), None, "the game closed or the player left");
        assert_eq!(session_line(true, &rec, &[]), None, "the session is gone from the server");
        assert_eq!(session_line(true, &Session::default(), &[row(true)]), None, "nothing recorded");
    }
}
