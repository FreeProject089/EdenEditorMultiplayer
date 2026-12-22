//! Six of the eight pages (Play, Mods, Server, Compat, Settings, Help), built only from the kit in
//! widgets.rs. Sessions lives in admin_view.rs, Docs in docs_view.rs.
use super::model::{Probe, Toast};
use super::style::{c, semibold};
use super::tr::{t, tf, tn};
use super::widgets::{self as w, Tone};
use super::{Action, CompatShow, Ctx, EdenKind, HostMode, PlayKind, ThemePref};
use crate::core::{compat, game, mods, preset};
use eframe::egui::{self, Frame, Layout, Margin, RichText, Ui};

/// A data row whose value can be copied.
fn copy_row(ui: &mut Ui, cx: &mut Ctx, first: bool, key: &str, value: &str) {
    let (p, l) = (cx.p, cx.l);
    let mut hit = false;
    w::data_row(ui, p, first, key, value, true, |ui| hit = w::quiet(ui, p, t(l, "app.common.copy")).clicked());
    if hit {
        ui.ctx().copy_text(value.to_string());
        cx.m.toast = Some(Toast::new(t(l, "app.common.copied"), false));
    }
}

/// The result of the last action of `area`, shown where it was asked, with a way to dismiss it.
fn inline(ui: &mut Ui, cx: &mut Ctx, area: &'static str) {
    if let Some((text, bad)) = cx.m.inline.get(area).cloned() {
        ui.add_space(w::S1);
        if w::notice(ui, cx.p, if bad { Tone::Bad } else { Tone::Ok }, &text, Some(t(cx.l, "app.common.dismiss"))) {
            cx.m.inline.remove(area);
        }
        // An error someone else may have to look at: the report is one click away.
        if bad && area != "report" && w::link(ui, cx.p, RichText::new(t(cx.l, "app.report.open")).size(w::T_BLOCK)).clicked() {
            cx.f.report_open = true;
            cx.out.push(Action::Go(super::Page::Help));
        }
    }
}

/// Before this, a time is not a date: 0, a missing field, seconds where milliseconds were meant, or
/// the game's clock (its ops carry `diag_tickTime` in ms, time since the game started, which the
/// server keeps as is: an op made 12 minutes into a session read as 1970, "20,000 days ago").
pub const FIRST_REAL_MS: i64 = 978_307_200_000; // 2001-01-01

/// "3 min ago", "5 h ago", "2 d ago", then the date past a week; "just now" under a minute and for a
/// time ahead of this PC's clock (two PCs differ by seconds); None for a time that is not one.
pub fn when(l: usize, now_ms: i64, then_ms: i64) -> Option<String> {
    if then_ms < FIRST_REAL_MS {
        return None;
    }
    let s = (now_ms - then_ms) / 1000;
    Some(if s < 60 {
        t(l, "app.when.now").to_string()
    } else if s < 3600 {
        tf(l, "app.when.min", &[&(s / 60).to_string()])
    } else if s < 86400 {
        tf(l, "app.when.h", &[&(s / 3600).to_string()])
    } else if s < 7 * 86400 {
        tf(l, "app.when.d", &[&(s / 86400).to_string()])
    } else {
        let (y, m, d) = crate::core::intent::civil(then_ms.div_euclid(86_400_000));
        tf(l, "app.when.on", &[&format!("{:04}-{:02}-{:02}", y, m, d)])
    })
}

/// What is left of a wait: "24 h", then "50 min" (rounded up: never "0 min").
pub fn left(l: usize, ms: i64) -> String {
    let min = ((ms + 59_999) / 60_000).max(1);
    if min >= 60 { tf(l, "app.left.h", &[&((min + 59) / 60).to_string()]) } else { tf(l, "app.left.min", &[&min.to_string()]) }
}

fn ago(l: usize, now_ms: i64, then_ms: i64) -> String {
    when(l, now_ms, then_ms).unwrap_or_default()
}

pub(super) fn ago_pub(l: usize, now_ms: i64, then_ms: i64) -> String {
    ago(l, now_ms, then_ms)
}

#[cfg(test)]
mod when_tests {
    use super::when;
    const NOW: i64 = 1_797_319_859_450; // 2026-12-15, from the scratch server's answers

    #[test]
    fn a_time_that_is_not_one_shows_nothing() {
        assert_eq!(when(0, NOW, 0), None);
        assert_eq!(when(0, NOW, -5), None);
        // Seconds where ms were meant, and the game's diag_tickTime in ms (12 min into a session).
        assert_eq!(when(0, NOW, NOW / 1000), None);
        assert_eq!(when(0, NOW, 754_321), None);
    }

    #[test]
    fn near_times_are_ages_and_far_ones_dates() {
        assert_eq!(when(0, NOW, NOW + 5_000).as_deref(), Some("just now"), "the other PC's clock is ahead");
        assert_eq!(when(1, NOW, NOW - 20_000).as_deref(), Some("à l’instant"));
        assert_eq!(when(0, NOW, NOW - 3 * 60_000).as_deref(), Some("3 min ago"));
        assert_eq!(when(0, NOW, NOW - 5 * 3_600_000).as_deref(), Some("5 h ago"));
        assert_eq!(when(1, NOW, NOW - 2 * 86_400_000).as_deref(), Some("il y a 2 j"));
        assert_eq!(when(0, NOW, 1_765_000_000_000).as_deref(), Some("on 2025-12-06"));
    }

    /// The Activity tab's groups, as a real eem-server answered them (tests/fixtures/server_dates.json,
    /// captured from a scratch server fed two ops stamped like the app and one like the game): the
    /// game's op has no age, the others have a real one.
    #[test]
    fn the_real_servers_answers_give_real_ages() {
        let raw = include_str!("../../tests/fixtures/server_dates.json");
        let j = eem_common::json::parse(raw).unwrap();
        let groups = crate::core::admin::activity(j.get("/admin/api/activity?sessionId=sess_dates2&limit=80"));
        let ages: Vec<Option<String>> = groups.iter().map(|g| when(0, NOW, g.last_at)).collect();
        assert_eq!(ages, vec![None, Some("just now".to_string())]);
        let ov = crate::core::admin::sessions(j.get("/admin/api/overview"), j.get("/v1/sessions?all=1"));
        assert!(ov.iter().all(|s| when(0, NOW, s.created_at).is_some()), "createdAt is server time in ms");
        let g = crate::core::admin::git(j.get("/admin/api/git?sessionId=sess_dates2"));
        assert!(g.snapshots.iter().all(|s| when(0, NOW, s.created_at).is_some()));
        assert!(g.branches.iter().all(|b| when(0, NOW, b.created_at).is_some()));
    }
}

pub(super) fn header_pub(ui: &mut Ui, cx: &mut Ctx, title: &str, sub: &str, actions: impl FnOnce(&mut Ui, &mut Ctx)) {
    header(ui, cx, title, sub, actions)
}

fn header(ui: &mut Ui, cx: &mut Ctx, title: &str, sub: &str, actions: impl FnOnce(&mut Ui, &mut Ctx)) {
    let (p, l) = (cx.p, cx.l);
    w::page_header(ui, p, t(l, title), t(l, sub), |ui| actions(ui, cx));
}

pub fn play(ui: &mut Ui, cx: &mut Ctx) {
    let l = cx.l;
    header(ui, cx, "app.play.title", "app.play.sub", |_, _| {});
    if !cx.m.platform_arma {
        w::notice(ui, cx.p, Tone::Info, t(l, "app.play.noArmaPlatform"), None);
        ui.add_space(w::S5);
    }
    if let Some(r) = cx.m.mission_picked.take() {
        match r {
            Ok(id) => {
                cx.f.eden_mission = id;
                cx.f.eden_kind = EdenKind::Mission;
                cx.f.mission_list = false;
                cx.m.inline.remove("mission");
            }
            Err(e) => {
                cx.m.inline.insert("mission", (e, true));
            }
        }
    }
    checklist(ui, cx);
    let width = cx.width;
    w::two_panes(ui, width, 0.62, cx, |ui, cx| launch_section(ui, cx), |ui, cx| server_status(ui, cx));
    if cx.f.mission_list && cx.f.play_kind != PlayKind::Join {
        mission_browser(ui, cx);
    }
}

/// Play shows the server's state and leaves its controls to the Server tab.
fn server_status(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    let (st, tone) = state_badge(cx);
    let running = cx.m.server_running();
    let mut go = false;
    w::section(
        ui,
        p,
        t(l, "app.mirror.title"),
        "",
        |ui| {
            w::badge(ui, p, st, tone);
        },
        |ui| {
            if running {
                let a = cx.m.addresses().into_iter().next().unwrap_or_default();
                if !a.is_empty() {
                    copy_row(ui, cx, true, t(l, "app.mirror.addresses"), &a);
                }
                let code = cx.m.hosting.session.code.clone();
                if !code.is_empty() {
                    copy_row(ui, cx, a.is_empty(), t(l, "app.mirror.code"), &code);
                }
            }
            w::row(ui, p, !running, |ui| {
                w::note(ui, p, if running { t(l, "app.play.serverOwned") } else { t(l, "app.play.serverOff") });
                if w::quiet(ui, p, t(l, "app.play.openServer")).clicked() {
                    go = true;
                }
            });
        },
    );
    if go {
        cx.out.push(Action::Go(super::Page::Server));
    }
}

/// Everything a launch needs, on one line: each item says what is wrong and links to the fix.
fn checklist(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    let m = &cx.m;
    let mut items: Vec<(Tone, String, Option<Action>)> = Vec::new();
    if m.platform_arma {
        items.push(match &m.arma.dir {
            Some(_) => (Tone::Ok, t(l, "app.check.arma.ok").to_string(), None),
            None => (Tone::Warn, t(l, "app.check.arma.no").to_string(), Some(Action::DetectArma)),
        });
        items.push(match &m.arma.eem {
            Some(e) => (Tone::Ok, tf(l, "app.check.eem.ok", &[if e.version.is_empty() { "?" } else { &e.version }]), None),
            None => (Tone::Bad, t(l, "app.check.eem.no").to_string(), Some(Action::OpenUrl(game::workshop_url(game::WORKSHOP_ID)))),
        });
        // Always green: launch.rs and game::steam_args drop -useBE and -beservice from every
        // launch, because with BattlEye on the EEM extension does not load.
        items.push((Tone::Ok, t(l, "app.check.battleye").to_string(), None));
    }
    let on = m.enabled_mods();
    let missing = m.missing_mods().len();
    items.push(if missing > 0 {
        (Tone::Warn, tf(l, "app.check.mods.missing", &[&on.to_string(), &missing.to_string()]), Some(Action::Go(super::Page::Mods)))
    } else {
        (Tone::Ok, tf(l, "app.check.mods.ok", &[&on.to_string()]), Some(Action::Go(super::Page::Mods)))
    });
    items.push(match (m.server_running(), m.diag.health) {
        (true, Probe::No) => (Tone::Warn, t(l, "app.check.server.unreachable").to_string(), Some(Action::Diagnose)),
        (true, _) => (Tone::Ok, tf(l, "app.check.server.ok", &[&m.hosting.server.port.to_string()]), None),
        (false, _) => (Tone::Neutral, t(l, "app.check.server.off").to_string(), None),
    });
    let mut act: Option<Action> = None;
    w::group(ui, p, |ui| {
        Frame::new().inner_margin(Margin::symmetric(w::ROW_X as i8, w::S3 as i8)).show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.horizontal_wrapped(|ui| {
                // No gap between wrapped lines: each line is already a 32 px target for 18 px of
                // text, and the extra gap made the second line read as a separate block at 150 %.
                ui.spacing_mut().item_spacing = egui::vec2(w::S2, 0.0);
                for (tone, text, a) in items {
                    // Not a nested horizontal: that would take the whole line and never wrap.
                    {
                        // Mark, gap and the button's own padding travel with the text: they never split across lines.
                        let need = w::text_width(ui, &text, egui::FontId::proportional(w::T_BLOCK)) + 9.0 + w::S2 + 2.0 * ui.spacing().button_padding.x + 2.0;
                        if ui.max_rect().right() - ui.cursor().min.x < need && ui.cursor().min.x > ui.max_rect().min.x + 1.0 {
                            ui.end_row();
                        }
                        // Full row height: after a wrap, a 9 px mark would sit at the top of the new row, above its text.
                        let (mark, _) = ui.allocate_exact_size(egui::vec2(9.0, w::CTL_SM), egui::Sense::hover());
                        w::state_mark(ui.painter(), mark.center(), 4.0, tone, p, None);
                        match a {
                            Some(a) if tone != Tone::Ok || matches!(a, Action::Go(_)) => {
                                let r = ui.add(egui::Button::new(RichText::new(&text).size(w::T_BLOCK).color(c(p.ink))).frame(false).min_size(egui::vec2(0.0, w::CTL_SM)));
                                if r.on_hover_text(t(l, "app.check.fix")).clicked() {
                                    act = Some(a);
                                }
                            }
                            _ => {
                                ui.add(egui::Label::new(RichText::new(&text).size(w::T_BLOCK).color(c(p.ink))).extend());
                            }
                        }
                        ui.add_space(w::S3);
                    }
                }
            });
        });
    });
    ui.add_space(w::S5);
    if let Some(a) = act {
        cx.out.push(a);
    }
}

/// The main path: what to play with, how, where, then one Launch button.
fn launch_section(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    let said = super::summary::sentence(l, &summary_facts(cx));
    w::section(
        ui,
        p,
        t(l, "app.launch.title"),
        "",
        |_| {},
        |ui| {
            // What the button will do, said once, above the choices that change it.
            w::row(ui, p, true, |ui| {
                ui.add(egui::Label::new(RichText::new(&said).size(w::T_BLOCK).color(c(p.ink))).wrap());
            });
            // Already hosting: say so before anyone starts a second one. The server is reused either
            // way; stopping it is on the Server page, behind its confirmation.
            if let Some(title) = cx.m.session_line().filter(|_| cx.f.play_kind == PlayKind::Host) {
                ui.add_space(w::S1);
                let vis = t(l, if cx.m.session_public() == Some(true) { "app.host.public" } else { "app.host.private" });
                if w::notice(ui, p, Tone::Info, &tf(l, "app.host.youHost", &[&title, vis]), Some(t(l, "app.host.youHost.manage"))) {
                    cx.out.push(Action::Go(super::Page::Server));
                }
            }
            // 1. Mods
            let on = cx.m.enabled_mods();
            let sets = cx.m.mods.sets.iter().map(|s| s.name.clone()).collect::<Vec<_>>();
            let mut go_mods = false;
            let mut pick = false;
            w::form_row(ui, p, false, t(l, "app.launch.mods"), &tf(l, "app.launch.mods.hint", &[&on.to_string()]), |ui, _| {
                ui.horizontal_wrapped(|ui| {
                    ui.spacing_mut().item_spacing.x = w::S2;
                    if w::secondary(ui, p, t(l, "app.launch.mods.choose"), true).clicked() {
                        go_mods = true;
                    }
                    if w::secondary(ui, p, t(l, "app.preset.open"), true).on_hover_text(cx.keys.text(super::keys::Cmd::OpenPreset)).clicked() {
                        pick = true;
                    }
                    for n in sets.iter().take(3) {
                        if w::quiet(ui, p, n).on_hover_text(t(l, "app.sets.apply")).clicked() {
                            let before = cx.m.mods.clone();
                            if mods::apply_set(&mut cx.m.mods, n) {
                                cx.out.push(Action::SaveMods);
                                cx.m.toast = Some(Toast { undo: Some(before), ..Toast::new(tf(l, "app.sets.applied", &[n]), false) });
                            }
                        }
                    }
                });
            });
            if go_mods {
                cx.out.push(Action::Go(super::Page::Mods));
            }
            if pick {
                cx.out.push(Action::Go(super::Page::Mods));
                cx.out.push(Action::PickPreset);
            }
            // 2. How
            let help = match cx.f.play_kind {
                PlayKind::Host => t(l, "app.launch.how.host.hint"),
                PlayKind::Join => t(l, "app.launch.how.join.hint"),
                PlayKind::Alone => t(l, "app.launch.how.alone.hint"),
            };
            w::form_row(ui, p, false, t(l, "app.launch.how"), help, |ui, _| {
                w::segmented(
                    ui,
                    p,
                    &mut cx.f.play_kind,
                    &[(PlayKind::Host, t(l, "app.launch.how.host")), (PlayKind::Join, t(l, "app.launch.how.join")), (PlayKind::Alone, t(l, "app.launch.how.alone"))],
                );
            });
            match cx.f.play_kind {
                PlayKind::Host => host_fields(ui, cx),
                PlayKind::Join => join_fields(ui, cx),
                PlayKind::Alone => {}
            }
            // 3. Where
            if cx.f.play_kind != PlayKind::Join {
                where_fields(ui, cx);
            }
        },
    );
}

/// Play's action bar, always in view under the form: the one start button (and "server only" when
/// hosting here), the reason it is off, what the last action answered, and the steps of a launch.
pub fn play_bar(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    let busy = cx.m.busy.clone();
    let why = blocked_reason(cx);
    // One source for both: the button is off exactly when a blocking reason is shown beside it.
    let ok = why.as_ref().is_none_or(|b| !b.blocks);
    let label = match cx.f.play_kind {
        PlayKind::Host => t(l, "app.host.go"),
        PlayKind::Join => t(l, "app.join.go"),
        PlayKind::Alone => t(l, "app.eden.go"),
    };
    ui.horizontal_wrapped(|ui| {
        ui.spacing_mut().item_spacing.x = w::S2;
        if w::primary(ui, p, label, ok && busy.is_none()).clicked() {
            launch(cx, true);
        }
        if cx.f.play_kind == PlayKind::Host && cx.f.host_mode != HostMode::Shared && w::secondary(ui, p, t(l, "app.host.only"), busy.is_none()).on_hover_text(t(l, "app.host.only.hint")).clicked() {
            launch(cx, false);
        }
        if let Some(b) = busy.as_ref() {
            ui.add_space(w::S2);
            ui.add(egui::Spinner::new().size(12.0).color(c(p.ink_2)));
            ui.label(RichText::new(b).size(w::T_BLOCK).color(c(p.ink_2)));
        }
    });
    if let Some(b) = why {
        let action = (!b.fix.is_empty()).then(|| t(l, b.fix));
        ui.add_space(w::S2);
        if w::notice(ui, p, if b.blocks { Tone::Neutral } else { Tone::Warn }, &b.text, action) {
            match b.go {
                Fix::Here => {}
                Fix::Go(pg) => cx.out.push(Action::Go(pg)),
                Fix::Missions => cx.f.mission_list = true,
                Fix::Url(u) => cx.out.push(Action::OpenUrl(u)),
            }
        }
    }
    let area = match cx.f.play_kind {
        PlayKind::Host => "host",
        PlayKind::Join => "join",
        PlayKind::Alone => "eden",
    };
    eem_copy_line(ui, cx);
    inline(ui, cx, area);
    missing_deps(ui, cx);
    join_gate(ui, cx);
    launch_steps(ui, cx);
}

