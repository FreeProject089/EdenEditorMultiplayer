//! Layout rules checked on every page, across window sizes, rail states, languages (plus a pseudo-locale
//! with every string about 40% longer) and both themes, from the accessibility tree egui builds:
//! nothing outside the window or its panel, no two pointer targets overlapping, every target at least
//! layout::MIN_TARGET (a collapsed rail cell layout::RAIL_CELL), every rail cell the same size, and every
//! text cut with an ellipsis shows a tooltip when hovered. Measured with egui's built-in faces, then the
//! same made wider (FACES), never with the fonts of the machine: the verdict is the same on Windows and Linux.
//! EEM_LAYOUT_QUICK=1 runs one size per breakpoint band only.
use eem_app::ui::{layout, model::Model, style, App, Page, ThemePref};
use eframe::egui::accesskit::Role;
use eframe::egui::{Rect, Vec2};
use egui_kittest::kittest::{NodeT, Queryable};
use egui_kittest::Harness;
use std::collections::BTreeMap;

struct Shot(App);
impl eframe::App for Shot {
    fn ui(&mut self, ui: &mut eframe::egui::Ui, _f: &mut eframe::Frame) {
        self.0.show(ui);
    }
}

const WIDTHS: [f32; 6] = [720.0, 900.0, 1100.0, 1280.0, 1920.0, 3440.0];
const HEIGHTS: [f32; 4] = [600.0, 720.0, 1080.0, 1440.0];

/// The faces every view is checked with, as (name, scale, semibold scale): egui's built-in ones, the same
/// bytes on every system, so Windows and Linux reach the same verdict; then the same faces made wider than
/// any font the app picks up. Measured on sentences of UI text against the built-in face: Segoe UI 1.00,
/// Segoe UI Semibold 1.03, Verdana 1.14, DejaVu Sans 1.13, DejaVu Sans Bold 1.27 (the semibold face on a
/// Linux with DejaVu only). A view that holds in the second run holds with any of them.
const FACES: [(&str, f32, f32); 2] = [("builtin", 1.0, 1.0), ("wide", 1.15, 1.30)];

fn interactive(r: Role) -> bool {
    matches!(
        r,
        Role::Button
            | Role::Link
            | Role::Tab
            | Role::CheckBox
            | Role::RadioButton
            | Role::ComboBox
            | Role::TextInput
            | Role::PasswordInput
            | Role::MultilineTextInput
            | Role::Slider
            | Role::SpinButton
            | Role::MenuItem
            | Role::Switch
            | Role::ColorWell
    )
}

struct Found {
    role: Role,
    label: String,
    rect: Rect,
    /// Which panel inside the page holds it (Play's action bar), 0 for the page itself.
    inner: usize,
}

fn walk(n: egui_kittest::Node<'_>, out: &mut Vec<Found>) {
    walk_in(n, out, 0, &mut 0)
}

fn walk_in(n: egui_kittest::Node<'_>, out: &mut Vec<Found>, inner: usize, seen: &mut usize) {
    let a = n.accesskit_node();
    if let Some(b) = a.bounding_box() {
        out.push(Found {
            inner,
            role: a.role(),
            label: a.label().unwrap_or_default().chars().take(40).collect(),
            rect: Rect::from_min_max(
                eframe::egui::pos2(b.x0 as f32, b.y0 as f32),
                eframe::egui::pos2(b.x1 as f32, b.y1 as f32),
            ),
        });
    }
    for c in n.children() {
        let inner = if c.accesskit_node().role() == Role::Pane {
            *seen += 1;
            *seen
        } else {
            inner
        };
        walk_in(c, out, inner, seen);
    }
}

