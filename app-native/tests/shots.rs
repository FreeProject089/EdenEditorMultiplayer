//! Every view rendered offscreen from the fixture state (nothing read from this PC).
//! `cargo test --test shots -- --ignored` writes build/app-native-shots/<page>_<lang>_<theme>_<w>x<h>.png.
//! EEM_SHOTS_SIZES=1280x2400,900x1600 replaces the sizes; EEM_SHOTS_OUT replaces the folder.
use eem_app::ui::{model::Model, App, Page, ThemePref};
use egui_kittest::Harness;

const SIZES: [(f32, f32); 4] = [
    (900.0, 720.0),
    (1280.0, 720.0),
    (1920.0, 1080.0),
    (3440.0, 1440.0),
];

struct Shot(App);
impl eframe::App for Shot {
    fn ui(&mut self, ui: &mut eframe::egui::Ui, _f: &mut eframe::Frame) {
        self.0.show(ui);
    }
}

/// Through eframe, as the real window runs it: no test margin around the views.
fn harness<'a>(w: f32, h: f32, lang: usize, dark: bool) -> Harness<'a, Shot> {
    harness_with(Model::fixture(), w, h, lang, dark)
}

fn harness_with<'a>(model: Model, w: f32, h: f32, lang: usize, dark: bool) -> Harness<'a, Shot> {
    let mut app = App::new(
        model,
        lang,
        if dark {
            ThemePref::Dark
        } else {
            ThemePref::Light
        },
    );
    app.force_dark = Some(dark);
    Harness::builder()
        .with_size(eframe::egui::Vec2::new(w, h))
        .with_pixels_per_point(1.0)
        .build_eframe(|_cc| Shot(app))
}

#[test]
fn every_view_renders_at_the_smallest_size() {
    for lang in 0..eem_app::gen::i18n::LANGS.len() {
        let mut h = harness(900.0, 720.0, lang, false);
        for page in Page::ALL {
            h.state_mut().0.page = page;
            h.run();
        }
    }
}

#[test]
#[ignore]
fn screenshots() {
    let out = match std::env::var("EEM_SHOTS_OUT") {
        Ok(d) if !d.is_empty() => std::path::PathBuf::from(d),
        _ => std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("build")
            .join("app-native-shots"),
    };
    std::fs::create_dir_all(&out).unwrap();
    let custom: Vec<(f32, f32)> = std::env::var("EEM_SHOTS_SIZES")
        .unwrap_or_default()
        .split(',')
        .filter_map(|s| {
            s.trim()
                .split_once('x')
                .and_then(|(a, b)| Some((a.parse().ok()?, b.parse().ok()?)))
        })
        .collect();
    let sizes = if custom.is_empty() {
        SIZES.to_vec()
    } else {
        custom
    };
    for (w, hgt) in sizes {
        for lang in 0..eem_app::gen::i18n::LANGS.len() {
            for dark in [false, true] {
                let mut h = harness(w, hgt, lang, dark);
                for page in Page::ALL {
                    h.state_mut().0.page = page;
                    h.run_steps(4);
                    let img = h.render().expect("render");
                    let name = format!(
                        "{}_{}_{}_{}x{}.png",
                        page.slug(),
                        eem_app::gen::i18n::LANGS[lang],
                        if dark { "dark" } else { "light" },
                        w as u32,
                        hgt as u32
                    );
                    img.save(out.join(name)).unwrap();
                }
                // First start (every page empty), a preset under review, a mod's details, the mission list, a merge,
                // an open session (Export session by its name) and the import dialog with Replace this session.
                let states: [(&str, Model, &[Page]); 14] = [
                    ("empty", Model::fixture_empty(), &Page::ALL[..]),
                    ("preset", Model::fixture_preview(), &[Page::Mods][..]),
                    ("feedback", Model::fixture_feedback(), &[Page::Play][..]),
                    ("detail", Model::fixture(), &[Page::Mods][..]),
                    ("missions", Model::fixture(), &[Page::Play][..]),
                    ("merge", Model::fixture_merge(), &[Page::Sessions][..]),
                    ("open", Model::fixture_merge(), &[Page::Sessions][..]),
                    ("replace", Model::fixture_merge(), &[Page::Sessions][..]),
                    // New session from a terrain, and the addons block with one added and one refused.
                    ("new", Model::fixture(), &[Page::Sessions][..]),
                    ("addons", Model::fixture(), &[Page::Mods, Page::Compat][..]),
                    // Play with "Local copy" set, two local copies and a newer Workshop copy.
                    ("eemcopy", Model::fixture(), &[Page::Play][..]),
                    // Who may come in: the server's lock and list with an invite shown once, a
                    // session's Access tab, and the question Play asks before Arma starts.
                    ("gate", Model::fixture(), &[Page::Server][..]),
                    ("access", Model::fixture(), &[Page::Sessions][..]),
                    ("joingate", Model::fixture(), &[Page::Play][..]),
                ];
                for (tag, model, pages) in states {
                    // The lock and list blocks sit low on their pages: those shots are taken tall.
                    let th = if matches!(tag, "gate" | "access") { hgt.max(1700.0) } else { hgt };
                    let mut h = harness_with(model, w, th, lang, dark);
                    stage(&mut h.state_mut().0, tag);
                    for page in pages {
                        h.state_mut().0.page = *page;
                        h.run_steps(4);
                        let img = h.render().expect("render");
                        let name = format!(
                            "{}-{}_{}_{}_{}x{}.png",
                            page.slug(),
                            tag,
                            eem_app::gen::i18n::LANGS[lang],
                            if dark { "dark" } else { "light" },
                            w as u32,
                            th as u32
                        );
                        img.save(out.join(name)).unwrap();
                    }
                }
            }
        }
    }
}

