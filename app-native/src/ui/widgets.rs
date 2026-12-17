//! The kit every screen is built from, so spacing and alignment are the same everywhere:
//! page header, section (a ruled group), form row, data row, table, badge, buttons, notice, empty state.
use super::style::{c, mix, semibold};
use crate::gen::theme::{self, Palette};
use eframe::egui::{
    self, Align, Align2, Color32, CornerRadius, FontId, Frame, Layout, Margin, Rect, Response,
    RichText, Sense, Stroke, StrokeKind, TextEdit, Ui, Vec2, WidgetInfo,
};

/// The spacing scale (4, 8, 12, 16, 24, 32) and the one control height.
pub const S1: f32 = theme::SPACE[0];
pub const S2: f32 = theme::SPACE[1];
pub const S3: f32 = theme::SPACE[2];
pub const S4: f32 = theme::SPACE[3];
pub const S5: f32 = theme::SPACE[4];
pub const S6: f32 = theme::SPACE[5];
pub const CTL: f32 = theme::CTL;
pub const CTL_SM: f32 = super::layout::MIN_TARGET;
/// Side padding of rows inside a group.
pub const ROW_X: f32 = S4;
/// Text sizes: body, block title and secondary text, labels, data.
pub const T_BODY: f32 = theme::TYPE_BODY;
pub const T_BLOCK: f32 = theme::TYPE_SMALL;
pub const T_LABEL: f32 = theme::TYPE_MICRO;
pub const T_DATA: f32 = theme::TYPE_MICRO;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Tone {
    Neutral,
    Ok,
    Warn,
    Bad,
    Info,
}

pub fn tone_color(p: &Palette, t: Tone) -> [u8; 3] {
    match t {
        Tone::Neutral => p.ink_2,
        Tone::Ok => p.ok,
        Tone::Warn => p.warn,
        Tone::Bad => p.bad,
        Tone::Info => p.info,
    }
}

pub fn body(ui: &mut Ui, p: &Palette, text: &str) -> Response {
    ui.add(egui::Label::new(RichText::new(text).size(T_BODY).color(c(p.ink))).wrap())
}

/// Secondary text (ink 2), wrapped.
pub fn note(ui: &mut Ui, p: &Palette, text: &str) -> Response {
    ui.add(egui::Label::new(RichText::new(text).size(T_BLOCK).color(c(p.ink_2))).wrap())
}

/// Hints and counters (ink 3), wrapped.
pub fn hint(ui: &mut Ui, p: &Palette, text: &str) -> Response {
    ui.add(egui::Label::new(RichText::new(text).size(T_LABEL).color(c(p.ink_3))).wrap())
}

/// A field label (ink 2); its response labels the control for screen readers.
pub fn label(ui: &mut Ui, p: &Palette, text: &str) -> Response {
    ui.add(egui::Label::new(RichText::new(text).size(T_LABEL).color(c(p.ink_2))).wrap())
}

/// Data: addresses, ports, codes, paths, ids, numbers.
pub fn mono(ui: &mut Ui, p: &Palette, text: &str) -> Response {
    ui.add(
        egui::Label::new(
            RichText::new(text)
                .family(egui::FontFamily::Monospace)
                .size(T_DATA)
                .color(c(p.ink)),
        )
        .truncate(),
    )
}

/// Page title (22, semibold), one line of explanation, actions on the right.
pub fn page_header(
    ui: &mut Ui,
    p: &Palette,
    title: &str,
    sub: &str,
    actions: impl FnOnce(&mut Ui),
) {
    let w = ui.available_width();
    // Actions keep the right of the title while they take at most 40% of the width; otherwise they go under it.
    let id = ui.scope_id().with(("page-header", title));
    let measured: f32 = ui.data(|d| d.get_temp(id)).unwrap_or(0.0);
    let side = w >= 640.0 && measured <= w * 0.4;
    let mut used = 0.0;
    let mut actions = Some(actions);
    ui.horizontal_top(|ui| {
        let actions_w = if side { measured.max(1.0) } else { 0.0 };
        ui.vertical(|ui| {
            ui.set_width(w - actions_w - if side { S4 } else { 0.0 });
            ui.add(
                egui::Label::new(
                    RichText::new(title)
                        .font(semibold(theme::TYPE_DISPLAY_MIN))
                        .color(c(p.ink)),
                )
                .wrap(),
            );
            ui.add_space(S1);
            note(ui, p, sub);
        });
        if side {
            ui.allocate_ui_with_layout(
                Vec2::new(actions_w, CTL),
                Layout::right_to_left(Align::Center),
                |ui| {
                    ui.spacing_mut().item_spacing.x = S2;
                    let x0 = ui.cursor().right();
                    if let Some(a) = actions.take() {
                        a(ui);
                    }
                    used = x0 - ui.min_rect().left();
                },
            );
        }
    });
    if let Some(a) = actions.take() {
        // Under the title, and only taking room when there is an action to show.
        let mut area = ui.available_rect_before_wrap();
        area.min.y += S3;
        let mut child = ui.new_child(
            egui::UiBuilder::new()
                .max_rect(area)
                .layout(Layout::left_to_right(Align::Center).with_main_wrap(true)),
        );
        child.spacing_mut().item_spacing = Vec2::new(S2, S2);
        a(&mut child);
        let r = child.min_rect();
        if r.width() > 0.5 {
            used = r.width();
            ui.advance_cursor_after_rect(r);
        }
    }
    if used > 0.0 || measured > 0.0 {
        ui.data_mut(|d| d.insert_temp(id, used));
    }
    ui.add_space(S5);
}

/// A section: its title (13, semibold), an optional hint, quiet actions on the right, then a ruled group.
pub fn section<R>(
    ui: &mut Ui,
    p: &Palette,
    title: &str,
    aside: &str,
    right: impl FnOnce(&mut Ui),
    body: impl FnOnce(&mut Ui) -> R,
) -> R {
    section_head(ui, p, title, aside, right);
    section_body(ui, p, body)
}

/// The group of a section whose header was drawn by `section_head`.
pub fn section_body<R>(ui: &mut Ui, p: &Palette, body: impl FnOnce(&mut Ui) -> R) -> R {
    let r = group(ui, p, body);
    ui.add_space(S5);
    r
}