/// Which EEM copy Play starts, said beside the button whenever there is a choice (several copies,
/// or "Local copy" set): its version and folder (shortened), a warning when another copy found is
/// newer, and with several local copies the pick, remembered in Settings.
fn eem_copy_line(ui: &mut Ui, cx: &mut Ctx) {
    if !cx.m.platform_arma {
        return;
    }
    let Some(eem) = cx.m.arma.eem.clone() else { return };
    let local_first = cx.m.settings.eem_copy == "local";
    let note = cx.m.arma.eem_note.clone();
    if !local_first && cx.m.arma.eem_copies.len() < 2 && note == game::EemNote::default() {
        return;
    }
    let (p, l) = (cx.p, cx.l);
    ui.add_space(w::S2);
    ui.add(egui::Label::new(RichText::new(eem_uses(l, &eem)).size(w::T_BLOCK).color(c(p.ink_2))).wrap());
    for (text, _) in eem_warnings(l, &note) {
        ui.add_space(w::S1);
        w::notice(ui, p, Tone::Warn, &text, None);
    }
    let locals: Vec<game::EemCopy> = cx.m.arma.eem_copies.iter().filter(|c| c.kind == "local").cloned().collect();
    if local_first && locals.len() >= 2 {
        ui.add_space(w::S1);
        ui.horizontal(|ui| {
            ui.spacing_mut().item_spacing.x = w::S2;
            w::label(ui, p, t(l, "app.eem.pick"));
            let shown = copy_words(l, &eem);
            let mut picked: Option<String> = None;
            let spoken = format!("{}: {}", t(l, "app.eem.pick"), shown);
            w::combo(ui, "eem-local", &shown, ui.available_width().min(420.0), |ui| {
                for cp in &locals {
                    if ui.selectable_label(cp.dir == eem.dir, copy_words(l, cp)).clicked() {
                        picked = Some(cp.dir.to_string_lossy().to_string());
                    }
                }
            })
            .on_hover_text(&shown)
            .widget_info(|| egui::WidgetInfo::labeled(egui::Role::ComboBox, true, &spoken));
            if let Some(d) = picked.filter(|d| *d != cx.m.settings.eem_local) {
                let mut s = cx.m.settings.clone();
                s.eem_local = d.clone();
                if let Some(dr) = cx.f.draft.as_mut() {
                    dr.eem_local = d;
                }
                cx.out.push(Action::SaveSettings(s));
            }
        });
    }
}

/// "EEM 0.7.0 - ...\\Arma 3\\@EEM": a copy as the pick lists it.
pub fn copy_words(l: usize, cp: &game::EemCopy) -> String {
    let v = if cp.version.is_empty() { t(l, "app.eem.versionUnknown").to_string() } else { cp.version.clone() };
    format!("EEM {} - {}", v, game::short_dir(&cp.dir))
}

/// The sentence that says which copy starts (Play, the launch toast and the app log).
pub fn eem_uses(l: usize, cp: &game::EemCopy) -> String {
    let v = if cp.version.is_empty() { t(l, "app.eem.versionUnknown").to_string() } else { cp.version.clone() };
    tf(l, "app.eem.uses", &[&v, &game::short_dir(&cp.dir)])
}

/// The launch toast's part about EEM: which copy starts, then any warning.
pub fn launch_copy_words(l: usize, cp: &game::EemCopy, n: &game::EemNote) -> String {
    let mut out = eem_uses(l, cp);
    for (w, _) in eem_warnings(l, n) {
        out.push(' ');
        out.push_str(&w);
    }
    out
}

/// What the note asks to say, each with its key (tests read the keys).
pub fn eem_warnings(l: usize, n: &game::EemNote) -> Vec<(String, &'static str)> {
    let mut out = Vec::new();
    if let Some(nw) = &n.newer {
        out.push((tf(l, "app.eem.newer", &[&nw.version, &game::short_dir(&nw.dir), t(l, "app.settings.eemCopy")]), "app.eem.newer"));
    }
    if n.unknown {
        out.push((t(l, "app.eem.unknown").to_string(), "app.eem.unknown"));
    }
    if n.pick_gone {
        out.push((t(l, "app.eem.pickGone").to_string(), "app.eem.pickGone"));
    }
    if n.no_local {
        out.push((t(l, "app.eem.noLocal").to_string(), "app.eem.noLocal"));
    }
    out
}

/// The steps of the last launch, each from its own signal (core::progress): done, waiting, or not
/// visible from this PC. Hidden by the user, or when the Arma it started exits.
fn launch_steps(ui: &mut Ui, cx: &mut Ctx) {
    let Some(lp) = cx.m.progress.clone() else {
        return;
    };
    let (p, l) = (cx.p, cx.l);
    let seen = cx.m.progress_seen(&lp);
    let steps = crate::core::progress::steps(&lp, &seen);
    let now_ms = crate::core::paths::now_ms();
    ui.add_space(w::S2);
    let mut hide = false;
    ui.horizontal_wrapped(|ui| {
        ui.spacing_mut().item_spacing = egui::vec2(w::S2, w::S1);
        for (i, (key, st)) in steps.iter().enumerate() {
            use crate::core::progress::State;
            if i > 0 {
                ui.label(RichText::new("›").size(w::T_BLOCK).color(c(p.ink_3)));
            }
            match st {
                State::Now => {
                    ui.add(egui::Spinner::new().size(10.0).color(c(p.ink_2)));
                }
                _ => {
                    let (mark, _) = ui.allocate_exact_size(egui::vec2(9.0, w::CTL_SM), egui::Sense::hover());
                    let tone = if *st == State::Done { Tone::Ok } else { Tone::Neutral };
                    w::state_mark(ui.painter(), mark.center(), 4.0, tone, p, None);
                }
            }
            let ink = match st {
                State::Done | State::Now => p.ink,
                _ => p.ink_3,
            };
            ui.label(RichText::new(t(l, key)).size(w::T_BLOCK).color(c(ink)));
        }
        ui.add_space(w::S3);
        hide = w::quiet(ui, p, t(l, "app.progress.hide")).clicked();
    });
    if let Some(k) = crate::core::progress::hint(&lp, &seen, now_ms) {
        w::hint(ui, p, t(l, k));
    }
    if hide {
        cx.m.progress = None;
    } else if !crate::core::progress::finished(&lp, &seen) {
        // The signals arrive from the poller; the hint's timing needs a frame now and then too.
        ui.ctx().request_repaint_after(std::time::Duration::from_secs(2));
    }
}

/// The last launch was refused because a mod needs others that are not installed: each one as a chip
/// opening its Workshop page, and "Start anyway" for whoever knows better.
fn missing_deps(ui: &mut Ui, cx: &mut Ctx) {
    if cx.m.launch_blocked.is_empty() {
        return;
    }
    let (p, l) = (cx.p, cx.l);
    let needs = cx.m.launch_blocked.clone();
    ui.add_space(w::S2);
    ui.label(RichText::new(t(l, "app.launch.depsTitle")).size(w::T_BLOCK).color(c(p.ink_2)));
    let items: Vec<(String, Tone, String, bool)> =
        needs.iter().map(|n| (n.name.clone(), Tone::Bad, t(l, "app.mod.need.missing").to_string(), !n.link().is_empty())).collect();
    if let Some(i) = w::chips(ui, p, &items, 6, &mut cx.f.needs_open) {
        cx.out.push(Action::OpenUrl(needs[i].link()));
    }
    ui.add_space(w::S1);
    ui.horizontal_wrapped(|ui| {
        ui.spacing_mut().item_spacing.x = w::S2;
        if w::secondary(ui, p, t(l, "app.launch.anyway"), cx.m.busy.is_none()).on_hover_text(t(l, "app.launch.anyway.hint")).clicked() {
            cx.out.push(Action::LaunchAnyway);
        }
        if w::quiet(ui, p, t(l, "app.common.dismiss")).clicked() {
            cx.m.launch_blocked.clear();
        }
    });
}

/// The last join was held: the session or the server turns newcomers away. Who is already a member
/// (or listed) gets in anyway; anyone else needs an invite from its host.
pub fn join_gate(ui: &mut Ui, cx: &mut Ctx) {
    let Some(text) = cx.m.join_gate.clone() else { return };
    let (p, l) = (cx.p, cx.l);
    ui.add_space(w::S2);
    w::notice(ui, p, Tone::Warn, &text, None);
    ui.add_space(w::S1);
    ui.horizontal_wrapped(|ui| {
        ui.spacing_mut().item_spacing.x = w::S2;
        if w::secondary(ui, p, t(l, "app.access.join.anyway"), cx.m.busy.is_none()).on_hover_text(t(l, "app.access.join.anyway.hint")).clicked() {
            cx.m.join_gate = None;
            cx.out.push(Action::JoinAnyway);
        }
        if w::quiet(ui, p, t(l, "app.common.dismiss")).clicked() {
            cx.m.join_gate = None;
        }
    });
}

/// A server started on this PC (by this app, the game or another app) that is not a shared-server session.
fn local_server_live(cx: &Ctx) -> bool {
    cx.m.server_running() && cx.m.hosting.mode != "shared"
}

/// A session already runs on the shared server: like a local server, it owns the network until it ends.
fn shared_live(cx: &Ctx) -> bool {
    cx.m.server_running() && cx.m.hosting.mode == "shared"
}

/// How players reach the server running now, read from the model rather than from a form that may be stale.
fn running_reach(cx: &Ctx) -> HostMode {
    let h = &cx.m.hosting;
    if h.mode == "shared" {
        HostMode::Shared
    } else if h.tunnel.state == "up" || h.tunnel.state == "starting" {
        HostMode::Tunnel
    } else if !cx.m.settings.public_server_url.trim().is_empty() && cx.f.reach_forward {
        HostMode::Forward
    } else {
        HostMode::Lan
    }
}

/// The network a Host launch uses: the running server's, unless the shared server was picked.
fn host_mode_now(cx: &Ctx) -> HostMode {
    if shared_live(cx) {
        HostMode::Shared
    } else if local_server_live(cx) && cx.f.host_mode != HostMode::Shared {
        running_reach(cx)
    } else {
        cx.f.host_mode
    }
}

enum Fix {
    /// The field to fill is just above.
    Here,
    Go(super::Page),
    Missions,
    Url(String),
}

/// The one thing to fix before (or about) a launch, said next to the button.
struct Blocked {
    text: String,
    fix: &'static str,
    go: Fix,
    /// False for a warning the launch survives (a mod missing on this PC).
    blocks: bool,
}

fn block(cx: &Ctx, key: &'static str, fix: &'static str, go: Fix) -> Option<Blocked> {
    Some(Blocked { text: t(cx.l, key).to_string(), fix, go, blocks: true })
}

/// Why Launch is greyed out, and the one action that fixes it; else a warning worth reading first.
fn blocked_reason(cx: &Ctx) -> Option<Blocked> {
    let settings = super::Page::Settings;
    if !cx.m.platform_arma {
        return block(cx, "app.play.noArmaPlatform", "", Fix::Here);
    }
    if cx.m.arma.dir.is_none() {
        return block(cx, "app.block.arma", "app.block.arma.fix", Fix::Go(settings));
    }
    if cx.m.arma.eem.is_none() {
        return block(cx, "app.block.eem", "app.block.eem.fix", Fix::Url(game::workshop_url(game::WORKSHOP_ID)));
    }
    match cx.f.play_kind {
        PlayKind::Join => {
            let input = cx.f.join_input.trim();
            if input.is_empty() {
                return block(cx, "app.block.invite", "", Fix::Here);
            }
            match super::summary::invite(input) {
                None => return block(cx, "app.join.badInvite", "", Fix::Here),
                // A bare code joins this PC's server, which has to run.
                Some((None, _)) if !cx.m.server_running() => return block(cx, "app.join.noAddress", "", Fix::Here),
                _ => {}
            }
        }
        PlayKind::Host | PlayKind::Alone => {
            let host = cx.f.play_kind == PlayKind::Host;
            let mode = host_mode_now(cx);
            if host && mode == HostMode::Shared && cx.m.settings.remote_url.is_empty() && cx.m.settings.public_server_url.is_empty() {
                return block(cx, "app.host.sharedMissing", "app.nav.settings", Fix::Go(settings));
            }
            if host && mode == HostMode::Forward && cx.m.settings.public_server_url.trim().is_empty() {
                return block(cx, "app.host.forwardMissing", "app.nav.settings", Fix::Go(settings));
            }
            let place = match cx.f.eden_kind {
                EdenKind::Terrain if cx.f.eden_world.is_empty() => block(cx, "app.block.terrain", "", Fix::Here),
                EdenKind::Mission => match cx.m.missions.iter().find(|m| m.id == cx.f.eden_mission) {
                    None => block(cx, "app.block.mission", "app.block.mission.fix", Fix::Missions),
                    Some(m) if !m.editable() => block(cx, "app.block.packed", "app.block.mission.fix", Fix::Missions),
                    _ => None,
                },
                _ => None,
            };
            if place.is_some() {
                return place;
            }
        }
    }
    let missing = cx.m.missing_mods().len();
    (missing > 0).then(|| Blocked {
        text: if missing == 1 { t(cx.l, "app.block.mods.one").to_string() } else { tf(cx.l, "app.block.mods.n", &[&missing.to_string()]) },
        fix: "app.block.mods.fix",
        go: Fix::Go(super::Page::Mods),
        blocks: false,
    })
}

/// The facts the sentence above the form is made of, read the way `launch` will read them.
fn summary_facts<'a>(cx: &'a Ctx) -> super::summary::Facts<'a> {
    let mission = (cx.f.eden_kind == EdenKind::Mission)
        .then(|| cx.m.missions.iter().find(|m| m.id == cx.f.eden_mission).map(|m| m.name.as_str()))
        .flatten();
    super::summary::Facts {
        kind: cx.f.play_kind,
        mode: host_mode_now(cx),
        title: &cx.f.host_title,
        public: cx.f.host_public,
        max_players: cx.f.host_max,
        password: !cx.f.host_password.is_empty(),
        invite: &cx.f.join_input,
        world: (cx.f.eden_kind == EdenKind::Terrain).then_some(cx.f.eden_world.as_str()),
        mission,
        mods_on: cx.m.enabled_mods(),
        mods_missing: cx.m.missing_mods().len(),
    }
}

fn launch(cx: &mut Ctx, start_arma: bool) {
    cx.out.push(Action::SavePlay);
    match cx.f.play_kind {
        PlayKind::Host => {
            if cx.f.eden_kind == EdenKind::Terrain && !cx.f.eden_world.is_empty() {
                cx.m.settings.eden_world = cx.f.eden_world.clone();
            }
            let mission = if cx.f.eden_kind == EdenKind::Mission { cx.f.eden_mission.clone() } else { String::new() };
            cx.out.push(Action::Host {
                mode: host_mode_now(cx),
                title: cx.f.host_title.trim().to_string(),
                public: cx.f.host_public,
                max_players: cx.f.host_max,
                password: cx.f.host_password.clone(),
                start_arma,
                mission,
                extras: host_extras(cx),
            });
        }
        PlayKind::Join => cx.out.push(Action::Join { input: cx.f.join_input.trim().to_string(), password: cx.f.join_password.clone(), seat: None }),
        PlayKind::Alone => {
            let (world, mission) = match cx.f.eden_kind {
                EdenKind::Terrain => (cx.f.eden_world.clone(), String::new()),
                EdenKind::Mission => (String::new(), cx.f.eden_mission.clone()),
            };
            cx.out.push(Action::Eden { world, mission });
        }
    }
}

fn reach_options(l: usize) -> [(HostMode, &'static str); 4] {
    [(HostMode::Lan, t(l, "app.host.mode.lan")), (HostMode::Tunnel, t(l, "app.host.mode.tunnel")), (HostMode::Forward, t(l, "app.host.mode.forward")), (HostMode::Shared, t(l, "app.host.mode.shared"))]
}

fn reach_hint(l: usize, mode: HostMode) -> &'static str {
    match mode {
        HostMode::Lan => t(l, "app.host.mode.lan.hint"),
        HostMode::Tunnel => t(l, "app.host.mode.tunnel.hint"),
        HostMode::Forward => t(l, "app.host.mode.forward.hint"),
        HostMode::Shared => t(l, "app.host.mode.shared.hint"),
    }
}