/// The two panels under the window: rail first, then the page.
fn panes(h: &Harness<'_, Shot>) -> Vec<Vec<Found>> {
    let mut panes = Vec::new();
    fn find<'t>(n: egui_kittest::Node<'t>, panes: &mut Vec<Vec<Found>>) {
        for c in n.children() {
            if c.accesskit_node().role() == Role::Pane {
                let mut v = Vec::new();
                walk(c, &mut v);
                panes.push(v);
            } else {
                find(c, panes);
            }
        }
    }
    find(h.root(), &mut panes);
    panes
}

fn check(h: &Harness<'_, Shot>, w: f32, hgt: f32, wide: bool) -> Vec<(String, String)> {
    let mut bad = Vec::new();
    let rail_w = if wide {
        layout::RAIL_WIDE
    } else {
        layout::RAIL_NARROW
    };
    let ps = panes(h);
    assert!(ps.len() >= 2, "rail and page panels");
    let tol = 0.5;
    // Rail: fixed, nothing may leave it.
    let rail = Rect::from_min_max(
        eframe::egui::pos2(0.0, 0.0),
        eframe::egui::pos2(rail_w, hgt),
    );
    let mut cell: Option<Vec2> = None;
    for f in &ps[0] {
        if !rail.expand(tol).contains_rect(f.rect) {
            bad.push((
                "rail.outside".into(),
                format!("{:?} '{}' {:?}", f.role, f.label, f.rect),
            ));
        }
        if interactive(f.role) {
            let min = if wide {
                layout::MIN_TARGET
            } else {
                layout::RAIL_CELL
            };
            if f.rect.height() + tol < min || f.rect.width() + tol < min {
                bad.push((
                    "rail.small".into(),
                    format!("{:?} '{}' {:?}", f.role, f.label, f.rect.size()),
                ));
            }
            if !wide {
                match cell {
                    None => cell = Some(f.rect.size()),
                    Some(s) if (s - f.rect.size()).length() > tol => bad.push((
                        "rail.cell-size".into(),
                        format!("'{}' {:?} vs {:?}", f.label, f.rect.size(), s),
                    )),
                    _ => {}
                }
            }
        }
    }
    // Page: scrolls vertically, so only the horizontal extent is bounded.
    for f in &ps[1] {
        if f.rect.left() < rail_w - tol || f.rect.right() > w + tol {
            bad.push((
                "page.outside-x".into(),
                format!(
                    "{:?} '{}' x {:.0}..{:.0}",
                    f.role,
                    f.label,
                    f.rect.left(),
                    f.rect.right()
                ),
            ));
        }
        if interactive(f.role)
            && (f.rect.height() + tol < layout::MIN_TARGET
                || f.rect.width() + tol < layout::MIN_TARGET)
        {
            bad.push((
                "page.small".into(),
                format!(
                    "{:?} '{}' {:.0}x{:.0}",
                    f.role,
                    f.label,
                    f.rect.width(),
                    f.rect.height()
                ),
            ));
        }
    }
    for pane in &ps {
        let hits: Vec<&Found> = pane.iter().filter(|f| interactive(f.role)).collect();
        for (i, a) in hits.iter().enumerate() {
            for b in &hits[i + 1..] {
                // A panel inside the page (Play's action bar) takes its room from the scroll area:
                // what scrolls behind it is clipped there and cannot be clicked, so no overlap.
                if a.inner != b.inner {
                    continue;
                }
                let x = a.rect.intersect(b.rect);
                if x.width() > 1.0
                    && x.height() > 1.0
                    && !a.rect.contains_rect(b.rect)
                    && !b.rect.contains_rect(a.rect)
                {
                    bad.push(("overlap".into(), format!("'{}' and '{}'", a.label, b.label)));
                }
            }
        }
    }
    bad
}