pub fn section_head(
    ui: &mut Ui,
    p: &Palette,
    title: &str,
    aside: &str,
    right: impl FnOnce(&mut Ui),
) {
    // The actions' width from the last frame decides whether they share the title's line or go under it.
    let id = ui.scope_id().with(("section-head", title));
    let actions_w: f32 = ui.data(|d| d.get_temp(id)).unwrap_or(0.0);
    let title_w = text_width(ui, title, semibold(T_BLOCK))
        + if aside.is_empty() {
            0.0
        } else {
            S2 + text_width(ui, aside, FontId::proportional(T_LABEL))
        };
    let one_line = title_w + S4 + actions_w <= ui.available_width();
    let mut used = 0.0;
    let mut right = Some(right);
    ui.horizontal(|ui| {
        ui.set_min_height(CTL_SM);
        ui.label(RichText::new(title).font(semibold(T_BLOCK)).color(c(p.ink)));
        if !aside.is_empty() {
            ui.add(
                egui::Label::new(RichText::new(aside).size(T_LABEL).color(c(p.ink_3))).truncate(),
            );
        }
        if one_line {
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                ui.spacing_mut().item_spacing.x = S2;
                let x0 = ui.cursor().right();
                if let Some(r) = right.take() {
                    r(ui);
                }
                used = x0 - ui.min_rect().left();
            });
        }
    });
    if let Some(r) = right.take() {
        ui.horizontal_wrapped(|ui| {
            ui.spacing_mut().item_spacing = Vec2::new(S2, S2);
            let x0 = ui.cursor().left();
            r(ui);
            used = ui.min_rect().right() - x0;
        });
        // Once wrapped, stay wrapped while the room is short, so the layout does not flip every frame.
        used = used.max(actions_w);
    }
    ui.data_mut(|d| d.insert_temp(id, used));
    ui.add_space(S2);
}

pub fn text_width(ui: &Ui, text: &str, font: FontId) -> f32 {
    ui.painter()
        .layout_no_wrap(text.to_string(), font, Color32::PLACEHOLDER)
        .size()
        .x
}

/// A bordered surface with no inner padding: rows draw their own padding and hairlines.
pub fn group<R>(ui: &mut Ui, p: &Palette, body: impl FnOnce(&mut Ui) -> R) -> R {
    Frame::new()
        .fill(c(p.surface))
        .stroke(Stroke::new(1.0, c(p.rule)))
        .corner_radius(CornerRadius::same(theme::RADIUS_MD as u8))
        .inner_margin(Margin::same(0))
        .show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.spacing_mut().item_spacing.y = 0.0;
            body(ui)
        })
        .inner
}

/// One padded row of a group with a hairline above it (except the first one).
pub fn row<R>(ui: &mut Ui, p: &Palette, first: bool, body: impl FnOnce(&mut Ui) -> R) -> R {
    if !first {
        let r = ui.available_rect_before_wrap();
        ui.painter()
            .hline(r.x_range(), r.top(), Stroke::new(1.0, c(p.rule)));
    }
    Frame::new()
        .inner_margin(Margin {
            left: ROW_X as i8,
            right: ROW_X as i8,
            top: S3 as i8,
            bottom: S3 as i8,
        })
        .show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.spacing_mut().item_spacing.y = S2;
            body(ui)
        })
        .inner
}

/// Width of the label column of form and data rows (None: stacked, the group is too narrow).
fn key_width(total: f32) -> Option<f32> {
    (total >= 520.0).then(|| (total * 0.34).clamp(150.0, 260.0))
}

/// A form row: label (and its hint) on the left, the control on the right; stacked when narrow.
/// The control gets the label's response to name itself for screen readers.
pub fn form_row<R>(
    ui: &mut Ui,
    p: &Palette,
    first: bool,
    key: &str,
    help: &str,
    control: impl FnOnce(&mut Ui, &Response) -> R,
) -> R {
    row(ui, p, first, |ui| {
        let total = ui.available_width();
        match key_width(total) {
            Some(kw) => {
                ui.horizontal_top(|ui| {
                    ui.spacing_mut().item_spacing.x = S4;
                    let lab = ui
                        .vertical(|ui| {
                            ui.set_width(kw);
                            ui.spacing_mut().item_spacing.y = S1;
                            let pad = (CTL - 18.0) / 2.0;
                            ui.add_space(pad.max(0.0));
                            let l = ui.add(
                                egui::Label::new(
                                    RichText::new(key).size(T_BLOCK).color(c(p.ink_2)),
                                )
                                .wrap(),
                            );
                            if !help.is_empty() {
                                hint(ui, p, help);
                            }
                            l
                        })
                        .inner;
                    ui.vertical(|ui| {
                        ui.set_width(ui.available_width());
                        control(ui, &lab)
                    })
                    .inner
                })
                .inner
            }
            None => {
                ui.spacing_mut().item_spacing.y = S1;
                let lab = ui.add(
                    egui::Label::new(RichText::new(key).size(T_BLOCK).color(c(p.ink_2))).wrap(),
                );
                let r = control(ui, &lab);
                if !help.is_empty() {
                    hint(ui, p, help);
                }
                r
            }
        }
    })
}

/// A read-only key / value row (data in mono when `data`), with room for a quiet action on the right.
pub fn data_row(
    ui: &mut Ui,
    p: &Palette,
    first: bool,
    key: &str,
    value: &str,
    data: bool,
    action: impl FnOnce(&mut Ui),
) {
    row(ui, p, first, |ui| {
        let total = ui.available_width();
        let kw = key_width(total).unwrap_or(total * 0.4);
        ui.horizontal(|ui| {
            ui.set_min_height(CTL_SM);
            ui.spacing_mut().item_spacing.x = S4;
            ui.allocate_ui_with_layout(
                Vec2::new(kw, CTL_SM),
                Layout::left_to_right(Align::Center),
                |ui| {
                    ui.set_width(kw);
                    ui.add(
                        egui::Label::new(RichText::new(key).size(T_BLOCK).color(c(p.ink_2)))
                            .truncate(),
                    );
                },
            );
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                ui.spacing_mut().item_spacing.x = S2;
                action(ui);
                ui.with_layout(Layout::left_to_right(Align::Center), |ui| {
                    if data {
                        mono(ui, p, value);
                    } else {
                        ui.add(
                            egui::Label::new(RichText::new(value).size(T_BODY).color(c(p.ink)))
                                .truncate(),
                        );
                    }
                });
            });
        });
    });
}

/// A status row: label, then a badge on the right (checks, readiness).
pub fn status_row(ui: &mut Ui, p: &Palette, first: bool, key: &str, value: &str, tone: Tone) {
    row(ui, p, first, |ui| {
        ui.horizontal(|ui| {
            // Same key style and height as data_row: in a card mixing both, every label reads alike.
            ui.set_min_height(CTL_SM);
            ui.add(egui::Label::new(RichText::new(key).size(T_BLOCK).color(c(p.ink_2))).truncate());
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                badge(ui, p, value, tone);
            });
        });
    });
}

#[derive(Clone, Copy)]
pub struct Col {
    pub title: &'static str,
    /// Fixed width, or None to share what is left.
    pub width: Option<f32>,
    pub right: bool,
}

pub const fn col(title: &'static str, width: Option<f32>) -> Col {
    Col {
        title,
        width,
        right: false,
    }
}
pub const fn num(title: &'static str, width: f32) -> Col {
    Col {
        title,
        width: Some(width),
        right: true,
    }
}