fn stage(app: &mut App, tag: &str) {
    match tag {
        "new" => {
            app.model.admin.modal = eem_app::ui::admin_view::State::sample_modals().into_iter().find(|m| matches!(m, eem_app::ui::admin_view::Modal::Create { .. }));
        }
        "addons" => {
            app.model.addon_result(r"D:\Downloads\@Harbor_Tools", true, eem_app::ui::tr::tf(app.lang, "app.addons.imported", &["Harbor Tools"]));
            app.model.addon_result(r"D:\Downloads\notes.txt", false, eem_app::ui::tr::t(app.lang, "app.addons.err.kind").to_string());
        }
        "detail" => app.forms.mod_open = Some("463939057".into()),
        "gate" => app.model.srv.stage_allow_invite(),
        "eemcopy" => app.model.stage_eem_local(),
        "access" => {
            app.forms.adm_detail = true;
            app.model.admin.tab = eem_app::ui::admin_view::Tab::Access;
            app.model.admin.stage_allow_invite();
        }
        "joingate" => {
            app.forms.play_kind = eem_app::ui::PlayKind::Join;
            app.forms.join_input = "ws://203.0.113.9:8090/K7PQ2M".into();
            app.model.join_gate = Some(eem_app::ui::tr::t(app.lang, "app.access.join.locked").to_string());
        }
        "open" => {
            app.forms.adm_detail = true;
            app.model.admin.modal = None;
        }
        "import" => {
            app.forms.eden_world = "Altis".into();
            app.model.admin.modal = eem_app::ui::admin_view::State::sample_modals().into_iter().find(|m| matches!(m, eem_app::ui::admin_view::Modal::Import { .. }));
        }
        // The same dialog over a session that holds the file's id: Replace chosen, its warning shown.
        "replace" => {
            app.forms.eden_world = "Altis".into();
            app.model.admin.modal = eem_app::ui::admin_view::State::sample_modals().into_iter().filter(|m| matches!(m, eem_app::ui::admin_view::Modal::Import { .. })).nth(1);
        }
        // A new session just imported, the host seat reserved for this app: its code and Join.
        "imported" => {
            app.model.admin.modal = None;
            app.model.admin.imported = Some(eem_app::ui::admin_view::ImportNote {
                session_id: "s_harbor2".into(),
                title: "Operation Harbor".into(),
                code: "R4T-9KX".into(),
                host: "reserved".into(),
                public: false,
            });
            let base = app.model.admin.conn.as_ref().map(|c| c.base.clone()).unwrap_or_default();
            app.model.admin.seats.insert(format!("{}|s_harbor2", base), eem_app::core::intent::Seat { session_id: "s_harbor2".into(), client_id: "ent_0123456789abcdef".into(), resume_token: "rt_sample_0123456789".into(), creator_token: String::new(), code: "R4T-9KX".into() });
        }
        "progress" => {
            // A host launch under way: Arma runs, the game read the order, the session is next.
            app.model.arma.running = true;
            app.model.order_pending = false;
            app.model.progress = Some(eem_app::core::progress::Launch {
                role: "host".into(),
                session_id: "s_new".into(),
                code: String::new(),
                name: "Hanna".into(),
                local: true,
                to_running: false,
                at_ms: eem_app::core::paths::now_ms(),
            });
        }
        "missions" => {
            app.forms.eden_kind = eem_app::ui::EdenKind::Mission;
            app.forms.eden_mission = "./Forest_Patrol.Chernarus_2035".into();
            app.forms.mission_list = true;
        }
        _ => {}
    }
}

/// Every page with each string about 40% longer: the layout has to hold for a wordier language.
#[test]
#[ignore]
fn pseudo_locale_screenshots() {
    let out = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("build")
        .join("app-native-shots");
    std::fs::create_dir_all(&out).unwrap();
    eem_app::ui::tr::set_pseudo(true);
    for (w, hgt) in [(900.0, 720.0), (1280.0, 720.0)] {
        let mut h = harness(w, hgt, 0, false);
        for page in Page::ALL {
            h.state_mut().0.page = page;
            h.run_steps(4);
            h.render()
                .expect("render")
                .save(out.join(format!(
                    "{}-pseudo_en_light_{}x{}.png",
                    page.slug(),
                    w as u32,
                    hgt as u32
                )))
                .unwrap();
        }
    }
    eem_app::ui::tr::set_pseudo(false);
}

#[test]
fn empty_and_preset_states_render() {
    for model in [
        Model::fixture_empty(),
        Model::fixture_preview(),
        Model::fixture_feedback(),
        Model::fixture_merge(),
    ] {
        let mut h = harness_with(model, 900.0, 720.0, 0, true);
        h.state_mut().0.forms.mod_open = Some("463939057".into());
        h.state_mut().0.forms.mission_list = true;
        for page in Page::ALL {
            h.state_mut().0.page = page;
            h.run_steps(3);
        }
    }
}