fn host_fields(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    // While this PC's server runs, the Server tab owns how players reach it; Play only shows it.
    if shared_live(cx) {
        let name = reach_options(l)[3].1;
        w::form_row(ui, p, false, t(l, "app.host.network"), t(l, "app.host.network.sharedLive"), |ui, _| {
            ui.horizontal_wrapped(|ui| {
                ui.spacing_mut().item_spacing = egui::vec2(w::S2, w::S2);
                w::badge(ui, p, name, Tone::Neutral);
                if w::quiet(ui, p, t(l, "app.play.openServer")).clicked() {
                    cx.out.push(Action::Go(super::Page::Server));
                }
            });
        });
        cx.f.host_mode = HostMode::Shared;
    }
    let live = local_server_live(cx) || shared_live(cx);
    if local_server_live(cx) {
        // The running server's network is changed on Server; here the choice is that server or the shared one.
        let running = running_reach(cx);
        let opts = reach_options(l);
        let pair = [opts.iter().find(|o| o.0 == running).copied().unwrap_or(opts[0]), opts[3]];
        let mut pick = if cx.f.host_mode == HostMode::Shared { HostMode::Shared } else { running };
        let hint = if pick == HostMode::Shared { reach_hint(l, HostMode::Shared) } else { t(l, "app.host.network.live") };
        w::form_row(ui, p, false, t(l, "app.host.network"), hint, |ui, _| {
            ui.horizontal_wrapped(|ui| {
                ui.spacing_mut().item_spacing = egui::vec2(w::S2, w::S2);
                w::segmented(ui, p, &mut pick, &pair);
                if w::quiet(ui, p, t(l, "app.play.openServer")).clicked() {
                    cx.out.push(Action::Go(super::Page::Server));
                }
            });
            if pick == HostMode::Shared && cx.m.settings.remote_url.is_empty() && cx.m.settings.public_server_url.is_empty() {
                if w::notice(ui, p, Tone::Warn, t(l, "app.host.sharedMissing"), Some(t(l, "app.nav.settings"))) {
                    cx.out.push(Action::Go(super::Page::Settings));
                }
            }
        });
        cx.f.host_mode = pick;
    }
    if !live {
        w::form_row(ui, p, false, t(l, "app.host.network"), reach_hint(l, cx.f.host_mode), |ui, _| {
            w::segmented(ui, p, &mut cx.f.host_mode, &reach_options(l));
            if cx.f.host_mode == HostMode::Shared && cx.m.settings.remote_url.is_empty() && cx.m.settings.public_server_url.is_empty() {
                if w::notice(ui, p, Tone::Warn, t(l, "app.host.sharedMissing"), Some(t(l, "app.nav.settings"))) {
                    cx.out.push(Action::Go(super::Page::Settings));
                }
            }
            if cx.f.host_mode == HostMode::Forward && cx.m.settings.public_server_url.trim().is_empty() {
                if w::notice(ui, p, Tone::Warn, t(l, "app.host.forwardMissing"), Some(t(l, "app.nav.settings"))) {
                    cx.out.push(Action::Go(super::Page::Settings));
                }
            }
        });
    }
    w::form_row(ui, p, false, t(l, "app.host.name"), "", |ui, lab| {
        w::input(ui, &mut cx.f.host_title, t(l, "app.host.namePh"), f32::INFINITY, 80).labelled_by(lab.id);
    });
    w::form_row(ui, p, false, t(l, "app.host.visibility"), "", |ui, _| {
        let seg_w = [t(l, "app.host.private"), t(l, "app.host.public")].iter().map(|s| w::text_width(ui, s, egui::FontId::proportional(w::T_BLOCK)) + 28.0).sum::<f32>();
        let max_w = w::text_width(ui, t(l, "app.host.max"), egui::FontId::proportional(w::T_BLOCK)) + w::S2 + 56.0;
        let one_line = seg_w + w::S4 + max_w <= ui.available_width();
        let mut draw = |ui: &mut Ui| {
            let mut public = cx.f.host_public;
            if w::segmented(ui, p, &mut public, &[(false, t(l, "app.host.private")), (true, t(l, "app.host.public"))]) {
                cx.f.host_public = public;
            }
            // The row's height is known before anything is placed: in a plain horizontal the label
            // was centred on the first, shorter line height and sat above the field's middle.
            ui.allocate_ui_with_layout(egui::vec2(max_w, w::CTL), Layout::left_to_right(egui::Align::Center), |ui| {
                ui.spacing_mut().item_spacing.x = w::S2;
                let lab = ui.add(egui::Label::new(RichText::new(t(l, "app.host.max")).size(w::T_LABEL).color(c(p.ink_2))).extend());
                ui.spacing_mut().interact_size = egui::vec2(56.0, w::CTL);
                ui.add(egui::DragValue::new(&mut cx.f.host_max).range(2..=64)).labelled_by(lab.id);
            });
        };
        if one_line {
            ui.allocate_ui_with_layout(egui::vec2(ui.available_width(), w::CTL), Layout::left_to_right(egui::Align::Center), |ui| {
                ui.spacing_mut().item_spacing.x = w::S4;
                draw(ui);
            });
        } else {
            ui.spacing_mut().item_spacing.y = w::S2;
            draw(ui);
        }
    });
    w::form_row(ui, p, false, t(l, "app.host.password"), t(l, "app.host.password.hint"), |ui, lab| {
        w::password(ui, &mut cx.f.host_password, t(l, "app.host.passwordPh"), f32::INFINITY).labelled_by(lab.id);
    });
    host_more(ui, cx);
}

/// The selected mods found on disk, as (Discovered key, name, Workshop id): what a host can ask of players.
fn required_choices(cx: &Ctx) -> Vec<(String, String, String)> {
    cx.m.mods
        .mods
        .iter()
        .filter(|e| e.enabled)
        .filter_map(|e| mods::find_disk(&cx.m.found, e))
        .filter(|d| !d.is_eem)
        .map(|d| (d.key.clone(), d.name.clone(), d.workshop_id.clone()))
        .collect()
}

/// What the session is asked to carry beyond the game's own create: read from the form.
fn host_extras(cx: &Ctx) -> crate::core::admin::HostExtras {
    let required = required_choices(cx)
        .into_iter()
        .filter(|(k, _, _)| cx.f.host_required.contains(k))
        .map(|(_, n, id)| (n, id))
        .collect();
    crate::core::admin::HostExtras { allow_init: cx.f.host_scripts, required, enforce: cx.f.host_enforce }
}

/// Folded by default: script sharing and the mods players need.
fn host_more(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    let n = cx.f.host_required.len();
    let summary = match (cx.f.host_scripts, n) {
        (false, 0) => t(l, "app.host.more.none").to_string(),
        (s, n) => {
            let mut parts = Vec::new();
            if s {
                parts.push(t(l, "app.host.scripts.on").to_string());
            }
            if n > 0 {
                parts.push(tn(l, "app.host.required.n", n, &[]));
            }
            parts.join(" · ")
        }
    };
    w::form_row(ui, p, false, t(l, "app.host.more"), &summary, |ui, _| {
        // A full-height outlined button, like every other control in this column: a quiet one sat
        // inset from the column's edge and higher than the label's middle.
        if w::secondary(ui, p, if cx.f.host_more { t(l, "app.host.more.hide") } else { t(l, "app.host.more.show") }, true).clicked() {
            cx.f.host_more = !cx.f.host_more;
        }
    });
    if !cx.f.host_more {
        return;
    }
    w::form_row(ui, p, false, t(l, "app.host.scripts"), t(l, "app.host.scripts.hint"), |ui, _| {
        ui.checkbox(&mut cx.f.host_scripts, t(l, "app.host.scripts.long"));
    });
    let choices = required_choices(cx);
    cx.f.host_required.retain(|k| choices.iter().any(|(c, _, _)| c == k));
    w::form_row(ui, p, false, t(l, "app.host.required"), t(l, "app.host.required.hint"), |ui, _| {
        if choices.is_empty() {
            w::note(ui, p, t(l, "app.host.required.empty"));
            return;
        }
        ui.horizontal_wrapped(|ui| {
            ui.spacing_mut().item_spacing.x = w::S2;
            if w::quiet(ui, p, t(l, "app.host.required.all")).clicked() {
                cx.f.host_required = choices.iter().map(|(k, _, _)| k.clone()).collect();
            }
            if w::quiet(ui, p, t(l, "app.host.required.clear")).clicked() {
                cx.f.host_required.clear();
            }
        });
        for (k, name, _) in choices.iter().take(40) {
            let mut on = cx.f.host_required.contains(k);
            if ui.checkbox(&mut on, name.as_str()).changed() {
                if on {
                    cx.f.host_required.push(k.clone());
                } else {
                    cx.f.host_required.retain(|x| x != k);
                }
            }
        }
        if choices.len() > 40 {
            w::hint(ui, p, &tf(l, "app.common.nMore", &[&(choices.len() - 40).to_string()]));
        }
        ui.add_space(w::S1);
        ui.add_enabled_ui(!cx.f.host_required.is_empty(), |ui| {
            ui.checkbox(&mut cx.f.host_enforce, t(l, "app.host.enforce"));
        });
        w::hint(ui, p, if cx.f.host_enforce { t(l, "app.host.enforce.on") } else { t(l, "app.host.enforce.off") });
    });
}

fn join_fields(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    w::form_row(ui, p, false, t(l, "app.join.invite"), t(l, "app.join.note"), |ui, lab| {
        w::input(ui, &mut cx.f.join_input, t(l, "app.join.invitePh"), f32::INFINITY, 600).labelled_by(lab.id);
    });
    w::form_row(ui, p, false, t(l, "app.join.password"), "", |ui, lab| {
        w::password(ui, &mut cx.f.join_password, t(l, "app.join.passwordPh"), f32::INFINITY).labelled_by(lab.id);
    });
}

/// The keys of the mods selected now, as Discovered keys.
fn enabled_keys(cx: &Ctx) -> Vec<String> {
    cx.m.mods
        .mods
        .iter()
        .filter(|e| e.enabled)
        .flat_map(|e| {
            let mut v = vec![e.workshop_id.clone(), e.folder.clone()];
            if let Some(d) = mods::find_disk(&cx.m.found, e) {
                v.push(d.key.clone());
            }
            v
        })
        .filter(|k| !k.is_empty())
        .collect()
}

fn group_word(l: usize, g: mods::TerrainGroup) -> &'static str {
    match g {
        mods::TerrainGroup::Base => t(l, "app.terrain.base"),
        mods::TerrainGroup::Dlc => t(l, "app.terrain.dlc"),
        mods::TerrainGroup::Mod => t(l, "app.terrain.mods"),
    }
}

fn where_fields(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    if cx.f.eden_world.is_empty() {
        cx.f.eden_world = if cx.m.settings.eden_world.is_empty() { "VR".into() } else { cx.m.settings.eden_world.clone() };
    }
    let help = if cx.f.eden_kind == EdenKind::Mission { t(l, "app.eden.neverOverwrite") } else { t(l, "app.where.terrain.hint") };
    let mut browse = false;
    let mut go_mods = false;
    w::form_row(ui, p, false, t(l, "app.launch.where"), help, |ui, lab| {
        let (k1, k2) = if cx.f.play_kind == PlayKind::Host { ("app.where.newOn", "app.where.existing") } else { ("app.eden.kind.terrain", "app.eden.kind.mission") };
        w::segmented(ui, p, &mut cx.f.eden_kind, &[(EdenKind::Terrain, t(l, k1)), (EdenKind::Mission, t(l, k2))]);
        ui.add_space(w::S2);
        let wdt = ui.available_width().min(420.0);
        if cx.f.eden_kind == EdenKind::Terrain {
            let cur = cx.m.terrains.iter().find(|tr| tr.world == cx.f.eden_world).cloned();
            let shown = cur.as_ref().map(|tr| format!("{}  ·  {}", tr.world, tr.label)).unwrap_or_else(|| cx.f.eden_world.clone());
            let terrains = cx.m.terrains.clone();
            let filter = &mut cx.f.terrain_filter;
            let pick = &mut cx.f.eden_world;
            w::combo(ui, "world", &shown, wdt, |ui| {
                // Long lists (CUP, mod packs) need a search: by name or by world class.
                if terrains.len() > 12 {
                    let r = ui.add(egui::TextEdit::singleline(filter).hint_text(t(l, "app.terrain.search")).desired_width(f32::INFINITY));
                    if r.gained_focus() || ui.memory(|m| m.focused().is_none()) {
                        r.request_focus();
                    }
                }
                let q = filter.trim().to_lowercase();
                let hit = |tr: &mods::Terrain| q.is_empty() || tr.world.to_lowercase().contains(&q) || tr.label.to_lowercase().contains(&q);
                if !terrains.iter().any(|tr| hit(tr)) {
                    ui.label(RichText::new(t(l, "app.terrain.none")).size(w::T_BLOCK).color(c(p.ink_3)));
                }
                for g in [mods::TerrainGroup::Base, mods::TerrainGroup::Dlc, mods::TerrainGroup::Mod] {
                    let mut first = true;
                    for tr in terrains.iter().filter(|x| x.group == g && hit(x)) {
                        if first {
                            ui.label(RichText::new(group_word(l, g)).size(w::T_LABEL).color(c(p.ink_3)));
                            first = false;
                        }
                        let text = if tr.label.is_empty() || tr.label == "Arma 3" { tr.world.clone() } else { format!("{}  ·  {}", tr.world, tr.label) };
                        ui.selectable_value(pick, tr.world.clone(), text);
                    }
                }
            })
            .labelled_by(lab.id);
            if let Some(tr) = cur.filter(|tr| !tr.mod_key.is_empty()) {
                let keys = enabled_keys(cx);
                if !keys.iter().any(|k| *k == tr.mod_key || (!tr.workshop_id.is_empty() && *k == tr.workshop_id)) {
                    ui.add_space(w::S1);
                    go_mods = w::notice(ui, p, Tone::Warn, &tf(l, "app.terrain.modOff", &[&tr.label]), Some(t(l, "app.nav.mods")));
                }
            }
        } else {
            let sel = cx.m.missions.iter().find(|m| m.id == cx.f.eden_mission).cloned();
            ui.horizontal_wrapped(|ui| {
                ui.spacing_mut().item_spacing.x = w::S2;
                match &sel {
                    Some(m) => {
                        ui.label(RichText::new(format!("{} · {}", m.name, m.world)).color(c(p.ink)));
                    }
                    None => {
                        w::note(ui, p, t(l, "app.eden.pickMission"));
                    }
                }
                if w::secondary(ui, p, if cx.f.mission_list { t(l, "app.missions.hide") } else { t(l, "app.missions.choose") }, true).clicked() {
                    cx.f.mission_list = !cx.f.mission_list;
                }
                if w::quiet(ui, p, t(l, "app.missions.browse")).clicked() {
                    browse = true;
                }
            });
            if let Some(m) = &sel {
                if !m.profile_name.is_empty() && !cx.m.missions_profile.is_empty() && m.profile_name != cx.m.missions_profile {
                    w::hint(ui, p, &tf(l, "app.missions.otherProfile", &[&m.profile_name]));
                }
                if !crate::core::intent::mission_fields_ok(&m.folder, &m.profile) {
                    w::hint(ui, p, t(l, "app.missions.nameUnsafe"));
                }
            }
            inline(ui, cx, "mission");
        }
    });
    if browse {
        cx.out.push(Action::PickMission);
    }
    if go_mods {
        cx.out.push(Action::Go(super::Page::Mods));
    }
}

/// Every saved mission on this PC, grouped by profile and kind, searchable; only editable ones can be picked.
fn mission_browser(ui: &mut Ui, cx: &mut Ctx) {
    use super::MissionSort;
    use crate::core::missions::Kind;
    let (p, l) = (cx.p, cx.l);
    let n = cx.m.missions.len();
    w::section_head(ui, p, t(l, "app.missions.title"), &n.to_string(), |ui| {
        ui.horizontal(|ui| {
            ui.spacing_mut().item_spacing.x = w::S2;
            w::segmented(
                ui,
                p,
                &mut cx.f.mission_sort,
                &[(MissionSort::Recent, t(l, "app.missions.sort.recent")), (MissionSort::Name, t(l, "app.missions.sort.name")), (MissionSort::Terrain, t(l, "app.missions.sort.terrain"))],
            );
            w::input(ui, &mut cx.f.mission_filter, t(l, "app.missions.search"), 200.0, 80);
        });
    });
    w::section_body(ui, p, |ui| {
        if n == 0 {
            w::empty(ui, p, t(l, "app.eden.noMission"), t(l, "app.missions.none.hint"), None);
            return;
        }
        let q = cx.f.mission_filter.to_lowercase();
        let mut list: Vec<crate::core::missions::Mission> =
            cx.m.missions.iter().filter(|m| q.is_empty() || m.name.to_lowercase().contains(&q) || m.world.to_lowercase().contains(&q)).cloned().collect();
        let active = cx.m.missions_profile.clone();
        list.sort_by(|a, b| {
            let ga = (a.kind == Kind::Game, a.profile_name != active && !a.profile_name.is_empty() && a.kind != Kind::Game, a.profile_name.clone(), a.kind);
            let gb = (b.kind == Kind::Game, b.profile_name != active && !b.profile_name.is_empty() && b.kind != Kind::Game, b.profile_name.clone(), b.kind);
            ga.cmp(&gb).then_with(|| match cx.f.mission_sort {
                MissionSort::Recent => b.modified.cmp(&a.modified),
                MissionSort::Name => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
                MissionSort::Terrain => a.world.to_lowercase().cmp(&b.world.to_lowercase()).then(b.modified.cmp(&a.modified)),
            })
        });
        if list.is_empty() {
            w::empty(ui, p, t(l, "app.mods.noMatch"), t(l, "app.mods.noMatch.hint"), None);
            return;
        }
        let now = crate::core::paths::now_ms();
        let mut last_group = String::new();
        let mut pick: Option<String> = None;
        for m in list.iter().take(300) {
            let group = match m.kind {
                Kind::Game => t(l, "app.missions.group.game").to_string(),
                Kind::Missions => tf(l, "app.missions.group.sp", &[if m.profile_name.is_empty() { t(l, "app.missions.defaultProfile") } else { &m.profile_name }]),
                Kind::MpMissions => tf(l, "app.missions.group.mp", &[if m.profile_name.is_empty() { t(l, "app.missions.defaultProfile") } else { &m.profile_name }]),
            };
            if group != last_group {
                w::row(ui, p, last_group.is_empty(), |ui| {
                    ui.label(RichText::new(&group).size(w::T_LABEL).strong().color(c(p.ink_2)));
                });
                last_group = group;
            }
            let installed = cx.m.terrains.iter().any(|t| t.world.eq_ignore_ascii_case(&m.world));
            let sel = cx.f.eden_mission == m.id;
            let editable = m.editable();
            let clicked = w::row(ui, p, false, |ui| {
                ui.horizontal(|ui| {
                    ui.spacing_mut().item_spacing.x = w::S2;
                    ui.add(egui::Label::new(RichText::new(&m.name).color(c(if editable { p.ink } else { p.ink_2 })).strong()).truncate());
                    w::mono(ui, p, &m.world);
                    if !installed {
                        w::badge(ui, p, t(l, "app.missions.noTerrain"), Tone::Warn);
                    }
                    if !editable {
                        w::badge(ui, p, t(l, "app.missions.packed"), Tone::Neutral);
                    }
                    ui.with_layout(Layout::right_to_left(egui::Align::Center), |ui| {
                        ui.spacing_mut().item_spacing.x = w::S2;
                        let r = if editable {
                            w::button(ui, p, if sel { t(l, "app.missions.chosen") } else { t(l, "app.missions.use") }, if sel { w::Kind::Quiet } else { w::Kind::Secondary }, !sel, true).clicked()
                        } else {
                            false
                        };
                        w::hint(ui, p, &ago(l, now, m.modified));
                        r
                    })
                    .inner
                })
                .inner
            });
            if clicked {
                pick = Some(m.id.clone());
            }
        }
        if let Some(id) = pick {
            cx.f.eden_mission = id;
            cx.f.mission_list = false;
        }
        w::row(ui, p, false, |ui| {
            w::hint(ui, p, t(l, "app.missions.packed.hint"));
        });
    });
}

fn state_badge(cx: &Ctx) -> (&'static str, Tone) {
    let l = cx.l;
    if cx.m.hosting_stale {
        return (t(l, "app.state.stale"), Tone::Warn);
    }
    match cx.m.hosting.server.state.as_str() {
        "running" => (t(l, "app.state.running"), Tone::Ok),
        "starting" => (t(l, "app.state.starting"), Tone::Info),
        "error" => (t(l, "app.state.error"), Tone::Bad),
        _ => (t(l, "app.state.stopped"), Tone::Neutral),
    }
}