pub fn col_widths(total: f32, spec: &[Option<f32>], gap: f32, min_flex: f32) -> Vec<f32> {
    let fixed: f32 = spec.iter().flatten().sum();
    let flex = spec.iter().filter(|s| s.is_none()).count().max(1) as f32;
    let left = ((total - fixed - gap * (spec.len().saturating_sub(1)) as f32) / flex).max(min_flex);
    spec.iter().map(|s| s.unwrap_or(left)).collect()
}

/// A dense table inside a group: header on the sunken tone, hairlines between rows, the hovered row tinted.
/// `cell(row, col, ui)` draws one cell; `titles` are already translated.
pub fn table(
    ui: &mut Ui,
    p: &Palette,
    cols: &[Col],
    titles: &[&str],
    rows: usize,
    mut cell: impl FnMut(usize, usize, &mut Ui),
) {
    let gap = S3;
    let inner = ui.available_width() - 2.0 * S3;
    let spec: Vec<Option<f32>> = cols.iter().map(|c| c.width).collect();
    let widths = col_widths(inner, &spec, gap, 120.0);
    let head_h = 34.0;
    let (hr, _) = ui.allocate_exact_size(Vec2::new(ui.available_width(), head_h), Sense::hover());
    let top = CornerRadius {
        nw: theme::RADIUS_MD as u8,
        ne: theme::RADIUS_MD as u8,
        sw: 0,
        se: 0,
    };
    ui.painter().rect_filled(
        hr.shrink2(Vec2::new(1.0, 0.0))
            .translate(Vec2::new(0.0, 0.5)),
        top,
        c(p.sunken),
    );
    ui.painter()
        .hline(hr.x_range(), hr.bottom(), Stroke::new(1.0, c(p.rule_2)));
    let mut x = hr.left() + S3;
    for (i, w) in widths.iter().enumerate() {
        let t = titles.get(i).copied().unwrap_or("");
        // Cut to its column, whole on hover: a title never runs into the next one.
        let g = one_line(ui, t, semibold(T_LABEL), c(p.ink_2), *w);
        let gx = if cols[i].right { x + w - g.size().x } else { x };
        let gr = Rect::from_min_size(egui::pos2(gx, hr.center().y - g.size().y / 2.0), g.size());
        if g.elided {
            ui.interact(gr, ui.scope_id().with(("col-title", i)), Sense::hover())
                .on_hover_text(t);
        }
        ui.painter().galley(gr.min, g, c(p.ink_2));
        x += w + gap;
    }
    for r in 0..rows {
        ui.push_id(("row", r), |ui| {
            let start = ui.cursor().min;
            let full_w = ui.available_width();
            // The hover tint must sit under the cells, but the row's height is only known after
            // they draw: reserve a slot in the paint list now and fill it in below.
            let bg = ui.painter().add(egui::Shape::Noop);
            let resp = Frame::new()
                .inner_margin(Margin {
                    left: S3 as i8,
                    right: S3 as i8,
                    top: 4,
                    bottom: 4,
                })
                .show(ui, |ui| {
                    ui.set_width(inner);
                    ui.horizontal(|ui| {
                        ui.spacing_mut().item_spacing.x = gap;
                        for (i, w) in widths.iter().enumerate() {
                            let lay = if cols[i].right {
                                Layout::right_to_left(Align::Center)
                            } else {
                                Layout::left_to_right(Align::Center)
                            };
                            ui.allocate_ui_with_layout(Vec2::new(*w, CTL_SM), lay, |ui| {
                                ui.set_width(*w);
                                ui.shrink_clip_rect(ui.max_rect());
                                ui.set_min_height(CTL_SM);
                                cell(r, i, ui);
                            });
                        }
                    });
                })
                .response;
            let rect = Rect::from_min_size(start, Vec2::new(full_w, resp.rect.height()));
            if ui.rect_contains_pointer(rect) {
                let last = r + 1 == rows;
                let cr = if last {
                    CornerRadius {
                        nw: 0,
                        ne: 0,
                        sw: theme::RADIUS_MD as u8,
                        se: theme::RADIUS_MD as u8,
                    }
                } else {
                    CornerRadius::ZERO
                };
                ui.painter().set(
                    bg,
                    egui::Shape::rect_filled(rect.shrink2(Vec2::new(1.0, 0.0)), cr, c(p.select)),
                );
            }
            if r + 1 < rows {
                ui.painter()
                    .hline(rect.x_range(), rect.bottom(), Stroke::new(1.0, c(p.rule)));
            }
        });
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Primary,
    Secondary,
    Quiet,
    Danger,
}

/// One button shape for the whole app: the control height, 5 px corners, colour change on hover, a focus ring.
pub fn button(
    ui: &mut Ui,
    p: &Palette,
    text: &str,
    kind: Kind,
    enabled: bool,
    small: bool,
) -> Response {
    button_w(ui, p, text, kind, enabled, small, 0.0)
}

/// Same as `button`, at least `min_w` wide (text centred), so a column of them lines up.
pub fn button_w(
    ui: &mut Ui,
    p: &Palette,
    text: &str,
    kind: Kind,
    enabled: bool,
    small: bool,
    min_w: f32,
) -> Response {
    let h = if small { CTL_SM } else { CTL };
    let pad = if small { 9.0 } else { S3 };
    let font = if kind == Kind::Primary {
        semibold(if small { T_LABEL } else { T_BLOCK })
    } else {
        FontId::proportional(if small { T_LABEL } else { T_BLOCK })
    };
    let galley = ui
        .painter()
        .layout_no_wrap(text.to_string(), font, Color32::PLACEHOLDER);
    let size = Vec2::new((galley.size().x + 2.0 * pad).max(min_w), h);
    let sense = if enabled {
        Sense::click()
    } else {
        Sense::hover()
    };
    let (rect, resp) = ui.allocate_exact_size(size, sense);
    resp.widget_info(|| WidgetInfo::labeled(egui::Role::Button, enabled, text));
    if ui.is_rect_visible(rect) {
        let hot = ui
            .ctx()
            .animate_bool_with_time(resp.id, enabled && resp.hovered(), 0.12);
        let down = enabled && resp.is_pointer_button_down_on();
        let (fill, stroke, ink) = if !enabled {
            // One look for every disabled button: no accent, no colour, so it never reads as a faded enabled one.
            let fill = if kind == Kind::Quiet {
                Color32::TRANSPARENT
            } else {
                c(p.sunken)
            };
            let stroke = if kind == Kind::Quiet {
                Stroke::NONE
            } else {
                Stroke::new(1.0, c(p.rule))
            };
            (fill, stroke, c(p.ink_3))
        } else {
            match kind {
                Kind::Primary => (
                    if down {
                        c(p.accent_press)
                    } else {
                        lerp(c(p.accent), c(p.accent_hover), hot)
                    },
                    Stroke::NONE,
                    c(p.on_accent),
                ),
                Kind::Secondary => (
                    if down {
                        c(p.sunken)
                    } else {
                        lerp(c(p.surface), c(p.select), hot)
                    },
                    Stroke::new(1.0, lerp(c(p.rule_2), mix(p.accent, p.surface, 0.35), hot)),
                    c(p.ink),
                ),
                Kind::Quiet => (
                    if down {
                        c(p.rule)
                    } else {
                        lerp(Color32::TRANSPARENT, c(p.sunken), hot)
                    },
                    Stroke::NONE,
                    lerp(c(p.ink_2), c(p.ink), hot),
                ),
                Kind::Danger => (
                    lerp(c(p.surface), mix(p.bad, p.surface, 0.12), hot),
                    Stroke::new(1.0, mix(p.bad, p.rule, 0.45)),
                    c(p.bad),
                ),
            }
        };
        let r = CornerRadius::same(theme::RADIUS_SM as u8);
        ui.painter().rect(rect, r, fill, stroke, StrokeKind::Inside);
        ui.painter().galley_with_override_text_color(
            rect.center() - galley.size() / 2.0,
            galley,
            ink,
        );
        if resp.has_focus() {
            ui.painter().rect_stroke(
                rect.expand(1.0),
                r,
                Stroke::new(2.0, c(p.accent)),
                StrokeKind::Outside,
            );
        }
    }
    if enabled && resp.hovered() {
        ui.ctx().set_cursor_icon(egui::CursorIcon::PointingHand);
    }
    resp
}

fn lerp(a: Color32, b: Color32, t: f32) -> Color32 {
    let t = t.clamp(0.0, 1.0);
    let m = |x: u8, y: u8| (x as f32 + (y as f32 - x as f32) * t).round() as u8;
    Color32::from_rgba_unmultiplied(
        m(a.r(), b.r()),
        m(a.g(), b.g()),
        m(a.b(), b.b()),
        m(a.a(), b.a()),
    )
}

/// The one accent-filled action of a view.
pub fn primary(ui: &mut Ui, p: &Palette, text: &str, enabled: bool) -> Response {
    button(ui, p, text, Kind::Primary, enabled, false)
}
pub fn secondary(ui: &mut Ui, p: &Palette, text: &str, enabled: bool) -> Response {
    button(ui, p, text, Kind::Secondary, enabled, false)
}
pub fn quiet(ui: &mut Ui, p: &Palette, text: &str) -> Response {
    button(ui, p, text, Kind::Quiet, true, true)
}
pub fn small(ui: &mut Ui, p: &Palette, text: &str, enabled: bool) -> Response {
    button(ui, p, text, Kind::Secondary, enabled, true)
}

/// A small quiet status badge: tinted background, no outline. Never wider than the room it is given (a
/// table cell, a row): past it the text is cut with an ellipsis and shown whole on hover. In a wrapping
/// row the room is the whole row, since the badge can go to the next line instead.
pub fn badge(ui: &mut Ui, p: &Palette, text: &str, tone: Tone) -> Response {
    let fg = tone_color(p, tone);
    let font = FontId::proportional(theme::TYPE_TINY);
    let room = if ui.layout().main_wrap {
        ui.max_rect().width()
    } else {
        ui.available_width()
    };
    let galley = one_line(ui, text, font, c(fg), room - 14.0);
    let elided = galley.elided;
    let (rect, resp) =
        ui.allocate_exact_size(Vec2::new(galley.size().x + 14.0, 20.0), Sense::hover());
    let resp = if elided { resp.on_hover_text(text) } else { resp };
    let bg = if tone == Tone::Neutral {
        c(p.sunken)
    } else {
        mix(fg, p.surface, 0.13)
    };
    ui.painter().rect_filled(rect, CornerRadius::same(99), bg);
    ui.painter()
        .galley(rect.center() - galley.size() / 2.0, galley, c(fg));
    resp.widget_info(|| WidgetInfo::labeled(egui::Role::Label, true, text));
    resp
}

/// Mutually exclusive choices; the chosen one is solid ink. True when the value changed.
pub fn segmented<T: PartialEq + Copy>(
    ui: &mut Ui,
    p: &Palette,
    value: &mut T,
    options: &[(T, &str)],
) -> bool {
    let mut changed = false;
    let font = FontId::proportional(T_BLOCK);
    let widths: Vec<f32> = options
        .iter()
        .map(|(_, l)| {
            // Wide enough for the label in either face: the picked one is drawn semibold, and a
            // segment sized for the regular face left it touching the borders (DejaVu Sans Bold is
            // about 13 % wider than its regular face).
            let w = |f: FontId| ui.painter().layout_no_wrap(l.to_string(), f, Color32::PLACEHOLDER).size().x;
            w(font.clone()).max(w(semibold(T_BLOCK))) + 2.0 * 14.0
        })
        .collect();
    let total: f32 = widths.iter().sum();
    let fits = total <= ui.available_width();
    let mut draw = |ui: &mut Ui| {
        for (i, (v, label)) in options.iter().enumerate() {
            let on = *value == *v;
            let (rect, resp) = ui.allocate_exact_size(Vec2::new(widths[i], CTL), Sense::click());
            resp.widget_info(|| WidgetInfo::selected(egui::Role::RadioButton, true, on, *label));
            let first = i == 0;
            let last = i + 1 == options.len();
            let rr = theme::RADIUS_SM as u8;
            let cr = CornerRadius {
                nw: if first { rr } else { 0 },
                sw: if first { rr } else { 0 },
                ne: if last { rr } else { 0 },
                se: if last { rr } else { 0 },
            };
            let hot = ui
                .ctx()
                .animate_bool_with_time(resp.id, resp.hovered(), 0.12);
            let fill = if on {
                c(p.ink)
            } else {
                lerp(c(p.surface), c(p.sunken), hot)
            };
            ui.painter().rect(
                rect,
                cr,
                fill,
                Stroke::new(1.0, if on { c(p.ink) } else { c(p.rule_2) }),
                StrokeKind::Inside,
            );
            let ink = if on { c(p.bg) } else { c(p.ink_2) };
            let f = if on { semibold(T_BLOCK) } else { font.clone() };
            ui.painter()
                .text(rect.center(), Align2::CENTER_CENTER, *label, f, ink);
            if resp.has_focus() {
                ui.painter().rect_stroke(
                    rect.expand(1.0),
                    cr,
                    Stroke::new(2.0, c(p.accent)),
                    StrokeKind::Outside,
                );
            }
            if resp.clicked() && !on {
                *value = *v;
                changed = true;
            }
        }
    };
    if fits {
        ui.horizontal(|ui| {
            ui.spacing_mut().item_spacing.x = 0.0;
            draw(ui)
        });
    } else {
        ui.horizontal_wrapped(|ui| {
            ui.spacing_mut().item_spacing = Vec2::new(0.0, S1);
            draw(ui)
        });
    }
    changed
}

/// A single-line input at the control height.
pub fn input(ui: &mut Ui, text: &mut String, hint_text: &str, width: f32, max: usize) -> Response {
    let shown = if text.is_empty() { hint_text.to_string() } else { text.clone() };
    let r = ui.add(
        TextEdit::singleline(text)
            .hint_text(hint_text)
            .desired_width(width)
            .char_limit(max)
            .min_size(Vec2::new(0.0, CTL))
            .align(egui::Align2::LEFT_CENTER)
            .margin(Margin::symmetric(10, 0)),
    );
    edit_menu(ui, &r, text, max, false);
    full_on_hover(ui, r, &shown)
}

/// What the right-click menu of a field does.
#[derive(Clone, Debug, PartialEq)]
pub enum EditOp {
    Cut,
    Copy,
    Paste(String),
    SelectAll,
}

/// One menu action on `text` with the selection `sel` (character indices, either order). Returns the
/// new text, the new selection, and the text to put on the clipboard. `max`: the field's char limit.
pub fn apply_edit(text: &str, sel: (usize, usize), op: &EditOp, max: usize) -> (String, (usize, usize), Option<String>) {
    let n = text.chars().count();
    let (a, b) = (sel.0.min(sel.1).min(n), sel.0.max(sel.1).min(n));
    let byte = |c: usize| text.char_indices().nth(c).map(|(i, _)| i).unwrap_or(text.len());
    let (ba, bb) = (byte(a), byte(b));
    match op {
        EditOp::SelectAll => (text.to_string(), (0, n), None),
        // Copy with nothing selected copies the whole field: what a right-click on a value usually wants.
        EditOp::Copy if a == b => (text.to_string(), (a, b), Some(text.to_string())),
        EditOp::Copy => (text.to_string(), (a, b), Some(text[ba..bb].to_string())),
        EditOp::Cut if a == b => (text.to_string(), (a, b), None),
        EditOp::Cut => (format!("{}{}", &text[..ba], &text[bb..]), (a, a), Some(text[ba..bb].to_string())),
        EditOp::Paste(clip) => {
            // A single-line field: line breaks become spaces, and the char limit is kept.
            let room = max.saturating_sub(n - (b - a));
            let ins: String = clip.replace("\r\n", " ").replace(['\n', '\r'], " ").chars().take(room).collect();
            let k = ins.chars().count();
            (format!("{}{}{}", &text[..ba], ins, &text[bb..]), (a + k, a + k), None)
        }
    }
}

/// Cut, Copy, Paste and Select all on right-click. A password field offers only Paste and Select all.
fn edit_menu(ui: &Ui, r: &Response, text: &mut String, max: usize, secret: bool) {
    use egui::text::CCursor;
    use egui::text_selection::CCursorRange;
    let l = crate::ui::tr::ui_lang();
    let id = r.id;
    let mut op: Option<EditOp> = None;
    r.context_menu(|ui| {
        if !secret {
            if ui.button(crate::ui::tr::t(l, "app.edit.cut")).clicked() {
                op = Some(EditOp::Cut);
            }
            if ui.button(crate::ui::tr::t(l, "app.edit.copy")).clicked() {
                op = Some(EditOp::Copy);
            }
        }
        if ui.button(crate::ui::tr::t(l, "app.edit.paste")).clicked() {
            op = Some(EditOp::Paste(crate::core::clip::get_text().unwrap_or_default()));
        }
        if ui.button(crate::ui::tr::t(l, "app.edit.selectAll")).clicked() {
            op = Some(EditOp::SelectAll);
        }
        if op.is_some() {
            ui.close();
        }
    });
    let Some(op) = op else { return };
    let mut st = egui::text_edit::TextEditState::load(ui.ctx(), id).unwrap_or_default();
    let sel = st
        .cursor
        .char_range()
        .map(|c| (c.primary.index.0, c.secondary.index.0))
        .unwrap_or((0, 0));
    let (new, (a, b), copy) = apply_edit(text, sel, &op, max);
    *text = new;
    if let Some(c) = copy {
        ui.ctx().copy_text(c);
    }
    st.cursor
        .set_char_range(Some(CCursorRange::two(CCursor::new(a), CCursor::new(b))));
    st.store(ui.ctx(), id);
    r.request_focus();
}

/// A field too narrow for its placeholder or its value shows the whole text on hover.
fn full_on_hover(ui: &Ui, r: Response, shown: &str) -> Response {
    let font = egui::TextStyle::Body.resolve(ui.style());
    if !shown.is_empty() && text_width(ui, shown, font) > r.rect.width() - 20.0 {
        let full = shown.to_string();
        r.on_hover_text(full)
    } else {
        r
    }
}

pub fn password(ui: &mut Ui, text: &mut String, hint_text: &str, width: f32) -> Response {
    let hint = if text.is_empty() { hint_text.to_string() } else { String::new() };
    let r = ui.add(
        TextEdit::singleline(text)
            .password(true)
            .hint_text(hint_text)
            .desired_width(width)
            .char_limit(128)
            .min_size(Vec2::new(0.0, CTL))
            .align(egui::Align2::LEFT_CENTER)
            .margin(Margin::symmetric(10, 0)),
    );
    edit_menu(ui, &r, text, 128, true);
    full_on_hover(ui, r, &hint)
}

/// A drop-down at the control height.
pub fn combo<R>(
    ui: &mut Ui,
    id: &str,
    selected: &str,
    width: f32,
    items: impl FnOnce(&mut Ui) -> R,
) -> Response {
    ui.scope(|ui| {
        ui.spacing_mut().interact_size.y = CTL;
        ui.spacing_mut().button_padding.y = 8.0;
        egui::ComboBox::from_id_salt(id)
            .selected_text(selected)
            .width(width)
            .truncate()
            .show_ui(ui, items)
            .response
    })
    .inner
}

/// An inline result or warning in a group: a tinted strip with a coloured edge, an optional quiet action.
pub fn notice(ui: &mut Ui, p: &Palette, tone: Tone, text: &str, action: Option<&str>) -> bool {
    let fg = tone_color(p, tone);
    let mut hit = false;
    let resp = Frame::new()
        .fill(mix(
            fg,
            p.surface,
            if tone == Tone::Neutral { 0.05 } else { 0.08 },
        ))
        .corner_radius(CornerRadius::same(theme::RADIUS_SM as u8))
        .inner_margin(Margin {
            left: S3 as i8 + 3,
            right: S2 as i8,
            top: S2 as i8,
            bottom: S2 as i8,
        })
        .show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.horizontal(|ui| {
                ui.set_min_height(CTL_SM - 4.0);
                if let Some(a) = action {
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        hit = quiet(ui, p, a).clicked();
                        ui.with_layout(Layout::left_to_right(Align::Center), |ui| {
                            ui.add(
                                egui::Label::new(RichText::new(text).size(T_BLOCK).color(c(p.ink)))
                                    .wrap(),
                            );
                        });
                    });
                } else {
                    ui.add(
                        egui::Label::new(RichText::new(text).size(T_BLOCK).color(c(p.ink))).wrap(),
                    );
                }
            });
        })
        .response;
    let r = resp.rect;
    ui.painter().rect_filled(
        Rect::from_min_size(r.min, Vec2::new(3.0, r.height())),
        CornerRadius {
            nw: theme::RADIUS_SM as u8,
            sw: theme::RADIUS_SM as u8,
            ne: 0,
            se: 0,
        },
        c(fg),
    );
    hit
}