/// Names from the user's disk can hold any script; a glyph the fonts lack must not stop the frame.
#[test]
fn names_in_any_script_render() {
    let mut m = Model::fixture();
    for (i, n) in ["测试モッド 한국어", "Ünïcödé ✓ ★", "🎮 Mission ✈"]
        .iter()
        .enumerate()
    {
        if let Some(x) = m.mods.mods.get_mut(i) {
            x.name = n.to_string();
        }
    }
    m.hosting.session.title = "作戦 🎯".into();
    let mut h = harness_with(m, 900.0, 720.0, 0, false);
    for page in [Page::Play, Page::Mods, Page::Server, Page::Sessions] {
        h.state_mut().0.page = page;
        h.run();
    }
}

/// Every tab of a session and every dialog of the Sessions page opens without a panic.
#[test]
fn session_tabs_and_dialogs_render() {
    let mut h = harness_with(Model::fixture_merge(), 1280.0, 720.0, 0, true);
    h.state_mut().0.page = Page::Sessions;
    h.state_mut().0.forms.adm_detail = true;
    h.run();
    for tab in eem_app::ui::admin_view::TABS {
        h.state_mut().0.model.admin.tab = tab;
        h.run();
    }
    for modal in eem_app::ui::admin_view::State::sample_modals() {
        // A loading diff shows a spinner, which never settles; every other dialog goes through the accessibility check.
        let spins = matches!(modal, eem_app::ui::admin_view::Modal::Diff { diff: None, .. });
        h.state_mut().0.model.admin.modal = Some(modal);
        if spins {
            h.run_steps(3);
        } else {
            h.run();
        }
    }
}

/// The Server page with its console blocks (limits unfolded, a new key and an invite shown once) and
/// every one of its dialogs opens and goes through the accessibility check.
#[test]
fn server_console_blocks_and_dialogs_render() {
    for lang in 0..eem_app::gen::i18n::LANGS.len() {
        let mut h = harness(1280.0, 720.0, lang, false);
        h.state_mut().0.page = Page::Server;
        h.state_mut().0.forms.server_adv = true;
        h.run();
        h.state_mut().0.model.srv.stage_new_key();
        h.state_mut().0.model.srv.stage_invite();
        h.run();
        for modal in eem_app::ui::srv_admin::State::sample_modals() {
            h.state_mut().0.model.srv.modal = Some(modal);
            h.run();
        }
    }
}

/// Play's line about the EEM copy (Local copy set, two local copies, a newer one found) and the
/// Compatibility page's addons block, in every language, through the accessibility check.
#[test]
fn the_eem_copy_line_and_the_compat_addons_render_in_every_language() {
    for lang in 0..eem_app::gen::i18n::LANGS.len() {
        let mut h = harness(1280.0, 720.0, lang, false);
        h.state_mut().0.model.stage_eem_local();
        h.state_mut().0.page = Page::Play;
        h.run();
        h.state_mut().0.model.addon_result(r"D:\Downloads\@Harbor_Tools", true, eem_app::ui::tr::tf(lang, "app.addons.imported", &["Harbor Tools"]));
        h.state_mut().0.page = Page::Compat;
        h.run();
    }
}

/// Who may come in, in every language: the Server page's lock and list with an invite shown once,
/// a session's Access tab with its own, each of their questions, and Play's question before Arma
/// starts for a locked session. Every one goes through the accessibility check.
#[test]
fn who_may_come_in_renders_in_every_language() {
    use eem_app::ui::admin_view::{Modal, State, Tab};
    for lang in 0..eem_app::gen::i18n::LANGS.len() {
        let mut h = harness(1280.0, 720.0, lang, false);
        h.state_mut().0.page = Page::Server;
        h.state_mut().0.model.srv.stage_allow_invite();
        h.run();
        h.state_mut().0.page = Page::Sessions;
        h.state_mut().0.forms.adm_detail = true;
        h.state_mut().0.model.admin.tab = Tab::Access;
        h.state_mut().0.model.admin.stage_allow_invite();
        h.run();
        for modal in State::sample_modals().into_iter().filter(|m| matches!(m, Modal::Access(_))) {
            h.state_mut().0.model.admin.modal = Some(modal);
            h.run();
        }
        h.state_mut().0.model.admin.modal = None;
        h.state_mut().0.page = Page::Play;
        h.state_mut().0.forms.play_kind = eem_app::ui::PlayKind::Join;
        h.state_mut().0.model.join_gate = Some(eem_app::ui::tr::t(lang, "app.access.join.serverLocked").to_string());
        h.run();
    }
}