/// The local server on the Server page: state, reach, the address and invite, the health check.
/// (Play draws its own short version, server_status.)
fn server_panel(ui: &mut Ui, cx: &mut Ctx, compact: bool) {
    let (p, l) = (cx.p, cx.l);
    let (st, tone) = state_badge(cx);
    let running = cx.m.server_running();
    let busy = cx.m.busy.is_some();
    w::section(
        ui,
        p,
        t(l, "app.server.addr.title"),
        "",
        // The state is said once, in the block above.
        |_| {
            let _ = (st, tone);
        },
        |ui| {
            if !running {
                // Start is in the block above: here, only what this part will show once it runs.
                let _ = busy;
                let _ = w::empty(ui, p, t(l, "app.server.noAddress"), t(l, "app.server.addr.later"), None);
                inline(ui, cx, "server");
                return;
            }
            let h = cx.m.hosting.clone();
            // Reach: how other players get to this server.
            let mut reach = running_reach(cx);
            if reach != HostMode::Shared {
                let before = reach;
                w::form_row(ui, p, true, t(l, "app.server.reach"), reach_hint(l, reach), |ui, _| {
                    let opts = reach_options(l);
                    w::segmented(ui, p, &mut reach, &opts[..3]);
                });
                if reach != before && !busy {
                    cx.f.reach_forward = reach == HostMode::Forward;
                    cx.out.push(Action::Forwarded(reach == HostMode::Forward));
                    match reach {
                        HostMode::Tunnel => cx.out.push(Action::StartTunnel),
                        _ if before == HostMode::Tunnel => cx.out.push(Action::StopTunnel),
                        _ => {}
                    }
                }
            }
            let addrs = cx.m.addresses();
            let shown: Vec<String> = match reach {
                HostMode::Tunnel => addrs.iter().filter(|a| a.starts_with("wss://")).cloned().collect(),
                HostMode::Forward => {
                    let pu = crate::ui::model::ws_form(&crate::core::settings::clean_public_url(&cx.m.settings.public_server_url));
                    addrs.iter().filter(|a| **a == pu).cloned().collect()
                }
                _ => addrs.iter().filter(|a| a.starts_with("ws://")).cloned().collect(),
            };
            let first_addr = shown.first().cloned();
            if shown.is_empty() {
                w::row(ui, p, reach == HostMode::Shared, |ui| {
                    let k = if reach == HostMode::Tunnel { "app.server.tunnelPending" } else { "app.server.noAddress" };
                    w::note(ui, p, t(l, k));
                });
            }
            for (i, a) in shown.iter().enumerate() {
                let key = if i == 0 { t(l, "app.mirror.addresses") } else { "" };
                copy_row(ui, cx, false, key, a);
            }
            if !h.session.code.is_empty() && !compact {
                let code = h.session.code.clone();
                copy_row(ui, cx, false, t(l, "app.mirror.code"), &code);
            }
            let health = match cx.m.diag.health {
                Probe::Yes => (Tone::Ok, t(l, "app.health.yes")),
                Probe::No => (Tone::Bad, t(l, "app.health.no")),
                Probe::Pending => (Tone::Info, t(l, "app.diag.pending")),
                Probe::Unknown => (Tone::Neutral, t(l, "app.health.unknown")),
            };
            w::status_row(ui, p, false, t(l, "app.health.title"), health.1, health.0);
            w::row(ui, p, false, |ui| {
                ui.horizontal_wrapped(|ui| {
                    ui.spacing_mut().item_spacing.x = w::S2;
                    let invite = first_addr.as_ref().filter(|_| !h.session.code.is_empty()).map(|a| format!("{} {}", a, h.session.code));
                    let r = w::button(ui, p, t(l, "app.invite.copy"), w::Kind::Secondary, invite.is_some(), false).on_hover_text(cx.keys.text(super::keys::Cmd::CopyInvite));
                    if r.clicked() {
                        if let Some(inv) = invite.clone() {
                            ui.ctx().copy_text(inv);
                            cx.m.toast = Some(Toast::new(t(l, "app.invite.copied"), false));
                        }
                    }
                    if w::quiet(ui, p, t(l, "app.diag.run")).clicked() && !busy {
                        cx.out.push(Action::Diagnose);
                    }
                });
                if h.session.code.is_empty() {
                    w::hint(ui, p, t(l, "app.invite.noSession"));
                } else {
                    w::hint(ui, p, t(l, "app.mirror.share"));
                }
                inline(ui, cx, "server");
            });
        },
    );
}

fn probe(l: usize, pr: Probe) -> (&'static str, Tone) {
    match pr {
        Probe::Yes => (t(l, "app.diag.yes"), Tone::Ok),
        Probe::No => (t(l, "app.diag.no"), Tone::Bad),
        Probe::Pending => (t(l, "app.diag.pending"), Tone::Info),
        Probe::Unknown => (t(l, "app.diag.unknown"), Tone::Neutral),
    }
}

fn diag_section(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    let d = cx.m.diag.clone();
    let busy = cx.m.busy.is_some();
    let mut run = false;
    w::section_head(ui, p, t(l, "app.diag.title"), "", |ui| {
        if !busy && w::quiet(ui, p, t(l, "app.diag.run")).clicked() {
            run = true;
        }
    });
    w::section_body(ui, p, |ui| {
        if d.port_local == Probe::Unknown && d.health == Probe::Unknown {
            if w::empty(ui, p, t(l, "app.diag.never"), t(l, "app.diag.note"), Some(t(l, "app.diag.start"))) {
                run = true;
            }
            return;
        }
        let (v, tn) = probe(l, d.port_local);
        w::status_row(ui, p, true, t(l, "app.diag.port"), v, tn);
        if cx.m.platform_arma {
            let (v, tn) = probe(l, d.firewall);
            w::status_row(ui, p, false, t(l, "app.diag.firewall"), v, tn);
        }
        let (v, tn) = probe(l, d.health);
        w::status_row(ui, p, false, t(l, "app.diag.health"), v, tn);
        if !d.health_url.is_empty() {
            let u = d.health_url.clone();
            copy_row(ui, cx, false, t(l, "app.diag.healthUrl"), &u);
        }
        if d.firewall == Probe::No || d.vpn_hint || d.health == Probe::No {
            w::row(ui, p, false, |ui| {
                if d.firewall == Probe::No && w::notice(ui, p, Tone::Warn, t(l, "app.diag.firewall.fix"), Some(t(l, "app.diag.openFirewall"))) {
                    cx.out.push(Action::OpenFirewallSettings);
                }
                if d.vpn_hint || d.health == Probe::No {
                    w::notice(ui, p, Tone::Neutral, t(l, "app.diag.vpn"), None);
                }
            });
        }
    });
    if run {
        cx.out.push(Action::Diagnose);
    }
}

pub fn mods(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    let beside = cx.width >= super::layout::MOD_DETAIL_BESIDE_AT;
    // Narrow: one mod's details are a page of their own, with Back to the list.
    if cx.f.mod_open.is_some() && !beside {
        super::mod_detail::panel(ui, cx, true);
        return;
    }
    header(ui, cx, "app.mods.title", "app.mods.sub", |ui, cx| {
        if w::secondary(ui, cx.p, t(cx.l, "app.mods.rescan"), !cx.m.mods_scanning).clicked() {
            cx.m.mods_scanning = true;
            cx.out.push(Action::RescanMods);
        }
    });
    if cx.m.preview.is_some() {
        preview_section(ui, cx);
    }
    presets_bar(ui, cx);
    missing_banner(ui, cx);
    addons_section(ui, cx);
    if cx.f.mod_open.is_some() {
        let lw = ((cx.width - w::S5) * 0.48).floor();
        let rw = cx.width - w::S5 - lw;
        ui.horizontal_top(|ui| {
            ui.spacing_mut().item_spacing.x = w::S5;
            ui.vertical(|ui| {
                ui.set_width(lw);
                installed_section(ui, cx);
            });
            ui.vertical(|ui| {
                ui.set_width(rw);
                super::mod_detail::panel(ui, cx, false);
            });
        });
    } else {
        installed_section(ui, cx);
    }
    w::hint(ui, p, t(l, "app.mods.footnote"));
}

/// How the app came to list an EEM addon.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum AddonKind {
    Official,
    /// Copied into the app's addons folder (core::addon_import).
    Imported,
    /// A folder added by hand in Settings, left where it is.
    Folder,
    /// Found inside a mod folder (Workshop or the game's).
    InMod,
}

/// One EEM addon on this PC, as the Mods page lists it.
pub struct AddonRow {
    pub name: String,
    pub version: String,
    pub kind: AddonKind,
    pub status: compat::Status,
    /// Its folder, for Remove or Delete copy (unofficial addons only).
    pub dir: Option<String>,
    /// Its line in the mod list (cx.m.mods.mods), where it is switched on or off.
    pub mod_index: Option<usize>,
}

/// The EEM addons on this PC: the official ones whose mod is installed, then every unofficial one found.
pub fn addon_rows(m: &super::model::Model) -> Vec<AddonRow> {
    let installed: Vec<&str> = m.found.iter().map(|d| d.workshop_id.as_str()).filter(|x| !x.is_empty()).collect();
    let mod_by = |id: &str, folder: &str| {
        m.mods.mods.iter().position(|e| {
            (!id.is_empty() && e.workshop_id == id) || (id.is_empty() && !folder.is_empty() && e.folder.eq_ignore_ascii_case(folder))
        })
    };
    let mut out = Vec::new();
    if let Ok(i) = &m.compat {
        for a in i.rows.iter().filter(|a| !a.workshop_id.is_empty() && installed.contains(&a.workshop_id.as_str())) {
            out.push(AddonRow {
                name: a.name.clone(),
                version: a.version.clone(),
                kind: AddonKind::Official,
                status: a.status,
                dir: None,
                mod_index: mod_by(&a.workshop_id, ""),
            });
        }
    }
    for a in &m.unofficial {
        let compat::Origin::Unofficial(dir) = &a.origin else { continue };
        let ds = dir.to_string_lossy().to_string();
        let folder = dir.file_name().map(|f| f.to_string_lossy().to_string()).unwrap_or_default();
        // Compared as written: canonicalize would touch the disk on every frame.
        let imported = !m.addons_root.as_os_str().is_empty() && dir.parent().map(|p| crate::core::paths::lower(p) == crate::core::paths::lower(&m.addons_root)).unwrap_or(false);
        let listed = m.addon_dirs.iter().any(|d| d.eq_ignore_ascii_case(&ds));
        let kind = if imported {
            AddonKind::Imported
        } else if listed {
            AddonKind::Folder
        } else {
            AddonKind::InMod
        };
        out.push(AddonRow {
            name: a.name.clone(),
            version: a.version.clone(),
            kind,
            status: a.status,
            dir: (kind != AddonKind::InMod).then_some(ds),
            mod_index: mod_by(if kind == AddonKind::InMod { &a.workshop_id } else { "" }, &folder),
        });
    }
    out
}

/// EEM addons: the ones on this PC, switched on and off in place, and the one way to add another (pick a
/// folder or a zip, or drop it on the window). The import checks it before anything lands (addon_import).
fn addons_section(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    let rows = addon_rows(cx.m);
    let aside = if rows.is_empty() { String::new() } else { rows.len().to_string() };
    let root = cx.m.addons_root.clone();
    w::section_head(ui, p, t(l, "app.addons.page.title"), &aside, |ui| {
        if !root.as_os_str().is_empty() && w::quiet(ui, p, t(l, "app.addons.openFolder")).on_hover_text(root.to_string_lossy()).clicked() {
            cx.out.push(Action::OpenFolder(root.clone()));
        }
        let r = w::primary(ui, p, t(l, "app.addons.addBtn"), true);
        egui::Popup::menu(&r).align(egui::RectAlign::BOTTOM_END).gap(w::S1).show(|ui| {
            ui.set_min_width(200.0);
            if w::quiet(ui, p, t(l, "app.addons.pickFolder")).clicked() {
                cx.out.push(Action::PickAddonFolder);
                egui::Popup::close_all(ui.ctx());
            }
            if w::quiet(ui, p, t(l, "app.addons.importZip")).clicked() {
                cx.out.push(Action::PickAddonZip);
                egui::Popup::close_all(ui.ctx());
            }
        });
    });
    let mut changed = false;
    let mut drop_dir: Option<(String, bool)> = None;
    w::section_body(ui, p, |ui| {
        // Where to drop: always said, lit while files are dragged over the window.
        w::row(ui, p, true, |ui| {
            let hover = cx.f.files_hover;
            let fg = if hover { c(p.accent) } else { c(p.rule_2) };
            Frame::new()
                .stroke(egui::Stroke::new(if hover { 2.0 } else { 1.0 }, fg))
                .corner_radius(egui::CornerRadius::same(crate::gen::theme::RADIUS_SM as u8))
                .inner_margin(Margin::symmetric(w::S3 as i8, w::S3 as i8))
                .show(ui, |ui| {
                    ui.set_width(ui.available_width());
                    let text = if hover { t(l, "app.addons.dropNow") } else { t(l, "app.addons.drop") };
                    ui.add(egui::Label::new(RichText::new(text).size(w::T_BLOCK).color(c(if hover { p.ink } else { p.ink_2 }))).wrap());
                });
            w::hint(ui, p, t(l, "app.addons.warn"));
        });
        if rows.is_empty() {
            w::empty(ui, p, t(l, "app.addons.none"), t(l, "app.addons.noneNote"), None);
        }
        for a in &rows {
            w::row(ui, p, false, |ui| {
                ui.horizontal_wrapped(|ui| {
                    ui.spacing_mut().item_spacing.x = w::S2;
                    match a.mod_index {
                        Some(i) => {
                            let e = &mut cx.m.mods.mods[i];
                            let on = e.enabled;
                            let r = ui.checkbox(&mut e.enabled, RichText::new(&a.name).font(semibold(w::T_BODY)).color(c(p.ink)));
                            r.widget_info(|| egui::WidgetInfo::selected(egui::Role::CheckBox, true, on, &a.name));
                            if r.changed() {
                                changed = true;
                            }
                        }
                        None => {
                            ui.label(RichText::new(&a.name).font(semibold(w::T_BODY)).color(c(p.ink)));
                        }
                    }
                    if !a.version.is_empty() {
                        w::hint(ui, p, &format!("v{}", a.version));
                    }
                    let kind = match a.kind {
                        AddonKind::Official => t(l, "app.compat.official"),
                        AddonKind::Imported => t(l, "app.addons.imported.tag"),
                        AddonKind::Folder => t(l, "app.addons.src.folder"),
                        AddonKind::InMod => t(l, "app.addons.src.inMod"),
                    };
                    w::badge(ui, p, kind, Tone::Neutral);
                    let (s, tone) = status_words(l, a.status);
                    w::badge(ui, p, s, tone);
                    if a.mod_index.is_none() {
                        w::badge(ui, p, t(l, "app.addons.notListed"), Tone::Warn);
                    }
                    if let Some(d) = &a.dir {
                        let imported = a.kind == AddonKind::Imported;
                        let label = if imported { t(l, "app.addons.delete") } else { t(l, "app.addons.remove") };
                        let r = w::quiet(ui, p, label);
                        let r = if imported { r.on_hover_text(t(l, "app.addons.delete.hint")) } else { r };
                        if r.clicked() {
                            drop_dir = Some((d.clone(), imported));
                        }
                    }
                });
            });
        }
        if !cx.m.addon_results.is_empty() {
            let mut clear = false;
            w::row(ui, p, false, |ui| {
                ui.horizontal(|ui| {
                    w::label(ui, p, t(l, "app.addons.results"));
                    ui.with_layout(Layout::right_to_left(egui::Align::Center), |ui| {
                        clear = w::quiet(ui, p, t(l, "app.common.dismiss")).clicked();
                    });
                });
                for r in &cx.m.addon_results {
                    ui.horizontal_wrapped(|ui| {
                        ui.spacing_mut().item_spacing.x = w::S2;
                        w::badge(ui, p, if r.ok { t(l, "app.addons.added") } else { t(l, "app.addons.refused") }, if r.ok { Tone::Ok } else { Tone::Bad });
                        ui.label(RichText::new(&r.source).font(semibold(w::T_BLOCK)).color(c(p.ink)));
                        ui.add(egui::Label::new(RichText::new(&r.text).size(w::T_BLOCK).color(c(p.ink_2))).wrap());
                    });
                }
            });
            if clear {
                cx.m.addon_results.clear();
            }
        }
    });
    if changed {
        cx.out.push(Action::SaveMods);
    }
    if let Some((d, imported)) = drop_dir {
        cx.out.push(if imported { Action::DropImportedAddon(d) } else { Action::RemoveAddonDir(d) });
    }
}

/// Enabled mods that are not on this PC: one line above the list, unfolded on demand.
fn missing_banner(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    let missing: Vec<mods::Entry> = cx.m.missing_mods().into_iter().cloned().collect();
    if missing.is_empty() {
        return;
    }
    let text = format!("{}. {}", tn(l, "app.mods.missingTitle", missing.len(), &[]), t(l, "app.mods.missingNote"));
    let toggle = if cx.f.missing_open { t(l, "app.mods.missingHide") } else { t(l, "app.mods.missingShow") };
    if w::notice(ui, p, Tone::Warn, &text, Some(toggle)) {
        cx.f.missing_open = !cx.f.missing_open;
    }
    if cx.f.missing_open {
        w::group(ui, p, |ui| {
            for m in &missing {
                let label = if m.workshop_id.is_empty() { t(l, "app.mods.noWorkshop").to_string() } else { m.workshop_id.clone() };
                let mut open = false;
                w::data_row(ui, p, false, &m.name, &label, true, |ui| {
                    if !m.workshop_id.is_empty() && w::quiet(ui, p, t(l, "app.mods.workshopLink")).clicked() {
                        open = true;
                    }
                });
                if open {
                    cx.out.push(Action::OpenUrl(game::workshop_url(&m.workshop_id)));
                }
            }
        });
    }
    ui.add_space(w::S3);
}

