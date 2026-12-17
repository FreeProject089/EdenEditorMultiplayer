//! The Mods tab's detail panel: one mod as its folder describes it (core/moddetail.rs), read once on the job thread.
use super::model::Toast;
use super::style::{c, semibold};
use super::tr::{t, tf, tn};
use super::widgets::{self as w, Tone};
use super::{Action, Ctx};
use crate::core::{game, moddetail, mods};
use eframe::egui::{self, RichText, Ui};

pub fn panel(ui: &mut Ui, cx: &mut Ctx, back: bool) {
    let (p, l) = (cx.p, cx.l);
    let Some(key) = cx.f.mod_open.clone() else {
        return;
    };
    let Some(entry) =
        cx.m.mods
            .mods
            .iter()
            .find(|e| mods::key_of(e) == key)
            .cloned()
    else {
        cx.f.mod_open = None;
        return;
    };
    let disk = mods::find_disk(&cx.m.found, &entry).cloned();
    if let Some(d) = &disk {
        // The None goes in before the request: it marks the folder as asked for, so this runs
        // once per mod and not once per frame while the job thread reads.
        if !cx.m.mod_details.contains_key(&key) {
            cx.m.mod_details.insert(key.clone(), None);
            let others = cx
                .m
                .found
                .iter()
                .map(|o| crate::core::deps::Provider {
                    name: o.name.clone(),
                    workshop_id: o.workshop_id.clone(),
                    path: o.path.clone(),
                    arg: o.arg.clone(),
                })
                .collect();
            cx.out.push(Action::ModDetail {
                key: key.clone(),
                dir: d.path.clone(),
                workshop_id: d.workshop_id.clone(),
                others,
            });
        }
    }
    let detail = cx.m.mod_details.get(&key).cloned().flatten();
    if let Some(pic) = detail.as_ref().and_then(|d| d.picture.as_ref()) {
        if !cx.m.mod_pictures.contains_key(&key) {
            let ci = egui::ColorImage::from_rgba_unmultiplied(
                [pic.width as usize, pic.height as usize],
                &pic.rgba,
            );
            let tex =
                ui.ctx()
                    .load_texture(format!("mod-{}", key), ci, egui::TextureOptions::LINEAR);
            cx.m.mod_pictures.insert(key.clone(), tex);
        }
    }
    let mut close = false;
    if back {
        // A page of its own: the way back to the list comes first, where the eye starts.
        if w::secondary(ui, p, &format!("← {}", t(l, "app.mods.backToList")), true).on_hover_text("Esc").clicked() {
            close = true;
        }
        ui.add_space(w::S3);
    }
    w::section_head(ui, p, t(l, "app.mod.title"), "", |ui| {
        if !back && w::quiet(ui, p, t(l, "app.common.close")).on_hover_text("Esc").clicked() {
            close = true;
        }
    });
    let id = entry.workshop_id.clone();
    let link = if id.is_empty() {
        String::new()
    } else {
        game::workshop_url(&id)
    };
    let mut act: Option<Action> = None;
    let mut copied = false;
    w::section_body(ui, p, |ui| {
        w::row(ui, p, true, |ui| {
            ui.horizontal(|ui| {
                ui.spacing_mut().item_spacing.x = w::S4;
                let (r, resp) =
                    ui.allocate_exact_size(egui::vec2(72.0, 72.0), egui::Sense::hover());
                match cx.m.mod_pictures.get(&key) {
                    Some(tex) => {
                        resp.widget_info(|| {
                            egui::WidgetInfo::labeled(egui::Role::Image, true, &entry.name)
                        });
                        ui.painter().image(
                            tex.id(),
                            r,
                            egui::Rect::from_min_max(egui::pos2(0.0, 0.0), egui::pos2(1.0, 1.0)),
                            egui::Color32::WHITE,
                        );
                    }
                    None => {
                        ui.painter()
                            .rect_filled(r, egui::CornerRadius::same(6), c(p.sunken));
                        let initials: String = entry
                            .name
                            .trim_start_matches('@')
                            .chars()
                            .filter(|c| c.is_alphanumeric())
                            .take(2)
                            .collect::<String>()
                            .to_uppercase();
                        ui.painter().text(
                            r.center(),
                            egui::Align2::CENTER_CENTER,
                            initials,
                            egui::FontId::proportional(22.0),
                            c(p.ink_3),
                        );
                    }
                }
                ui.vertical(|ui| {
                    ui.spacing_mut().item_spacing.y = w::S1;
                    ui.add(
                        egui::Label::new(
                            RichText::new(&entry.name)
                                .font(semibold(crate::gen::theme::TYPE_TITLE))
                                .color(c(p.ink)),
                        )
                        .wrap(),
                    );
                    ui.horizontal_wrapped(|ui| {
                        ui.spacing_mut().item_spacing.x = w::S2;
                        let (st, tone) = status(l, disk.is_some(), detail.as_deref());
                        w::badge(ui, p, st, tone);
                        w::badge(
                            ui,
                            p,
                            if disk
                                .as_ref()
                                .map(|d| d.source == "workshop")
                                .unwrap_or(!id.is_empty())
                            {
                                t(l, "app.mod.workshop")
                            } else {
                                t(l, "app.mod.local")
                            },
                            Tone::Neutral,
                        );
                    });
                    if let Some(a) = detail
                        .as_ref()
                        .map(|d| d.author.clone())
                        .filter(|a| !a.is_empty())
                    {
                        w::hint(ui, p, &tf(l, "app.mod.by", &[&a]));
                    }
                });
            });
        });
        let Some(d) = disk.as_ref() else {
            w::row(ui, p, false, |ui| {
                w::note(ui, p, t(l, "app.mod.notOnDisk"));
            });
            return;
        };
        let origin = match d.origin {
            "game" => t(l, "app.mods.src.game"),
            "workshop-link" => t(l, "app.mods.src.link"),
            "steam-library" => t(l, "app.mods.src.steam"),
            _ => t(l, "app.mods.src.launcher"),
        };
        w::data_row(ui, p, false, t(l, "app.mod.source"), origin, false, |_| {});
        w::data_row(
            ui,
            p,
            false,
            t(l, "app.mod.size"),
            &w::size_text(d.size_bytes),
            true,
            |_| {},
        );
        match detail.as_deref() {
            None => {
                w::row(ui, p, false, |ui| {
                    ui.horizontal(|ui| {
                        ui.add(egui::Spinner::new().size(12.0).color(c(p.ink_2)));
                        w::note(ui, p, t(l, "app.mod.reading"));
                    });
                });
            }
            Some(det) => {
                // Steam's own update time when it has one; the newest PBO on disk otherwise.
                let when = match det.steam {
                    moddetail::Steam::Current(ms) if ms > 0 => ms,
                    _ => det.updated,
                };
                if when > 0 {
                    w::data_row(
                        ui,
                        p,
                        false,
                        t(l, "app.mod.updated"),
                        &date(when),
                        true,
                        |_| {},
                    );
                }
                let signed = if det.signed() {
                    tf(l, "app.mod.signed.yes", &[&det.keys.join(", ")])
                } else if det.pbos == 0 {
                    t(l, "app.mod.signed.noPbo").to_string()
                } else if det.keys.is_empty() {
                    t(l, "app.mod.signed.noKey").to_string()
                } else {
                    tf(
                        l,
                        "app.mod.signed.partly",
                        &[&det.unsigned.to_string(), &det.pbos.to_string()],
                    )
                };
                w::status_row(
                    ui,
                    p,
                    false,
                    t(l, "app.mod.signed"),
                    &signed,
                    if det.signed() { Tone::Ok } else { Tone::Warn },
                );
                needs_row(ui, cx, &det.requires, &mut act);
                if !det.overview.is_empty() {
                    w::row(ui, p, false, |ui| {
                        let text: String = det.overview.chars().take(600).collect();
                        ui.add(
                            egui::Label::new(
                                RichText::new(text).size(w::T_BLOCK).color(c(p.ink_2)),
                            )
                            .wrap(),
                        );
                    });
                }
            }
        }
        let path = d.path.to_string_lossy().to_string();
        w::data_row(ui, p, false, t(l, "app.mod.folder"), &path, true, |_| {});
        w::row(ui, p, false, |ui| {
            ui.horizontal_wrapped(|ui| {
                ui.spacing_mut().item_spacing.x = w::S2;
                if !link.is_empty()
                    && w::secondary(ui, p, t(l, "app.mod.openWorkshop"), true).clicked()
                {
                    act = Some(Action::OpenUrl(link.clone()));
                }
                if w::secondary(ui, p, t(l, "app.mod.openFolder"), true).clicked() {
                    act = Some(Action::OpenPath(d.path.clone()));
                }
                if !link.is_empty() && w::quiet(ui, p, t(l, "app.mod.copyLink")).clicked() {
                    ui.ctx().copy_text(link.clone());
                    copied = true;
                }
            });
        });
    });
    if copied {
        cx.m.toast = Some(Toast::new(t(l, "app.common.copied"), false));
    }
    if let Some(a) = act {
        cx.out.push(a);
    }
    if close {
        cx.f.mod_open = None;
    }
}