/// A server already runs (started by the game, Server page never opened) and Play remembers a tunnel from an
/// earlier session: hosting must use the network that actually runs, and say so.
#[test]
fn host_uses_the_running_servers_network_not_a_stale_choice() {
    use eem_app::ui::{Action, EdenKind, HostMode, PlayKind};
    use egui_kittest::kittest::Queryable;
    let mut m = Model::fixture();
    m.hosting.server.state = "running".into();
    m.hosting.mode = String::new();
    m.hosting.tunnel.state = "down".into();
    let mut h = harness_with(m, 1280.0, 1400.0, 0, false);
    {
        let app = &mut h.state_mut().0;
        app.page = Page::Play;
        app.forms.play_kind = PlayKind::Host;
        app.forms.host_mode = HostMode::Tunnel;
        app.forms.eden_kind = EdenKind::Terrain;
        app.forms.eden_world = "Altis".into();
    }
    h.run_steps(3);
    h.get_by_label("Host and start Arma").click();
    h.run_steps(3);
    let modes: Vec<HostMode> = h.state().0.unsent.iter().filter_map(|a| match a { Action::Host { mode, .. } => Some(*mode), _ => None }).collect();
    assert_eq!(modes, vec![HostMode::Lan]);

    // Picking the shared server on Play still works while the local server runs.
    h.state_mut().0.unsent.clear();
    h.state_mut().0.model.settings.remote_url = "https://eem.example.org".into();
    h.get_by_label("Shared server").click();
    h.run_steps(3);
    h.get_by_label("Host and start Arma").click();
    h.run_steps(3);
    let modes: Vec<HostMode> = h.state().0.unsent.iter().filter_map(|a| match a { Action::Host { mode, .. } => Some(*mode), _ => None }).collect();
    assert_eq!(modes, vec![HostMode::Shared]);
}

/// A session already runs on the shared server: Play shows that, offers no other network, and hosts there.
#[test]
fn a_running_shared_session_owns_the_network_on_play() {
    use eem_app::ui::{Action, EdenKind, HostMode, PlayKind};
    use egui_kittest::kittest::Queryable;
    let mut m = Model::fixture();
    m.hosting.server.state = "running".into();
    m.hosting.mode = "shared".into();
    m.settings.remote_url = "https://eem.example.org".into();
    let mut h = harness_with(m, 1280.0, 1400.0, 0, false);
    {
        let app = &mut h.state_mut().0;
        app.page = Page::Play;
        app.forms.play_kind = PlayKind::Host;
        app.forms.host_mode = HostMode::Lan;
        app.forms.eden_kind = EdenKind::Terrain;
        app.forms.eden_world = "Altis".into();
    }
    h.run_steps(3);
    assert!(h.query_by_label("Local network").is_none(), "no network choice while a shared session runs");
    h.get_by_label("Host and start Arma").click();
    h.run_steps(3);
    let modes: Vec<HostMode> = h.state().0.unsent.iter().filter_map(|a| match a { Action::Host { mode, .. } => Some(*mode), _ => None }).collect();
    assert_eq!(modes, vec![HostMode::Shared]);
}

/// Where a problem goes, on Help and under a finished report: Discord, then the Steam bug discussion,
/// then GitHub issues, side by side in that order at the narrowest window, in every language, and
/// each button opens its own address (an OpenUrl action, nothing else).
#[test]
fn the_report_links_open_discord_steam_then_github_in_that_order() {
    use eem_app::ui::Action;
    use egui_kittest::kittest::{NodeT, Queryable};
    let want = [
        ("app.report.discord", "https://discord.gg/9nv24TgwMu"),
        ("app.report.steam", "https://steamcommunity.com/workshop/filedetails/discussion/3848662766/570430548526364304/"),
        ("app.report.issue", "https://github.com/FreeProject089/EdenEditorMultiplayer/issues"),
    ];
    for lang in 0..eem_app::gen::i18n::LANGS.len() {
        for report in [false, true] {
            let mut h = harness_with(Model::fixture(), 720.0, 2400.0, lang, false);
            {
                let app = &mut h.state_mut().0;
                app.page = Page::Help;
                if report {
                    app.forms.report_open = true;
                    app.model.report_path = Some(std::path::PathBuf::from(r"C:\EEM\reports\EEM-report.zip"));
                }
            }
            h.run_steps(3);
            let mut last: Option<(f32, f32)> = None;
            for (key, url) in want {
                let label = eem_app::ui::tr::t(lang, key);
                let b = h.get_by_label(label).accesskit_node().bounding_box().expect("the button is on screen");
                // Reading order: to the right on the same line, or on a line below.
                if let Some((x, y)) = last {
                    assert!(b.y0 as f32 > y + 1.0 || (b.x0 as f32 > x && (b.y0 as f32 - y).abs() <= 1.0), "lang {lang} report {report}: {label} is not after the previous link");
                }
                last = Some((b.x0 as f32, b.y0 as f32));
                h.state_mut().0.unsent.clear();
                h.get_by_label(label).click();
                h.run_steps(3);
                let opened: Vec<String> = h.state().0.unsent.iter().filter_map(|a| match a { Action::OpenUrl(u) => Some(u.clone()), _ => None }).collect();
                assert_eq!(opened, vec![url.to_string()], "lang {lang} report {report}: {label}");
            }
        }
    }
}