/// An empty list: what is missing in bold, what to do in one line, and at most one action.
pub fn empty(ui: &mut Ui, p: &Palette, title: &str, text: &str, action: Option<&str>) -> bool {
    let mut hit = false;
    Frame::new()
        .inner_margin(Margin::symmetric(ROW_X as i8, S4 as i8))
        .show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.spacing_mut().item_spacing.y = S1;
            ui.label(RichText::new(title).font(semibold(T_BODY)).color(c(p.ink)));
            ui.add(egui::Label::new(RichText::new(text).size(T_BLOCK).color(c(p.ink_2))).wrap());
            if let Some(a) = action {
                ui.add_space(S2);
                ui.horizontal(|ui| {
                    hit = secondary(ui, p, a, true).clicked();
                });
            }
        });
    hit
}

/// A cell-wide text target, left aligned, cut with an ellipsis (full text in the tooltip when cut).
pub fn cell_button(ui: &mut Ui, p: &Palette, text: &str, strong: bool, hint: &str) -> Response {
    let (rect, resp) = ui.allocate_exact_size(
        Vec2::new(ui.available_width().max(CTL_SM), CTL_SM),
        Sense::click(),
    );
    resp.widget_info(|| WidgetInfo::labeled(egui::Role::Button, true, text));
    let font = if strong {
        semibold(T_BODY)
    } else {
        FontId::proportional(T_BODY)
    };
    let g = one_line(ui, text, font, c(p.ink), rect.width());
    let cut = g.elided;
    let gs = g.size();
    let pos = egui::pos2(rect.left(), rect.center().y - gs.y / 2.0);
    ui.painter().galley(pos, g, c(p.ink));
    if resp.hovered() || strong {
        ui.painter().hline(
            rect.left()..=rect.left() + gs.x,
            pos.y + gs.y,
            Stroke::new(1.0, c(if strong { p.ink } else { p.ink_3 })),
        );
    }
    if resp.has_focus() {
        ui.painter().rect_stroke(
            rect,
            CornerRadius::same(theme::RADIUS_SM as u8),
            Stroke::new(1.5, c(p.accent)),
            StrokeKind::Inside,
        );
    }
    let resp = resp.on_hover_cursor(egui::CursorIcon::PointingHand);
    if cut {
        resp.on_hover_text(format!("{}\n{}", text, hint))
    } else {
        resp.on_hover_text(hint)
    }
}