fn status(l: usize, on_disk: bool, d: Option<&moddetail::Detail>) -> (&'static str, Tone) {
    if !on_disk {
        return (t(l, "app.mod.status.missing"), Tone::Warn);
    }
    match d.map(|d| &d.steam) {
        Some(moddetail::Steam::UpdatePending) => (t(l, "app.mod.status.updating"), Tone::Info),
        _ => (t(l, "app.mod.status.ready"), Tone::Ok),
    }
}

/// yyyy-mm-dd from ms since the epoch (UTC).
fn date(ms: i64) -> String {
    let (y, m, d) = crate::core::intent::civil(ms.div_euclid(86_400_000));
    format!("{:04}-{:02}-{:02}", y, m, d)
}

/// "Needs": one short labelled line of chips, one per mod (core::deps), missing ones first and marked,
/// each opening its Workshop page when it has one. Past six, "+N more".
fn needs_row(ui: &mut Ui, cx: &mut Ctx, needs: &[crate::core::deps::Need], act: &mut Option<Action>) {
    let (p, l) = (cx.p, cx.l);
    if needs.is_empty() {
        w::data_row(ui, p, false, t(l, "app.mod.requires"), t(l, "app.mod.requires.none"), false, |_| {});
        return;
    }
    let items: Vec<(String, Tone, String, bool)> = needs
        .iter()
        .map(|n| {
            let (tone, state) = if n.installed.is_some() {
                (Tone::Ok, t(l, "app.mod.need.installed"))
            } else {
                (Tone::Bad, t(l, "app.mod.need.missing"))
            };
            (n.name.clone(), tone, state.to_string(), !n.link().is_empty())
        })
        .collect();
    let missing = needs.iter().filter(|n| n.installed.is_none()).count();
    w::row(ui, p, false, |ui| {
        ui.horizontal(|ui| {
            ui.label(RichText::new(t(l, "app.mod.requires")).size(w::T_BLOCK).color(c(p.ink_2)));
            if missing > 0 {
                w::badge(ui, p, &tn(l, "app.mod.need.nMissing", missing, &[]), Tone::Bad);
            }
        });
        ui.add_space(w::S1);
        if let Some(i) = w::chips(ui, p, &items, 6, &mut cx.f.needs_open) {
            *act = Some(Action::OpenUrl(needs[i].link()));
        }
    });
}