/// The sentence above "Start a game" says what the button will do, and the line under the button names the
/// one thing that stops it (or the warning it survives), for each kind of launch and in every language.
#[test]
fn play_says_what_will_happen_and_what_is_missing() {
    use eem_app::ui::tr::{t, tf};
    use eem_app::ui::{EdenKind, PlayKind};
    use egui_kittest::kittest::{NodeT, Queryable};
    struct Case {
        name: &'static str,
        kind: PlayKind,
        invite: &'static str,
        no_arma: bool,
        no_server: bool,
        sentence: fn(usize) -> String,
        note: fn(usize) -> String,
        enabled: bool,
    }
    let cases = [
        Case { name: "host", kind: PlayKind::Host, invite: "", no_arma: false, no_server: false,
            sentence: |l| tf(l, "app.sum.host.lan", &[&tf(l, "app.sum.quoted", &["Night raid"]), &tf(l, "app.sum.where.new", &["Altis"]), &tf(l, "app.sum.mods.missing1", &["5"]), &tf(l, "app.sum.seats.public", &["8"])]),
            note: |l| t(l, "app.block.mods.one").to_string(), enabled: true },
        Case { name: "alone, no Arma", kind: PlayKind::Alone, invite: "", no_arma: true, no_server: false,
            sentence: |l| tf(l, "app.sum.alone", &[&tf(l, "app.sum.where.new", &["Altis"]), &tf(l, "app.sum.mods.missing1", &["5"])]),
            note: |l| t(l, "app.block.arma").to_string(), enabled: false },
        Case { name: "join, not an invite", kind: PlayKind::Join, invite: "see you at 8pm!", no_arma: false, no_server: false,
            sentence: |l| t(l, "app.sum.join.bad").to_string(),
            note: |l| t(l, "app.join.badInvite").to_string(), enabled: false },
        Case { name: "join, code without a server", kind: PlayKind::Join, invite: "K7Q-42M", no_arma: false, no_server: true,
            sentence: |l| tf(l, "app.sum.join.local", &["K7Q-42M", &tf(l, "app.sum.mods.missing1", &["5"])]),
            note: |l| t(l, "app.join.noAddress").to_string(), enabled: false },
        Case { name: "join", kind: PlayKind::Join, invite: "ws://192.168.1.24:8090 K7Q-42M", no_arma: false, no_server: false,
            sentence: |l| tf(l, "app.sum.join.addr", &["K7Q-42M", "ws://192.168.1.24:8090", &tf(l, "app.sum.mods.missing1", &["5"])]),
            note: |l| t(l, "app.block.mods.one").to_string(), enabled: true },
    ];
    for lang in 0..2 {
        for c in &cases {
            let mut m = Model::fixture();
            if c.no_arma {
                m.arma.dir = None;
            }
            if c.no_server {
                m.hosting.server.state = "stopped".into();
            }
            let mut h = harness_with(m, 1280.0, 1600.0, lang, false);
            {
                let app = &mut h.state_mut().0;
                app.page = Page::Play;
                app.forms.play_kind = c.kind;
                app.forms.join_input = c.invite.into();
                app.forms.host_title = "Night raid".into();
                app.forms.eden_kind = EdenKind::Terrain;
                app.forms.eden_world = "Altis".into();
            }
            h.run_steps(3);
            let said = (c.sentence)(lang);
            assert!(h.query_by_label(&said).is_some(), "lang {lang} {}: no sentence '{said}'", c.name);
            let note = (c.note)(lang);
            assert!(h.query_by_label_contains(&note).is_some(), "lang {lang} {}: no note '{note}'", c.name);
            let go = match c.kind {
                PlayKind::Host => t(lang, "app.host.go"),
                PlayKind::Join => t(lang, "app.join.go"),
                PlayKind::Alone => t(lang, "app.eden.go"),
            };
            let disabled = h.get_by_label(go).accesskit_node().is_disabled();
            assert_eq!(!disabled, c.enabled, "lang {lang} {}: button state", c.name);
        }
    }
}