/// A text link with a full-height pointer target.
pub fn link(ui: &mut Ui, p: &Palette, text: RichText) -> Response {
    ui.add(
        egui::Button::new(text.color(c(p.accent)))
            .frame(false)
            .min_size(Vec2::splat(CTL_SM)),
    )
    .on_hover_cursor(egui::CursorIcon::PointingHand)
}

/// One chip of a short list: state mark, name, cut to the room left; clickable when `click`.
/// `spoken`: the state for the hover text and screen readers ("installed", "missing").
pub fn chip_item(ui: &mut Ui, p: &Palette, text: &str, tone: Tone, spoken: &str, click: bool) -> Response {
    let font = FontId::proportional(theme::TYPE_SMALL);
    let fg = if click { p.accent } else { p.ink };
    let room = if ui.layout().main_wrap { ui.max_rect().width() } else { ui.available_width() };
    let galley = one_line(ui, text, font, c(fg), (room - 34.0).clamp(40.0, 260.0));
    let (rect, resp) = ui.allocate_exact_size(
        Vec2::new(galley.size().x + 34.0, CTL_SM),
        if click { Sense::click() } else { Sense::hover() },
    );
    let bg = if resp.hovered() && click { p.sunken } else { p.surface };
    ui.painter().rect_filled(rect, CornerRadius::same(99), c(bg));
    ui.painter().rect_stroke(rect, CornerRadius::same(99), Stroke::new(1.0, c(p.rule)), egui::StrokeKind::Inside);
    if resp.has_focus() {
        ui.painter().rect_stroke(rect.shrink(1.0), CornerRadius::same(99), Stroke::new(1.5, c(p.accent)), egui::StrokeKind::Inside);
    }
    state_mark(ui.painter(), egui::pos2(rect.left() + 13.0, rect.center().y), 4.0, tone, p, None);
    ui.painter().galley(egui::pos2(rect.left() + 24.0, rect.center().y - galley.size().y / 2.0), galley, c(fg));
    let full = format!("{}: {}", text, spoken);
    resp.widget_info(|| WidgetInfo::labeled(if click { egui::Role::Link } else { egui::Role::Label }, true, &full));
    let resp = resp.on_hover_text(full);
    if click {
        resp.on_hover_cursor(egui::CursorIcon::PointingHand)
    } else {
        resp
    }
}