/// Text drawn with an ellipsis, as painted this frame: (the visible text, the centre of what is shown).
fn elided(h: &Harness<'_, Shot>, w: f32, hgt: f32) -> Vec<(String, eframe::egui::Pos2)> {
    use eframe::egui::epaint::Shape;
    fn walk(s: &Shape, clip: Rect, win: Rect, out: &mut Vec<(String, eframe::egui::Pos2)>) {
        match s {
            Shape::Vec(v) => v.iter().for_each(|x| walk(x, clip, win, out)),
            Shape::Text(t) if t.galley.elided => {
                let r = t.galley.rect.translate(t.pos.to_vec2()).intersect(clip).intersect(win);
                if r.width() > 4.0 && r.height() > 4.0 {
                    out.push((t.galley.text().to_string(), r.center()));
                }
            }
            _ => {}
        }
    }
    let win = Rect::from_min_size(eframe::egui::Pos2::ZERO, Vec2::new(w, hgt));
    let mut out = Vec::new();
    for c in &h.output().shapes {
        walk(&c.shape, c.clip_rect, win, &mut out);
    }
    out
}

/// Hovers each cut text not checked yet on this page and reports the ones that show no tooltip.
fn cut_without_tooltip(h: &mut Harness<'_, Shot>, w: f32, hgt: f32, checked: &mut std::collections::HashSet<String>) -> Vec<(String, String)> {
    let mut bad = Vec::new();
    for (text, at) in elided(h, w, hgt) {
        if !checked.insert(text.clone()) {
            continue;
        }
        h.hover_at(at);
        h.run_steps(3);
        let tip = h.ctx.memory(|m| m.areas().visible_layer_ids().iter().any(|l| l.order == eframe::egui::Order::Tooltip));
        if !tip {
            bad.push(("cut.no-tooltip".into(), format!("'{}'", text)));
        }
        h.hover_at(eframe::egui::pos2(w - 2.0, hgt - 2.0));
        h.run_steps(2);
    }
    bad
}