fn preview_section(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    // Taken out of the model for the frame, so the table can edit its rows while cx is borrowed
    // too; put back at the end unless it was closed or applied.
    let Some(mut pv) = cx.m.preview.take() else {
        return;
    };
    let mut close = false;
    let mut apply = false;
    let title = if pv.name.is_empty() { t(l, "app.preset.untitled").to_string() } else { pv.name.clone() };
    w::section_head(ui, p, &tf(l, "app.preset.title", &[&title]), &pv.file, |ui| {
        if w::quiet(ui, p, t(l, "app.common.close")).clicked() {
            close = true;
        }
    });
    w::section_body(ui, p, |ui| {
        let ticked = pv.rows.iter().filter(|r| r.on).count();
        let missing = pv.rows.iter().filter(|r| r.on && !r.installed).count();
        w::row(ui, p, true, |ui| {
            ui.horizontal_wrapped(|ui| {
                ui.spacing_mut().item_spacing.x = w::S2;
                w::note(ui, p, &tf(l, "app.preset.summary", &[&ticked.to_string(), &pv.rows.len().to_string(), &missing.to_string()]));
                ui.with_layout(Layout::right_to_left(egui::Align::Center), |ui| {
                    if w::quiet(ui, p, t(l, "app.preset.none")).clicked() {
                        pv.rows.iter_mut().for_each(|r| r.on = false);
                    }
                    if w::quiet(ui, p, t(l, "app.preset.all")).clicked() {
                        pv.rows.iter_mut().for_each(|r| r.on = true);
                    }
                });
            });
        });
        let cols = [w::col("", Some(28.0)), w::col("name", None), w::col("state", Some(110.0)), w::col("where", Some(if cx.width >= super::layout::WIDE_COLUMNS_AT { 230.0 } else { 150.0 }))];
        let titles = ["", t(l, "app.mods.col.name"), t(l, "app.preset.col.state"), t(l, "app.preset.col.where")];
        let n = pv.rows.len() + 1;
        let mut open: Option<String> = None;
        // Row 0 is EEM itself, not in the preset: it always loads, so its box is ticked and greyed.
        w::table(ui, p, &cols, &titles, n, |r, i, ui| {
            if r == 0 {
                match i {
                    0 => {
                        let mut on = true;
                        ui.add_enabled(false, egui::Checkbox::without_text(&mut on)).widget_info(|| egui::WidgetInfo::selected(egui::Role::CheckBox, false, true, "EEM"));
                    }
                    1 => {
                        ui.label(RichText::new("EEM").color(c(p.ink)));
                    }
                    2 => {
                        w::badge(ui, p, t(l, "app.preset.always"), Tone::Neutral);
                    }
                    _ => {}
                }
                return;
            }
            let row = &mut pv.rows[r - 1];
            match i {
                0 => {
                    let name = row.item.name.clone();
                    let on = row.on;
                    ui.add(egui::Checkbox::without_text(&mut row.on)).widget_info(|| egui::WidgetInfo::selected(egui::Role::CheckBox, true, on, &name));
                }
                1 => {
                    ui.add(egui::Label::new(RichText::new(&row.item.name).color(c(p.ink))).truncate());
                }
                2 => {
                    if row.installed {
                        w::badge(ui, p, t(l, "app.preset.installed"), Tone::Ok);
                    } else {
                        w::badge(ui, p, t(l, "app.preset.missing"), Tone::Warn);
                    }
                }
                _ => {
                    if !row.item.workshop_id.is_empty() {
                        if !row.installed {
                            if w::link(ui, p, RichText::new(t(l, "app.mods.workshopLink")).size(w::T_LABEL)).clicked() {
                                open = Some(row.item.workshop_id.clone());
                            }
                        } else {
                            w::mono(ui, p, &row.item.workshop_id);
                        }
                    } else {
                        w::mono(ui, p, if row.item.path.is_empty() { t(l, "app.preset.local") } else { &row.item.path });
                    }
                }
            }
        });
        if let Some(id) = open {
            cx.out.push(Action::OpenUrl(game::workshop_url(&id)));
        }
        if !pv.dlcs.is_empty() {
            w::row(ui, p, false, |ui| {
                let names: Vec<&str> = pv.dlcs.iter().map(|d| d.name.as_str()).collect();
                w::hint(ui, p, &tf(l, "app.preset.dlcs", &[&names.join(", ")]));
            });
        }
        w::row(ui, p, false, |ui| {
            ui.horizontal_wrapped(|ui| {
                ui.spacing_mut().item_spacing.x = w::S2;
                if w::primary(ui, p, t(l, "app.preset.use"), true).clicked() {
                    apply = true;
                }
                if w::secondary(ui, p, t(l, "app.common.cancel"), true).clicked() {
                    close = true;
                }
            });
            w::hint(ui, p, t(l, "app.preset.use.hint"));
        });
    });
    if apply {
        let before = cx.m.mods.clone();
        let items: Vec<preset::Item> = pv.rows.iter().filter(|r| r.on).map(|r| r.item.clone()).collect();
        let n = preset::apply(&mut cx.m.mods, &items, &cx.m.found);
        cx.out.push(Action::SaveMods);
        cx.m.toast = Some(Toast { undo: Some(before), ..Toast::new(tf(l, "app.preset.applied", &[&n.to_string()]), false) });
        close = true;
    }
    if !close {
        cx.m.preview = Some(pv);
    }
}

/// Presets and saved selections in one row above the list: they change the list, they are not the page.
fn presets_bar(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    let mut act: Option<Action> = None;
    ui.horizontal_wrapped(|ui| {
        ui.spacing_mut().item_spacing = egui::vec2(w::S2, w::S2);
        if w::primary(ui, p, t(l, "app.preset.open"), true).on_hover_text(t(l, "app.preset.drop")).clicked() {
            act = Some(Action::PickPreset);
        }
        let list = cx.m.launcher_presets.clone();
        if !list.is_empty() {
            let r = w::secondary(ui, p, &tf(l, "app.preset.launcherList", &[&list.len().to_string()]), true);
            egui::Popup::menu(&r).show(|ui| {
                ui.set_max_width(320.0);
                for lp in &list {
                    let label = format!("{} · {}", lp.name, tf(l, "app.preset.count", &[&lp.mods.to_string()]));
                    if ui.add(egui::Button::new(label).frame(false).min_size(egui::vec2(0.0, w::CTL_SM))).on_hover_text(t(l, "app.preset.review")).clicked() {
                        act = Some(Action::OpenPreset(lp.file.clone()));
                        egui::Popup::close_all(ui.ctx());
                    }
                }
            });
        }
        if w::secondary(ui, p, t(l, "app.preset.export"), true).clicked() {
            act = Some(Action::ExportPreset);
        }
        let names: Vec<String> = cx.m.mods.sets.iter().map(|s| s.name.clone()).collect();
        if !names.is_empty() {
            ui.add_space(w::S2);
            // Whole on one line: in a wrapping row it moves down rather than breaking mid-phrase.
            ui.add(egui::Label::new(RichText::new(t(l, "app.sets.title")).size(w::T_BLOCK).color(c(p.ink_2))).extend());
        }
        for n in names {
            if w::small(ui, p, &n, true).on_hover_text(t(l, "app.sets.apply")).clicked() {
                let before = cx.m.mods.clone();
                if mods::apply_set(&mut cx.m.mods, &n) {
                    cx.out.push(Action::SaveMods);
                    cx.m.toast = Some(Toast { undo: Some(before), ..Toast::new(tf(l, "app.sets.applied", &[&n]), false) });
                }
            }
        }
        if !cx.f.set_saving && w::quiet(ui, p, t(l, "app.sets.saveAsOpen")).clicked() {
            cx.f.set_saving = true;
        }
    });
    if cx.f.set_saving {
        ui.add_space(w::S2);
        ui.horizontal_wrapped(|ui| {
            ui.spacing_mut().item_spacing = egui::vec2(w::S2, w::S2);
            let lab = w::label(ui, p, t(l, "app.sets.saveAs"));
            w::input(ui, &mut cx.f.set_name, t(l, "app.sets.placeholder"), 200.0, 40).labelled_by(lab.id);
            let ok = !mods::clean_set_name(&cx.f.set_name).is_empty();
            if w::secondary(ui, p, t(l, "app.sets.save"), ok).clicked() && mods::save_set(&mut cx.m.mods, &cx.f.set_name).is_ok() {
                cx.out.push(Action::SaveMods);
                cx.m.toast = Some(Toast::new(tf(l, "app.sets.saved", &[cx.f.set_name.trim()]), false));
                cx.f.set_name.clear();
                cx.f.set_saving = false;
            }
            if w::quiet(ui, p, t(l, "app.common.cancel")).clicked() {
                cx.f.set_saving = false;
            }
        });
    }
    inline(ui, cx, "preset");
    ui.add_space(w::S4);
    if let Some(a) = act {
        cx.out.push(a);
    }
}

fn installed_section(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    let on = cx.m.enabled_mods();
    let total = cx.m.mods.mods.len();
    w::section_head(ui, p, t(l, "app.mods.listTitle"), &tf(l, "app.mods.counts", &[&on.to_string(), &total.to_string()]), |ui| {
        w::input(ui, &mut cx.f.mods_filter, t(l, "app.mods.filter"), 200.0, 80);
        ui.checkbox(&mut cx.f.mods_only_on, t(l, "app.mods.onlyOn"));
    });
    w::section_body(ui, p, |ui| {
        if total == 0 {
            if w::empty(ui, p, t(l, "app.mods.emptyTitle"), t(l, "app.mods.empty"), Some(t(l, "app.mods.rescan"))) {
                cx.m.mods_scanning = true;
                cx.out.push(Action::RescanMods);
            }
            return;
        }
        let filter = cx.f.mods_filter.to_lowercase();
        let idx: Vec<usize> = (0..total)
            .filter(|i| {
                let m = &cx.m.mods.mods[*i];
                (!cx.f.mods_only_on || m.enabled) && (filter.is_empty() || m.name.to_lowercase().contains(&filter) || m.workshop_id.contains(&filter))
            })
            .collect();
        if idx.is_empty() {
            w::empty(ui, p, t(l, "app.mods.noMatch"), t(l, "app.mods.noMatch.hint"), None);
            return;
        }
        let wide = cx.width >= super::layout::WIDE_COLUMNS_AT && cx.f.mod_open.is_none();
        // Beside an open detail the list is narrow: where a mod was found goes into the name cell.
        let compact = cx.f.mod_open.is_some();
        let cols: Vec<w::Col> = if compact {
            vec![w::col("", Some(28.0)), w::col("n", None)]
        } else if wide {
            vec![w::col("", Some(28.0)), w::col("n", None), w::col("s", Some(130.0)), w::num("z", 80.0), w::col("w", Some(110.0))]
        } else {
            vec![w::col("", Some(28.0)), w::col("n", None), w::col("s", Some(120.0))]
        };
        let titles = ["", t(l, "app.mods.col.name"), t(l, "app.mods.col.source"), t(l, "app.mods.col.size"), t(l, "app.mods.col.workshop")];
        let found = cx.m.found.clone();
        let mut changed = false;
        let mut open: Option<String> = None;
        let mut pick: Option<String> = None;
        let open_key = cx.f.mod_open.clone();
        let rows_n = idx.len();
        w::table(ui, p, &cols, &titles, rows_n, |r, i, ui| {
            let m = &mut cx.m.mods.mods[idx[r]];
            let disk = mods::find_disk(&found, m);
            match i {
                0 => {
                    let name = m.name.clone();
                    let on = m.enabled;
                    let r = ui.add(egui::Checkbox::without_text(&mut m.enabled));
                    r.widget_info(|| egui::WidgetInfo::selected(egui::Role::CheckBox, true, on, &name));
                    if r.changed() {
                        changed = true;
                    }
                }
                1 => {
                    let key = mods::key_of(m);
                    let sel = open_key.as_deref() == Some(key.as_str());
                    let r = if compact {
                        ui.with_layout(Layout::right_to_left(egui::Align::Center), |ui| {
                            source_badge(ui, p, l, disk);
                            w::cell_button(ui, p, &m.name, sel, t(l, "app.mod.open"))
                        })
                        .inner
                    } else {
                        w::cell_button(ui, p, &m.name, sel, t(l, "app.mod.open"))
                    };
                    if r.clicked() {
                        pick = Some(key);
                    }
                }
                2 => source_badge(ui, p, l, disk),
                3 => {
                    ui.label(RichText::new(disk.map(|d| w::size_text(d.size_bytes)).unwrap_or_default()).family(egui::FontFamily::Monospace).size(w::T_DATA).color(c(p.ink_2)));
                }
                _ => {
                    if !m.workshop_id.is_empty() && w::link(ui, p, RichText::new(&m.workshop_id).family(egui::FontFamily::Monospace).size(w::T_DATA)).clicked() {
                        open = Some(m.workshop_id.clone());
                    }
                }
            }
        });
        if let Some(id) = open {
            cx.out.push(Action::OpenUrl(game::workshop_url(&id)));
        }
        if let Some(k) = pick {
            cx.f.mod_open = if cx.f.mod_open.as_deref() == Some(k.as_str()) { None } else { Some(k) };
        }
        if changed {
            cx.out.push(Action::SaveMods);
        }
    });
}

fn source_badge(ui: &mut Ui, p: &crate::gen::theme::Palette, l: usize, disk: Option<&mods::Discovered>) {
    match disk {
        Some(d) => {
            let k = match d.origin {
                "game" => "app.mods.src.game",
                "workshop-link" => "app.mods.src.link",
                "steam-library" => "app.mods.src.steam",
                _ => "app.mods.src.launcher",
            };
            w::badge(ui, p, t(l, k), Tone::Neutral);
        }
        None => {
            w::badge(ui, p, t(l, "app.mods.notFound"), Tone::Warn);
        }
    }
}

pub fn server(ui: &mut Ui, cx: &mut Ctx) {
    let running = cx.m.server_running();
    {
        let ctx = ui.ctx().clone();
        let now = ctx.input(|i| i.time);
        cx.m.srv.tick(&ctx, cx.l, now);
        // The key just made replaces the one shown: the old one opens nothing any more.
        if cx.m.srv.new_key.is_some() {
            cx.m.server.token_shown = None;
        }
    }
    header(ui, cx, "app.server.title", "app.server.sub", |ui, cx| {
        if running && w::secondary(ui, cx.p, t(cx.l, "app.server.console"), true).on_hover_text(t(cx.l, "app.server.console.hint")).clicked() {
            cx.out.push(Action::OpenAdmin);
        }
    });
    server_now(ui, cx);
    let width = cx.width;
    w::two_panes(
        ui,
        width,
        0.46,
        cx,
        |ui, cx| {
            server_panel(ui, cx, false);
            if running {
                admin_key_section(ui, cx);
                super::srv_admin::access_section(ui, cx);
                super::srv_admin::accounts_section(ui, cx);
            }
        },
        |ui, cx| {
            sessions_section(ui, cx);
            diag_section(ui, cx);
        },
    );
    data_section(ui, cx);
    server_advanced(ui, cx);
    super::srv_admin::modal(ui, cx);
}

/// How long a server has run, in words ("2 h 03 min", "12 min", "40 s").
pub fn uptime_words(sec: u64) -> String {
    match sec {
        s if s >= 3600 => format!("{} h {:02} min", s / 3600, (s % 3600) / 60),
        s if s >= 60 => format!("{} min", s / 60),
        s => format!("{} s", s),
    }
}

/// The server's last problems in plain words: damaged files it set aside, then its last error lines.
pub fn server_problems(l: usize, v: &super::model::ServerView) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    if let Some(i) = &v.info {
        for f in &i.store_errors {
            out.push(tf(l, "app.server.problem.damaged", &[f]));
        }
    }
    for line in v.log.iter().rev().filter(|x| level_of(x) == 2).take(3).collect::<Vec<_>>().into_iter().rev() {
        // "[12:04:11] ERROR bind: address in use" -> "bind: address in use"
        let text = line.split_once("ERROR").map(|(_, r)| r.trim_start_matches([':', ' ']).trim()).unwrap_or(line.as_str());
        out.push(tf(l, "app.server.problem.line", &[text]));
    }
    out
}

/// What runs and where, in one sentence, with the actions that fit that state: start, or restart and stop.
fn server_now(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    let running = cx.m.server_running();
    let busy = cx.m.busy.is_some();
    let (st, tone) = state_badge(cx);
    let h = cx.m.hosting.clone();
    let port = if h.server.port > 0 { h.server.port } else { cx.m.settings.lan_port };
    let said = if running {
        let who = match h.owner.as_str() {
            "app" if cx.m.server.ours => "app.server.now.app",
            "game" => "app.server.now.game",
            _ => "app.server.now.other",
        };
        let base = tf(l, who, &[&port.to_string()]);
        match cx.m.server.info.as_ref().filter(|i| i.uptime_sec > 0) {
            Some(i) => format!("{} {}", base, tf(l, "app.server.now.for", &[&uptime_words(i.uptime_sec)])),
            None => base,
        }
    } else if h.server.state == "starting" {
        t(l, "app.server.now.starting").to_string()
    } else if cx.m.hosting_stale {
        t(l, "app.server.now.stale").to_string()
    } else {
        t(l, "app.server.now.off").to_string()
    };
    let problems = server_problems(l, &cx.m.server);
    w::group(ui, p, |ui| {
        Frame::new().inner_margin(Margin::symmetric(w::ROW_X as i8, w::S4 as i8)).show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.spacing_mut().item_spacing.y = w::S2;
            ui.horizontal_wrapped(|ui| {
                ui.spacing_mut().item_spacing.x = w::S2;
                w::badge(ui, p, st, tone);
                ui.add(egui::Label::new(RichText::new(&said).font(semibold(w::T_BODY)).color(c(p.ink))).wrap());
            });
            let next = if running {
                if cx.m.server.ours { "app.server.next.ours" } else { "app.server.next.foreign" }
            } else {
                "app.server.next.off"
            };
            w::hint(ui, p, t(l, next));
            if cx.f.confirm_stop && running {
                let who = if h.owner == "game" { t(l, "app.mirror.owner.game") } else { t(l, "app.mirror.owner.other") };
                let warn = if cx.m.server.ours { t(l, "app.server.stopConfirm").to_string() } else { tf(l, "app.server.stopForeignConfirm", &[who]) };
                w::notice(ui, p, Tone::Warn, &warn, None);
            }
            ui.horizontal_wrapped(|ui| {
                ui.spacing_mut().item_spacing.x = w::S2;
                if !running {
                    if w::primary(ui, p, t(l, "app.server.start"), !busy).clicked() {
                        cx.out.push(Action::StartServer);
                    }
                } else if cx.f.confirm_stop {
                    if w::button(ui, p, t(l, "app.server.stopYes"), w::Kind::Danger, !busy, false).clicked() {
                        cx.f.confirm_stop = false;
                        cx.out.push(Action::StopServer);
                    }
                    if w::secondary(ui, p, t(l, "app.common.cancel"), true).clicked() {
                        cx.f.confirm_stop = false;
                    }
                } else {
                    if cx.m.server.ours && w::secondary(ui, p, t(l, "app.server.restart"), !busy).on_hover_text(t(l, "app.server.restart.hint")).clicked() {
                        cx.out.push(Action::RestartServer);
                    }
                    if w::button(ui, p, t(l, "app.server.stop"), w::Kind::Danger, !busy, false).clicked() {
                        cx.f.confirm_stop = true;
                    }
                }
                if let Some(b) = cx.m.busy.as_ref() {
                    ui.add(egui::Spinner::new().size(12.0).color(c(p.ink_2)));
                    ui.label(RichText::new(b).size(w::T_BLOCK).color(c(p.ink_2)));
                }
            });
            if !problems.is_empty() {
                ui.add_space(w::S1);
                w::label(ui, p, t(l, "app.server.problems"));
                for pr in &problems {
                    ui.add(egui::Label::new(RichText::new(pr).size(w::T_BLOCK).color(c(p.bad))).wrap());
                }
            }
        });
    });
    ui.add_space(w::S5);
}

