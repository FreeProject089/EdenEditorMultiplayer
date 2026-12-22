//! The window: rail on the left, one page in the middle, busy pill and toast on top. Views push an
//! Action instead of doing slow work, and show() hands each one to the worker thread at the end of
//! the frame. A few are handled here: page switch, addon folders, and prefs (a small file written
//! on this thread).
pub mod access_view;
pub mod admin_view;
pub mod clip;
mod docs_view;
mod jobs;
pub mod keys;
pub mod layout;
mod mod_detail;
pub mod model;
mod pages;
pub mod srv_admin;
mod summary;
pub mod style;
pub mod tr;
pub mod widgets;
pub mod worker;

use crate::gen::theme::{self, Palette, DARK, LIGHT};
use eframe::egui::{
    self, Align, Color32, CornerRadius, Frame, Key, Layout, Margin, RichText, Sense, Stroke, Ui,
    Vec2, WidgetInfo,
};
use model::Model;
use std::path::PathBuf;
use style::{c, mix, semibold};
use tr::t;
use widgets::Tone;

pub const SUPPORT_URL: &str = "https://ko-fi.com/freeproject";
pub const DISCORD_URL: &str = "https://discord.gg/9nv24TgwMu";
pub const WORKSHOP_URL: &str = "https://steamcommunity.com/sharedfiles/filedetails/?id=3848662766";
pub const GITHUB_URL: &str = "https://github.com/FreeProject089/EdenEditorMultiplayer";
pub const STEAM_BUGS_URL: &str = "https://steamcommunity.com/workshop/filedetails/discussion/3848662766/570430548526364304/";
pub const ISSUES_URL: &str = "https://github.com/FreeProject089/EdenEditorMultiplayer/issues";
/// Where a problem goes, in the owner's order: Discord first, then the Steam bug discussion,
/// GitHub issues otherwise. Help and the finished report both show this list, as it stands.
pub const REPORT_LINKS: [(&str, &str); 3] = [("app.report.discord", DISCORD_URL), ("app.report.steam", STEAM_BUGS_URL), ("app.report.issue", ISSUES_URL)];

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Page {
    Play,
    Sessions,
    Mods,
    Server,
    Compat,
    Docs,
    Settings,
    Help,
}

impl Page {
    /// The sidebar order: the navigation map in app-native/README.md.
    pub const ALL: [Page; 8] = [
        Page::Play,
        Page::Sessions,
        Page::Mods,
        Page::Server,
        Page::Compat,
        Page::Docs,
        Page::Settings,
        Page::Help,
    ];
    pub fn label(self, l: usize) -> &'static str {
        let k = match self {
            Page::Play => "app.nav.play",
            Page::Sessions => "app.nav.sessions",
            Page::Mods => "app.nav.mods",
            Page::Server => "app.nav.server",
            Page::Compat => "app.nav.compat",
            Page::Docs => "app.nav.docs",
            Page::Settings => "app.nav.settings",
            Page::Help => "app.nav.help",
        };
        tr_static(l, k)
    }
    pub fn cmd(self) -> keys::Cmd {
        match self {
            Page::Play => keys::Cmd::Play,
            Page::Sessions => keys::Cmd::Sessions,
            Page::Mods => keys::Cmd::Mods,
            Page::Server => keys::Cmd::Server,
            Page::Compat => keys::Cmd::Compat,
            Page::Docs => keys::Cmd::Docs,
            Page::Settings => keys::Cmd::Settings,
            Page::Help => keys::Cmd::Help,
        }
    }
    pub fn slug(self) -> &'static str {
        match self {
            Page::Play => "play",
            Page::Sessions => "sessions",
            Page::Mods => "mods",
            Page::Server => "server",
            Page::Compat => "compat",
            Page::Docs => "docs",
            Page::Settings => "settings",
            Page::Help => "help",
        }
    }
}