fn stage(app: &mut App, tag: &str) {
    // Fixed, not cfg!(windows): Windows and Linux check the same views, each with and without the Arma launch.
    app.model.platform_arma = tag != "noarma";
    match tag {
        "detail" => app.forms.mod_open = Some("463939057".into()),
        "missions" => {
            app.forms.eden_kind = eem_app::ui::EdenKind::Mission;
            app.forms.mission_list = true;
        }
        "session" => app.forms.adm_detail = true,
        // Snap only: a rail state (Model::RAIL_STATES), as "play-rail-game-on".
        t if t.starts_with("rail-") => app.model.stage_rail(&t[5..]),
        // Snap-only states (the matrix below does not list them).
        "join" => {
            app.forms.play_kind = eem_app::ui::PlayKind::Join;
            app.forms.join_input = "see you at 8pm!".into();
        }
        "alone" => {
            app.forms.play_kind = eem_app::ui::PlayKind::Alone;
            app.model.arma.dir = None;
        }
        "preset" => app.model.preview = Model::fixture_preview().preview,
        // The addons block while files are dragged over the window, with one addon added and one refused.
        "addons" => {
            app.forms.files_hover = true;
            app.model.addon_result(r"D:\Downloads\@Harbor Tools", true, "Imported: Harbor Tools. Not official. Switch its mod on in Mods when you want it.".into());
            app.model.addon_result(r"D:\Downloads\notes.txt", false, "Not a folder, a .zip or a launcher preset.".into());
        }
        // The one-time licence notice, over the first page.
        "licence" => app.model.licence_pending = true,
        // Help > Read the licence.
        "licencetext" => app.forms.licence_open = true,
        // The Server page with nothing running, and with its technical part unfolded and problems listed.
        "serveroff" => {
            app.model.hosting.server.state = "stopped".into();
            app.model.server.info = None;
            app.model.server.data_dir = None;
        }
        "serveradv" => {
            app.forms.server_adv = true;
            app.model.server.token_shown = Some("0123456789abcdef0123456789abcdef".into());
            if let Some(i) = app.model.server.info.as_mut() {
                i.store_errors = vec!["sess_harbor.jsonl".into()];
                i.used_bytes = 2_000_000_000;
            }
            app.model.server.log.push("[12:11:02] ERROR bind 0.0.0.0:8091: address already in use".into());
        }
        // The Server page's console blocks: a new admin key just made and an invite just made, the
        // technical part unfolded (the limits); then each of its dialogs.
        "serverkey" => {
            app.forms.server_adv = true;
            app.model.srv.stage_new_key();
            app.model.srv.stage_invite();
            app.model.srv.note = Some(("Saved. The server applies these limits now.".into(), false));
            app.model.srv.form.max_players = 24;
        }
        "newkey" | "resetsrv" | "addacct" => {
            use eem_app::ui::srv_admin::State;
            let i = match tag { "newkey" => 0, "resetsrv" => 1, _ => 2 };
            app.model.srv.modal = State::sample_modals().into_iter().nth(i);
        }
        // Sessions: the open session's dialogs to rename it and to forget a member.
        "rename" | "forget" | "unban" => {
            use eem_app::ui::admin_view::{Modal, State};
            app.forms.adm_detail = true;
            app.model.admin.modal = State::sample_modals().into_iter().find(|m| matches!((tag, m), ("rename", Modal::Rename { .. }) | ("forget", Modal::Forget { .. }) | ("unban", Modal::Unban { .. })));
        }
        // Sessions > New session, from a terrain, then from a mission.
        "newterrain" | "newmission" => {
            use eem_app::ui::admin_view::{From, Modal};
            app.model.admin.modal = Some(Modal::Create {
                title: String::new(),
                public: true,
                max: 8,
                password: String::new(),
                from: if tag == "newterrain" { From::Terrain } else { From::Mission },
                world: "Chernarus_2035".into(),
                mission: "./Operation_Harbor.Altis".into(),
            });
        }
        // Who may come in: the Server page's lock and list with an invite just made; the question asked
        // before a list is switched on with nobody on it; a session's Access tab with its own invite;
        // the question Play asks before Arma starts for a locked session.
        "srvgate" => {
            app.model.srv.stage_allow_invite();
            app.model.srv.gate_note = Some(("Saved.".into(), false));
        }
        "gateask" => {
            use eem_app::ui::{access_view::Confirm, srv_admin::SModal};
            if let Some(g) = app.model.srv.gate.as_mut() {
                g.allow_list = false;
                g.people.clear();
            }
            app.model.srv.modal = Some(SModal::Access(Confirm::Switch { s: eem_app::core::access::Switch::List, on: true }));
        }
        "sessaccess" => {
            app.forms.adm_detail = true;
            app.model.admin.tab = eem_app::ui::admin_view::Tab::Access;
            app.model.admin.stage_allow_invite();
        }
        // Play with "Local copy" set: two local copies, the older one picked, the Workshop copy newer.
        "eemcopy" => app.model.stage_eem_local(),
        "joingate" => {
            app.forms.play_kind = eem_app::ui::PlayKind::Join;
            app.forms.join_input = "ws://203.0.113.9:8090/K7PQ2M".into();
            app.model.join_gate = Some(eem_app::ui::tr::t(app.lang, "app.access.join.locked").to_string());
        }
        "update" => {
            use eem_app::core::update::{Asset, HashFrom, Plan};
            let zip = Asset { name: "EEM-0.7.0.zip".into(), url: String::new(), size: 1, sha256: Some("a".repeat(64)) };
            app.model.update = Some(Ok((
                "0.7.0".into(),
                Plan::Replace { version: "0.7.0".into(), zip, hash: HashFrom::Known("a".repeat(64)), target: r"D:\SteamLibrary\steamapps\common\Arma 3\@EEM".into() },
            )));
        }
        "report" => {
            use eem_app::core::report::{Options, PlanRow, RowKind};
            app.forms.report_open = true;
            let row = |n: &str, b: u64, k: RowKind| PlanRow {
                name: n.into(),
                bytes: b,
                kind: k,
            };
            let rows = vec![
                row(
                    "logs/rpt/Arma3_x64_2026-12-08_21-04-11.rpt",
                    3_400_000,
                    RowKind::Redacted,
                ),
                row("logs/server.log", 210_000, RowKind::Redacted),
                row("logs/app.log", 48_000, RowKind::Redacted),
                row("hosting/hosting.json", 1_200, RowKind::Redacted),
                row(
                    "logs/rpt/Arma3_x64_2026-11-30_18-22-40.rpt",
                    61_000_000,
                    RowKind::LeftOut,
                ),
                row("manifest.json", 0, RowKind::Generated),
            ];
            app.model.report_plan = Some((Options::default(), rows));
            app.model.report_perf = Some(std::path::PathBuf::from("perf.json"));
            app.model.report_path = Some(std::path::PathBuf::from(
                r"C:\Users\Pat\AppData\Local\EEM\reports\EEM-report-20261208-210455.zip",
            ));
        }
        _ => {}
    }
}