/// The admin key: hidden until asked, copied without being shown, and the console that wants it.
fn admin_key_section(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    let shown = cx.m.server.token_shown.clone();
    w::section(
        ui,
        p,
        t(l, "app.server.key.title"),
        "",
        |_| {},
        |ui| {
            let value = shown.clone().unwrap_or_else(|| "•".repeat(16));
            let mut act: Option<u8> = None;
            w::data_row(ui, p, true, t(l, "app.server.key"), &value, shown.is_some(), |ui| {
                let label = if shown.is_some() { t(l, "app.server.key.hide") } else { t(l, "app.server.key.show") };
                if w::quiet(ui, p, label).clicked() {
                    act = Some(0);
                }
                if w::quiet(ui, p, t(l, "app.common.copy")).on_hover_text(t(l, "app.server.copyToken.hint")).clicked() {
                    act = Some(1);
                }
            });
            match act {
                Some(0) if shown.is_some() => cx.m.server.token_shown = None,
                Some(0) => cx.out.push(Action::ShowAdminToken),
                Some(1) => cx.out.push(Action::CopyAdminToken),
                _ => {}
            }
            w::row(ui, p, false, |ui| {
                w::note(ui, p, t(l, if cx.m.server.ours { "app.server.key.note" } else { "app.server.key.foreign" }));
                if w::link(ui, p, RichText::new(t(l, "app.server.console")).size(w::T_BLOCK)).on_hover_text(t(l, "app.server.console.hint")).clicked() {
                    cx.out.push(Action::OpenAdmin);
                }
            });
            super::srv_admin::key_block(ui, cx);
        },
    );
}

/// Where the server keeps its sessions and how full that is, then what Public and Private mean.
fn data_section(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    let info = cx.m.server.info.clone();
    let dir = cx.m.server.data_dir.clone();
    w::section(
        ui,
        p,
        t(l, "app.server.data.title"),
        "",
        |_| {},
        |ui| {
            let mut open = false;
            match &dir {
                Some(d) => w::data_row(ui, p, true, t(l, "app.server.data.folder"), &d.to_string_lossy(), true, |ui| {
                    open = w::quiet(ui, p, t(l, "app.common.openFolder")).clicked();
                }),
                None => w::data_row(ui, p, true, t(l, "app.server.data.folder"), t(l, "app.server.data.notOurs"), false, |_| {}),
            }
            if open {
                if let Some(d) = dir.clone() {
                    cx.out.push(Action::OpenFolder(d));
                }
            }
            match &info {
                Some(i) => {
                    let size = match i.cap_bytes {
                        Some(cap) => tf(l, "app.server.data.ofCap", &[&w::size_text(i.used_bytes), &w::size_text(cap)]),
                        None => tf(l, "app.server.data.noCap", &[&w::size_text(i.data_bytes)]),
                    };
                    w::row(ui, p, false, |ui| {
                        ui.horizontal(|ui| {
                            w::label(ui, p, t(l, "app.server.data.size"));
                            ui.with_layout(Layout::right_to_left(egui::Align::Center), |ui| {
                                ui.label(RichText::new(&size).size(w::T_BLOCK).color(c(p.ink)));
                            });
                        });
                        if let Some(cap) = i.cap_bytes {
                            let frac = (i.used_bytes as f32 / cap as f32).clamp(0.0, 1.0);
                            let (r, _) = ui.allocate_exact_size(egui::vec2(ui.available_width(), 6.0), egui::Sense::hover());
                            ui.painter().rect_filled(r, egui::CornerRadius::same(3), c(p.sunken));
                            let fill = if frac >= 0.9 { p.bad } else if frac >= 0.75 { p.warn } else { p.accent };
                            ui.painter().rect_filled(egui::Rect::from_min_size(r.min, egui::vec2(r.width() * frac, r.height())), egui::CornerRadius::same(3), c(fill));
                            w::hint(ui, p, t(l, if frac >= 0.9 { "app.server.data.full" } else { "app.server.data.capNote" }));
                        }
                    });
                }
                None => w::row(ui, p, false, |ui| {
                    w::hint(ui, p, t(l, "app.server.data.unknown"));
                }),
            }
            w::row(ui, p, false, |ui| {
                w::label(ui, p, t(l, "app.server.vis.title"));
                w::note(ui, p, t(l, "app.server.vis.public"));
                w::note(ui, p, t(l, "app.server.vis.private"));
                if info.as_ref().map(|i| i.require_password).unwrap_or(false) {
                    w::note(ui, p, t(l, "app.server.vis.password"));
                }
            });
        },
    );
}

/// The program, its version and output, folded: what matters when something goes wrong.
fn server_advanced(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    let open = cx.f.server_adv;
    let mut toggle = false;
    w::section_head(ui, p, t(l, "app.server.adv"), "", |ui| {
        toggle = w::quiet(ui, p, t(l, if open { "app.common.showLess" } else { "app.server.adv.show" })).clicked();
    });
    if toggle {
        cx.f.server_adv = !open;
    }
    if !open {
        w::section_body(ui, p, |ui| {
            w::row(ui, p, true, |ui| {
                w::hint(ui, p, t(l, "app.server.adv.note"));
            });
        });
        return;
    }
    w::section_body(ui, p, |ui| {
        let h = cx.m.hosting.clone();
        let port = if h.server.port > 0 { h.server.port } else { cx.m.settings.lan_port };
        let mut go = false;
        w::data_row(ui, p, true, t(l, "app.mirror.port"), &port.to_string(), true, |ui| {
            go = w::quiet(ui, p, t(l, "app.server.port.change")).clicked();
        });
        if go {
            cx.out.push(Action::Go(super::Page::Settings));
        }
        if !cx.m.server.version.is_empty() {
            w::data_row(ui, p, false, t(l, "app.server.version"), &cx.m.server.version, true, |_| {});
        }
        let bin = cx.m.server.binary.as_ref().map(|b| b.to_string_lossy().to_string()).unwrap_or_else(|| t(l, "app.server.noBinary").to_string());
        w::data_row(ui, p, false, t(l, "app.server.binary"), &bin, true, |_| {});
        if let Some(i) = cx.m.server.info.as_ref() {
            w::data_row(ui, p, false, t(l, "app.server.data.files"), &i.data_files.to_string(), true, |_| {});
        }
        if cx.m.server_running() {
            super::srv_admin::limits_block(ui, cx);
        }
    });
    log_section(ui, cx);
}

fn sessions_section(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    let mut refresh = false;
    let n = cx.m.server.sessions.len();
    let running = cx.m.server_running();
    w::section_head(ui, p, t(l, "app.sessions.title"), &if n > 0 { n.to_string() } else { String::new() }, |ui| {
        if running && w::quiet(ui, p, t(l, "app.common.refresh")).clicked() {
            refresh = true;
        }
    });
    w::section_body(ui, p, |ui| {
        if !running {
            w::empty(ui, p, t(l, "app.sessions.stoppedTitle"), t(l, "app.sessions.stopped"), None);
            return;
        }
        if !cx.m.server.sessions_error.is_empty() {
            w::row(ui, p, true, |ui| {
                w::notice(ui, p, Tone::Warn, &tf(l, "app.sessions.error", &[&cx.m.server.sessions_error]), None);
            });
        }
        if cx.m.server.sessions.is_empty() {
            if w::empty(ui, p, t(l, "app.sessions.emptyTitle"), t(l, "app.sessions.empty"), Some(t(l, "app.common.refresh"))) {
                refresh = true;
            }
            return;
        }
        let rows = cx.m.server.sessions.clone();
        let mut close: Option<String> = None;
        let mut copied: Option<String> = None;
        for (i, s) in rows.iter().enumerate() {
            w::row(ui, p, i == 0 && cx.m.server.sessions_error.is_empty(), |ui| {
                ui.horizontal(|ui| {
                    ui.spacing_mut().item_spacing.x = w::S3;
                    ui.add(egui::Label::new(RichText::new(if s.title.is_empty() { t(l, "app.sessions.untitled") } else { &s.title }).font(semibold(w::T_BODY)).color(c(p.ink))).truncate());
                    ui.with_layout(Layout::right_to_left(egui::Align::Center), |ui| {
                        ui.spacing_mut().item_spacing.x = w::S2;
                        if w::quiet(ui, p, t(l, "app.sessions.manage")).on_hover_text(t(l, "app.sessions.manage.hint")).clicked() {
                            close = Some(s.id.clone());
                        }
                        if !s.code.is_empty() && w::link(ui, p, RichText::new(&s.code).family(egui::FontFamily::Monospace).size(w::T_DATA)).on_hover_text(t(l, "app.common.copy")).clicked() {
                            copied = Some(s.code.clone());
                        }
                        w::mono(ui, p, &format!("{} / {}", s.players, s.max_players));
                    });
                });
                let vis = if s.visibility == "public" { t(l, "app.host.public") } else { t(l, "app.host.private") };
                let lock = if s.locked { t(l, "app.sessions.locked") } else { "" };
                w::hint(ui, p, &format!("{} · rev {}{}", vis, s.rev, lock));
                if !s.members.is_empty() {
                    ui.add_space(w::S1);
                    ui.horizontal_wrapped(|ui| {
                        ui.spacing_mut().item_spacing = egui::vec2(w::S3, w::S1);
                        for mb in &s.members {
                            ui.horizontal(|ui| {
                                ui.spacing_mut().item_spacing.x = w::S1;
                                w::dot(ui, p, if mb.connected { Tone::Ok } else { Tone::Neutral });
                                let role = if mb.role == "host" { format!(" ({})", t(l, "app.sessions.host")) } else { String::new() };
                                ui.label(RichText::new(format!("{}{}", mb.name, role)).size(w::T_BLOCK).color(c(if mb.connected { p.ink } else { p.ink_3 })));
                            });
                        }
                    });
                }
            });
        }
        if let Some(cde) = copied {
            ui.ctx().copy_text(cde);
            cx.m.toast = Some(Toast::new(t(l, "app.common.copied"), false));
        }
        if close.is_some() {
            cx.out.push(Action::Go(super::Page::Sessions));
        }
    });
    if refresh {
        cx.out.push(Action::RefreshSessions);
    }
}

/// A log line's level, guessed from its text: 2 error, 1 warning, 0 the rest (the scale of Forms::log_level).
fn level_of(line: &str) -> u8 {
    let u = line.to_ascii_uppercase();
    if u.contains(" ERROR ") || u.contains("ERROR:") || u.contains("] ERROR") || u.contains(" FATAL") {
        2
    } else if u.contains(" WARN") || u.contains("] WARN") {
        1
    } else {
        0
    }
}

fn log_section(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    let n = cx.m.server.log.len();
    let f = cx.f.log_filter.to_lowercase();
    let min = cx.f.log_level;
    let shown: Vec<String> = cx.m.server.log.iter().filter(|x| level_of(x) >= min && (f.is_empty() || x.to_lowercase().contains(&f))).cloned().collect();
    let mut copy_all = false;
    w::section_head(ui, p, t(l, "app.log.title"), &if n > 0 { n.to_string() } else { String::new() }, |ui| {
        if !shown.is_empty() && w::quiet(ui, p, t(l, "app.log.copy")).on_hover_text(t(l, "app.log.copy.hint")).clicked() {
            copy_all = true;
        }
        w::input(ui, &mut cx.f.log_filter, t(l, "app.log.filter"), 180.0, 80);
        ui.with_layout(Layout::left_to_right(egui::Align::Center), |ui| {
            w::segmented(ui, p, &mut cx.f.log_level, &[(0u8, t(l, "app.log.all")), (1u8, t(l, "app.log.warn")), (2u8, t(l, "app.log.error"))]);
        });
    });
    if copy_all {
        ui.ctx().copy_text(shown.join("\n"));
        cx.m.toast = Some(Toast::new(tf(l, "app.log.copied", &[&shown.len().to_string()]), false));
    }
    w::section_body(ui, p, |ui| {
        if cx.m.server.log.is_empty() {
            w::empty(ui, p, t(l, "app.log.emptyTitle"), t(l, "app.log.empty"), None);
            return;
        }
        if shown.is_empty() {
            w::empty(ui, p, t(l, "app.mods.noMatch"), t(l, "app.mods.noMatch.hint"), None);
            return;
        }
        Frame::new().fill(c(p.code_bg)).corner_radius(egui::CornerRadius::same(crate::gen::theme::RADIUS_MD as u8)).inner_margin(Margin::symmetric(w::S4 as i8, w::S3 as i8)).show(ui, |ui| {
            ui.set_width(ui.available_width());
            let h = (shown.len() as f32 * 18.0).min(320.0);
            egui::ScrollArea::vertical().max_height(320.0).min_scrolled_height(h).stick_to_bottom(true).auto_shrink([false, true]).show(ui, |ui| {
                ui.spacing_mut().item_spacing.y = 2.0;
                for line in &shown {
                    let col = match level_of(line) {
                        2 => p.code_bad,
                        1 => p.code_warn,
                        _ => p.code_ink,
                    };
                    ui.add(egui::Label::new(RichText::new(line).family(egui::FontFamily::Monospace).size(w::T_DATA).color(c(col))).wrap());
                }
            });
        });
    });
}

fn status_words(l: usize, s: compat::Status) -> (&'static str, Tone) {
    match s {
        compat::Status::Works => (t(l, "app.compat.works"), Tone::Ok),
        compat::Status::Partly => (t(l, "app.compat.partly"), Tone::Warn),
        compat::Status::No => (t(l, "app.compat.no"), Tone::Bad),
    }
}

pub fn compat(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    header(ui, cx, "app.compat.title", "app.compat.sub", |ui, cx| {
        if w::secondary(ui, cx.p, t(cx.l, "app.mods.rescan"), !cx.m.mods_scanning).on_hover_text(t(cx.l, "app.compat.rescan.hint")).clicked() {
            cx.m.mods_scanning = true;
            cx.out.push(Action::RescanMods);
        }
    });
    let (official, updated, error) = match &cx.m.compat {
        Ok(i) => (i.rows.clone(), i.updated.clone(), None),
        Err(compat::LoadError::Missing) => (Vec::new(), String::new(), Some(t(l, "app.compat.missing").to_string())),
        Err(compat::LoadError::Unreadable(pth)) => (Vec::new(), String::new(), Some(tf(l, "app.compat.unreadable", &[&pth.to_string_lossy()]))),
    };
    let all: Vec<compat::Addon> = official.into_iter().chain(cx.m.unofficial.iter().cloned()).collect();
    if let Some(e) = &error {
        if w::notice(ui, p, Tone::Warn, e, Some(t(l, "app.compat.onSite"))) {
            cx.out.push(Action::OpenUrl(crate::core::docs::site_url("mods", l)));
        }
        ui.add_space(w::S5);
    }
    // The same addons block as on Mods (one function, two places): open the addons folder, add one
    // from a folder or a zip with the same checks, and what is installed.
    addons_section(ui, cx);
    ui.add_space(w::S5);
    let installed_ids: Vec<String> = cx.m.found.iter().map(|d| d.workshop_id.clone()).filter(|x| !x.is_empty()).collect();
    let installed = |a: &compat::Addon| matches!(a.origin, compat::Origin::Unofficial(_)) || (!a.workshop_id.is_empty() && installed_ids.contains(&a.workshop_id));
    let n_inst = all.iter().filter(|a| installed(a)).count();
    let n_off = all.iter().filter(|a| a.origin == compat::Origin::Official).count();
    let aside = if updated.is_empty() { String::new() } else { tf(l, "app.compat.updated", &[&updated]) };
    w::section_head(ui, p, t(l, "app.compat.listTitle"), &aside, |ui| {
        w::input(ui, &mut cx.f.compat_filter, t(l, "app.compat.search"), 200.0, 80);
        let opts = [
            (CompatShow::All, tf(l, "app.compat.show.all", &[&all.len().to_string()])),
            (CompatShow::Installed, tf(l, "app.compat.show.installed", &[&n_inst.to_string()])),
            (CompatShow::Official, tf(l, "app.compat.show.official", &[&n_off.to_string()])),
            (CompatShow::Unofficial, tf(l, "app.compat.show.unofficial", &[&(all.len() - n_off).to_string()])),
        ];
        let refs: Vec<(CompatShow, &str)> = opts.iter().map(|(k, s)| (*k, s.as_str())).collect();
        if cx.width >= super::layout::STACK_FIELDS_UNDER {
            ui.with_layout(Layout::left_to_right(egui::Align::Center), |ui| {
                w::segmented(ui, p, &mut cx.f.compat_show, &refs);
            });
        }
    });
    if cx.width < super::layout::STACK_FIELDS_UNDER {
        let opts = [
            (CompatShow::All, t(l, "app.compat.show.all.short")),
            (CompatShow::Installed, t(l, "app.compat.show.installed.short")),
            (CompatShow::Official, t(l, "app.compat.show.official.short")),
            (CompatShow::Unofficial, t(l, "app.compat.show.unofficial.short")),
        ];
        w::segmented(ui, p, &mut cx.f.compat_show, &opts);
        ui.add_space(w::S2);
    }
    let f = cx.f.compat_filter.trim().to_lowercase();
    let rows: Vec<&compat::Addon> = all
        .iter()
        .filter(|a| f.is_empty() || a.name.to_lowercase().contains(&f) || a.target.to_lowercase().contains(&f) || a.workshop_id.contains(&f))
        .filter(|a| match cx.f.compat_show {
            CompatShow::All => true,
            CompatShow::Installed => installed(a),
            CompatShow::Official => a.origin == compat::Origin::Official,
            CompatShow::Unofficial => a.origin != compat::Origin::Official,
        })
        .collect();
    let mut open: Option<String> = None;
    w::section_body(ui, p, |ui| {
        if all.is_empty() {
            w::empty(ui, p, t(l, "app.compat.none"), t(l, "app.compat.noneNote"), None);
            return;
        }
        if rows.is_empty() {
            w::empty(ui, p, t(l, "app.mods.noMatch"), t(l, "app.mods.noMatch.hint"), None);
            return;
        }
        for (i, a) in rows.iter().enumerate() {
            let inst = installed(a);
            let official = a.origin == compat::Origin::Official;
            let present = official && cx.m.addon_pbos.iter().any(|x| *x == a.id);
            w::row(ui, p, i == 0, |ui| {
                ui.horizontal(|ui| {
                    ui.spacing_mut().item_spacing.x = w::S2;
                    ui.label(RichText::new(&a.name).font(semibold(w::T_BODY)).color(c(p.ink)));
                    w::badge(ui, p, if official { t(l, "app.compat.official") } else { t(l, "app.compat.unofficial") }, Tone::Neutral);
                    ui.with_layout(Layout::right_to_left(egui::Align::Center), |ui| {
                        let (s, tone) = status_words(l, a.status);
                        w::badge(ui, p, s, tone);
                    });
                });
                let mut meta: Vec<String> = Vec::new();
                if !a.version.is_empty() {
                    meta.push(format!("v{}", a.version));
                }
                if !a.authors.is_empty() {
                    meta.push(tf(l, "app.compat.by", &[&a.authors.join(", ")]));
                }
                match a.role.as_str() {
                    "editor" => meta.push(t(l, "app.compat.role.editor").into()),
                    "content" => meta.push(t(l, "app.compat.role.content").into()),
                    _ => {}
                }
                if !meta.is_empty() {
                    w::hint(ui, p, &meta.join("  ·  "));
                }
                let notes = if crate::gen::i18n::LANGS.get(l) == Some(&"fr") && !a.notes_fr.trim().is_empty() { &a.notes_fr } else { &a.notes_en };
                if !notes.trim().is_empty() {
                    ui.add_space(w::S2);
                    ui.scope(|ui| {
                        ui.set_max_width(ui.available_width().min(720.0));
                        ui.spacing_mut().item_spacing.y = w::S2;
                        for para in notes.split("\n\n").map(str::trim).filter(|s| !s.is_empty()) {
                            ui.add(egui::Label::new(RichText::new(para.replace('\n', " ")).size(w::T_BLOCK).color(c(p.ink_2))).wrap());
                        }
                    });
                }
                if a.carries_code {
                    w::hint(ui, p, if official { t(l, "app.compat.code.official") } else { t(l, "app.compat.code.unofficial") });
                }
                ui.add_space(w::S2);
                ui.horizontal_wrapped(|ui| {
                    ui.spacing_mut().item_spacing.x = w::S2;
                    w::badge(ui, p, if inst { t(l, "app.compat.mod.installed") } else { t(l, "app.compat.mod.missing") }, if inst { Tone::Ok } else { Tone::Neutral });
                    if official {
                        let (txt, tone) = if cx.m.arma.eem.is_none() {
                            (t(l, "app.compat.addon.unknown"), Tone::Neutral)
                        } else if present {
                            (t(l, "app.compat.addon.present"), Tone::Ok)
                        } else {
                            (t(l, "app.compat.addon.missing"), Tone::Warn)
                        };
                        w::badge(ui, p, txt, tone);
                    }
                    ui.add_space(w::S2);
                    if !a.steam_url.is_empty() && w::quiet(ui, p, t(l, "app.compat.steam")).on_hover_text(&a.steam_url).clicked() {
                        open = Some(a.steam_url.clone());
                    }
                    if !a.source.is_empty() && w::quiet(ui, p, t(l, "app.compat.source")).on_hover_text(&a.source).clicked() {
                        open = Some(a.source.clone());
                    }
                    if !a.mod_source.is_empty() && w::quiet(ui, p, t(l, "app.compat.modSource")).on_hover_text(&a.mod_source).clicked() {
                        open = Some(a.mod_source.clone());
                    }
                });
            });
        }
    });
    if let Some(u) = open {
        cx.out.push(Action::OpenUrl(u));
    }
    w::hint(ui, p, t(l, "app.compat.footnote"));
}