/// A short list as chips: `max` of them (all once expanded), then "+N more" or "Show less".
/// items: (name, tone, spoken state, clickable). Returns the index of the chip clicked.
pub fn chips(ui: &mut Ui, p: &Palette, items: &[(String, Tone, String, bool)], max: usize, expanded: &mut bool) -> Option<usize> {
    let mut hit = None;
    let l = crate::ui::tr::ui_lang();
    ui.horizontal_wrapped(|ui| {
        ui.spacing_mut().item_spacing = Vec2::new(S2, S2);
        let shown = if *expanded { items.len() } else { items.len().min(max) };
        for (i, (name, tone, spoken, click)) in items.iter().take(shown).enumerate() {
            if chip_item(ui, p, name, *tone, spoken, *click).clicked() && *click {
                hit = Some(i);
            }
        }
        if items.len() > max {
            let label = if *expanded {
                crate::ui::tr::t(l, "app.common.showLess").to_string()
            } else {
                crate::ui::tr::tf(l, "app.common.nMore", &[&(items.len() - max).to_string()])
            };
            if quiet(ui, p, &label).clicked() {
                *expanded = !*expanded;
            }
        }
    });
    hit
}

/// A small state mark for status lines.
pub fn dot(ui: &mut Ui, p: &Palette, tone: Tone) {
    let (rect, _) = ui.allocate_exact_size(Vec2::splat(9.0), Sense::hover());
    state_mark(ui.painter(), rect.center(), 4.0, tone, p, None);
}