#[test]
fn every_page_holds_its_layout_at_every_size() {
    let quick = std::env::var("EEM_LAYOUT_QUICK")
        .map(|v| v == "1")
        .unwrap_or(false);
    let widths: Vec<f32> = if quick {
        vec![720.0, 1100.0, 1920.0]
    } else {
        WIDTHS.to_vec()
    };
    let heights: Vec<f32> = if quick {
        vec![600.0, 1080.0]
    } else {
        HEIGHTS.to_vec()
    };
    let nl = eem_app::gen::i18n::LANGS.len();
    // Languages, then the pseudo-locale (English, lengthened).
    let langs: Vec<(usize, bool)> = (0..nl)
        .map(|i| (i, false))
        .chain(std::iter::once((0, true)))
        .collect();
    let mut seen: BTreeMap<(String, String, String), String> = BTreeMap::new();
    let mut runs = 0usize;
    for &(fname, scale, semi) in &FACES {
    for (lang, pseudo) in &langs {
        eem_app::ui::tr::set_pseudo(*pseudo);
        for dark in [false, true] {
            for wide in [false, true] {
                for tag in ["", "detail", "missions", "session", "report", "join", "update", "noarma", "addons", "licence", "licencetext", "serveroff", "serveradv", "serverkey", "newkey", "resetsrv", "addacct", "newterrain", "newmission", "rename", "forget", "unban", "srvgate", "gateask", "sessaccess", "joingate", "eemcopy"] {
                    let mut app = App::new(
                        Model::fixture(),
                        *lang,
                        if dark {
                            ThemePref::Dark
                        } else {
                            ThemePref::Light
                        },
                    );
                    app.force_dark = Some(dark);
                    app.rail_expanded = Some(wide);
                    app.fonts = Some(style::builtin_fonts(scale, semi));
                    stage(&mut app, tag);
                    let pages: &[Page] = match tag {
                        "detail" => &[Page::Mods],
                        // The addons block is on Mods and on Compatibility (one function).
                        "addons" => &[Page::Mods, Page::Compat],
                        "missions" | "licence" => &[Page::Play],
                        "licencetext" => &[Page::Help],
                        "serveroff" | "serveradv" | "serverkey" | "newkey" | "resetsrv" | "addacct" | "srvgate" | "gateask" => &[Page::Server],
                        "sessaccess" => &[Page::Sessions],
                        "joingate" | "eemcopy" => &[Page::Play],
                        "newterrain" | "newmission" | "rename" | "forget" | "unban" => &[Page::Sessions],
                        "session" => &[Page::Sessions],
                        "report" | "update" => &[Page::Help],
                        "join" => &[Page::Play],
                        // What reads platform_arma: the launch, the Arma settings, Help, the rail's status.
                        "noarma" => &[Page::Play, Page::Settings, Page::Help],
                        _ => &Page::ALL,
                    };
                    let mut h = Harness::builder()
                        .with_size(Vec2::new(widths[0], heights[0]))
                        .with_pixels_per_point(1.0)
                        .build_eframe(|_cc| Shot(app));
                    h.run_steps(1);
                    h.ctx.all_styles_mut(|s| {
                        s.interaction.tooltip_delay = 0.0;
                        s.interaction.show_tooltips_only_when_still = false;
                    });
                    let mut checked: std::collections::HashSet<String> = std::collections::HashSet::new();
                    for &w in &widths {
                        for &hgt in &heights {
                            h.set_size(Vec2::new(w, hgt));
                            for &page in pages {
                                h.state_mut().0.page = page;
                                h.run_steps(3);
                                runs += 1;
                                let mut found = check(&h, w, hgt, wide);
                                // Under a dialog the page takes no hover by design: its tooltips are checked without it.
                                if !["licence", "newterrain", "newmission", "newkey", "resetsrv", "addacct", "rename", "forget", "unban", "gateask"].contains(&tag) {
                                    found.extend(cut_without_tooltip(&mut h, w, hgt, &mut checked));
                                }
                                for (rule, what) in found {
                                    let lname = if *pseudo {
                                        "pseudo"
                                    } else {
                                        eem_app::gen::i18n::LANGS[*lang]
                                    };
                                    let key = (
                                        rule,
                                        format!(
                                            "{}{}",
                                            page.slug(),
                                            if tag.is_empty() {
                                                String::new()
                                            } else {
                                                format!("-{}", tag)
                                            }
                                        ),
                                        what,
                                    );
                                    seen.entry(key).or_insert_with(|| {
                                        format!(
                                            "{}x{} {} {} {} rail={}",
                                            w,
                                            hgt,
                                            fname,
                                            lname,
                                            if dark { "dark" } else { "light" },
                                            if wide { "open" } else { "collapsed" }
                                        )
                                    });
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    }
    eem_app::ui::tr::set_pseudo(false);
    let report: Vec<String> = seen
        .iter()
        .map(|((rule, page, what), at)| {
            format!("{:<16} {:<16} {}  (first at {})", rule, page, what, at)
        })
        .collect();
    println!("{} renders checked", runs);
    assert!(
        report.is_empty(),
        "{} layout problems:\n{}",
        report.len(),
        report.join("\n")
    );
}

/// The rail's status block in every state it can be in (Model::RAIL_STATES), in every language and the
/// pseudo-locale, both faces, rail open and collapsed, short and tall windows: the layout rules above
/// hold, and in the open rail each fact has its own row that says its state in words, in reading and
/// Tab order (session, game, server, then language, theme, version, Support), above the nav's end.
#[test]
fn the_rail_status_holds_in_every_state() {
    let nl = eem_app::gen::i18n::LANGS.len();
    let langs: Vec<(usize, bool)> = (0..nl).map(|i| (i, false)).chain(std::iter::once((0, true))).collect();
    let mut bad: BTreeMap<(String, String), String> = BTreeMap::new();
    for state in Model::RAIL_STATES {
        for &(fname, scale, semi) in &FACES {
            for (lang, pseudo) in &langs {
                eem_app::ui::tr::set_pseudo(*pseudo);
                for wide in [true, false] {
                    let mut model = Model::fixture();
                    model.stage_rail(state);
                    let rows = eem_app::ui::rail_status(&model, *lang);
                    let mut app = App::new(model, *lang, ThemePref::Light);
                    app.force_dark = Some(false);
                    app.rail_expanded = Some(wide);
                    app.fonts = Some(style::builtin_fonts(scale, semi));
                    app.page = Page::Play;
                    let mut h = Harness::builder().with_size(Vec2::new(1280.0, 600.0)).with_pixels_per_point(1.0).build_eframe(|_cc| Shot(app));
                    h.run_steps(1);
                    h.ctx.all_styles_mut(|s| {
                        s.interaction.tooltip_delay = 0.0;
                        s.interaction.show_tooltips_only_when_still = false;
                    });
                    let mut checked = std::collections::HashSet::new();
                    for (w, hgt) in [(1280.0, 600.0), (1280.0, 860.0), (1920.0, 1440.0)] {
                        h.set_size(Vec2::new(w, hgt));
                        // The app keeps reading the real Arma process: put the staged state back.
                        h.state_mut().0.model.stage_rail(state);
                        h.run_steps(3);
                        let at = format!("{} {} {} {}x{} rail={}", state, fname, if *pseudo { "pseudo" } else { eem_app::gen::i18n::LANGS[*lang] }, w, hgt, if wide { "open" } else { "collapsed" });
                        let mut found = check(&h, w, hgt, wide);
                        found.extend(cut_without_tooltip(&mut h, w, hgt, &mut checked));
                        if wide && hgt >= 860.0 {
                            // Every row present, whole, in order, under everything the nav shows.
                            let rail = &panes(&h)[0];
                            let mut last_y = f32::MIN;
                            let nav_end = rail.iter().filter(|f| f.role == Role::Button && Page::ALL.iter().any(|p| f.label.starts_with(p.label(*lang)))).map(|f| f.rect.bottom()).fold(0.0, f32::max);
                            for r in &rows {
                                let want: String = r.spoken().chars().take(40).collect();
                                match rail.iter().find(|f| f.role == Role::Link && f.label == want) {
                                    None => found.push(("rail.status-missing".into(), r.spoken())),
                                    Some(f) => {
                                        if f.rect.top() < last_y || f.rect.top() < nav_end {
                                            found.push(("rail.status-order".into(), r.spoken()));
                                        }
                                        last_y = f.rect.bottom();
                                    }
                                }
                            }
                            // The value is never cut in the open rail, except a long title (middle cut,
                            // whole in the hover text).
                            // Nothing in the open rail is drawn with an ellipsis: names, states,
                            // tags, language, version, Support. A title too long for two lines is
                            // cut in the middle by hand (it is not an elided galley) and must still
                            // fit two lines.
                            for (text, at) in elided(&h, w, hgt) {
                                if at.x < layout::RAIL_WIDE {
                                    found.push(("rail.cut".into(), text));
                                }
                            }
                            if state.starts_with("long") {
                                let hdr = rail.iter().find(|f| f.role == Role::Link && f.label.starts_with(&rows[0].spoken().chars().take(40).collect::<String>())).map(|f| f.rect.height()).unwrap_or(0.0);
                                // The key line, two lines of name, and the tag's line when it had to move
                                // under them (pseudo-locale): under 95 px at either face; a third
                                // line of name would pass it.
                                if hdr > 95.0 {
                                    found.push(("rail.session-3-lines".into(), format!("{hdr}")));
                                }
                            }
                            // Language, theme and the foot come after the status, in the tree as on screen.
                            let lang_name = eem_app::gen::i18n::LANG_NAMES[*lang];
                            match rail.iter().position(|f| f.label == lang_name) {
                                Some(i) if rail[i].rect.top() >= last_y => {}
                                _ => found.push(("rail.display-order".into(), lang_name.into())),
                            }
                        }
                        for (rule, what) in found {
                            bad.entry((rule, what)).or_insert_with(|| at.clone());
                        }
                    }
                }
            }
        }
    }
    eem_app::ui::tr::set_pseudo(false);
    let report: Vec<String> = bad.iter().map(|((r, w), at)| format!("{:<20} {}  (first at {})", r, w, at)).collect();
    assert!(report.is_empty(), "{} rail problems:\n{}", report.len(), report.join("\n"));
}

/// What each state says, in words: the state is never left to the colour of a mark.
#[test]
fn each_rail_row_says_its_state_in_words() {
    use eem_app::ui::{rail_status, Action};
    let say = |state: &str, l: usize| -> Vec<String> {
        let mut m = Model::fixture();
        m.stage_rail(state);
        rail_status(&m, l).iter().map(|r| r.spoken()).collect()
    };
    assert_eq!(say("private", 0), ["Session: Operation Harbor, Private", "Arma 3: Not running", "Server: Running on this PC, Port 8090"]);
    assert_eq!(say("public", 1)[0], "Session: Operation Harbor, Publique");
    assert_eq!(say("nosession", 0)[0], "Session: No session");
    assert_eq!(say("game-on", 0)[1], "Arma 3: Running");
    assert_eq!(say("server-off", 0)[2], "Server: Stopped");
    assert_eq!(say("server-game", 1)[2], "Serveur: Lancé par le jeu, Port 8090");
    // The session goes with the server: a stopped server lists no session.
    assert_eq!(say("server-off", 0)[0], "Session: No session");
    let mut m = Model::fixture();
    m.arma.dir = None;
    let rows = rail_status(&m, 0);
    assert_eq!((rows[1].value.as_str(), &rows[1].go), ("Not found", &Action::Go(Page::Settings)));
    assert_eq!(rows[0].go, Action::Go(Page::Sessions));
    assert_eq!(rows[2].go, Action::Go(Page::Server));
}

/// One view as a PNG, for looking at what the check reports:
/// EEM_SNAP="page[-detail|-missions],width,height,lang|pseudo,open|collapsed,light|dark;..." EEM_SNAP_OUT=<folder>.
/// EEM_SNAP_SCALE=1.15,1.30 draws with the built-in faces at those scales (regular, semibold), as the check
/// does, instead of this PC's fonts.
#[test]
#[ignore]
fn snap() {
    let out = std::path::PathBuf::from(std::env::var("EEM_SNAP_OUT").expect("EEM_SNAP_OUT"));
    std::fs::create_dir_all(&out).unwrap();
    for spec in std::env::var("EEM_SNAP")
        .expect("EEM_SNAP")
        .split(';')
        .filter(|s| !s.trim().is_empty())
    {
        let f: Vec<&str> = spec.trim().split(',').collect();
        let (page, tag) = f[0].split_once('-').unwrap_or((f[0], ""));
        let (w, hgt): (f32, f32) = (f[1].parse().unwrap(), f[2].parse().unwrap());
        let pseudo = f[3] == "pseudo";
        let lang = if pseudo {
            0
        } else {
            eem_app::ui::tr::lang_index(f[3])
        };
        let wide = f.get(4) == Some(&"open");
        let dark = f.get(5) == Some(&"dark");
        eem_app::ui::tr::set_pseudo(pseudo);
        let mut app = App::new(
            Model::fixture(),
            lang,
            if dark {
                ThemePref::Dark
            } else {
                ThemePref::Light
            },
        );
        app.force_dark = Some(dark);
        app.rail_expanded = Some(wide);
        if let Ok(v) = std::env::var("EEM_SNAP_SCALE") {
            let (a, b) = v.split_once(',').unwrap_or((&v, &v));
            app.fonts = Some(style::builtin_fonts(a.parse().unwrap(), b.parse().unwrap()));
        }
        stage(&mut app, tag);
        app.page = Page::ALL
            .into_iter()
            .find(|p| p.slug() == page)
            .expect("page slug");
        let mut h = Harness::builder()
            .with_size(Vec2::new(w, hgt))
            .with_pixels_per_point(1.0)
            .build_eframe(|_cc| Shot(app));
        h.run_steps(4);
        if let Some(label) = f.get(6) {
            h.get_by_label_contains(label).click();
            h.run_steps(4);
        }
        h.render()
            .expect("render")
            .save(out.join(format!("{}.png", spec.trim().replace(|c: char| !c.is_ascii_alphanumeric() && c != '-', "_"))))
            .unwrap();
        eem_app::ui::tr::set_pseudo(false);
    }
}