/// Settings and identity are edited on draft copies: they are written on Save, and Save sends only
/// the part that changed. Language, theme, shortcuts and addon folders are prefs, saved at once.
pub fn settings(ui: &mut Ui, cx: &mut Ctx) {
    if cx.f.draft.is_none() && cx.m.loaded {
        cx.f.draft = Some(cx.m.settings.clone());
    }
    if cx.f.draft_identity.is_none() && cx.m.loaded {
        cx.f.draft_identity = Some(cx.m.identity.clone());
    }
    let dirty = cx.f.draft.as_ref().map(|d| *d != cx.m.settings).unwrap_or(false);
    let id_dirty = cx.f.draft_identity.as_ref().map(|d| *d != cx.m.identity).unwrap_or(false);
    header(ui, cx, "app.settings.title", "app.settings.sub", |ui, cx| {
        if w::primary(ui, cx.p, t(cx.l, "app.settings.save"), dirty || id_dirty).clicked() {
            if let Some(d) = cx.f.draft.clone().filter(|_| dirty) {
                cx.out.push(Action::SaveSettings(d));
            }
            if let Some(i) = cx.f.draft_identity.clone().filter(|_| id_dirty) {
                cx.out.push(Action::SaveIdentity(i));
            }
        }
        if (dirty || id_dirty) && w::secondary(ui, cx.p, t(cx.l, "app.settings.revert"), true).clicked() {
            cx.f.draft = Some(cx.m.settings.clone());
            cx.f.draft_identity = Some(cx.m.identity.clone());
        }
    });
    if dirty || id_dirty {
        w::notice(ui, cx.p, Tone::Info, t(cx.l, "app.settings.unsaved"), None);
        ui.add_space(w::S5);
    }
    appearance(ui, cx);
    eden_settings(ui, cx);
    arma_settings(ui, cx);
    network_settings(ui, cx);
    identity_settings(ui, cx);
    shortcut_settings(ui, cx);
    addon_settings(ui, cx);
    w::hint(ui, cx.p, &tf(cx.l, "app.settings.where", &[&cx.m.data_dir.to_string_lossy()]));
}

fn appearance(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    w::section(
        ui,
        p,
        t(l, "app.settings.appearance"),
        "",
        |_| {},
        |ui| {
            w::form_row(ui, p, true, t(l, "app.settings.lang"), "", |ui, _| {
                let labels: Vec<String> = (0..crate::gen::i18n::LANGS.len()).map(crate::ui::tr::lang_label).collect();
                let opts: Vec<(usize, &str)> = labels.iter().enumerate().map(|(i, n)| (i, n.as_str())).collect();
                let mut lang = *cx.lang;
                if opts.len() <= 3 {
                    if w::segmented(ui, p, &mut lang, &opts) {
                        *cx.lang = lang;
                    }
                } else {
                    w::combo(ui, "lang", opts[lang.min(opts.len() - 1)].1, 220.0, |ui| {
                        for (i, n) in &opts {
                            ui.selectable_value(&mut lang, *i, *n);
                        }
                    });
                    *cx.lang = lang;
                }
            });
            w::form_row(ui, p, false, t(l, "app.settings.theme"), t(l, "app.settings.appearance.note"), |ui, _| {
                let mut th = *cx.theme;
                if w::segmented(
                    ui,
                    p,
                    &mut th,
                    &[(ThemePref::Auto, t(l, "app.settings.theme.auto")), (ThemePref::Light, t(l, "app.settings.theme.light")), (ThemePref::Dark, t(l, "app.settings.theme.dark"))],
                ) {
                    *cx.theme = th;
                    cx.out.push(Action::SavePrefs);
                }
            });
        },
    );
}

fn eden_settings(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    let Some(d) = cx.f.draft.as_mut() else { return };
    w::section(
        ui,
        p,
        t(l, "app.settings.eden"),
        "",
        |_| {},
        |ui| {
            w::form_row(ui, p, true, t(l, "app.settings.edenLang"), t(l, "app.settings.edenLang.note"), |ui, _| {
                // "Follow the game" first, then every language the addon carries (the same generated list).
                let labels: Vec<String> = (0..crate::gen::i18n::LANGS.len()).map(crate::ui::tr::lang_label).collect();
                let mut opts: Vec<(&str, &str)> = vec![("", t(l, "app.settings.edenLang.auto"))];
                opts.extend(crate::gen::i18n::LANGS.iter().zip(labels.iter()).map(|(c, n)| (*c, n.as_str())));
                let before = d.eden_lang.clone();
                let mut cur: &str = &before;
                if opts.len() <= 4 {
                    if w::segmented(ui, p, &mut cur, &opts) {
                        d.eden_lang = cur.to_string();
                    }
                } else {
                    let shown = opts.iter().find(|(c, _)| *c == cur).map(|o| o.1).unwrap_or(opts[0].1);
                    w::combo(ui, "eden-lang", shown, 220.0, |ui| {
                        for (c, n) in &opts {
                            if ui.selectable_label(cur == *c, *n).clicked() {
                                d.eden_lang = c.to_string();
                            }
                        }
                    });
                }
            });
            w::form_row(ui, p, false, t(l, "app.settings.launchOptions"), "", |ui, _| {
                ui.checkbox(&mut d.auto_eden, t(l, "app.settings.autoEden"));
                ui.checkbox(&mut d.windowed, t(l, "app.settings.windowed"));
                ui.checkbox(&mut d.restore_on_arma_exit, t(l, "app.settings.restore"));
            });
        },
    );
}

fn arma_settings(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    let platform = cx.m.platform_arma;
    let found: Vec<String> = cx.m.arma.all.iter().map(|x| x.to_string_lossy().to_string()).collect();
    let Some(d) = cx.f.draft.as_mut() else { return };
    let cx_arma = &mut cx.f.arma_dir_checked;
    let mut detect = false;
    w::section(
        ui,
        p,
        t(l, "app.settings.arma"),
        "",
        |_| {},
        |ui| {
            if !platform {
                w::row(ui, p, true, |ui| {
                    w::notice(ui, p, Tone::Info, t(l, "app.play.noArmaPlatform"), None);
                });
            }
            let help = if found.len() > 1 { tf(l, "app.settings.armaFound", &[&found.len().to_string()]) } else { String::new() };
            w::form_row(ui, p, platform, t(l, "app.settings.armaDir"), &help, |ui, lab| {
                let mut text = d.arma_dir.clone().unwrap_or_default();
                ui.horizontal(|ui| {
                    ui.spacing_mut().item_spacing.x = w::S2;
                    let wdt = (ui.available_width() - 96.0).max(140.0);
                    if w::input(ui, &mut text, found.first().map(|s| s.as_str()).unwrap_or("C:\\...\\Arma 3"), wdt, 400).labelled_by(lab.id).changed() {
                        d.arma_dir = if text.trim().is_empty() { None } else { Some(text.trim().to_string()) };
                    }
                    if w::secondary(ui, p, t(l, "app.settings.detect"), true).clicked() {
                        detect = true;
                    }
                });
                if let Some(a) = d.arma_dir.as_ref() {
                    if cx_arma.as_ref().map(|(t, _)| t != a).unwrap_or(true) {
                        *cx_arma = Some((a.clone(), game::arma_dir_ok(a)));
                    }
                    if cx_arma.as_ref().map(|(_, ok)| !ok).unwrap_or(false) {
                        w::notice(ui, p, Tone::Warn, t(l, "app.settings.armaDir.bad"), None);
                    }
                }
            });
            w::form_row(ui, p, false, t(l, "app.settings.launchVia"), "", |ui, _| {
                let mut lv: &str = &d.launch_via.clone();
                if w::segmented(ui, p, &mut lv, &[("auto", t(l, "app.settings.launchVia.auto")), ("steam", t(l, "app.settings.launchVia.steam")), ("direct", t(l, "app.settings.launchVia.direct"))]) {
                    d.launch_via = lv.to_string();
                }
            });
            w::form_row(ui, p, false, t(l, "app.settings.eemCopy"), "", |ui, _| {
                let mut ec: &str = &d.eem_copy.clone();
                if w::segmented(ui, p, &mut ec, &[("auto", t(l, "app.settings.eemCopy.auto")), ("local", t(l, "app.settings.eemCopy.local"))]) {
                    d.eem_copy = ec.to_string();
                }
                w::hint(ui, p, t(l, "app.settings.eemCopy.hint"));
            });
        },
    );
    if detect {
        cx.out.push(Action::DetectArma);
    }
}

fn network_settings(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    let Some(d) = cx.f.draft.as_mut() else { return };
    w::section(
        ui,
        p,
        t(l, "app.settings.network"),
        "",
        |_| {},
        |ui| {
            w::form_row(ui, p, true, t(l, "app.settings.port"), t(l, "app.settings.port.note"), |ui, lab| {
                ui.scope(|ui| {
                    ui.spacing_mut().interact_size = egui::vec2(80.0, w::CTL);
                    ui.add(egui::DragValue::new(&mut d.lan_port).range(crate::core::settings::LAN_PORTS)).labelled_by(lab.id);
                });
            });
            w::form_row(ui, p, false, t(l, "app.settings.shared"), t(l, "app.settings.shared.note"), |ui, lab| {
                w::input(ui, &mut d.remote_url, "https://eem.example.org", f32::INFINITY, 300).labelled_by(lab.id);
            });
            w::form_row(ui, p, false, t(l, "app.settings.public"), t(l, "app.settings.public.note"), |ui, lab| {
                w::input(ui, &mut d.public_server_url, "ws://203.0.113.7:8090", f32::INFINITY, 300).labelled_by(lab.id);
            });
        },
    );
}

fn identity_settings(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    let Some(id) = cx.f.draft_identity.as_mut() else {
        return;
    };
    w::section(
        ui,
        p,
        t(l, "app.settings.identity"),
        "",
        |_| {},
        |ui| {
            w::form_row(ui, p, true, t(l, "app.settings.name"), t(l, "app.settings.name.note"), |ui, lab| {
                if w::input(ui, &mut id.name, "", f32::INFINITY, 32).labelled_by(lab.id).changed() {
                    id.name = crate::core::settings::clean_name(&id.name);
                }
            });
        },
    );
}

fn shortcut_settings(ui: &mut Ui, cx: &mut Ctx) {
    use super::keys::Cmd;
    let (p, l) = (cx.p, cx.l);
    let mut reset_all = false;
    let any_custom = !cx.keys.custom.is_empty();
    w::section_head(ui, p, t(l, "app.keys.title"), "", |ui| {
        if any_custom && w::quiet(ui, p, t(l, "app.keys.resetAll")).clicked() {
            reset_all = true;
        }
    });
    if reset_all {
        *cx.keys = super::keys::Keymap::default();
        cx.f.capture = None;
        cx.f.capture_note = None;
        cx.out.push(Action::SavePrefs);
    }
    w::section_body(ui, p, |ui| {
        for (i, cmd) in Cmd::ALL.into_iter().enumerate() {
            let capturing = cx.f.capture == Some(cmd);
            let note = cx.f.capture_note.as_ref().filter(|(c, _)| *c == cmd).map(|(_, n)| n.clone());
            w::row(ui, p, i == 0, |ui| {
                ui.horizontal(|ui| {
                    ui.spacing_mut().item_spacing.x = w::S2;
                    ui.label(RichText::new(t(l, cmd.label_key())).color(c(p.ink)));
                    ui.with_layout(Layout::right_to_left(egui::Align::Center), |ui| {
                        if !cx.keys.is_default(cmd) && w::quiet(ui, p, t(l, "app.keys.reset")).on_hover_text(cmd.default_binding()).clicked() {
                            match cx.keys.reset(cmd) {
                                Ok(()) => {
                                    cx.f.capture_note = None;
                                    cx.out.push(Action::SavePrefs);
                                }
                                Err(o) => cx.f.capture_note = Some((cmd, tf(l, "app.keys.conflict", &[cmd.default_binding(), t(l, o.label_key())]))),
                            }
                        }
                        let label = if capturing { t(l, "app.keys.press").to_string() } else { cx.keys.text(cmd) };
                        let r = w::button_w(ui, p, &label, if capturing { w::Kind::Primary } else { w::Kind::Secondary }, true, true, 120.0).on_hover_text(t(l, "app.keys.change"));
                        if r.clicked() {
                            cx.f.capture = if capturing { None } else { Some(cmd) };
                            cx.f.capture_note = None;
                        }
                    });
                });
                if let Some(n) = note {
                    w::notice(ui, p, Tone::Warn, &n, None);
                }
            });
        }
        w::row(ui, p, false, |ui| {
            w::hint(ui, p, t(l, "app.keys.note"));
        });
    });
}

fn addon_settings(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    let dirs = cx.m.addon_dirs.clone();
    w::section(
        ui,
        p,
        t(l, "app.addons.title"),
        "",
        |_| {},
        |ui| {
            // Adding an addon is on the Mods page; this is the raw list behind it.
            let mut go = false;
            w::row(ui, p, true, |ui| {
                w::note(ui, p, t(l, "app.addons.note"));
                go = w::link(ui, p, RichText::new(t(l, "app.addons.goMods")).size(w::T_BLOCK)).clicked();
            });
            if go {
                cx.out.push(Action::Go(super::Page::Mods));
            }
            let root = cx.m.addons_root.clone();
            for d in &dirs {
                let mut rm = false;
                let dp = std::path::Path::new(d);
                let imported = !root.as_os_str().is_empty() && dp.parent().map(|x| crate::core::paths::lower(x) == crate::core::paths::lower(&root)).unwrap_or(false);
                let key = if imported { t(l, "app.addons.imported.tag") } else { "" };
                w::data_row(ui, p, false, key, d, true, |ui| {
                    let label = if imported { t(l, "app.addons.delete") } else { t(l, "app.addons.remove") };
                    let r = w::quiet(ui, p, label);
                    let r = if imported { r.on_hover_text(t(l, "app.addons.delete.hint")) } else { r };
                    if r.clicked() {
                        rm = true;
                    }
                });
                if rm {
                    cx.out.push(if imported { Action::DropImportedAddon(d.clone()) } else { Action::RemoveAddonDir(d.clone()) });
                }
            }
            w::row(ui, p, false, |ui| {
                ui.horizontal(|ui| {
                    ui.spacing_mut().item_spacing.x = w::S2;
                    let wdt = (ui.available_width() - 110.0).max(160.0);
                    w::input(ui, &mut cx.f.addon_dir, "D:\\Mods\\@MyMod", wdt, 400);
                    let path = std::path::PathBuf::from(cx.f.addon_dir.trim());
                    let ok = path.is_absolute() && !cx.f.addon_dir.trim().starts_with("\\\\");
                    if w::secondary(ui, p, t(l, "app.addons.add"), ok).on_hover_text(t(l, "app.addons.add.hint")).clicked() {
                        cx.out.push(Action::AddAddonDir(cx.f.addon_dir.trim().to_string()));
                        cx.f.addon_dir.clear();
                    }
                });
                w::hint(ui, p, t(l, "app.addons.hint"));
            });
        },
    );
}

/// The mission Play has chosen, when it is an unpacked folder a report may include.
fn report_mission(cx: &Ctx) -> Option<(String, std::path::PathBuf)> {
    cx.m.missions.iter().find(|m| m.id == cx.f.eden_mission && m.editable()).map(|m| (m.name.clone(), m.path.clone()))
}