/// A state as shape and colour, so colour is never the only signal: ok a disc, info a ring with a centre,
/// warning a triangle, error a diamond, neutral an empty ring. `halo` cuts it out of an icon behind it.
pub fn state_mark(
    pa: &egui::Painter,
    at: egui::Pos2,
    r: f32,
    tone: Tone,
    p: &Palette,
    halo: Option<[u8; 3]>,
) {
    let col = c(tone_color(p, tone));
    if let Some(h) = halo {
        pa.circle_filled(at, r + 2.0, c(h));
    }
    let v = |x: f32, y: f32| egui::pos2(at.x + x * r, at.y + y * r);
    match tone {
        Tone::Ok => {
            pa.circle_filled(at, r, col);
        }
        Tone::Info => {
            pa.circle_stroke(at, r - 0.75, Stroke::new(1.5, col));
            pa.circle_filled(at, r * 0.4, col);
        }
        Tone::Warn => {
            pa.add(egui::Shape::convex_polygon(
                vec![v(0.0, -1.15), v(1.1, 0.85), v(-1.1, 0.85)],
                col,
                Stroke::NONE,
            ));
        }
        Tone::Bad => {
            pa.add(egui::Shape::convex_polygon(
                vec![v(0.0, -1.15), v(1.15, 0.0), v(0.0, 1.15), v(-1.15, 0.0)],
                col,
                Stroke::NONE,
            ));
        }
        Tone::Neutral => {
            pa.circle_stroke(at, r - 0.75, Stroke::new(1.5, col));
        }
    }
}

/// `text` on one line, cut with an ellipsis to `width`; the galley says whether it was cut.
pub fn one_line(
    ui: &Ui,
    text: &str,
    font: egui::FontId,
    col: Color32,
    width: f32,
) -> std::sync::Arc<egui::Galley> {
    let mut job = egui::text::LayoutJob::simple_singleline(text.to_string(), font, col);
    job.wrap = egui::text::TextWrapping::truncate_at_width(width.max(1.0));
    ui.painter().layout_job(job)
}

/// A wide window gets two panes side by side; returns how many.
pub fn panes_for(width: f32) -> usize {
    if super::layout::two_panes(width) {
        2
    } else {
        1
    }
}

/// Two columns side by side on a wide window, one under the other otherwise; both closures get the same state.
pub fn two_panes<S>(
    ui: &mut Ui,
    width: f32,
    ratio: f32,
    state: &mut S,
    left: impl FnOnce(&mut Ui, &mut S),
    right: impl FnOnce(&mut Ui, &mut S),
) {
    if panes_for(width) == 2 {
        let lw = ((width - S5) * ratio).floor();
        let rw = width - S5 - lw;
        ui.horizontal_top(|ui| {
            ui.spacing_mut().item_spacing.x = S5;
            ui.vertical(|ui| {
                ui.set_width(lw);
                left(ui, state)
            });
            ui.vertical(|ui| {
                ui.set_width(rw);
                right(ui, state)
            });
        });
    } else {
        left(ui, state);
        right(ui, state);
    }
}

pub fn size_text(bytes: u64) -> String {
    size_in(bytes, super::tr::byte_units())
}

fn size_in(bytes: u64, u: [&str; 4]) -> String {
    let b = bytes as f64;
    let fr = u[0] == "o";
    let n = |v: f64, d: usize| {
        let s = format!("{:.*}", d, v);
        if fr {
            s.replace('.', ",")
        } else {
            s
        }
    };
    // French puts a no-break space between the number and the unit.
    let sp = if fr { "\u{a0}" } else { " " };
    if b >= 1024.0 * 1024.0 * 1024.0 {
        format!("{}{}{}", n(b / 1024.0 / 1024.0 / 1024.0, 1), sp, u[3])
    } else if b >= 1024.0 * 1024.0 {
        format!("{}{}{}", n(b / 1024.0 / 1024.0, 0), sp, u[2])
    } else if b >= 1024.0 {
        format!("{}{}{}", n(b / 1024.0, 0), sp, u[1])
    } else if bytes == 0 {
        String::new()
    } else {
        format!("{}{}{}", bytes, sp, u[0])
    }
}