/// The rail's foot keeps every function and every spoken name. Open: one row per fact, each spoken as
/// "what: state in words" with its tag (Public/Private, the port), each opening the page that manages
/// it (Arma "Not found" opens Settings, where the Arma folder is set); then the language, the theme
/// button that cycles light, dark, auto, the version and Support, in that order down the rail.
/// Collapsed: one cell per group, the status cell spoken with every row.
#[test]
fn the_rail_footer_keeps_every_control_and_its_name() {
    use eem_app::ui::tr::{t, tf};
    use eem_app::ui::{rail_status, Action};
    use egui_kittest::kittest::{NodeT, Queryable};
    let top = |h: &Harness<'_, Shot>, label: &str| h.get_by_label(label).accesskit_node().bounding_box().unwrap().y0;
    for lang in 0..2 {
        // The words each state says, from the rows the app builds; pinned against the strings too.
        let staged = || {
            let mut m = Model::fixture();
            m.stage_rail("public");
            m.arma.dir = None;
            m
        };
        let rows = rail_status(&staged(), lang);
        let words: Vec<String> = rows.iter().map(|r| r.spoken()).collect();
        assert_eq!(words[0], format!("{}: Operation Harbor, {}", t(lang, "app.rail.session"), t(lang, "app.host.public")));
        assert_eq!(words[1], format!("{}: {}", t(lang, "app.rail.arma"), t(lang, "app.rail.arma.missing")));
        assert_eq!(words[2], format!("{}: {}, {}", t(lang, "app.rail.server"), t(lang, "app.rail.server.here"), tf(lang, "app.rail.port", &["8090"])));
        assert_eq!(rows.iter().map(|r| r.go.clone()).collect::<Vec<_>>(), [Action::Go(Page::Sessions), Action::Go(Page::Settings), Action::Go(Page::Server)]);

        let mut h = harness_with(staged(), 1280.0, 900.0, lang, false);
        h.state_mut().0.rail_expanded = Some(true);
        h.run_steps(3);
        // The app reads the real Arma process and folder: put the staged state back before reading.
        let restage = |h: &mut Harness<'_, Shot>| {
            h.state_mut().0.model.stage_rail("public");
            h.state_mut().0.model.arma.dir = None;
            h.state_mut().0.model.arma.running = false;
            h.run_steps(2);
        };
        restage(&mut h);
        for w in &words {
            assert!(h.query_by_label(w).is_some(), "lang {lang}: no '{w}' in the open rail");
        }
        // Reading order down the rail: session, game, server, language, theme, version, support.
        let version = h.state().0.model.version.clone();
        let modes = ["app.settings.theme.light", "app.settings.theme.dark", "app.settings.theme.auto"];
        let spoken = |i: usize| tf(lang, "app.rail.theme.cycle", &[t(lang, modes[i]), t(lang, modes[(i + 1) % 3])]);
        let now = (0..3).find(|i| h.query_by_label(&spoken(*i)).is_some()).unwrap_or_else(|| panic!("lang {lang}: no theme button"));
        let lang_name = eem_app::gen::i18n::LANG_NAMES[lang];
        let ys = [top(&h, &words[0]), top(&h, &words[1]), top(&h, &words[2]), top(&h, lang_name), top(&h, &tf(lang, "app.rail.version", &[&version]))];
        assert!(ys.windows(2).all(|p| p[0] < p[1]), "lang {lang}: rail order {ys:?}");
        assert!((top(&h, &spoken(now)) - top(&h, lang_name)).abs() < 1.0, "lang {lang}: theme beside the language");
        assert!(h.query_by_label(t(lang, "app.support.short")).is_some(), "lang {lang}: support");
        // Every row is a target of at least 32 px and none overlaps the next.
        for w in &words {
            let b = h.get_by_label(w).accesskit_node().bounding_box().unwrap();
            assert!(b.y1 - b.y0 >= 32.0, "lang {lang}: '{w}' is {} px tall", b.y1 - b.y0);
        }
        // The theme button cycles.
        h.get_by_label(&spoken(now)).click();
        h.run_steps(3);
        assert!(h.query_by_label(&spoken((now + 1) % 3)).is_some(), "lang {lang}: a click moves to the next theme");
        // Each row opens the page that manages it.
        for (w, page) in words.iter().zip([Page::Sessions, Page::Settings, Page::Server]) {
            restage(&mut h);
            h.state_mut().0.page = Page::Play;
            h.run_steps(2);
            h.get_by_label(w).click();
            h.run_steps(3);
            assert_eq!(h.state().0.page, page, "lang {lang}: '{w}' opens {page:?}");
        }
        // Support asks for its page (from Play: Help has a Support link of its own); the version opens Help.
        h.state_mut().0.page = Page::Play;
        h.run_steps(2);
        h.get_by_label(t(lang, "app.support.short")).click();
        h.run_steps(3);
        assert!(h.state().0.unsent.iter().any(|a| matches!(a, Action::OpenUrl(_))), "lang {lang}: support opens its page");
        h.get_by_label(&tf(lang, "app.rail.version", &[&version])).click();
        h.run_steps(3);
        assert_eq!(h.state().0.page, Page::Help, "lang {lang}: version opens Help");

        // Collapsed: the status cell speaks every row; display and support cells stay.
        let mut h = harness_with(staged(), 900.0, 900.0, lang, false);
        h.state_mut().0.rail_expanded = Some(false);
        h.run_steps(3);
        restage(&mut h);
        for w in &words {
            assert!(h.query_by_label_contains(w).is_some(), "lang {lang}: no '{w}' in the collapsed rail");
        }
        assert!(h.query_by_label_contains(t(lang, "app.rail.lang")).is_some(), "lang {lang}: display cell");
        assert!(h.query_by_label(t(lang, "app.support.short")).is_some(), "lang {lang}: support cell");
    }
}
/// Help asks GitHub only on a click, then offers what this PC allows: one button that installs, the
/// Workshop page, or the release page, and never the install while Arma runs. Nothing here reaches a network:
/// without a worker, actions are only queued.
#[test]
fn updates_are_checked_on_request_and_offered_honestly() {
    use eem_app::core::update::{Asset, HashFrom, Plan, Why};
    use eem_app::ui::tr::{t, tf};
    use eem_app::ui::Action;
    use egui_kittest::kittest::{NodeT, Queryable};
    let zip = Asset { name: "EEM-0.7.0.zip".into(), url: "https://github.com/x".into(), size: 1, sha256: Some("a".repeat(64)) };
    let replace = Plan::Replace { version: "0.7.0".into(), zip: zip.clone(), hash: HashFrom::Known("a".repeat(64)), target: r"D:\Arma 3\@EEM".into() };
    for lang in 0..2 {
        let help = |m: Model| {
            let mut h = harness_with(m, 1280.0, 2400.0, lang, false);
            h.state_mut().0.page = Page::Help;
            h.run_steps(3);
            h
        };
        // Before any click: a sentence that says nothing was sent, and the button that asks.
        let mut h = help(Model::fixture());
        assert!(h.query_by_label(t(lang, "app.update.never")).is_some());
        h.get_by_label(t(lang, "app.update.check")).click();
        h.run_steps(3);
        assert!(h.state().0.unsent.iter().any(|a| matches!(a, Action::CheckUpdate(_))), "lang {lang}: the check is asked for");

        // A folder install with a published hash: one button, which installs.
        let mut m = Model::fixture();
        m.update = Some(Ok(("0.7.0".into(), replace.clone())));
        let mut h = help(m);
        h.get_by_label(t(lang, "app.update.go")).click();
        h.run_steps(3);
        assert_eq!(h.state().0.unsent.iter().filter(|a| matches!(a, Action::InstallUpdate(_))).count(), 1, "lang {lang}");

        // The same while Arma runs: the button is off and says why.
        let mut m = Model::fixture();
        m.arma.running = true;
        m.update = Some(Ok(("0.7.0".into(), replace.clone())));
        let h = help(m);
        assert!(h.get_by_label(t(lang, "app.update.go")).accesskit_node().is_disabled(), "lang {lang}: no install while Arma runs");
        assert!(h.query_by_label(t(lang, "app.update.closeArma")).is_some());

        // Workshop: Steam's job; the button opens the Workshop page.
        let mut m = Model::fixture();
        m.update = Some(Ok(("0.7.0".into(), Plan::Steam { version: "0.7.0".into() })));
        let mut h = help(m);
        h.get_by_label(t(lang, "app.block.eem.fix")).click();
        h.run_steps(3);
        assert!(h.state().0.unsent.iter().any(|a| matches!(a, Action::OpenUrl(u) if u.contains("3848662766"))), "lang {lang}");

        // No published hash: no install button at all, the release page instead.
        let mut m = Model::fixture();
        let page = "https://github.com/FreeProject089/EdenEditorMultiplayer/releases/tag/v0.7.0".to_string();
        m.update = Some(Ok(("0.7.0".into(), Plan::Page { version: "0.7.0".into(), page: page.clone(), why: Why::NoHash })));
        let mut h = help(m);
        assert!(h.query_by_label(t(lang, "app.update.go")).is_none());
        assert!(h.query_by_label(&tf(lang, "app.update.why.noHash", &["0.7.0", "EEM-0.7.0.zip"])).is_some());
        h.get_by_label(t(lang, "app.update.page")).click();
        h.run_steps(3);
        assert!(h.state().0.unsent.iter().any(|a| *a == Action::OpenUrl(page.clone())), "lang {lang}");
    }
}

