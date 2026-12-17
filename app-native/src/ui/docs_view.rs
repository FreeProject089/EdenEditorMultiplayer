//! The Docs tab: docs/user embedded at build time, in the site's order, in the app's language.
use super::style::{c, semibold};
use super::tr::{t, tf};
use super::widgets::{self as w};
use super::{Action, Ctx};
use crate::core::docs::{self, Target};
use crate::core::markdown::{self as md, Block, Line};
use crate::gen::theme::{
    Palette, RADIUS_MD, RADIUS_SM, TYPE_BODY, TYPE_MICRO, TYPE_SMALL, TYPE_TITLE,
};
use eframe::egui::{self, Align, CornerRadius, FontFamily, Frame, Margin, RichText, Stroke, Ui};

#[derive(Default)]
pub struct State {
    pub page: String,
    pub query: String,
    /// The heading or anchor to scroll to once the page is drawn.
    pub scroll_to: Option<String>,
    /// The page drawn last, so a page change starts at its top.
    shown: String,
}

const READ_W: f32 = 760.0;

pub fn page(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    if docs::find(&cx.f.docs.page).is_none() {
        cx.f.docs.page = docs::first().name.to_string();
    }
    let current = docs::find(&cx.f.docs.page).unwrap_or(docs::first());
    let url = docs::site_url(current.name, l);
    let mut open_site = false;
    w::page_header(ui, p, t(l, "app.docs.title"), t(l, "app.docs.sub"), |ui| {
        if w::secondary(ui, p, t(l, "app.docs.site"), true)
            .on_hover_text(&url)
            .clicked()
        {
            open_site = true;
        }
    });
    if open_site {
        cx.out.push(Action::OpenUrl(url));
    }
    let wide = cx.width >= super::layout::DOCS_TOC_AT;
    let mut go: Option<(&'static str, String)> = None;
    if wide {
        ui.horizontal_top(|ui| {
            ui.spacing_mut().item_spacing.x = w::S6;
            ui.vertical(|ui| {
                ui.set_width(200.0);
                search_box(ui, cx);
                ui.add_space(w::S4);
                nav(ui, p, l, current.name, &mut go);
            });
            ui.vertical(|ui| {
                ui.spacing_mut().item_spacing.x = 8.0;
                ui.set_width((cx.width - 200.0 - w::S6).min(READ_W));
                body(ui, cx, current, &mut go);
            });
        });
    } else {
        ui.horizontal(|ui| {
            ui.spacing_mut().item_spacing.x = w::S2;
            let title = current.title[doc_lang(l)];
            let picker = w::combo(ui, "docs-page", title, 260.0, |ui| {
                for g in docs::GROUPS {
                    ui.label(
                        RichText::new(if doc_lang(l) == 1 { g.1 } else { g.0 })
                            .size(TYPE_MICRO)
                            .color(c(p.ink_3)),
                    );
                    for pg in g.2 {
                        if ui
                            .selectable_label(pg.name == current.name, pg.title[doc_lang(l)])
                            .clicked()
                        {
                            go = Some((pg.name, String::new()));
                        }
                    }
                }
            });
            let spoken = format!("{}: {}", t(l, "app.docs.title"), title);
            picker.widget_info(|| egui::WidgetInfo::labeled(egui::Role::ComboBox, true, &spoken));
            search_box(ui, cx);
        });
        ui.add_space(w::S4);
        body(ui, cx, current, &mut go);
    }
    if let Some((name, anchor)) = go {
        cx.f.docs.page = name.to_string();
        cx.f.docs.query.clear();
        cx.f.docs.scroll_to = if anchor.is_empty() {
            None
        } else {
            Some(anchor)
        };
    }
}

fn search_box(ui: &mut Ui, cx: &mut Ctx) {
    let l = cx.l;
    let wdt = ui.available_width().min(240.0);
    w::input(ui, &mut cx.f.docs.query, t(l, "app.docs.search"), wdt, 80)
        .on_hover_text(t(l, "app.docs.search.hint"));
}

fn nav(ui: &mut Ui, p: &Palette, l: usize, current: &str, go: &mut Option<(&'static str, String)>) {
    for g in docs::GROUPS {
        ui.label(
            RichText::new(if doc_lang(l) == 1 { g.1 } else { g.0 })
                .font(semibold(TYPE_MICRO))
                .color(c(p.ink_3)),
        );
        ui.add_space(w::S1);
        for pg in g.2 {
            let on = pg.name == current;
            let (rect, resp) = ui.allocate_exact_size(
                egui::vec2(ui.available_width(), w::CTL_SM),
                egui::Sense::click(),
            );
            resp.widget_info(|| {
                egui::WidgetInfo::selected(egui::Role::Link, true, on, pg.title[doc_lang(l)])
            });
            if on || resp.hovered() {
                ui.painter().rect_filled(
                    rect,
                    CornerRadius::same(RADIUS_SM as u8),
                    c(if on { p.sunken } else { p.select }),
                );
            }
            let font = if on {
                semibold(TYPE_SMALL)
            } else {
                egui::FontId::proportional(TYPE_SMALL)
            };
            ui.painter().text(
                rect.left_center() + egui::vec2(10.0, 0.0),
                egui::Align2::LEFT_CENTER,
                pg.title[doc_lang(l)],
                font,
                c(if on { p.ink } else { p.ink_2 }),
            );
            if resp.clicked() {
                *go = Some((pg.name, String::new()));
            }
        }
        ui.add_space(w::S4);
    }
}

fn body(
    ui: &mut Ui,
    cx: &mut Ctx,
    current: &'static docs::Page,
    go: &mut Option<(&'static str, String)>,
) {
    let (p, l) = (cx.p, cx.l);
    let q = cx.f.docs.query.trim().to_lowercase();
    if q.chars().count() >= 2 {
        results(ui, p, l, &q, go);
        return;
    }
    let blocks = md::parse(current.text[doc_lang(l)]);
    if cx.f.docs.shown != current.name {
        let changed = !cx.f.docs.shown.is_empty();
        cx.f.docs.shown = current.name.to_string();
        if changed && cx.f.docs.scroll_to.is_none() {
            ui.scroll_to_cursor(Some(Align::TOP));
        }
    }
    let mut link: Option<String> = None;
    let mut target = cx.f.docs.scroll_to.take();
    for (i, b) in blocks.iter().enumerate() {
        let r = block(ui, p, b, i == 0, &mut link);
        let hit = match b {
            Block::Heading { anchor, .. } | Block::Anchor(anchor) => {
                target.as_deref() == Some(anchor.as_str())
            }
            _ => false,
        };
        if hit {
            r.scroll_to_me(Some(Align::TOP));
            target = None;
        }
    }
    ui.add_space(w::S5);
    w::hint(ui, p, &tf(l, "app.docs.footer", &[docs::SITE]));
    if let Some(u) = link {
        match docs::resolve(&u, l) {
            Target::Page(n, a) => *go = Some((n, a)),
            Target::Anchor(a) => cx.f.docs.scroll_to = Some(a),
            Target::External(x) => cx.out.push(Action::OpenUrl(x)),
            Target::None => {}
        }
    }
}

fn results(ui: &mut Ui, p: &Palette, l: usize, q: &str, go: &mut Option<(&'static str, String)>) {
    let mut n = 0;
    w::group(ui, p, |ui| {
        for g in docs::GROUPS {
            for pg in g.2 {
                let blocks = md::parse(pg.text[doc_lang(l)]);
                let mut anchor = String::new();
                let mut hits: Vec<(String, String)> = Vec::new();
                for b in &blocks {
                    let text = match b {
                        Block::Heading {
                            text, anchor: a, ..
                        } => {
                            anchor = a.clone();
                            md::plain(text)
                        }
                        Block::Anchor(a) => {
                            anchor = a.clone();
                            continue;
                        }
                        Block::Para(x) | Block::Quote(x) => md::plain(x),
                        Block::List(items) => items
                            .iter()
                            .map(|i| md::plain(&i.2))
                            .collect::<Vec<_>>()
                            .join(" · "),
                        Block::Table { rows, .. } => rows
                            .iter()
                            .flat_map(|r| r.iter().map(md::plain))
                            .collect::<Vec<_>>()
                            .join(" · "),
                        Block::Code(s) => s.clone(),
                        Block::Rule => continue,
                    };
                    if let Some(at) = text.to_lowercase().find(q) {
                        hits.push((anchor.clone(), snippet(&text, at, q.len())));
                    }
                    if hits.len() >= 3 {
                        break;
                    }
                }
                for (j, (a, s)) in hits.into_iter().enumerate() {
                    let first = n == 0;
                    n += 1;
                    let mut open = false;
                    w::row(ui, p, first, |ui| {
                        let title = if j == 0 {
                            pg.title[doc_lang(l)].to_string()
                        } else {
                            format!("{} ·", pg.title[doc_lang(l)])
                        };
                        if w::link(ui, p, RichText::new(title).size(TYPE_SMALL)).clicked() {
                            open = true;
                        }
                        ui.add(
                            egui::Label::new(RichText::new(s).size(TYPE_SMALL).color(c(p.ink_2)))
                                .wrap(),
                        );
                    });
                    if open {
                        *go = Some((pg.name, a));
                    }
                }
            }
        }
        if n == 0 {
            w::empty(
                ui,
                p,
                t(l, "app.docs.noResult"),
                t(l, "app.docs.noResult.hint"),
                None,
            );
        }
    });
}

/// About 60 characters before the hit and 90 after. `at` was found in the lowercased text and is
/// used on the original: that holds only while lowercasing keeps byte lengths (true for English
/// and French, not for every script).
fn snippet(text: &str, at: usize, len: usize) -> String {
    // `at` was found in the lower-cased text, whose bytes can sit elsewhere ("İ" grows): brought back
    // to a character boundary inside `text` rather than sliced as is.
    let at = (0..=at.min(text.len())).rev().find(|i| text.is_char_boundary(*i)).unwrap_or(0);
    let start = text[..at]
        .char_indices()
        .rev()
        .nth(60)
        .map(|(i, _)| i)
        .unwrap_or(0);
    let floor = |i: usize| (0..=i.min(text.len())).rev().find(|j| text.is_char_boundary(*j)).unwrap_or(0);
    let hit_end = floor(at.saturating_add(len));
    let end = text[hit_end..]
        .char_indices()
        .nth(90)
        .map(|(i, _)| hit_end + i)
        .unwrap_or(text.len());
    let end = (start..=end.min(text.len()))
        .rev()
        .find(|i| text.is_char_boundary(*i))
        .unwrap_or(text.len());
    format!(
        "{}{}{}",
        if start > 0 { "…" } else { "" },
        &text[start..end],
        if end < text.len() { "…" } else { "" }
    )
}

fn spans(
    ui: &mut Ui,
    p: &Palette,
    line: &Line,
    size: f32,
    ink: [u8; 3],
    link: &mut Option<String>,
) {
    ui.horizontal_wrapped(|ui| {
        ui.spacing_mut().item_spacing = egui::vec2(0.0, 4.0);
        for s in line {
            let mut rt = RichText::new(&s.text).size(size);
            if s.code {
                rt = rt
                    .family(FontFamily::Monospace)
                    .size(size - 1.5)
                    .background_color(c(p.sunken))
                    .color(c(p.ink));
            } else if s.bold {
                rt = rt.strong().color(c(p.ink));
            } else {
                rt = rt.color(c(ink));
            }
            if s.italic {
                rt = rt.italics();
            }
            match &s.link {
                Some(u) => {
                    if !s.code {
                        rt = rt.color(c(p.ink)).underline();
                    }
                    let r = ui
                        .add(egui::Label::new(rt).sense(egui::Sense::click()))
                        .on_hover_cursor(egui::CursorIcon::PointingHand)
                        .on_hover_text(u);
                    if r.clicked() {
                        *link = Some(u.clone());
                    }
                }
                None => {
                    ui.label(rt);
                }
            }
        }
    });
}

fn block(
    ui: &mut Ui,
    p: &Palette,
    b: &Block,
    first: bool,
    link: &mut Option<String>,
) -> egui::Response {
    match b {
        Block::Heading { level, text, .. } => {
            let size = match level {
                1 => 22.0,
                2 => TYPE_TITLE + 1.0,
                _ => TYPE_BODY + 0.5,
            };
            if !first {
                ui.add_space(if *level <= 2 { w::S5 } else { w::S4 });
            }
            let r = ui.add(
                egui::Label::new(
                    RichText::new(md::plain(text))
                        .font(semibold(size))
                        .color(c(p.ink)),
                )
                .wrap(),
            );
            ui.add_space(w::S2);
            r
        }
        Block::Para(x) => {
            let r = ui
                .scope(|ui| spans(ui, p, x, TYPE_BODY, p.ink_2, link))
                .response;
            ui.add_space(w::S3);
            r
        }
        Block::Quote(x) => {
            let r = Frame::new()
                .inner_margin(Margin {
                    left: 12,
                    right: 8,
                    top: 6,
                    bottom: 6,
                })
                .show(ui, |ui| spans(ui, p, x, TYPE_BODY, p.ink_2, link))
                .response;
            ui.painter().vline(
                r.rect.left() + 1.0,
                r.rect.y_range(),
                Stroke::new(2.0, c(p.rule_2)),
            );
            ui.add_space(w::S3);
            r
        }
        Block::List(items) => {
            let r = ui
                .vertical(|ui| {
                    ui.spacing_mut().item_spacing.y = w::S1;
                    let row_h = ui
                        .fonts_mut(|f| f.row_height(&egui::FontId::proportional(TYPE_BODY)))
                        .max(ui.spacing().interact_size.y);
                    for (depth, num, text) in items {
                        ui.horizontal_top(|ui| {
                            ui.spacing_mut().item_spacing.x = 4.0;
                            ui.add_space(*depth as f32 * 20.0);
                            let mark = num.map(|n| format!("{}.", n)).unwrap_or_else(|| "•".into());
                            ui.allocate_ui_with_layout(
                                egui::vec2(20.0, row_h),
                                egui::Layout::right_to_left(Align::Center),
                                |ui| {
                                    ui.label(RichText::new(mark).size(TYPE_BODY).color(c(p.ink_3)));
                                },
                            );
                            ui.vertical(|ui| spans(ui, p, text, TYPE_BODY, p.ink_2, link));
                        });
                    }
                })
                .response;
            ui.add_space(w::S3);
            r
        }
        Block::Code(code) => {
            let r = Frame::new()
                .fill(c(p.code_bg))
                .corner_radius(CornerRadius::same(RADIUS_MD as u8))
                .inner_margin(Margin::symmetric(14, 10))
                .show(ui, |ui| {
                    ui.set_width(ui.available_width());
                    egui::ScrollArea::horizontal()
                        .id_salt(code.len())
                        .show(ui, |ui| {
                            ui.label(
                                RichText::new(code)
                                    .family(FontFamily::Monospace)
                                    .size(w::T_DATA)
                                    .color(c(p.code_ink)),
                            );
                        });
                });
            ui.add_space(w::S3);
            r.response
        }
        Block::Table { head, rows } => {
            let start = ui.cursor().min;
            w::group(ui, p, |ui| {
                Frame::new()
                    .inner_margin(Margin::symmetric(w::S4 as i8, w::S3 as i8))
                    .show(ui, |ui| {
                        let n = head.len().max(1) as f32;
                        let col_w = ((ui.available_width() - w::S5 * (n - 1.0)) / n).max(90.0);
                        egui::ScrollArea::horizontal()
                            .id_salt(("md-table", start.y as i32))
                            .show(ui, |ui| {
                                egui::Grid::new(ui.next_auto_id())
                                    .num_columns(head.len())
                                    .spacing(egui::vec2(w::S5, w::S2))
                                    .striped(false)
                                    .show(ui, |ui| {
                                        for h in head {
                                            ui.label(
                                                RichText::new(md::plain(h))
                                                    .font(semibold(TYPE_SMALL))
                                                    .color(c(p.ink_2)),
                                            );
                                        }
                                        ui.end_row();
                                        for row in rows {
                                            for cell in row {
                                                ui.scope(|ui| {
                                                    ui.set_max_width(col_w);
                                                    spans(ui, p, cell, TYPE_SMALL, p.ink, link);
                                                });
                                            }
                                            ui.end_row();
                                        }
                                    });
                            });
                    });
            });
            let r = ui.interact(
                egui::Rect::from_min_max(start, ui.cursor().min.max(start)),
                ui.next_auto_id(),
                egui::Sense::hover(),
            );
            ui.add_space(w::S3);
            r
        }
        Block::Rule => {
            ui.add_space(w::S2);
            let r = ui.separator();
            ui.add_space(w::S2);
            r
        }
        // Draws nothing; the empty response is only there so a link to this anchor can scroll to it.
        Block::Anchor(_) => ui.allocate_response(egui::vec2(0.0, 0.0), egui::Sense::hover()),
    }
}

/// The docs exist in English and French; any other language reads the English.
fn doc_lang(l: usize) -> usize {
    usize::from(crate::gen::i18n::LANGS.get(l) == Some(&"fr"))
}

#[cfg(test)]
mod tests {
    /// A search hit found in the lower-cased page sits at other bytes when a letter grows in lower
    /// case ("İ"): the snippet is cut on character boundaries, never through one.
    #[test]
    fn a_snippet_never_cuts_through_a_character() {
        let t = "İİİİ Server page: the admin key ÉÉ";
        for at in 0..t.len() + 4 {
            for len in [0, 1, 3, 7, 200] {
                let _ = super::snippet(t, at, len);
            }
        }
        let low = t.to_lowercase();
        let at = low.find("admin").unwrap();
        assert!(super::snippet(t, at, 5).contains("admin"));
    }
}