/// Line icons for the navigation (24-unit grid, 1.9 stroke, round ends), drawn in `rect` with `col`.
pub fn icon(ui: &Ui, rect: Rect, which: &str, col: Color32) {
    let s = rect.width() / 24.0;
    let o = rect.min;
    let pt = |x: f32, y: f32| egui::pos2(o.x + x * s, o.y + y * s);
    let st = Stroke::new(1.9 * s.max(0.7), col);
    let pa = ui.painter();
    let line = |pts: Vec<egui::Pos2>, closed: bool| {
        let shape = if closed {
            egui::Shape::closed_line(pts, st)
        } else {
            egui::Shape::line(pts, st)
        };
        pa.add(shape);
    };
    match which {
        "play" => line(vec![pt(7.0, 4.5), pt(19.0, 12.0), pt(7.0, 19.5)], true),
        "mods" => {
            for y in [6.0, 12.0, 18.0] {
                line(vec![pt(9.0, y), pt(20.0, y)], false);
                pa.circle_filled(pt(4.5, y), 1.2 * s, col);
            }
        }
        "server" => {
            pa.rect_stroke(
                Rect::from_min_max(pt(4.0, 4.0), pt(20.0, 10.5)),
                CornerRadius::same((2.0 * s) as u8),
                st,
                StrokeKind::Middle,
            );
            pa.rect_stroke(
                Rect::from_min_max(pt(4.0, 13.5), pt(20.0, 20.0)),
                CornerRadius::same((2.0 * s) as u8),
                st,
                StrokeKind::Middle,
            );
            pa.circle_filled(pt(8.0, 7.25), 1.1 * s, col);
            pa.circle_filled(pt(8.0, 16.75), 1.1 * s, col);
        }
        "compat" => {
            pa.circle_stroke(pt(12.0, 12.0), 8.5 * s, st);
            line(vec![pt(8.0, 12.3), pt(11.0, 15.0), pt(16.2, 9.3)], false);
        }
        "settings" => {
            for (y, k) in [(7.0, 15.0), (12.0, 8.0), (17.0, 13.0)] {
                line(vec![pt(4.0, y), pt(20.0, y)], false);
                pa.circle_filled(pt(k, y), 2.2 * s, col);
            }
        }
        "sessions" => {
            pa.circle_stroke(pt(9.0, 8.5), 3.2 * s, st);
            line(
                vec![
                    pt(3.5, 19.5),
                    pt(4.2, 16.5),
                    pt(6.5, 14.6),
                    pt(9.0, 14.0),
                    pt(11.5, 14.6),
                    pt(13.8, 16.5),
                    pt(14.5, 19.5),
                ],
                false,
            );
            pa.circle_stroke(pt(16.5, 7.5), 2.6 * s, st);
            line(
                vec![
                    pt(16.0, 12.6),
                    pt(18.2, 13.2),
                    pt(19.9, 14.8),
                    pt(20.5, 17.5),
                ],
                false,
            );
        }
        "docs" => {
            line(
                vec![
                    pt(5.0, 4.5),
                    pt(15.0, 4.5),
                    pt(19.0, 8.5),
                    pt(19.0, 19.5),
                    pt(5.0, 19.5),
                ],
                true,
            );
            line(vec![pt(8.5, 11.0), pt(15.5, 11.0)], false);
            line(vec![pt(8.5, 15.0), pt(15.5, 15.0)], false);
        }
        "sun" => {
            pa.circle_stroke(pt(12.0, 12.0), 4.0 * s, st);
            for i in 0..8 {
                let a = i as f32 * std::f32::consts::FRAC_PI_4;
                line(
                    vec![
                        pt(12.0 + 7.0 * a.cos(), 12.0 + 7.0 * a.sin()),
                        pt(12.0 + 9.5 * a.cos(), 12.0 + 9.5 * a.sin()),
                    ],
                    false,
                );
            }
        }
        "moon" => {
            // Crescent: the outer circle's arc through the left, closed by an inner circle's arc.
            let deg = |d: f32| d.to_radians();
            let outer = (0..=28).map(|i| {
                let a = deg(-96.09 - 251.09 * i as f32 / 28.0);
                pt(12.0 + 8.5 * a.cos(), 12.0 + 8.5 * a.sin())
            });
            let inner = (0..=20).map(|i| {
                let a = deg(57.24 + 162.25 * i as f32 / 20.0);
                pt(16.5 + 7.0 * a.cos(), 8.0 + 7.0 * a.sin())
            });
            // Two open arcs: a closed path would draw miter spikes at the sharp tips.
            line(outer.collect(), false);
            line(inner.collect(), false);
        }
        "auto" => {
            pa.circle_stroke(pt(12.0, 12.0), 8.0 * s, st);
            let half: Vec<egui::Pos2> = (0..=16)
                .map(|i| {
                    let a = std::f32::consts::FRAC_PI_2 + std::f32::consts::PI * i as f32 / 16.0;
                    pt(12.0 + 8.0 * a.cos(), 12.0 + 8.0 * a.sin())
                })
                .collect();
            pa.add(egui::Shape::convex_polygon(half, col, Stroke::NONE));
        }
        "status" => line(
            vec![
                pt(3.0, 12.5),
                pt(7.5, 12.5),
                pt(10.0, 6.0),
                pt(14.0, 18.5),
                pt(16.5, 12.5),
                pt(21.0, 12.5),
            ],
            false,
        ),
        "more" => {
            for x in [6.0, 12.0, 18.0] {
                pa.circle_filled(pt(x, 12.0), 1.7 * s, col);
            }
        }
        "globe" => {
            pa.circle_stroke(pt(12.0, 12.0), 8.5 * s, st);
            line(vec![pt(3.5, 12.0), pt(20.5, 12.0)], false);
            let arc = |k: f32| -> Vec<egui::Pos2> {
                (0..=16)
                    .map(|i| {
                        let a =
                            -std::f32::consts::FRAC_PI_2 + std::f32::consts::PI * i as f32 / 16.0;
                        pt(12.0 + k * 4.0 * a.cos(), 12.0 + 8.5 * a.sin())
                    })
                    .collect()
            };
            line(arc(1.0), false);
            line(arc(-1.0), false);
        }
        "heart" => {
            let pts: Vec<egui::Pos2> = (0..=40)
                .map(|i| {
                    let tt = std::f32::consts::TAU * i as f32 / 40.0;
                    let x = 16.0 * tt.sin().powi(3);
                    let y = 13.0 * tt.cos()
                        - 5.0 * (2.0 * tt).cos()
                        - 2.0 * (3.0 * tt).cos()
                        - (4.0 * tt).cos();
                    pt(12.0 + x * 0.55, 11.5 - y * 0.55)
                })
                .collect();
            line(pts, true);
        }
        // Help, and any name not listed above: a question mark in a circle.
        _ => {
            pa.circle_stroke(pt(12.0, 12.0), 8.5 * s, st);
            line(
                vec![
                    pt(9.6, 9.6),
                    pt(10.4, 8.4),
                    pt(12.0, 7.9),
                    pt(13.7, 8.4),
                    pt(14.4, 9.8),
                    pt(13.8, 11.2),
                    pt(12.0, 12.4),
                    pt(12.0, 13.6),
                ],
                false,
            );
            pa.circle_filled(pt(12.0, 16.4), 1.1 * s, col);
        }
    }
}

#[cfg(test)]
mod size_tests {
    #[test]
    fn sizes_use_the_units_and_number_form_of_the_language() {
        let fr = ["o", "Ko", "Mo", "Go"];
        let en = ["B", "KB", "MB", "GB"];
        assert_eq!(super::size_in(3 * 1024 * 1024 * 1024 / 2, fr), "1,5\u{a0}Go");
        assert_eq!(super::size_in(3 * 1024 * 1024 * 1024 / 2, en), "1.5 GB");
        assert_eq!(super::size_in(42 * 1024 * 1024, fr), "42\u{a0}Mo");
        assert_eq!(super::size_in(512, en), "512 B");
        assert_eq!(super::size_in(0, en), "");
    }
}

#[cfg(test)]
mod edit_tests {
    use super::{apply_edit, EditOp};

    #[test]
    fn the_field_menu_cuts_copies_pastes_and_selects() {
        // "été 42": accents are one character each, not two bytes.
        let t = "été 42";
        assert_eq!(apply_edit(t, (4, 0), &EditOp::Copy, 80), (t.into(), (0, 4), Some("été ".into())));
        assert_eq!(apply_edit(t, (2, 2), &EditOp::Copy, 80).2.as_deref(), Some(t), "no selection: the whole field");
        assert_eq!(apply_edit(t, (0, 3), &EditOp::Cut, 80), (" 42".into(), (0, 0), Some("été".into())));
        assert_eq!(apply_edit(t, (1, 1), &EditOp::Cut, 80).2, None, "nothing selected, nothing cut");
        assert_eq!(apply_edit(t, (0, 0), &EditOp::SelectAll, 80).1, (0, 6));
        assert_eq!(
            apply_edit(t, (4, 6), &EditOp::Paste("1\r\n2".into()), 80),
            ("été 1 2".into(), (7, 7), None),
            "line breaks become spaces in a one-line field"
        );
        assert_eq!(apply_edit("abc", (3, 3), &EditOp::Paste("defgh".into()), 5).0, "abcde", "the limit holds");
    }
}