/// The polish captures: every page and the main states, at three text sizes (the built-in face at
/// 1.0, the same face 15 % wider as on Verdana or DejaVu, and a 150 % display), light and dark, EN
/// and FR. `EEM_POLISH_OUT=<folder> cargo test --test shots polish_captures -- --ignored`.
#[test]
#[ignore]
fn polish_captures() {
    let out = std::path::PathBuf::from(std::env::var("EEM_POLISH_OUT").expect("EEM_POLISH_OUT"));
    std::fs::create_dir_all(&out).unwrap();
    // (tag, face scale, semibold scale, pixels per point, window in points)
    // "t": the regular size in a tall window, to see the end of the long pages.
    let sizes: [(&str, f32, f32, f32, (f32, f32)); 4] = [("s", 1.0, 1.0, 1.0, (1280.0, 860.0)), ("m", 1.15, 1.30, 1.0, (1280.0, 860.0)), ("l", 1.0, 1.0, 1.5, (1000.0, 700.0)), ("t", 1.0, 1.0, 1.0, (1280.0, 2000.0))];
    let only = std::env::var("EEM_POLISH_ONLY").unwrap_or_default();
    for (tag, a, b, ppp, (w, hgt)) in sizes {
        for lang in 0..2 {
            for dark in [false, true] {
                let states: [(&str, fn() -> Model, &[Page]); 11] = [
                    ("", Model::fixture, &Page::ALL[..]),
                    ("progress", Model::fixture, &[Page::Play][..]),
                    ("empty", Model::fixture_empty, &Page::ALL[..]),
                    ("feedback", Model::fixture_feedback, &[Page::Play][..]),
                    ("detail", Model::fixture, &[Page::Mods][..]),
                    ("missions", Model::fixture, &[Page::Play][..]),
                    ("merge", Model::fixture_merge, &[Page::Sessions][..]),
                    ("import", Model::fixture_merge, &[Page::Sessions][..]),
                    ("replace", Model::fixture_merge, &[Page::Sessions][..]),
                    ("imported", Model::fixture_merge, &[Page::Sessions][..]),
                    ("open", Model::fixture_merge, &[Page::Sessions][..]),
                ];
                for (st, model, pages) in states {
                    for page in pages {
                        let name = format!("{}{}{}_{}_{}_{}.png", page.slug(), if st.is_empty() { "" } else { "-" }, st, tag, eem_app::gen::i18n::LANGS[lang], if dark { "dark" } else { "light" });
                        if !only.is_empty() && !name.contains(&only) {
                            continue;
                        }
                        let mut app = App::new(model(), lang, if dark { ThemePref::Dark } else { ThemePref::Light });
                        app.force_dark = Some(dark);
                        app.fonts = Some(eem_app::ui::style::builtin_fonts(a, b));
                        stage(&mut app, st);
                        app.page = *page;
                        let mut h = Harness::builder()
                            .with_size(eframe::egui::Vec2::new(w, hgt))
                            .with_pixels_per_point(ppp)
                            .build_eframe(|_cc| Shot(app));
                        h.run_steps(4);
                        h.render().expect("render").save(out.join(name)).unwrap();
                    }
                }
            }
        }
    }
}