fn tr_static(l: usize, k: &'static str) -> &'static str {
    t(l, k)
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum HostMode {
    Lan,
    Tunnel,
    /// The local server, reached from outside through a port forwarded on the router (Settings: public address).
    Forward,
    Shared,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum PlayKind {
    Host,
    Join,
    Alone,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum CompatShow {
    All,
    Installed,
    Official,
    Unofficial,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum EdenKind {
    Terrain,
    Mission,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum ThemePref {
    Auto,
    Light,
    Dark,
}

impl ThemePref {
    pub fn parse(s: &str) -> ThemePref {
        match s {
            "light" => ThemePref::Light,
            "dark" => ThemePref::Dark,
            _ => ThemePref::Auto,
        }
    }
    pub fn as_str(self) -> &'static str {
        match self {
            ThemePref::Auto => "auto",
            ThemePref::Light => "light",
            ThemePref::Dark => "dark",
        }
    }
    /// The rail's one theme button cycles: light, dark, then auto (follows the system), then light.
    pub fn next(self) -> ThemePref {
        match self {
            ThemePref::Light => ThemePref::Dark,
            ThemePref::Dark => ThemePref::Auto,
            ThemePref::Auto => ThemePref::Light,
        }
    }
    fn icon(self) -> &'static str {
        match self {
            ThemePref::Light => "sun",
            ThemePref::Dark => "moon",
            ThemePref::Auto => "auto",
        }
    }
}

/// "Theme: Dark. Click for Auto (follows the system)." The button's hover text and spoken name.
fn theme_tip(l: usize, tp: ThemePref) -> String {
    tr::tf(l, "app.rail.theme.cycle", &[t(l, theme_key(tp)), t(l, theme_key(tp.next()))])
}

/// One button: the current theme's icon; a click moves to the next one.
fn theme_button(ui: &mut Ui, p: &Palette, l: usize, theme_pick: &mut ThemePref, wide_label: bool) {
    let tip = theme_tip(l, *theme_pick);
    let size = if wide_label { Vec2::new(ui.available_width().max(160.0), layout::MIN_TARGET) } else { Vec2::splat(layout::MIN_TARGET) };
    let (rect, resp) = ui.allocate_exact_size(size, Sense::click());
    resp.widget_info(|| WidgetInfo::labeled(egui::Role::Button, true, &tip));
    if resp.hovered() {
        ui.painter().rect_filled(rect, CornerRadius::same(theme::RADIUS_SM as u8), c(p.sunken));
    }
    if resp.has_focus() {
        ui.painter().rect_stroke(rect.shrink(1.0), CornerRadius::same(theme::RADIUS_SM as u8), Stroke::new(1.5, c(p.accent)), egui::StrokeKind::Inside);
    }
    let ic_center = if wide_label { egui::pos2(rect.left() + 18.0, rect.center().y) } else { rect.center() };
    widgets::icon(ui, egui::Rect::from_center_size(ic_center, Vec2::splat(layout::RAIL_ICON)), theme_pick.icon(), c(p.ink_2));
    if wide_label {
        ui.painter().text(
            egui::pos2(rect.left() + 36.0, rect.center().y),
            egui::Align2::LEFT_CENTER,
            format!("{}: {}", t(l, "app.rail.theme"), t(l, theme_key(*theme_pick))),
            egui::FontId::proportional(theme::TYPE_SMALL),
            c(p.ink_2),
        );
    }
    if resp.on_hover_text(tip).on_hover_cursor(egui::CursorIcon::PointingHand).clicked() {
        *theme_pick = theme_pick.next();
    }
}

/// Everything a view lets the user ask for; the worker does it off the UI thread.
#[derive(Clone, Debug, PartialEq)]
pub enum Action {
    Reload,
    SaveSettings(crate::core::settings::Settings),
    SaveIdentity(crate::core::settings::Identity),
    SavePrefs,
    SaveMods,
    RescanMods,
    PickPreset,
    OpenPreset(PathBuf),
    ExportPreset,
    StartServer,
    StopServer,
    RefreshSessions,
    CopyAdminToken,
    OpenAdmin,
    Host {
        mode: HostMode,
        title: String,
        public: bool,
        max_players: u32,
        password: String,
        start_arma: bool,
        mission: String,
        /// Set on the session once the game has made it (POST /admin/api/session/settings).
        extras: crate::core::admin::HostExtras,
    },
    Join {
        input: String,
        password: String,
        /// The host seat the app reserved on this session (an import), handed to the game.
        seat: Option<crate::core::intent::Seat>,
    },
    Eden {
        world: String,
        mission: String,
    },
    Diagnose,
    /// Run the launch that was refused for missing mods again, without that check.
    LaunchAnyway,
    /// Run the join held by the gates question again, without asking.
    JoinAnyway,
    /// Copy a session to a file: the user picks where (Documents\EEM\Exports offered first).
    SessionExport {
        base: String,
        auth: crate::core::admin::Auth,
        sid: String,
        title: String,
        kind: crate::core::admin::Export,
    },
    /// Open a folder in the file manager.
    OpenFolder(PathBuf),
    OpenFirewallSettings,
    StartTunnel,
    StopTunnel,
    /// Whether the port is forwarded to the running server (the public address is its own then).
    Forwarded(bool),
    /// Switch page (handled by the shell, never sent to the worker).
    Go(Page),
    AddAddonDir(String),
    RemoveAddonDir(String),
    /// Copy an addon (folder or zip) into the app's folder, then list it like an added folder.
    ImportAddon(PathBuf),
    /// Ask for a zip, then ImportAddon it.
    PickAddonZip,
    /// Stop the server this app started and start it again on the same port.
    RestartServer,
    /// Show the admin key on the Server page (it is fetched, never kept on disk by the view).
    ShowAdminToken,
    /// Ask for a folder, then ImportAddon it.
    PickAddonFolder,
    /// The one-time licence notice was answered: remember it for this licence.
    LicenceSeen,
    /// Delete the app's copy of an imported addon and stop listing it.
    DropImportedAddon(String),
    OpenUrl(String),
    /// The server console on one session (core::console::console_session_url): any http(s) server
    /// the Sessions page is connected to, not only https and this PC.
    OpenConsole(String),
    OpenPath(PathBuf),
    DetectArma,
    /// Lists what a report with these options would hold (file names and sizes, nothing copied).
    ReportPlan(crate::core::report::Options),
    BuildReport(crate::core::report::Options),
    /// Read one mod's folder for the Mods detail panel; `others` names who provides a requirement.
    ModDetail {
        key: String,
        dir: PathBuf,
        workshop_id: String,
        others: Vec<crate::core::deps::Provider>,
    },
    /// Ask for a mission folder or mission.sqm and select it if Eden can open it.
    PickMission,
    /// Sign the Sessions tab in to the local server with its own token.
    AdminLocal,
    /// Remember (url, token) for the Sessions tab, or forget it.
    AdminRemember(Option<(String, crate::core::admin::Secret)>),
    SavePlay,
    /// Ask GitHub for the latest release, only on a click (PRIVACY.md lists every connection EEM makes).
    CheckUpdate(crate::core::update::Facts),
    /// Download, verify and put in place what a Replace plan names.
    InstallUpdate(crate::core::update::Plan),
}

pub struct Forms {
    /// Files are being dragged over the window (the Mods page shows where to drop them).
    pub files_hover: bool,
    /// Settings shows the licence text instead of its sections.
    pub licence_open: bool,
    pub host_mode: HostMode,
    pub host_title: String,
    pub host_public: bool,
    pub host_max: u32,
    pub host_password: String,
    /// Members may run the scripts a mission carries (allowInit).
    pub host_scripts: bool,
    /// Mods the session asks of players (Discovered keys), and whether a player without them is refused.
    pub host_required: Vec<String>,
    pub host_enforce: bool,
    pub host_more: bool,
    /// Text typed to narrow the terrain list.
    pub terrain_filter: String,
    pub join_input: String,
    pub join_password: String,
    pub eden_kind: EdenKind,
    pub eden_world: String,
    pub eden_mission: String,
    pub mods_filter: String,
    pub mods_only_on: bool,
    pub set_name: String,
    /// The "save the selection as" field is open in the Mods toolbar.
    pub set_saving: bool,
    /// The list of enabled mods that are not installed is unfolded under its banner.
    pub missing_open: bool,
    pub log_filter: String,
    pub compat_filter: String,
    pub draft: Option<crate::core::settings::Settings>,
    pub draft_identity: Option<crate::core::settings::Identity>,
    pub report_dumps: bool,
    pub report_open: bool,
    pub report_mission: bool,
    pub report_perf: bool,
    pub report_asked: Option<crate::core::report::Options>,
    pub confirm_stop: bool,
    /// The Server page's technical part (program, version, log) is unfolded.
    pub server_adv: bool,
    pub compat_show: CompatShow,
    pub play_kind: PlayKind,
    /// Server tab: the address shown is the forwarded public one.
    pub reach_forward: bool,
    /// 0 all, 1 warnings and errors, 2 errors.
    pub log_level: u8,
    pub addon_dir: String,
    /// The shortcut waiting for its new key, and the last refusal (the command that already uses it).
    pub capture: Option<keys::Cmd>,
    pub capture_note: Option<(keys::Cmd, String)>,
    pub docs: docs_view::State,
    /// The Arma folder typed in Settings and whether it holds the game, checked once per new text.
    pub arma_dir_checked: Option<(String, bool)>,
    /// The mod whose detail panel is open (mod key).
    pub mod_open: Option<String>,
    /// The mod detail's "Needs" list is unfolded past its first chips.
    pub needs_open: bool,
    pub mission_filter: String,
    pub mission_sort: MissionSort,
    pub mission_list: bool,
    /// Narrow window: the Sessions tab shows the open session instead of the list.
    pub adm_detail: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MissionSort {
    Recent,
    Name,
    Terrain,
}

impl Default for Forms {
    fn default() -> Self {
        Forms {
            files_hover: false,
            licence_open: false,
            host_mode: HostMode::Lan,
            host_title: String::new(),
            // Public by default, as the game's Host card (EEM_hostVisibility).
            host_public: true,
            host_max: 8,
            host_password: String::new(),
            host_scripts: false,
            host_required: Vec::new(),
            host_enforce: false,
            host_more: false,
            terrain_filter: String::new(),
            join_input: String::new(),
            join_password: String::new(),
            eden_kind: EdenKind::Terrain,
            eden_world: String::new(),
            eden_mission: String::new(),
            mods_filter: String::new(),
            mods_only_on: false,
            set_name: String::new(),
            set_saving: false,
            missing_open: false,
            log_filter: String::new(),
            compat_filter: String::new(),
            draft: None,
            draft_identity: None,
            report_dumps: false,
            report_open: false,
            report_mission: false,
            report_perf: false,
            report_asked: None,
            confirm_stop: false,
            server_adv: false,
            compat_show: CompatShow::All,
            play_kind: PlayKind::Host,
            reach_forward: false,
            log_level: 0,
            addon_dir: String::new(),
            capture: None,
            capture_note: None,
            docs: docs_view::State::default(),
            arma_dir_checked: None,
            mod_open: None,
            needs_open: false,
            mission_filter: String::new(),
            mission_sort: MissionSort::Recent,
            mission_list: false,
            adm_detail: false,
        }
    }
}

pub struct App {
    pub page: Page,
    pub lang: usize,
    pub theme: ThemePref,
    pub model: Model,
    pub forms: Forms,
    pub actions: Vec<Action>,
    /// Actions that reached no worker: kept (last 64) so view tests can see what a click asked for.
    pub unsent: Vec<Action>,
    pub worker: Option<worker::Worker>,
    /// Forced light/dark for screenshots; None follows `theme`.
    pub force_dark: Option<bool>,
    /// Forces the rail open or collapsed; None follows layout::RAIL_EXPAND_AT.
    pub rail_expanded: Option<bool>,
    /// Faces to use instead of the system ones (style::fonts): the layout test sets style::builtin_fonts so
    /// its verdict does not depend on the fonts of the machine it runs on. Read once, on the first frame; with
    /// it no system face is read at all, the CJK fallback included (those characters then draw as boxes).
    pub fonts: Option<egui::FontDefinitions>,
    styled: Option<(bool, bool)>,
    fonts_set: bool,
    fonts_fixed: bool,
    base_fonts: Option<egui::FontDefinitions>,
    /// Script whose fallback face is loaded or being looked for, and the reader's answer.
    cjk: Option<&'static str>,
    cjk_rx: Option<std::sync::mpsc::Receiver<Option<Vec<u8>>>>,
    arma_seen: bool,
    /// When the session list of this PC's server was last asked for (egui time, s).
    sessions_at: f64,
    pub keys: keys::Keymap,
    logo: Option<egui::TextureHandle>,
}

pub struct Ctx<'a> {
    pub p: &'a Palette,
    pub l: usize,
    pub m: &'a mut Model,
    pub f: &'a mut Forms,
    pub out: &'a mut Vec<Action>,
    pub width: f32,
    pub lang: &'a mut usize,
    pub theme: &'a mut ThemePref,
    pub keys: &'a mut keys::Keymap,
    pub logo: Option<egui::TextureId>,
}

impl App {
    pub fn new(model: Model, lang: usize, theme: ThemePref) -> App {
        App {
            page: Page::Play,
            lang,
            theme,
            model,
            forms: Forms::default(),
            actions: Vec::new(),
            unsent: Vec::new(),
            worker: None,
            force_dark: None,
            rail_expanded: None,
            fonts: None,
            styled: None,
            fonts_set: false,
            fonts_fixed: false,
            base_fonts: None,
            cjk: None,
            cjk_rx: None,
            arma_seen: false,
            sessions_at: f64::NEG_INFINITY,
            keys: keys::Keymap::default(),
            logo: None,
        }
    }

    pub fn dark(&self, ctx: &egui::Context) -> bool {
        match (self.force_dark, self.theme) {
            (Some(d), _) => d,
            (None, ThemePref::Light) => false,
            (None, ThemePref::Dark) => true,
            (None, ThemePref::Auto) => ctx
                .system_theme()
                .map(|t| t == egui::Theme::Dark)
                .unwrap_or(false),
        }
    }

    pub fn show(&mut self, ui: &mut Ui) {
        let ctx = ui.ctx().clone();
        if !self.fonts_set {
            self.fonts_fixed = self.fonts.is_some();
            let f = self.fonts.take().unwrap_or_else(style::fonts);
            // Mod, mission and player names come from disk and other people: a script no font covers draws boxes.
            ctx.set_missing_glyph_policy(egui::MissingGlyphPolicy::Tofu);
            ctx.set_fonts(f.clone());
            self.base_fonts = Some(f);
            self.fonts_set = true;
        }
        if !self.fonts_fixed {
            self.cjk_fonts(&ctx);
        }
        tr::set_ui_lang(self.lang);
        let dark = self.dark(&ctx);
        let p: &'static Palette = if dark { &DARK } else { &LIGHT };
        if self.styled != Some((dark, true)) {
            style::apply(&ctx, p, dark);
            self.styled = Some((dark, true));
        }
        if self.logo.is_none() {
            if let Some(img) = crate::core::png::decode(crate::core::png::LOGO_128) {
                let ci = egui::ColorImage::from_rgba_unmultiplied(
                    [img.width as usize, img.height as usize],
                    &img.rgba,
                );
                self.logo = Some(ctx.load_texture("eem-logo", ci, egui::TextureOptions::LINEAR));
            }
        }
        if let Some(w) = self.worker.as_mut() {
            w.poll(&mut self.model, &ctx);
        }
        self.after_poll(&ctx);
        self.shortcuts(&ctx);
        self.dropped(&ctx);

        let full = ui.available_width();
        let wide = self
            .rail_expanded
            .unwrap_or_else(|| layout::rail_expanded(full));
        let rail_w = if wide {
            layout::RAIL_WIDE
        } else {
            layout::RAIL_NARROW
        };
        egui::Panel::left("nav")
            .exact_size(rail_w)
            .resizable(false)
            .show_separator_line(false)
            .frame(Frame::new().fill(c(p.bg)).inner_margin(Margin {
                left: if wide { 12 } else { 8 },
                right: if wide { 12 } else { 8 },
                top: 16,
                bottom: 12,
            }))
            .show(ui, |ui| {
                let r = ui.max_rect();
                ui.painter().vline(
                    r.right() + if wide { 12.0 } else { 8.0 } - 0.5,
                    (r.top() - 16.0)..=(r.bottom() + 12.0),
                    Stroke::new(1.0, c(p.rule)),
                );
                self.rail(ui, p, wide)
            });

        egui::CentralPanel::no_frame()
            .frame(Frame::new().fill(c(p.bg)))
            .show(ui, |ui| {
                let avail = ui.available_width();
                let pad = layout::page_pad(avail);
                let max_w = match self.page {
                    Page::Settings | Page::Help => layout::MAX_READING,
                    _ => layout::MAX_CONTENT,
                };
                // Play keeps its one action in view: the start button, what stops it, and the
                // steps of a launch under way sit in a bar under the form instead of below its end.
                if self.page == Page::Play {
                    let inner = (avail - 2.0 * pad).min(max_w).max(layout::MIN_CONTENT);
                    let side = ((avail - inner) / 2.0).max(pad);
                    egui::Panel::bottom("play_bar")
                        .resizable(false)
                        .frame(Frame::new().fill(c(p.bg)).inner_margin(Margin { left: 0, right: 0, top: widgets::S3 as i8, bottom: widgets::S3 as i8 }))
                        .show_separator_line(false)
                        .show(ui, |ui| {
                            let r = ui.max_rect();
                            ui.painter().hline(r.left()..=r.right(), r.top() - widgets::S3, Stroke::new(1.0, c(p.rule)));
                            ui.horizontal(|ui| {
                                ui.add_space(side);
                                ui.vertical(|ui| {
                                    ui.set_width(inner);
                                    self.play_bar(ui, p, inner);
                                });
                            });
                        });
                }
                egui::ScrollArea::vertical()
                    .id_salt(self.page.slug())
                    .auto_shrink([false, false])
                    .show(ui, |ui| {
                        let inner = (avail - 2.0 * pad).min(max_w).max(layout::MIN_CONTENT);
                        let side = ((avail - inner) / 2.0).max(pad);
                        ui.add_space(pad);
                        ui.horizontal(|ui| {
                            ui.add_space(side);
                            ui.vertical(|ui| {
                                ui.set_width(inner);
                                self.page_body(ui, p, inner);
                                ui.add_space(widgets::S6 + 24.0);
                            });
                        });
                    });
            });

        self.busy_pill(&ctx, p);
        self.toast(&ctx, p);
        self.drop_overlay(&ctx, p);
        self.licence_notice(&ctx, p);
        // Anything pushed while handling these (SavePrefs, RescanMods) waits for the next frame,
        // hence the repaint request at the end.
        // Actions the worker's answers asked for (an imported addon to list, its prefs to save).
        let queued: Vec<Action> = self.model.queued.drain(..).collect();
        self.actions.extend(queued);
        let acts: Vec<Action> = self.actions.drain(..).collect();
        for a in acts {
            if let Action::Go(pg) = a {
                self.page = pg;
                continue;
            }
            if a == Action::LicenceSeen {
                self.model.licence_pending = false;
                match self.worker.as_mut() {
                    Some(w) => w.licence_seen(),
                    None => self.unsent.push(a),
                }
                continue;
            }
            if let Action::AddAddonDir(d) = &a {
                if !self.model.addon_dirs.contains(d) {
                    self.model.addon_dirs.push(d.clone());
                }
                self.rescan_after_addons();
                continue;
            }
            if let Action::DropImportedAddon(d) = &a {
                let root = crate::core::addon_import::addons_dir();
                if !crate::core::addon_import::remove(std::path::Path::new(d), &root) {
                    self.model.toast = Some(model::Toast::new(tr::tf(self.lang, "app.err.failed", &[d]), true));
                }
                self.model.addon_dirs.retain(|x| x != d);
                self.rescan_after_addons();
                continue;
            }
            if let Action::RemoveAddonDir(d) = &a {
                self.model.addon_dirs.retain(|x| x != d);
                self.rescan_after_addons();
                continue;
            }
            if a == Action::SavePrefs || a == Action::SavePlay {
                let play = self.play_prefs();
                if let Some(w) = self.worker.as_mut() {
                    w.set_lang(self.lang);
                    w.save_prefs(
                        crate::gen::i18n::LANGS[self.lang],
                        self.theme.as_str(),
                        &self.keys.custom,
                        &self.model.addon_dirs,
                        &play,
                    );
                }
                continue;
            }
            if let Some(w) = self.worker.as_mut() {
                w.send(a, &self.model);
            } else {
                if self.unsent.len() >= 64 {
                    self.unsent.remove(0);
                }
                self.unsent.push(a);
            }
        }
        if !self.actions.is_empty() {
            ctx.request_repaint();
        }
    }

    /// Japanese, Korean and Chinese need a system face the UI font lacks: looked for once per script, on a
    /// thread, and added as the last fallback when found. Without one, those characters draw as boxes.
    fn cjk_fonts(&mut self, ctx: &egui::Context) {
        let script = crate::gen::i18n::LANG_SCRIPTS
            .get(self.lang)
            .copied()
            .unwrap_or("Latn");
        if let Some(rx) = self.cjk_rx.as_ref() {
            match rx.try_recv() {
                Ok(found) => {
                    self.cjk_rx = None;
                    match (found, self.base_fonts.clone()) {
                        (Some(bytes), Some(base)) => {
                            ctx.set_fonts(style::with_fallback(base, "cjk", bytes))
                        }
                        _ => eprintln!(
                            "no system font for the {} script: its characters show as boxes",
                            self.cjk.unwrap_or("")
                        ),
                    }
                }
                Err(std::sync::mpsc::TryRecvError::Disconnected) => self.cjk_rx = None,
                Err(std::sync::mpsc::TryRecvError::Empty) => {}
            }
            return;
        }
        if style::cjk_faces(script).is_empty() || self.cjk == Some(script) {
            return;
        }
        self.cjk = Some(script);
        let (tx, rx) = std::sync::mpsc::channel();
        self.cjk_rx = Some(rx);
        let ctx2 = ctx.clone();
        let s = script.to_string();
        std::thread::spawn(move || {
            let _ = tx.send(style::read_cjk(&s));
            ctx2.request_repaint();
        });
    }

    fn after_poll(&mut self, ctx: &egui::Context) {
        if let Some(s) = self.model.clipboard.take() {
            ctx.copy_text(s);
        }
        if std::mem::take(&mut self.model.mods_changed) && !self.model.mods_scanning {
            self.model.mods_scanning = true;
            self.actions.push(Action::RescanMods);
        }
        if self.page == Page::Server {
            if let Some(lines) = self
                .model
                .log_handle
                .as_ref()
                .and_then(|h| h.lock().ok().map(|g| g.iter().cloned().collect::<Vec<_>>()))
            {
                if lines != self.model.server.log {
                    self.model.server.log = lines;
                }
            }
            ctx.request_repaint_after(std::time::Duration::from_millis(1000));
        }
        // The session list of this PC's server, every 5 s while it runs: the sidebar's session line and
        // the Sessions lists follow who is really in (model::session_line).
        if self.model.server_running() && self.worker.is_some() {
            let now = ctx.input(|i| i.time);
            if now - self.sessions_at >= 5.0 {
                self.sessions_at = now;
                self.actions.push(Action::RefreshSessions);
            }
            ctx.request_repaint_after(std::time::Duration::from_secs(5));
        }
        // Restore the window when the Arma we launched exits. arma_seen waits for one frame with
        // Arma running first; without it, the frames between the launch and the game process
        // showing up would read as "already gone" and pop the window straight back.
        let (launched, seen, exited) = arma_watch(self.model.launched_arma, self.arma_seen, self.model.arma.running);
        self.model.launched_arma = launched;
        self.arma_seen = seen;
        if exited {
            self.model.progress = None;
        }
        if exited && self.model.settings.restore_on_arma_exit {
            ctx.send_viewport_cmd(egui::ViewportCommand::Minimized(false));
            ctx.send_viewport_cmd(egui::ViewportCommand::Focus);
        }
    }

    /// Files dropped on the window: a preset opens for review, addon folders and zips are imported, the
    /// rest is refused with the reason. All of it lands on the Mods page, where the results are listed.
    fn dropped(&mut self, ctx: &egui::Context) {
        let (files, hover): (Vec<PathBuf>, bool) = ctx.input(|i| {
            (
                i.raw
                    .dropped_files
                    .iter()
                    .map(|f| f.path().to_path_buf())
                    .filter(|p| !p.as_os_str().is_empty())
                    .collect(),
                !i.raw.hovered_files.is_empty(),
            )
        });
        self.forms.files_hover = hover;
        if files.is_empty() {
            return;
        }
        let d = route_drops(&files);
        let goto = d.page(self.page);
        for (src, key) in d.refused {
            self.model.addon_result(&src, false, tr::t(self.lang, key).to_string());
        }
        if let Some(pg) = goto {
            self.page = pg;
        }
        self.actions.extend(d.actions);
    }

    /// Save the folder list and rescan once, however many addons changed in this frame.
    fn rescan_after_addons(&mut self) {
        for a in [Action::SavePrefs, Action::RescanMods] {
            if !self.actions.contains(&a) {
                self.actions.push(a);
            }
        }
    }

    fn shortcuts(&mut self, ctx: &egui::Context) {
        let presses: Vec<(Key, egui::Modifiers)> = ctx.input(|i| {
            i.events
                .iter()
                .filter_map(|e| match e {
                    egui::Event::Key {
                        key,
                        pressed: true,
                        repeat: false,
                        modifiers,
                        ..
                    } => Some((*key, *modifiers)),
                    _ => None,
                })
                .collect()
        });
        for (key, m) in presses {
            if let Some(cmd) = self.forms.capture {
                if key == Key::Escape {
                    self.forms.capture = None;
                    continue;
                }
                match keys::Combo::from_event(key, m) {
                    Some(combo) => {
                        self.forms.capture = None;
                        match self.keys.set(cmd, combo) {
                            Ok(()) => {
                                self.forms.capture_note = None;
                                self.actions.push(Action::SavePrefs);
                            }
                            Err(other) => {
                                self.forms.capture_note = Some((
                                    cmd,
                                    tr::tf(
                                        self.lang,
                                        "app.keys.conflict",
                                        &[&combo.text(), t(self.lang, other.label_key())],
                                    ),
                                ))
                            }
                        }
                    }
                    None => {
                        self.forms.capture_note =
                            Some((cmd, t(self.lang, "app.keys.needModifier").to_string()))
                    }
                }
                continue;
            }
            if key == Key::Escape && m.is_none() {
                self.back();
                continue;
            }
            let Some(cmd) = self.keys.hit(key, m) else {
                continue;
            };
            match cmd {
                keys::Cmd::Play => self.page = Page::Play,
                keys::Cmd::Sessions => self.page = Page::Sessions,
                keys::Cmd::Mods => self.page = Page::Mods,
                keys::Cmd::Server => self.page = Page::Server,
                keys::Cmd::Compat => self.page = Page::Compat,
                keys::Cmd::Docs => self.page = Page::Docs,
                keys::Cmd::Settings => self.page = Page::Settings,
                keys::Cmd::Help => self.page = Page::Help,
                keys::Cmd::Reload => self.actions.push(Action::Reload),
                keys::Cmd::OpenPreset => {
                    self.page = Page::Mods;
                    self.actions.push(Action::PickPreset);
                }
                keys::Cmd::CopyInvite => {
                    if let Some(inv) = self.model.invite() {
                        ctx.copy_text(inv);
                        self.model.toast =
                            Some(model::Toast::new(t(self.lang, "app.invite.copied"), false));
                    }
                }
            }
        }
    }
    /// Escape: a dialog closes itself (egui::Modal); then the open detail goes back to its list.
    fn back(&mut self) {
        if self.model.admin.modal.is_some() {
            return;
        }
        match self.page {
            Page::Mods if self.forms.mod_open.is_some() => self.forms.mod_open = None,
            Page::Sessions if self.forms.adm_detail => self.forms.adm_detail = false,
            Page::Play if self.forms.mission_list => self.forms.mission_list = false,
            Page::Help if self.forms.report_open => self.forms.report_open = false,
            Page::Help if self.forms.licence_open => self.forms.licence_open = false,
            _ => {}
        }
    }

    fn play_prefs(&self) -> std::collections::BTreeMap<String, String> {
        let f = &self.forms;
        let mut m = std::collections::BTreeMap::new();
        m.insert(
            "kind".into(),
            match f.play_kind {
                PlayKind::Host => "host",
                PlayKind::Join => "join",
                PlayKind::Alone => "alone",
            }
            .into(),
        );
        m.insert(
            "hostMode".into(),
            match f.host_mode {
                HostMode::Lan => "lan",
                HostMode::Tunnel => "tunnel",
                HostMode::Forward => "forward",
                HostMode::Shared => "shared",
            }
            .into(),
        );
        m.insert(
            "edenKind".into(),
            match f.eden_kind {
                EdenKind::Terrain => "terrain",
                EdenKind::Mission => "mission",
            }
            .into(),
        );
        if crate::core::game::world_ok(&f.eden_world) {
            m.insert("world".into(), f.eden_world.clone());
        }
        m.insert(
            "visibility".into(),
            if f.host_public { "public" } else { "private" }.into(),
        );
        m
    }

    pub fn restore_play(&mut self, saved: &std::collections::BTreeMap<String, String>) {
        let f = &mut self.forms;
        match saved.get("kind").map(String::as_str) {
            Some("join") => f.play_kind = PlayKind::Join,
            Some("alone") => f.play_kind = PlayKind::Alone,
            _ => {}
        }
        match saved.get("hostMode").map(String::as_str) {
            Some("tunnel") => f.host_mode = HostMode::Tunnel,
            Some("forward") => f.host_mode = HostMode::Forward,
            Some("shared") => f.host_mode = HostMode::Shared,
            _ => {}
        }
        if saved.get("edenKind").map(String::as_str) == Some("mission") {
            f.eden_kind = EdenKind::Mission;
        }
        match saved.get("visibility").map(String::as_str) {
            Some("private") => f.host_public = false,
            Some("public") => f.host_public = true,
            _ => {}
        }
        if let Some(w) = saved
            .get("world")
            .filter(|w| crate::core::game::world_ok(w))
        {
            f.eden_world = w.clone();
        }
    }

    fn rail(&mut self, ui: &mut Ui, p: &Palette, wide: bool) {
        let l = self.lang;
        let bottom = ui.max_rect().bottom();
        ui.horizontal(|ui| {
            ui.spacing_mut().item_spacing.x = widgets::S3;
            if !wide {
                ui.add_space((ui.available_width() - 28.0) / 2.0);
            } else {
                ui.add_space(6.0);
            }
            let (r, resp) = ui.allocate_exact_size(Vec2::new(28.0, 28.0), Sense::hover());
            resp.widget_info(|| WidgetInfo::labeled(egui::Role::Image, true, "EEM"));
            match self.logo.as_ref() {
                Some(tex) => {
                    ui.painter().image(
                        tex.id(),
                        r,
                        egui::Rect::from_min_max(egui::pos2(0.0, 0.0), egui::pos2(1.0, 1.0)),
                        Color32::WHITE,
                    );
                }
                None => {
                    ui.painter().rect_filled(
                        r,
                        CornerRadius::same(theme::RADIUS_SM as u8),
                        c(p.ink),
                    );
                }
            }
            if wide {
                ui.vertical(|ui| {
                    ui.spacing_mut().item_spacing.y = 0.0;
                    ui.label(
                        RichText::new("EEM")
                            .font(semibold(theme::TYPE_BODY))
                            .color(c(p.ink)),
                    );
                    ui.label(
                        RichText::new(t(l, "app.brand.tag"))
                            .size(theme::TYPE_MICRO)
                            .color(c(p.ink_3)),
                    );
                });
            }
        });
        ui.add_space(widgets::S4);
        ui.spacing_mut().item_spacing.y = layout::RAIL_GAP;
        for pg in Page::ALL {
            let hint = self.keys.text(pg.cmd());
            if nav_item(ui, p, pg, pg.label(l), self.page == pg, &hint, wide) {
                self.page = pg;
            }
        }
        // The foot, top to bottom so Tab goes the same way: the status rows (one fact each, a state
        // word, never only a colour), a quiet rule, language and theme, then the version and Support
        // in small muted text. Whatever does not fit a short window goes behind one "More" cell at
        // the bottom instead of overlapping the nav.
        let rows = self.status_rows();
        let gap = layout::RAIL_GAP;
        let cell_h = if wide { layout::MIN_TARGET } else { layout::RAIL_CELL };
        let sep_h = widgets::S3;
        let w_in = ui.available_width();
        let laid: Vec<StatusLaid> = if wide { rows.iter().map(|r| lay_status(ui, p, r, w_in)).collect() } else { Vec::new() };
        let status_h = if wide { laid.iter().map(|x| x.h).sum::<f32>() + gap * laid.len().saturating_sub(1) as f32 } else { cell_h };
        // Status, display (with its rule when open), the foot line.
        let foot_h = if wide && !self.foot_fits(ui, w_in) { 2.0 * cell_h + gap } else { cell_h };
        let heights = [status_h, if wide { sep_h + gap + cell_h } else { cell_h }, foot_h];
        let room = bottom - ui.cursor().top() - widgets::S2 - sep_h - gap;
        let mut shown = [false; 3];
        let mut used = 0.0;
        for i in 0..3 {
            let more = if i < 2 { cell_h + gap } else { 0.0 };
            if used + heights[i] + gap + more <= room {
                used += heights[i] + gap;
                shown[i] = true;
            } else {
                break;
            }
        }
        let hidden: Vec<usize> = (0..3).filter(|i| !shown[*i]).collect();
        if !hidden.is_empty() {
            used += cell_h + gap;
        }
        let top = (bottom - used - sep_h).max(ui.cursor().top());
        let area = egui::Rect::from_min_max(egui::pos2(ui.max_rect().left(), top), egui::pos2(ui.max_rect().right(), bottom));
        let mut go: Option<Action> = None;
        let mut lang = self.lang;
        let mut theme_pick = self.theme;
        ui.scope_builder(egui::UiBuilder::new().max_rect(area).layout(Layout::top_down(Align::Min)), |ui| {
            ui.spacing_mut().item_spacing.y = gap;
            rail_rule(ui, p, sep_h);
            if shown[0] {
                if wide {
                    for (r, x) in rows.iter().zip(&laid) {
                        if status_block(ui, p, l, r, x).clicked() {
                            go = Some(r.go.clone());
                        }
                    }
                } else {
                    let worst = rows
                        .iter()
                        .map(|r| r.tone)
                        .find(|t| *t == Tone::Bad)
                        .or_else(|| rows.iter().map(|r| r.tone).find(|t| *t == Tone::Warn))
                        .unwrap_or_else(|| rows.last().map(|r| r.tone).unwrap_or(Tone::Neutral));
                    let tip = rows.iter().map(|r| r.spoken()).collect::<Vec<_>>().join("\n");
                    let r = rail_cell(ui, p, "status", &tip, Some(worst), false);
                    egui::Popup::menu(&r)
                        .align(egui::RectAlign::RIGHT_END)
                        .gap(widgets::S2)
                        .show(|ui| {
                            ui.set_min_width(240.0);
                            ui.set_max_width(240.0);
                            status_list(ui, p, l, &rows, &self.model.version, &mut go);
                        });
                }
            }
            if shown[1] {
                if wide {
                    rail_rule(ui, p, sep_h);
                    display_row(ui, p, l, &mut lang, &mut theme_pick);
                } else {
                    let tip = format!(
                        "{}: {} · {}: {}",
                        t(l, "app.rail.lang"),
                        crate::gen::i18n::LANG_NAMES.get(l).copied().unwrap_or(""),
                        t(l, "app.rail.theme"),
                        t(l, theme_key(theme_pick))
                    );
                    let r = rail_cell(ui, p, theme_pick.icon(), &tip, None, false);
                    egui::Popup::menu(&r)
                        .align(egui::RectAlign::RIGHT_END)
                        .gap(widgets::S2)
                        .show(|ui| {
                            ui.set_min_width(200.0);
                            ui.set_max_width(200.0);
                            display_menu(ui, p, l, &mut lang, &mut theme_pick);
                        });
                }
            }
            if shown[2] {
                if wide {
                    if let Some(a) = self.foot_line(ui, p) {
                        go = Some(a);
                    }
                } else if rail_cell(ui, p, "heart", t(l, "app.support.short"), None, false)
                    .on_hover_text(t(l, "app.support.hint"))
                    .clicked()
                {
                    go = Some(Action::OpenUrl(SUPPORT_URL.into()));
                }
            }
            if !hidden.is_empty() {
                let r = rail_cell(ui, p, "more", t(l, "app.rail.more"), None, wide);
                egui::Popup::menu(&r)
                    .align(egui::RectAlign::RIGHT_END)
                    .gap(widgets::S2)
                    .show(|ui| {
                        ui.set_min_width(240.0);
                        ui.set_max_width(240.0);
                        for i in &hidden {
                            match i {
                                0 => status_list(ui, p, l, &rows, &self.model.version, &mut go),
                                1 => display_menu(ui, p, l, &mut lang, &mut theme_pick),
                                _ => {
                                    if support_row(ui, p, l, true).clicked() {
                                        go = Some(Action::OpenUrl(SUPPORT_URL.into()));
                                    }
                                }
                            }
                        }
                    });
            }
        });
        if lang != self.lang || theme_pick != self.theme {
            self.lang = lang;
            self.theme = theme_pick;
            self.actions.push(Action::SavePrefs);
        }
        if let Some(a) = go {
            if matches!(a, Action::Go(_) | Action::OpenUrl(_)) {
                egui::Popup::close_all(ui.ctx());
            }
            self.actions.push(a);
        }
    }

    /// The rail's status rows (rail_status), from what the app watches now.
    fn status_rows(&self) -> Vec<RailState> {
        rail_status(&self.model, self.lang)
    }

    /// The open rail's last line: the version (to Help, marked when a newer release was found) on the
    /// left, Support EEM on the right, both small and muted so they never compete with the status.
    /// Whether the version and Support EEM fit side by side, whole, in `w`.
    fn foot_fits(&self, ui: &Ui, w: f32) -> bool {
        let f = egui::FontId::proportional(theme::TYPE_SMALL);
        let need = |s: &str| (widgets::text_width(ui, s, f.clone()) + 19.0).max(layout::MIN_TARGET);
        need(&self.model.version) + need(t(self.lang, "app.support.short")) <= w
    }

    fn foot_line(&self, ui: &mut Ui, p: &Palette) -> Option<Action> {
        let l = self.lang;
        let mut go = None;
        if !self.foot_fits(ui, ui.available_width()) {
            // A long translation: one per line rather than cut.
            let w = ui.available_width();
            let v = foot_link(ui, p, &self.model.version, None, w).on_hover_text(t(l, "app.rail.version.hint"));
            v.widget_info(|| WidgetInfo::labeled(egui::Role::Link, true, &tr::tf(l, "app.rail.version", &[&self.model.version])));
            if v.clicked() {
                go = Some(Action::Go(Page::Help));
            }
            if support_row(ui, p, l, false).clicked() {
                go = Some(Action::OpenUrl(SUPPORT_URL.into()));
            }
            return go;
        }
        ui.allocate_ui_with_layout(Vec2::new(ui.available_width(), layout::MIN_TARGET), Layout::left_to_right(Align::Center), |ui| {
            ui.spacing_mut().item_spacing.x = 0.0;
            let newer = match &self.model.update {
                Some(Ok((v, plan))) if *plan != crate::core::update::Plan::Current => Some(tr::tf(l, "app.update.available", &[v])),
                _ => None,
            };
            // The version keeps at most half the row; Support EEM gets what is left.
            let half = (ui.available_width() / 2.0).floor();
            let v = foot_link(ui, p, &self.model.version, None, half).on_hover_text(newer.clone().unwrap_or_else(|| t(l, "app.rail.version.hint").into()));
            if newer.is_some() {
                widgets::state_mark(ui.painter(), egui::pos2(v.rect.right() - 4.0, v.rect.center().y - 6.0), 3.0, Tone::Info, p, None);
            }
            let spoken = match &newer {
                Some(n) => format!("{}. {}", tr::tf(l, "app.rail.version", &[&self.model.version]), n),
                None => tr::tf(l, "app.rail.version", &[&self.model.version]),
            };
            v.widget_info(|| WidgetInfo::labeled(egui::Role::Link, true, &spoken));
            if v.clicked() {
                go = Some(Action::Go(Page::Help));
            }
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if support_row(ui, p, l, false).clicked() {
                    go = Some(Action::OpenUrl(SUPPORT_URL.into()));
                }
            });
        });
        go
    }

    fn play_bar(&mut self, ui: &mut Ui, p: &'static Palette, width: f32) {
        let logo = self.logo.as_ref().map(|t| t.id());
        let mut cx = Ctx {
            p,
            l: self.lang,
            m: &mut self.model,
            f: &mut self.forms,
            out: &mut self.actions,
            width,
            lang: &mut self.lang,
            theme: &mut self.theme,
            keys: &mut self.keys,
            logo,
        };
        pages::play_bar(ui, &mut cx);
    }

    fn page_body(&mut self, ui: &mut Ui, p: &'static Palette, width: f32) {
        let l = self.lang;
        let page = self.page;
        let logo = self.logo.as_ref().map(|t| t.id());
        let mut cx = Ctx {
            p,
            l,
            m: &mut self.model,
            f: &mut self.forms,
            out: &mut self.actions,
            width,
            lang: &mut self.lang,
            theme: &mut self.theme,
            keys: &mut self.keys,
            logo,
        };
        match page {
            Page::Play => pages::play(ui, &mut cx),
            Page::Sessions => admin_view::page(ui, &mut cx),
            Page::Mods => pages::mods(ui, &mut cx),
            Page::Server => pages::server(ui, &mut cx),
            Page::Compat => pages::compat(ui, &mut cx),
            Page::Docs => docs_view::page(ui, &mut cx),
            Page::Settings => pages::settings(ui, &mut cx),
            Page::Help => pages::help(ui, &mut cx),
        }
        if self.lang != l {
            self.actions.push(Action::SavePrefs);
        }
    }

    /// Files dragged over the window, whatever the page: one line says what dropping them does.
    fn drop_overlay(&mut self, ctx: &egui::Context, p: &Palette) {
        if !self.forms.files_hover {
            return;
        }
        egui::Area::new(egui::Id::unique("drop-hint"))
            .anchor(egui::Align2::CENTER_TOP, Vec2::new(0.0, widgets::S5))
            .interactable(false)
            .order(egui::Order::Foreground)
            .show(ctx, |ui| {
                Frame::new()
                    .fill(c(p.surface))
                    .stroke(Stroke::new(2.0, c(p.accent)))
                    .corner_radius(CornerRadius::same(crate::gen::theme::RADIUS_MD as u8))
                    .inner_margin(Margin::symmetric(18, 12))
                    .show(ui, |ui| {
                        ui.label(RichText::new(t(self.lang, "app.addons.dropNow")).color(c(p.ink)));
                    });
            });
    }

    /// The one-time licence notice: what the licence gives and does not, the way to read it, and OK.
    /// Not an acceptance: closing it any way (OK, Escape, a click outside) counts as seen.
    fn licence_notice(&mut self, ctx: &egui::Context, p: &Palette) {
        if !self.model.licence_pending || self.model.admin.modal.is_some() {
            return;
        }
        let l = self.lang;
        let mut view = false;
        let mut ok = false;
        let frame = Frame::new()
            .fill(c(p.surface))
            .stroke(Stroke::new(1.0, c(p.rule_2)))
            .corner_radius(CornerRadius::same(crate::gen::theme::RADIUS_MD as u8))
            .inner_margin(Margin::same(20));
        let resp = egui::Modal::new(egui::Id::unique("licence-notice")).frame(frame).show(ctx, |ui| {
            ui.set_width(440.0f32.min(ctx.content_rect().width() - 48.0));
            ui.spacing_mut().item_spacing.y = widgets::S3;
            ui.label(RichText::new(t(l, "app.licence.notice.title")).font(semibold(crate::gen::theme::TYPE_TITLE)).color(c(p.ink)));
            ui.add(egui::Label::new(RichText::new(t(l, "app.licence.notice.body")).color(c(p.ink_2))).wrap());
            ui.horizontal(|ui| {
                ui.spacing_mut().item_spacing.x = widgets::S2;
                let r = widgets::primary(ui, p, t(l, "app.licence.ok"), true);
                if !r.has_focus() && !ui.ctx().memory(|m| m.focused().is_some()) {
                    r.request_focus();
                }
                ok = r.clicked();
                view = widgets::secondary(ui, p, t(l, "app.licence.view"), true).clicked();
            });
        });
        if ctx.input(|i| i.key_pressed(egui::Key::Enter)) {
            ok = true;
        }
        if view {
            self.page = Page::Help;
            self.forms.licence_open = true;
        }
        if ok || view || resp.should_close() {
            self.actions.push(Action::LicenceSeen);
        }
    }

    /// What the job thread is doing, as a quiet pill at the bottom of the window.
    fn busy_pill(&mut self, ctx: &egui::Context, p: &Palette) {
        let Some(text) = self.model.busy.clone() else {
            return;
        };
        // Play shows it in its action bar, next to the button that started it.
        if self.page == Page::Play {
            return;
        }
        egui::Area::new(egui::Id::unique("busy"))
            .anchor(egui::Align2::CENTER_BOTTOM, Vec2::new(0.0, -widgets::S4))
            .interactable(false)
            .show(ctx, |ui| {
                Frame::new()
                    .fill(c(p.surface))
                    .stroke(Stroke::new(1.0, c(p.rule_2)))
                    .corner_radius(CornerRadius::same(255))
                    .inner_margin(Margin::symmetric(14, 8))
                    .show(ui, |ui| {
                        ui.horizontal(|ui| {
                            ui.spacing_mut().item_spacing.x = widgets::S2;
                            ui.add(egui::Spinner::new().size(12.0).color(c(p.ink_2)));
                            ui.label(RichText::new(text).size(theme::TYPE_SMALL).color(c(p.ink)));
                        });
                    });
            });
    }

    fn toast(&mut self, ctx: &egui::Context, p: &Palette) {
        let now = ctx.input(|i| i.time);
        let Some(tst) = self.model.toast.as_mut() else {
            return;
        };
        if tst.at < 0.0 {
            tst.at = now;
        }
        let life = if tst.undo.is_some() { 8.0 } else { 5.0 };
        if now - tst.at > life {
            self.model.toast = None;
            return;
        }
        ctx.request_repaint_after(std::time::Duration::from_secs_f64(
            (life - (now - tst.at)).max(0.05),
        ));
        let text = tst.text.clone();
        let bad = tst.bad;
        let has_undo = tst.undo.is_some();
        let undo_label = t(self.lang, "app.common.undo");
        let mut undo = false;
        let mut close = false;
        egui::Area::new(egui::Id::unique("toast"))
            .anchor(
                egui::Align2::RIGHT_BOTTOM,
                Vec2::new(-widgets::S5, -widgets::S5),
            )
            .show(ctx, |ui| {
                Frame::new()
                    .fill(c(p.ink))
                    .corner_radius(CornerRadius::same(theme::RADIUS_MD as u8))
                    .inner_margin(Margin {
                        left: 14,
                        right: 8,
                        top: 8,
                        bottom: 8,
                    })
                    .shadow(ui.visuals().popup_shadow)
                    .show(ui, |ui| {
                        ui.set_max_width(440.0);
                        ui.horizontal(|ui| {
                            ui.spacing_mut().item_spacing.x = widgets::S3;
                            if bad {
                                widgets::dot(ui, p, Tone::Bad);
                            }
                            ui.add(
                                egui::Label::new(
                                    RichText::new(text).size(theme::TYPE_SMALL).color(c(p.bg)),
                                )
                                .wrap(),
                            );
                            if has_undo {
                                let r = ui.add(
                                    egui::Button::new(
                                        RichText::new(undo_label)
                                            .size(theme::TYPE_SMALL)
                                            .strong()
                                            .color(c(p.bg)),
                                    )
                                    .frame(false)
                                    .min_size(Vec2::new(0.0, widgets::CTL_SM)),
                                );
                                if r.clicked() {
                                    undo = true;
                                }
                            }
                            let x = ui.add(
                                egui::Button::new(
                                    RichText::new("×")
                                        .size(theme::TYPE_BODY)
                                        .color(mix(p.bg, p.ink, 0.7)),
                                )
                                .frame(false)
                                .min_size(Vec2::new(widgets::CTL_SM, widgets::CTL_SM)),
                            );
                            x.widget_info(|| {
                                WidgetInfo::labeled(
                                    egui::Role::Button,
                                    true,
                                    t(self.lang, "app.common.dismiss"),
                                )
                            });
                            if x.clicked() {
                                close = true;
                            }
                        });
                    });
            });
        // Undo puts back the whole mod list as it was before the change, then saves it.
        if undo {
            if let Some(before) = self.model.toast.take().and_then(|t| t.undo) {
                self.model.mods = before;
                self.actions.push(Action::SaveMods);
            }
        } else if close {
            self.model.toast = None;
        }
    }
}

fn nav_item(
    ui: &mut Ui,
    p: &Palette,
    page: Page,
    label: &str,
    selected: bool,
    hint: &str,
    wide: bool,
) -> bool {
    let h = if wide {
        layout::RAIL_ROW
    } else {
        layout::RAIL_CELL
    };
    let (rect, resp) = ui.allocate_exact_size(Vec2::new(ui.available_width(), h), Sense::click());
    resp.widget_info(|| WidgetInfo::selected(egui::Role::Tab, true, selected, label));
    let hover = ui
        .ctx()
        .animate_bool_with_time(resp.id, resp.hovered() && !selected, 0.12);
    let fill = if selected {
        c(p.sunken)
    } else {
        Color32::from(mix(p.bg, p.sunken, 1.0 - hover))
    };
    let pt = ui.painter();
    pt.rect_filled(rect, CornerRadius::same(theme::RADIUS_SM as u8), fill);
    if resp.has_focus() {
        pt.rect_stroke(
            rect.shrink(1.0),
            CornerRadius::same(theme::RADIUS_SM as u8),
            Stroke::new(1.5, c(p.accent)),
            egui::StrokeKind::Inside,
        );
    }
    let ink = c(if selected { p.ink } else { p.ink_2 });
    widgets::icon(ui, rail_icon_rect(rect, wide), page.slug(), ink);
    if wide {
        let font = if selected {
            semibold(theme::TYPE_BODY)
        } else {
            egui::FontId::proportional(theme::TYPE_BODY)
        };
        ui.painter().text(
            rect.left_center() + Vec2::new(38.0, 0.0),
            egui::Align2::LEFT_CENTER,
            label,
            font,
            ink,
        );
        if resp.hovered() {
            ui.painter().text(
                rect.right_center() - Vec2::new(10.0, 0.0),
                egui::Align2::RIGHT_CENTER,
                hint,
                egui::FontId::proportional(theme::TYPE_MICRO),
                c(p.ink_3),
            );
        }
    }
    let resp = if wide {
        resp
    } else {
        resp.on_hover_text(format!("{}  ·  {}", label, hint))
    };
    resp.clicked()
}

/// Where a rail icon sits: on the 20 px column of the expanded rail, or centred in the collapsed cell.
fn rail_icon_rect(cell: egui::Rect, wide: bool) -> egui::Rect {
    let center = if wide {
        egui::pos2(cell.left() + 20.0, cell.center().y)
    } else {
        cell.center()
    };
    egui::Rect::from_center_size(center, Vec2::splat(layout::RAIL_ICON))
}

/// One rail cell: the nav item's size and icon column, with an optional state badge on the icon.
fn rail_cell(
    ui: &mut Ui,
    p: &Palette,
    icon: &str,
    label: &str,
    badge: Option<Tone>,
    wide: bool,
) -> egui::Response {
    let h = if wide {
        layout::MIN_TARGET
    } else {
        layout::RAIL_CELL
    };
    let (rect, resp) = ui.allocate_exact_size(Vec2::new(ui.available_width(), h), Sense::click());
    resp.widget_info(|| WidgetInfo::labeled(egui::Role::Button, true, label));
    let open = egui::Popup::is_id_open(ui.ctx(), egui::Popup::default_response_id(&resp));
    if resp.hovered() || open {
        ui.painter().rect_filled(
            rect,
            CornerRadius::same(theme::RADIUS_SM as u8),
            c(p.sunken),
        );
    }
    if resp.has_focus() {
        ui.painter().rect_stroke(
            rect.shrink(1.0),
            CornerRadius::same(theme::RADIUS_SM as u8),
            Stroke::new(1.5, c(p.accent)),
            egui::StrokeKind::Inside,
        );
    }
    let ir = rail_icon_rect(rect, wide);
    widgets::icon(ui, ir, icon, c(p.ink_2));
    if let Some(tone) = badge {
        let bg = if resp.hovered() || open {
            p.sunken
        } else {
            p.bg
        };
        widgets::state_mark(
            ui.painter(),
            ir.right_top() + Vec2::new(-1.0, 2.0),
            4.5,
            tone,
            p,
            Some(bg),
        );
    }
    if wide {
        ui.painter().text(
            rect.left_center() + Vec2::new(38.0, 0.0),
            egui::Align2::LEFT_CENTER,
            label,
            egui::FontId::proportional(theme::TYPE_SMALL),
            c(p.ink_2),
        );
        resp.on_hover_cursor(egui::CursorIcon::PointingHand)
    } else {
        resp.on_hover_text(label)
            .on_hover_cursor(egui::CursorIcon::PointingHand)
    }
}

/// A small text link of the rail's foot, never wider than `max_w`: past it the text is cut with an
/// ellipsis and shown whole on hover, so a long translation or a wide font cannot push it onto its neighbour.
fn foot_link(ui: &mut Ui, p: &Palette, text: &str, icon: Option<&str>, max_w: f32) -> egui::Response {
    let font = egui::FontId::proportional(theme::TYPE_SMALL);
    let iw = if icon.is_some() { 18.0 } else { 0.0 };
    let max_w = max_w.max(layout::MIN_TARGET);
    // 11 px in: the text starts on the left edge of the rail's icons above it.
    let galley = widgets::one_line(ui, text, font, c(p.ink_3), max_w - iw - 19.0);
    let elided = galley.elided;
    let (rect, resp) = ui.allocate_exact_size(
        Vec2::new(
            (galley.size().x + iw + 19.0).clamp(layout::MIN_TARGET, max_w),
            layout::MIN_TARGET,
        ),
        Sense::click(),
    );
    let resp = if elided { resp.on_hover_text(text) } else { resp };
    // Muted: the foot never competes with the status above it.
    let col = c(if resp.hovered() { p.ink } else { p.ink_3 });
    let mut x = rect.left() + 11.0;
    if let Some(ic) = icon {
        widgets::icon(
            ui,
            egui::Rect::from_center_size(egui::pos2(x + 6.0, rect.center().y), Vec2::splat(13.0)),
            ic,
            col,
        );
        x += iw;
    }
    let pos = egui::pos2(x, rect.center().y - galley.size().y / 2.0);
    let w = galley.size().x;
    let gh = galley.size().y;
    ui.painter().galley(pos, galley, col);
    if resp.hovered() {
        ui.painter()
            .hline(x..=x + w, pos.y + gh, Stroke::new(1.0, col));
    }
    if resp.has_focus() {
        ui.painter().rect_stroke(
            rect,
            CornerRadius::same(theme::RADIUS_SM as u8),
            Stroke::new(1.5, c(p.accent)),
            egui::StrokeKind::Inside,
        );
    }
    resp.on_hover_cursor(egui::CursorIcon::PointingHand)
}

fn support_row(ui: &mut Ui, p: &Palette, l: usize, full: bool) -> egui::Response {
    let sup = t(l, "app.support.short");
    let r = if full {
        rail_cell(ui, p, "heart", sup, None, true)
    } else {
        let max_w = ui.available_width();
        foot_link(ui, p, sup, None, max_w)
    };
    r.widget_info(|| WidgetInfo::labeled(egui::Role::Link, true, sup));
    r.on_hover_text(t(l, "app.support.hint"))
}

/// One status row of the rail: what it is, its state in words (colour alone says nothing), an
/// optional tag (the session's Public or Private), and the page that manages it.
#[derive(Clone, Debug, PartialEq)]
pub struct RailState {
    pub tone: Tone,
    pub key: String,
    pub value: String,
    pub tag: Option<String>,
    pub go: Action,
}

impl RailState {
    /// "Session: Operation Harbor, Private": what a screen reader says and the collapsed rail's hover text.
    pub fn spoken(&self) -> String {
        match &self.tag {
            Some(tag) => format!("{}: {}, {}", self.key, self.value, tag),
            None => format!("{}: {}", self.key, self.value),
        }
    }
}

/// The rail's status, one fact per row, from the signals the app already watches: the session
/// (model::session_line: this PC's server runs and lists it with someone in it, so it goes when the
/// session ends or the game closes), the game (the process watch), and this PC's server (hosting.json:
/// its state, its port, and who started it).
pub fn rail_status(m: &model::Model, l: usize) -> Vec<RailState> {
    let mut rows = Vec::new();
    rows.push(match m.session_line() {
        Some(name) => RailState {
            tone: Tone::Info,
            key: t(l, "app.rail.session").into(),
            value: name,
            tag: m.session_public().map(|public| t(l, if public { "app.host.public" } else { "app.host.private" }).to_string()),
            go: Action::Go(Page::Sessions),
        },
        None => RailState { tone: Tone::Neutral, key: t(l, "app.rail.session").into(), value: t(l, "app.rail.session.none").into(), tag: None, go: Action::Go(Page::Sessions) },
    });
    if m.platform_arma {
        let (tone, k, page) = if m.arma.running {
            (Tone::Ok, "app.rail.arma.running", Page::Play)
        } else if m.arma.dir.is_some() {
            (Tone::Neutral, "app.rail.arma.idle", Page::Play)
        } else {
            // Not found: the Arma folder is chosen in Settings.
            (Tone::Warn, "app.rail.arma.missing", Page::Settings)
        };
        rows.push(RailState { tone, key: t(l, "app.rail.arma").into(), value: t(l, k).into(), tag: None, go: Action::Go(page) });
    }
    let port = m.hosting.server.port.to_string();
    let (tone, value) = if !m.loaded {
        (Tone::Neutral, t(l, "app.rail.loading").to_string())
    } else if m.hosting_stale {
        (Tone::Warn, t(l, "app.state.stale").to_string())
    } else {
        match m.hosting.server.state.as_str() {
            "running" if m.hosting.owner == "game" => (Tone::Ok, t(l, "app.rail.server.game").to_string()),
            "running" => (Tone::Ok, t(l, "app.rail.server.here").to_string()),
            "starting" => (Tone::Info, t(l, "app.state.starting").to_string()),
            "error" => (Tone::Bad, t(l, "app.state.error").to_string()),
            _ => (Tone::Neutral, t(l, "app.state.stopped").to_string()),
        }
    };
    // The port as the row's tag, so the state reads in full on one line.
    let tag = m.server_running().then(|| tr::tf(l, "app.rail.port", &[&port]));
    rows.push(RailState { tone, key: t(l, "app.rail.server").into(), value, tag, go: Action::Go(Page::Server) });
    rows
}

/// A status row laid out for a width: its parts and its height, measured before anything is placed.
struct StatusLaid {
    key: std::sync::Arc<egui::Galley>,
    value: std::sync::Arc<egui::Galley>,
    tag: Option<std::sync::Arc<egui::Galley>>,
    /// The tag goes on a line of its own under the state when it would cut the name beside it.
    tag_below: bool,
    h: f32,
}

/// Text starts here in every rail row, nav included; marks and icons are centred on ICON_X.
const TEXT_X: f32 = 38.0;
const ICON_X: f32 = 20.0;
const ROW_PAD: f32 = 6.0;

fn lay_status(ui: &Ui, p: &Palette, r: &RailState, w: f32) -> StatusLaid {
    let small = egui::FontId::proportional(theme::TYPE_SMALL);
    let tag = r.tag.as_ref().map(|s| ui.painter().layout_no_wrap(s.clone(), egui::FontId::proportional(theme::TYPE_MICRO), c(p.ink_2)));
    let tag_w = tag.as_ref().map(|g| g.size().x + 12.0 + widgets::S2).unwrap_or(0.0);
    let text_w = (w - TEXT_X - 8.0).max(20.0);
    let tag_below = tag.is_some() && widgets::text_width(ui, &r.key, small.clone()) + tag_w > text_w;
    let key_room = if tag_below { text_w } else { (text_w - tag_w).max(0.0) };
    let key = widgets::one_line(ui, &r.key, small.clone(), c(p.ink_3), key_room);
    let value = two_lines(ui, &r.value, small, c(p.ink), text_w);
    let below = match (&tag, tag_below) {
        (Some(g), true) => g.size().y + 4.0 + widgets::S1,
        _ => 0.0,
    };
    let h = (ROW_PAD + key.size().y + 2.0 + value.size().y + below + ROW_PAD).max(layout::MIN_TARGET);
    StatusLaid { key, value, tag, tag_below, h }
}

/// `text` wrapped at word boundaries on at most two lines; past that, the middle gives way
/// ("Operation Harbor – Nig…ld exercise") and the row's hover text carries it whole.
fn two_lines(ui: &Ui, text: &str, font: egui::FontId, col: Color32, w: f32) -> std::sync::Arc<egui::Galley> {
    let lay = |s: String| ui.painter().layout(s, font.clone(), col, w);
    let g = lay(text.to_string());
    if g.rows.len() <= 2 {
        return g;
    }
    let chars: Vec<char> = text.chars().collect();
    // Whole words on both sides of the cut when there are any to keep.
    let cut = |keep: usize| -> String {
        let head: String = chars[..keep.div_ceil(2)].iter().collect();
        let tail: String = chars[chars.len() - keep / 2..].iter().collect();
        let head = match head.rfind(' ') {
            Some(i) if i > 0 => head[..i].to_string(),
            _ => head,
        };
        let tail = match tail.find(' ') {
            Some(i) if i + 1 < tail.len() => tail[i + 1..].to_string(),
            _ => tail,
        };
        format!("{} … {}", head.trim_end(), tail.trim_start())
    };
    let (mut lo, mut hi) = (0usize, chars.len());
    while lo < hi {
        let mid = (lo + hi).div_ceil(2);
        if lay(cut(mid)).rows.len() <= 2 {
            lo = mid;
        } else {
            hi = mid - 1;
        }
    }
    lay(cut(lo))
}

/// A quiet horizontal rule across the rail.
fn rail_rule(ui: &mut Ui, p: &Palette, h: f32) {
    let (sep, _) = ui.allocate_exact_size(Vec2::new(ui.available_width(), h), Sense::hover());
    ui.painter().hline(sep.x_range(), sep.center().y, Stroke::new(1.0, c(p.rule)));
}

/// One status row: the mark and the name on the first line (the tag at its end), the state below
/// in full ink. The whole row opens the page that manages it.
fn status_block(ui: &mut Ui, p: &Palette, l: usize, r: &RailState, x: &StatusLaid) -> egui::Response {
    let (rect, resp) = ui.allocate_exact_size(Vec2::new(ui.available_width(), x.h), Sense::click());
    let spoken = r.spoken();
    resp.widget_info(|| WidgetInfo::labeled(egui::Role::Link, true, &spoken));
    let radius = CornerRadius::same(theme::RADIUS_SM as u8);
    if resp.hovered() {
        ui.painter().rect_filled(rect, radius, c(p.sunken));
    }
    if resp.has_focus() {
        ui.painter().rect_stroke(rect.shrink(1.0), radius, Stroke::new(1.5, c(p.accent)), egui::StrokeKind::Inside);
    }
    let y1 = rect.top() + ROW_PAD;
    let line1 = x.key.size().y;
    widgets::state_mark(ui.painter(), egui::pos2(rect.left() + ICON_X, y1 + line1 / 2.0), 4.5, r.tone, p, None);
    ui.painter().galley(egui::pos2(rect.left() + TEXT_X, y1), x.key.clone(), c(p.ink_3));
    if let Some(g) = &x.tag {
        let size = g.size();
        let at = if x.tag_below {
            egui::pos2(rect.left() + TEXT_X, y1 + line1 + 2.0 + x.value.size().y + widgets::S1)
        } else {
            egui::pos2(rect.right() - 8.0 - size.x - 12.0, y1 + line1 / 2.0 - size.y / 2.0 - 2.0)
        };
        let pill = egui::Rect::from_min_size(at, Vec2::new(size.x + 12.0, size.y + 4.0));
        ui.painter().rect_filled(pill, CornerRadius::same(theme::RADIUS_SM as u8), c(if resp.hovered() { p.bg } else { p.sunken }));
        ui.painter().galley(pill.min + Vec2::new(6.0, 2.0), g.clone(), c(p.ink_2));
    }
    ui.painter().galley(egui::pos2(rect.left() + TEXT_X, y1 + line1 + 2.0), x.value.clone(), c(p.ink));
    let page = match &r.go {
        Action::Go(pg) => pg.label(l),
        _ => "",
    };
    let tip = match &r.tag {
        Some(tag) => format!("{}: {} · {}\n{}", r.key, r.value, tag, tr::tf(l, "app.rail.opens", &[page])),
        None => format!("{}: {}\n{}", r.key, r.value, tr::tf(l, "app.rail.opens", &[page])),
    };
    resp.on_hover_text(tip).on_hover_cursor(egui::CursorIcon::PointingHand)
}

/// The status rows as a popover (collapsed rail, or a window too short for them), then the version
/// (to Help, where updates are checked).
fn status_list(ui: &mut Ui, p: &Palette, l: usize, rows: &[RailState], version: &str, go: &mut Option<Action>) {
    ui.spacing_mut().item_spacing.y = layout::RAIL_GAP;
    ui.label(RichText::new(t(l, "app.rail.status")).size(theme::TYPE_MICRO).color(c(p.ink_3)));
    let w = ui.available_width();
    for r in rows {
        let x = lay_status(ui, p, r, w);
        if status_block(ui, p, l, r, &x).clicked() {
            *go = Some(r.go.clone());
        }
    }
    ui.separator();
    let max_w = ui.available_width();
    let v = foot_link(ui, p, &tr::tf(l, "app.rail.version", &[version]), None, max_w).on_hover_text(t(l, "app.rail.version.hint"));
    if v.clicked() {
        *go = Some(Action::Go(Page::Help));
    }
}
fn theme_key(tp: ThemePref) -> &'static str {
    match tp {
        ThemePref::Light => "app.settings.theme.light",
        ThemePref::Dark => "app.settings.theme.dark",
        ThemePref::Auto => "app.settings.theme.auto",
    }
}

/// Language (every language gen/i18n.rs carries, each named in itself) and theme, as a popover.
fn display_menu(ui: &mut Ui, p: &Palette, l: usize, lang: &mut usize, theme_pick: &mut ThemePref) {
    ui.spacing_mut().item_spacing.y = layout::RAIL_GAP;
    ui.label(
        RichText::new(t(l, "app.rail.lang"))
            .size(theme::TYPE_MICRO)
            .color(c(p.ink_3)),
    );
    for i in 0..crate::gen::i18n::LANGS.len() {
        if menu_choice(ui, p, None, &tr::lang_label(i), *lang == i).clicked() {
            *lang = i;
        }
    }
    ui.separator();
    ui.label(
        RichText::new(t(l, "app.rail.theme"))
            .size(theme::TYPE_MICRO)
            .color(c(p.ink_3)),
    );
    theme_button(ui, p, l, theme_pick, true);
}

/// A radio row of a rail popover: optional icon, label, a check mark drawn when chosen.
fn menu_choice(
    ui: &mut Ui,
    p: &Palette,
    icon: Option<&str>,
    label: &str,
    sel: bool,
) -> egui::Response {
    let (rect, resp) = ui.allocate_exact_size(
        Vec2::new(ui.available_width().max(160.0), layout::MIN_TARGET),
        Sense::click(),
    );
    resp.widget_info(|| WidgetInfo::selected(egui::Role::RadioButton, true, sel, label));
    if resp.hovered() || sel {
        ui.painter().rect_filled(
            rect,
            CornerRadius::same(theme::RADIUS_SM as u8),
            c(if sel { p.sunken } else { p.bg }),
        );
    }
    if resp.has_focus() {
        ui.painter().rect_stroke(
            rect.shrink(1.0),
            CornerRadius::same(theme::RADIUS_SM as u8),
            Stroke::new(1.5, c(p.accent)),
            egui::StrokeKind::Inside,
        );
    }
    let ink = c(if sel { p.ink } else { p.ink_2 });
    let mut x = rect.left() + 10.0;
    if let Some(ic) = icon {
        widgets::icon(
            ui,
            egui::Rect::from_center_size(egui::pos2(x + 8.0, rect.center().y), Vec2::splat(16.0)),
            ic,
            ink,
        );
        x += 26.0;
    }
    ui.painter().text(
        egui::pos2(x, rect.center().y),
        egui::Align2::LEFT_CENTER,
        label,
        egui::FontId::proportional(theme::TYPE_SMALL),
        ink,
    );
    if sel {
        let cx = rect.right() - 16.0;
        let cy = rect.center().y;
        ui.painter().add(egui::Shape::line(
            vec![
                egui::pos2(cx - 5.0, cy),
                egui::pos2(cx - 1.5, cy + 3.5),
                egui::pos2(cx + 5.0, cy - 4.0),
            ],
            Stroke::new(1.8, c(p.accent)),
        ));
    }
    resp
}

/// Expanded rail: the language menu (globe, name) and the one theme button on one row.
fn display_row(ui: &mut Ui, p: &Palette, l: usize, lang: &mut usize, theme_pick: &mut ThemePref) {
    ui.allocate_ui_with_layout(
        Vec2::new(ui.available_width(), layout::MIN_TARGET),
        Layout::right_to_left(Align::Center),
        |ui| {
            ui.spacing_mut().item_spacing.x = 0.0;
            theme_button(ui, p, l, theme_pick, false);
            ui.add_space(widgets::S1);
            ui.with_layout(Layout::left_to_right(Align::Center), |ui| {
                let name = crate::gen::i18n::LANG_NAMES.get(l).copied().unwrap_or("");
                let r = rail_cell(ui, p, "globe", name, None, true);
                let r = r.on_hover_text(t(l, "app.rail.lang"));
                egui::Popup::menu(&r)
                    .align(egui::RectAlign::RIGHT_END)
                    .gap(widgets::S2)
                    .show(|ui| {
                        ui.set_min_width(180.0);
                        ui.set_max_width(180.0);
                        for i in 0..crate::gen::i18n::LANGS.len() {
                            if menu_choice(ui, p, None, &tr::lang_label(i), *lang == i).clicked() {
                                *lang = i;
                                ui.close();
                            }
                        }
                    });
            });
        },
    );
}

#[cfg(test)]
mod links {
    use crate::core::game::WORKSHOP_ID;

    #[test]
    fn the_workshop_links_name_the_one_item_id() {
        assert_eq!(super::WORKSHOP_URL, crate::core::game::workshop_url(WORKSHOP_ID));
        assert!(super::STEAM_BUGS_URL.contains(&format!("/discussion/{}/", WORKSHOP_ID)), "{}", super::STEAM_BUGS_URL);
    }
}

#[cfg(test)]
mod theme_tests {
    use super::ThemePref;

    // One button, three modes: each click moves on, three clicks come back, the stored words stay.
    #[test]
    fn the_theme_button_cycles_and_keeps_the_stored_values() {
        let mut t = ThemePref::Light;
        let mut seen = vec![];
        for _ in 0..3 {
            t = t.next();
            seen.push(t.as_str());
        }
        assert_eq!(seen, ["dark", "auto", "light"]);
        for s in ["auto", "light", "dark"] {
            assert_eq!(ThemePref::parse(s).as_str(), s);
        }
        assert!(super::theme_tip(0, ThemePref::Dark).contains("System"), "{}", super::theme_tip(0, ThemePref::Dark));
    }
}

/// One frame of the Arma-exit watch: (launched, seen, exited). `exited` is true once, on the first
/// frame without Arma after a frame with it, for an Arma started from here. Frames before the game
/// process shows up do not count as an exit, and an Arma started by hand is never watched.
pub fn arma_watch(launched: bool, seen: bool, running: bool) -> (bool, bool, bool) {
    if launched && seen && !running {
        return (false, false, true);
    }
    (launched, running && launched, false)
}

#[cfg(test)]
mod arma_watch_tests {
    use super::arma_watch;

    fn run(launched: bool, frames: &[bool]) -> Vec<usize> {
        let (mut l, mut s, mut out) = (launched, false, Vec::new());
        for (i, &r) in frames.iter().enumerate() {
            let (l2, s2, exited) = arma_watch(l, s, r);
            (l, s) = (l2, s2);
            if exited {
                out.push(i);
            }
        }
        out
    }

    #[test]
    fn the_window_comes_back_once_when_our_arma_exits() {
        // Launched: a few frames before the process appears, then it runs, then it exits.
        assert_eq!(run(true, &[false, false, true, true, false, false]), vec![4]);
        // Launched but the game never showed up (refused, crashed at start): no exit, nothing pops.
        assert!(run(true, &[false, false, false]).is_empty());
        // An Arma started by hand is not ours to watch.
        assert!(run(false, &[true, true, false]).is_empty());
        // After the exit the watch is off: a second Arma started by hand does not trigger it.
        assert_eq!(run(true, &[true, false, true, false]), vec![1]);
    }
}


/// What a drop asks for (route_drops).
#[derive(Debug, Default, PartialEq)]
pub struct Drops {
    pub actions: Vec<Action>,
    /// Items refused before anything is read: (path, the i18n key that says why).
    pub refused: Vec<(String, &'static str)>,
    pub go_mods: bool,
    /// A launcher preset is among them: it opens for review on Mods, wherever it was dropped.
    pub preset: bool,
}

impl Drops {
    /// The page a drop lands on: the Compatibility page keeps addons dropped on it (its addons
    /// block lists them, as Mods does); a preset, or a drop anywhere else, goes to Mods.
    pub fn page(&self, now: Page) -> Option<Page> {
        if !self.go_mods {
            return None;
        }
        Some(if now == Page::Compat && !self.preset { Page::Compat } else { Page::Mods })
    }
}

/// Sort dropped paths: the first launcher preset (.html, .htm, .preset2) opens for review, every folder and
/// .zip is an addon to import (the import checks it, as for a picked one), anything else is refused.
pub fn route_drops(files: &[PathBuf]) -> Drops {
    let mut d = Drops::default();
    let mut preset = false;
    for f in files.iter().take(32) {
        let ext = f.extension().map(|x| x.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
        if f.is_dir() || (ext == "zip" && f.is_file()) {
            d.actions.push(Action::ImportAddon(f.clone()));
        } else if ["html", "htm", "preset2"].contains(&ext.as_str()) && f.is_file() {
            if !preset {
                d.actions.push(Action::OpenPreset(f.clone()));
                preset = true;
                d.preset = true;
            }
        } else if !f.exists() {
            d.refused.push((f.to_string_lossy().to_string(), "app.addons.err.notFound"));
        } else {
            d.refused.push((f.to_string_lossy().to_string(), "app.addons.err.kind"));
        }
        d.go_mods = true;
    }
    d
}

#[cfg(test)]
mod drop_tests {
    use super::{route_drops, Action};

    // A drop sorts itself: folders and zips are imports (checked by the import, as a picked one), the
    // first preset opens for review, a missing path or a stray file is refused with its reason.
    #[test]
    fn dropped_files_are_routed_by_what_they_are() {
        let t = std::env::temp_dir().join(format!("eem-native-drop-{}", crate::core::sys::random_hex(4)));
        std::fs::create_dir_all(t.join("@Folder")).unwrap();
        for f in ["pack.ZIP", "a.html", "b.preset2", "notes.txt"] {
            std::fs::write(t.join(f), "x").unwrap();
        }
        let files: Vec<_> = ["@Folder", "pack.ZIP", "a.html", "b.preset2", "notes.txt", "gone.zip"].iter().map(|f| t.join(f)).collect();
        let d = route_drops(&files);
        assert_eq!(
            d.actions,
            vec![Action::ImportAddon(t.join("@Folder")), Action::ImportAddon(t.join("pack.ZIP")), Action::OpenPreset(t.join("a.html"))]
        );
        let why: Vec<&str> = d.refused.iter().map(|r| r.1).collect();
        assert_eq!(why, ["app.addons.err.kind", "app.addons.err.notFound"]);
        assert!(d.go_mods);
        assert_eq!(route_drops(&[]), Default::default());
        // Addons dropped on Compatibility stay there; a preset goes to Mods for review.
        use super::Page;
        assert_eq!(d.page(Page::Compat), Some(Page::Mods), "a preset is among them");
        let addons = route_drops(&files[..2]);
        assert_eq!(addons.page(Page::Compat), Some(Page::Compat));
        assert_eq!(addons.page(Page::Play), Some(Page::Mods));
        assert_eq!(route_drops(&[]).page(Page::Compat), None);
        let _ = std::fs::remove_dir_all(&t);
    }
}