/// Create a problem report: what goes in and what never does, the options, the file list, then the zip.
fn report_view(ui: &mut Ui, cx: &mut Ctx) {
    use crate::core::report::{Options, RowKind};
    let (p, l) = (cx.p, cx.l);
    header(ui, cx, "app.report.view.title", "app.report.view.sub", |ui, cx| {
        if w::secondary(ui, cx.p, t(cx.l, "app.common.back"), true).clicked() {
            cx.f.report_open = false;
        }
    });
    let mission = report_mission(cx);
    if mission.is_none() {
        cx.f.report_mission = false;
    }
    if cx.m.report_perf.is_none() && cx.m.report_plan.is_some() {
        cx.f.report_perf = false;
    }
    let opts = Options { dumps: cx.f.report_dumps, mission: mission.as_ref().filter(|_| cx.f.report_mission).map(|m| m.1.clone()), perf: cx.f.report_perf };
    // The file list is asked for once per set of options. report_asked stops the same request
    // going out every frame while the job thread is still walking the folders.
    if cx.m.report_plan.as_ref().map(|(o, _)| *o != opts).unwrap_or(true) && cx.f.report_asked.as_ref() != Some(&opts) {
        cx.f.report_asked = Some(opts.clone());
        cx.out.push(Action::ReportPlan(opts.clone()));
    }
    w::section(
        ui,
        p,
        t(l, "app.report.has"),
        "",
        |_| {},
        |ui| {
            w::row(ui, p, true, |ui| w::note(ui, p, t(l, "app.report.has.body")));
        },
    );
    w::section(
        ui,
        p,
        t(l, "app.report.never"),
        "",
        |_| {},
        |ui| {
            w::row(ui, p, true, |ui| w::note(ui, p, t(l, "app.report.never.body")));
        },
    );
    w::section(
        ui,
        p,
        t(l, "app.report.options"),
        "",
        |_| {},
        |ui| {
            w::row(ui, p, true, |ui| {
                ui.checkbox(&mut cx.f.report_dumps, t(l, "app.report.dumps"));
                w::hint(ui, p, t(l, "app.report.opt.dumps.hint"));
            });
            w::row(ui, p, false, |ui| match &mission {
                Some((name, _)) => {
                    ui.checkbox(&mut cx.f.report_mission, tf(l, "app.report.opt.mission", &[name]));
                    w::hint(ui, p, t(l, "app.report.opt.mission.hint"));
                }
                None => {
                    let mut off = false;
                    ui.add_enabled(false, egui::Checkbox::new(&mut off, t(l, "app.report.opt.mission.none")));
                }
            });
            w::row(ui, p, false, |ui| {
                if cx.m.report_perf.is_some() {
                    ui.checkbox(&mut cx.f.report_perf, t(l, "app.report.opt.perf"));
                } else {
                    let mut off = false;
                    ui.add_enabled(false, egui::Checkbox::new(&mut off, t(l, "app.report.opt.perf.none")));
                }
            });
        },
    );
    let plan = cx.m.report_plan.as_ref().filter(|(o, _)| *o == opts).map(|(_, r)| r.clone());
    let aside = plan.as_ref().map(|rows| {
        let kept: Vec<_> = rows.iter().filter(|r| r.kind != RowKind::LeftOut).collect();
        tf(l, "app.report.files.aside", &[&kept.len().to_string(), &w::size_text(kept.iter().map(|r| r.bytes).sum())])
    });
    w::section(
        ui,
        p,
        t(l, "app.report.files"),
        aside.as_deref().unwrap_or(""),
        |_| {},
        |ui| match &plan {
            None => {
                w::row(ui, p, true, |ui| w::hint(ui, p, t(l, "app.report.reading")));
            }
            Some(rows) => {
                const SHOWN: usize = 120;
                for (i, r) in rows.iter().take(SHOWN).enumerate() {
                    let (k, tone) = match r.kind {
                        RowKind::Redacted => ("app.report.kind.masked", Tone::Neutral),
                        RowKind::Raw => ("app.report.kind.raw", Tone::Warn),
                        RowKind::Generated => ("app.report.kind.generated", Tone::Neutral),
                        RowKind::LeftOut => ("app.report.kind.leftOut", Tone::Neutral),
                    };
                    w::row(ui, p, i == 0, |ui| {
                        ui.horizontal(|ui| {
                            ui.spacing_mut().item_spacing.x = w::S2;
                            ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                                w::badge(ui, p, t(l, k), tone);
                                w::mono(ui, p, &w::size_text(r.bytes));
                                ui.with_layout(egui::Layout::left_to_right(egui::Align::Center), |ui| {
                                    ui.add(egui::Label::new(RichText::new(&r.name).family(egui::FontFamily::Monospace).size(w::T_DATA).color(c(p.ink))).truncate());
                                });
                            });
                        });
                    });
                }
                if rows.len() > SHOWN {
                    w::row(ui, p, false, |ui| w::hint(ui, p, &tf(l, "app.report.files.more", &[&(rows.len() - SHOWN).to_string()])));
                }
            }
        },
    );
    ui.horizontal_wrapped(|ui| {
        ui.spacing_mut().item_spacing = egui::vec2(w::S2, w::S2);
        let ready = plan.is_some() && !cx.m.report_building && cx.m.busy.is_none();
        if w::primary(ui, p, t(l, "app.report.create"), ready).clicked() {
            cx.m.report_building = true;
            cx.m.report_path = None;
            cx.out.push(Action::BuildReport(opts.clone()));
        }
    });
    inline(ui, cx, "report");
    if let Some(rp) = cx.m.report_path.clone() {
        ui.add_space(w::S4);
        let s = rp.to_string_lossy().to_string();
        let (mut open, mut copy) = (false, false);
        let mut send: Option<&'static str> = None;
        w::section(
            ui,
            p,
            t(l, "app.report.ready"),
            "",
            |_| {},
            |ui| {
                w::data_row(ui, p, true, t(l, "app.report.saved"), &s, true, |ui| {
                    if w::quiet(ui, p, t(l, "app.report.copyPath")).clicked() {
                        copy = true;
                    }
                    if w::quiet(ui, p, t(l, "app.common.openFolder")).clicked() {
                        open = true;
                    }
                });
                w::row(ui, p, false, |ui| {
                    w::note(ui, p, t(l, "app.report.where"));
                    ui.horizontal_wrapped(|ui| {
                        ui.spacing_mut().item_spacing = egui::vec2(w::S2, w::S2);
                        send = report_links(ui, p, l);
                    });
                });
            },
        );
        if let Some(u) = send {
            cx.out.push(Action::OpenUrl(u.into()));
        }
        if copy {
            cx.m.clipboard = Some(s.clone());
            cx.m.toast = Some(Toast::new(t(l, "app.common.copied"), false));
        }
        if open {
            if let Some(d) = rp.parent() {
                cx.out.push(Action::OpenPath(d.to_path_buf()));
            }
        }
    }
}

/// The places a problem goes (super::REPORT_LINKS, in the owner's order), one button each; the
/// address of the one clicked, for the caller to open.
fn report_links(ui: &mut Ui, p: &crate::gen::theme::Palette, l: usize) -> Option<&'static str> {
    let mut go = None;
    for (key, url) in super::REPORT_LINKS {
        if w::secondary(ui, p, t(l, key), true).on_hover_text(url).clicked() {
            go = Some(url);
        }
    }
    go
}

/// Updates: nothing goes to GitHub until the button is pressed. Then one sentence says what will happen
/// and one button does it, or opens the page that can.
fn updates(ui: &mut Ui, cx: &mut Ctx) {
    use crate::core::update::{self, Plan, Why};
    let (p, l) = (cx.p, cx.l);
    let busy = cx.m.busy.is_some();
    let arma_on = cx.m.arma.running;
    let state = cx.m.update.clone();
    let mut act: Option<Action> = None;
    w::section(
        ui,
        p,
        t(l, "app.update.title"),
        "",
        |_| {},
        |ui| {
            w::row(ui, p, true, |ui| {
                let (text, main, page) = match &state {
                    None => (t(l, "app.update.never").to_string(), None, None),
                    Some(Err(e)) => (e.clone(), None, None),
                    Some(Ok((v, plan))) => match plan {
                        Plan::Current => (tf(l, "app.update.current", &[v]), None, None),
                        Plan::Steam { .. } => (
                            tf(l, "app.update.steam", &[v]),
                            Some((t(l, "app.block.eem.fix"), Action::OpenUrl(game::workshop_url(game::WORKSHOP_ID)), true)),
                            None,
                        ),
                        Plan::Replace { zip, target, .. } => (
                            tf(l, "app.update.replace", &[v, &zip.name, &target.to_string_lossy()]),
                            Some((t(l, "app.update.go"), Action::InstallUpdate(plan.clone()), !arma_on)),
                            Some(update::RELEASES.to_string()),
                        ),
                        Plan::Page { page, why, .. } => {
                            let zip = update::zip_name(v);
                            let text = match why {
                                Why::App => tf(l, "app.update.why.app", &[v]),
                                Why::NoMod => tf(l, "app.update.why.noMod", &[v]),
                                Why::NoAsset => tf(l, "app.update.why.noAsset", &[v, &zip]),
                                Why::NoHash => tf(l, "app.update.why.noHash", &[v, &zip]),
                                Why::AppInside => tf(l, "app.update.why.appInside", &[v]),
                                Why::NotWindows => tf(l, "app.update.why.notWindows", &[v]),
                            };
                            (text, Some((t(l, "app.update.page"), Action::OpenUrl(page.clone()), true)), None)
                        }
                    },
                };
                w::note(ui, p, &text);
                ui.horizontal_wrapped(|ui| {
                    ui.spacing_mut().item_spacing = egui::vec2(w::S2, w::S2);
                    if let Some((label, a, enabled)) = main {
                        if w::primary(ui, p, label, enabled && !busy).clicked() {
                            act = Some(a);
                        }
                    }
                    if let Some(u) = page {
                        if w::secondary(ui, p, t(l, "app.update.page"), true).on_hover_text(&u).clicked() {
                            act = Some(Action::OpenUrl(u));
                        }
                    }
                    let check = if state.is_none() { t(l, "app.update.check") } else { t(l, "app.update.again") };
                    if w::secondary(ui, p, check, !busy).on_hover_text(update::LATEST_API).clicked() {
                        act = Some(Action::CheckUpdate(cx.m.update_facts()));
                    }
                });
                if arma_on && matches!(&state, Some(Ok((_, Plan::Replace { .. })))) {
                    w::hint(ui, p, t(l, "app.update.closeArma"));
                }
            });
            inline(ui, cx, "update");
        },
    );
    if let Some(a) = act {
        cx.out.push(a);
    }
}

pub fn help(ui: &mut Ui, cx: &mut Ctx) {
    if cx.f.report_open {
        report_view(ui, cx);
        return;
    }
    if cx.f.licence_open {
        licence_view(ui, cx);
        return;
    }
    let (p, l) = (cx.p, cx.l);
    header(ui, cx, "app.help.title", "app.help.sub", |_, _| {});
    w::section(
        ui,
        p,
        t(l, "app.report.title"),
        "",
        |_| {},
        |ui| {
            w::row(ui, p, true, |ui| {
                w::note(ui, p, t(l, "app.report.lead"));
                ui.horizontal_wrapped(|ui| {
                    ui.spacing_mut().item_spacing = egui::vec2(w::S2, w::S2);
                    if w::primary(ui, p, t(l, "app.report.open"), true).clicked() {
                        cx.f.report_open = true;
                    }
                    if let Some(u) = report_links(ui, p, l) {
                        cx.out.push(Action::OpenUrl(u.into()));
                    }
                });
            });
        },
    );
    w::section(
        ui,
        p,
        t(l, "app.logs.title"),
        "",
        |_| {},
        |ui| {
            let data = cx.m.data_dir.clone();
            let mut go: Option<std::path::PathBuf> = None;
            w::data_row(ui, p, true, t(l, "app.logs.openData"), &data.to_string_lossy(), true, |ui| {
                if w::quiet(ui, p, t(l, "app.common.open")).clicked() {
                    go = Some(data.clone());
                }
            });
            if cx.m.platform_arma {
                let rpt = cx.m.rpt_dir.clone();
                w::data_row(ui, p, false, t(l, "app.logs.openRpt"), &rpt.to_string_lossy(), true, |ui| {
                    if w::quiet(ui, p, t(l, "app.common.open")).clicked() {
                        go = Some(rpt.clone());
                    }
                });
            }
            if let Some(d) = go {
                cx.out.push(Action::OpenPath(d));
            }
        },
    );
    updates(ui, cx);
    w::section(
        ui,
        p,
        t(l, "app.about.title"),
        "",
        |_| {},
        |ui| {
            w::data_row(ui, p, true, t(l, "app.about.version"), &cx.m.version, true, |_| {});
            w::data_row(
                ui,
                p,
                false,
                t(l, "app.about.platform"),
                match std::env::consts::OS {
                    "windows" => "Windows",
                    "linux" => "Linux",
                    "macos" => "macOS",
                    o => o,
                },
                true,
                |_| {},
            );
            let mut gh = false;
            w::data_row(ui, p, false, t(l, "app.about.source"), "github.com/FreeProject089/EdenEditorMultiplayer", true, |ui| {
                if w::quiet(ui, p, t(l, "app.common.open")).clicked() {
                    gh = true;
                }
            });
            if gh {
                cx.out.push(Action::OpenUrl("https://github.com/FreeProject089/EdenEditorMultiplayer".into()));
            }
            let mut read = false;
            w::row(ui, p, false, |ui| {
                ui.horizontal_wrapped(|ui| {
                    ui.spacing_mut().item_spacing.x = w::S2;
                    w::hint(ui, p, t(l, "app.about.license"));
                    read = w::link(ui, p, RichText::new(t(l, "app.licence.open")).size(w::T_BLOCK)).clicked();
                });
                w::hint(ui, p, t(l, "app.about.bi"));
            });
            if read {
                cx.f.licence_open = true;
            }
        },
    );
    let mut go_keys = false;
    let mut kofi = false;
    w::section(
        ui,
        p,
        t(l, "app.keys.title"),
        "",
        |_| {},
        |ui| {
            w::data_row(
                ui,
                p,
                true,
                t(l, "app.keys.custom"),
                &format!("{} · {} · {}", cx.keys.text(super::keys::Cmd::Play), cx.keys.text(super::keys::Cmd::Reload), cx.keys.text(super::keys::Cmd::OpenPreset)),
                true,
                |ui| {
                    if w::quiet(ui, p, t(l, "app.keys.edit")).clicked() {
                        go_keys = true;
                    }
                },
            );
            w::data_row(ui, p, false, t(l, "app.keys.tab"), "Tab / Shift+Tab", true, |_| {});
            w::data_row(ui, p, false, t(l, "app.keys.activate"), "Enter / Space", true, |_| {});
            w::data_row(ui, p, false, t(l, "app.keys.drop"), ".html / .preset2", true, |_| {});
        },
    );
    let mut open: Option<&'static str> = None;
    w::section(
        ui,
        p,
        t(l, "app.links.title"),
        "",
        |_| {},
        |ui| {
            w::row(ui, p, true, |ui| {
                w::note(ui, p, t(l, "app.links.body"));
                ui.horizontal_wrapped(|ui| {
                    ui.spacing_mut().item_spacing.x = w::S2;
                    for (key, url) in
                        [("app.links.discord", super::DISCORD_URL), ("app.links.workshop", super::WORKSHOP_URL), ("app.links.github", super::GITHUB_URL), ("app.links.site", crate::core::docs::SITE)]
                    {
                        if w::secondary(ui, p, t(l, key), true).on_hover_text(url).clicked() {
                            open = Some(url);
                        }
                    }
                });
            });
        },
    );
    w::section(
        ui,
        p,
        t(l, "app.support.title"),
        "",
        |_| {},
        |ui| {
            w::row(ui, p, true, |ui| {
                w::note(ui, p, t(l, "app.support.body"));
                ui.horizontal(|ui| {
                    if w::secondary(ui, p, t(l, "app.support.go"), true).on_hover_text(super::SUPPORT_URL).clicked() {
                        kofi = true;
                    }
                });
            });
        },
    );
    if let Some(u) = open {
        cx.out.push(Action::OpenUrl(u.to_string()));
    }
    if go_keys {
        cx.out.push(Action::Go(super::Page::Settings));
    }
    if kofi {
        cx.out.push(Action::OpenUrl(super::SUPPORT_URL.into()));
    }
}

/// The licence EEM ships under, the repository's own LICENSE file, bundled in the executable.
pub const LICENCE_TEXT: &str = include_str!("../../../LICENSE");
pub const LICENCE_URL: &str = "https://www.gnu.org/licenses/gpl-3.0.html";

/// Settings > About > Read the licence: the full text, scrolled with the page, and the way back.
fn licence_view(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    header(ui, cx, "app.licence.title", "app.licence.sub", |ui, cx| {
        if w::quiet(ui, cx.p, t(cx.l, "app.licence.web")).on_hover_text(LICENCE_URL).clicked() {
            cx.out.push(Action::OpenUrl(LICENCE_URL.into()));
        }
        if w::secondary(ui, cx.p, t(cx.l, "app.common.back"), true).clicked() {
            cx.f.licence_open = false;
        }
    });
    w::group(ui, p, |ui| {
        Frame::new().inner_margin(Margin::same(w::ROW_X as i8)).show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.add(egui::Label::new(RichText::new(LICENCE_TEXT).monospace().size(w::T_LABEL).color(c(p.ink))).wrap().selectable(true));
        });
    });
    let _ = l;
}

#[cfg(test)]
mod eem_copy_tests {
    use crate::core::game::{EemCopy, EemNote};
    use std::path::PathBuf;

    /// What Play and the launch toast say about the copy: its version and short folder, then each
    /// warning the note asks for; nothing more when there is nothing to warn about.
    #[test]
    fn the_launch_says_which_copy_starts_and_warns_when_it_is_older() {
        let mut model = crate::ui::model::Model::fixture();
        model.stage_eem_local();
        let chosen = model.arma.eem.clone().unwrap();
        assert_eq!(chosen.version, "0.6.2", "the local copy picked");
        let keys: Vec<&str> = super::eem_warnings(0, &model.arma.eem_note).into_iter().map(|w| w.1).collect();
        assert_eq!(keys, ["app.eem.newer"]);
        let line = super::launch_copy_words(0, &chosen, &model.arma.eem_note);
        assert!(line.starts_with("Starts EEM 0.6.2 from ...\\common\\Arma 3\\@EEM.") || !cfg!(windows), "{line}");
        assert!(line.contains("0.7.1"), "the newer copy is named: {line}");
        let alone = EemCopy { kind: "local", dir: PathBuf::from("D:\\Arma 3\\@EEM"), has_dll: true, version: String::new(), signed: false };
        let fr = super::launch_copy_words(1, &alone, &EemNote::default());
        assert!(fr.contains("version inconnue") && !fr.contains("  "), "{fr}");
    }
}