/// The rail's status block in each of its states (Model::RAIL_STATES), cut out of the Play page at the
/// three polish sizes, EN and FR, light and dark, plus the whole window at the small size.
/// `EEM_RAIL_OUT=<folder> cargo test --test shots rail_captures -- --ignored`.
#[test]
#[ignore]
fn rail_captures() {
    let out = std::path::PathBuf::from(std::env::var("EEM_RAIL_OUT").expect("EEM_RAIL_OUT"));
    std::fs::create_dir_all(&out).unwrap();
    let sizes: [(&str, f32, f32, f32, (f32, f32)); 3] = [("s", 1.0, 1.0, 1.0, (1280.0, 860.0)), ("m", 1.15, 1.30, 1.0, (1280.0, 860.0)), ("l", 1.0, 1.0, 1.5, (1000.0, 700.0))];
    for state in Model::RAIL_STATES {
        for (tag, a, b, ppp, (w, hgt)) in sizes {
            for lang in 0..2 {
                for dark in [false, true] {
                    let mut model = Model::fixture();
                    model.stage_rail(state);
                    let mut app = App::new(model, lang, if dark { ThemePref::Dark } else { ThemePref::Light });
                    app.force_dark = Some(dark);
                    app.fonts = Some(eem_app::ui::style::builtin_fonts(a, b));
                    app.page = Page::Play;
                    let mut h = Harness::builder().with_size(eframe::egui::Vec2::new(w, hgt)).with_pixels_per_point(ppp).build_eframe(|_cc| Shot(app));
                    h.run_steps(4);
                    let img = h.render().expect("render");
                    let name = format!("rail-{}_{}_{}_{}", state, tag, eem_app::gen::i18n::LANGS[lang], if dark { "dark" } else { "light" });
                    let (cw, ch) = ((eem_app::ui::layout::RAIL_WIDE * ppp) as u32, (300.0 * ppp) as u32);
                    let crop = image::imageops::crop_imm(&img, 0, img.height() - ch, cw, ch).to_image();
                    crop.save(out.join(format!("{}.png", name))).unwrap();
                    if tag == "s" && !dark {
                        img.save(out.join(format!("{}_full.png", name))).unwrap();
                    }
                }
            }
        }
    }
}

/// Import session: the dialog says the file's terrain is not the one Play has picked, and its
/// button switches Play to it; the mods the file needs are named; nothing is sent until Import.
#[test]
fn import_dialog_names_terrain_and_mods_and_switches_terrain() {
    use eem_app::ui::admin_view::Modal;
    use egui_kittest::kittest::Queryable;
    let mut h = harness_with(Model::fixture_merge(), 1280.0, 900.0, 0, true);
    h.state_mut().0.page = Page::Sessions;
    h.state_mut().0.forms.eden_world = "Altis".into();
    let modal = eem_app::ui::admin_view::State::sample_modals()
        .into_iter()
        .find(|m| matches!(m, Modal::Import { .. }))
        .unwrap();
    h.state_mut().0.model.admin.modal = Some(modal);
    h.run_steps(3);
    assert!(h.query_by_label_contains("The session is on Tanoa, and Play has Altis picked").is_some());
    assert!(h.query_by_label("CUP Terrains - Core").is_some(), "a missing mod is named");
    assert!(h.query_by_label("Import as a new session").is_some(), "the sample is marked as new");
    h.get_by_label("Use Tanoa").click();
    h.run_steps(3);
    assert_eq!(h.state().0.forms.eden_world, "Tanoa");
    assert!(h.state().0.unsent.is_empty(), "nothing sent before Import");
}

/// Export session sits by the session's name: one click asks for the whole-session file, whatever
/// tab is open, and its outcome shows there too.
#[test]
fn export_session_is_one_click_from_any_tab() {
    use eem_app::ui::{admin_view::Tab, Action};
    use egui_kittest::kittest::Queryable;
    let mut h = harness_with(Model::fixture_merge(), 1280.0, 900.0, 0, true);
    h.state_mut().0.page = Page::Sessions;
    h.state_mut().0.forms.adm_detail = true;
    h.state_mut().0.model.admin.tab = Tab::Members;
    // The merge fixture opens its merge dialog: close it, it would take the click.
    h.state_mut().0.model.admin.modal = None;
    h.run_steps(3);
    h.get_by_label("Export session").click();
    h.run_steps(3);
    let kinds: Vec<eem_app::core::admin::Export> = h.state().0.unsent.iter().filter_map(|a| match a { Action::SessionExport { kind, .. } => Some(*kind), _ => None }).collect();
    assert_eq!(kinds, vec![eem_app::core::admin::Export::Backup]);
    h.state_mut().0.model.admin.export = Some(Ok(std::path::PathBuf::from("Operation Harbor EEM session 2026-12-15 0930.json")));
    h.run_steps(3);
    assert!(h.query_by_label("Open folder").is_some(), "the outcome shows on the Members tab");
}
