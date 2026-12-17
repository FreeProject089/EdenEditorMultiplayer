//! "Who may come in": the lock, the allow-list and its invites (core::access), drawn the same way for
//! the whole server (the Server page, srv_admin.rs) and for one session (Sessions, admin_view.rs).
//! What is offered follows /me's role; a moderator closes, never opens. Every change is asked first
//! with who still gets in, and an invite is shown once, in its own field: never in a toast, a note,
//! the app's log or a settings file.
use super::style::{c, semibold};
use super::tr::{t, tf, tn};
use super::widgets::{self as w, Tone};
use crate::core::access::{Gate, Offers, Switch};
use crate::core::admin::Secret;
use crate::gen::theme::Palette;
use eframe::egui::{self, RichText, Ui};

/// What the block asks its owner to do; the owner asks first (`Confirm`) where the server would
/// change something someone did not mean.
#[derive(Clone, Debug, PartialEq)]
pub enum Ask {
    Switch(Switch, bool),
    /// Take a person off the list (person id, name).
    Remove(String, String),
    /// Withdraw every live invite.
    Revoke,
    /// Put a member of the session on its list, by client id (client id, name).
    AddMember(String, String),
    /// Put a person of the server's people record on the list, by id (server list, admins).
    AddPerson,
    /// Make a one-time invite.
    Invite,
    /// The invite shown once was copied or put away.
    InviteDone,
}

/// A question before a change, in the owner's dialog.
#[derive(Clone, Debug, PartialEq)]
pub enum Confirm {
    Switch { s: Switch, on: bool },
    Remove { person: String, name: String },
    Revoke { n: i64 },
    /// The server's list: one of the people it knows, picked here (`pick`: a person id).
    AddPerson { pick: String },
}

/// A member of the session as the list block shows it: (client id, name, person id, on the list).
pub type Member = (String, String, String, bool);

/// The invite just made, shown once: its text and when it stops working (ms).
pub type Shown = (Secret, i64);

/// The block's facts, read by the owner from its own state.
pub struct Facts<'a> {
    pub server: bool,
    pub gate: &'a Gate,
    pub offers: Offers,
    pub busy: bool,
    pub invite: Option<&'a Shown>,
    /// Session only: its members, to put one on the list.
    pub members: &'a [Member],
    /// The last outcome in this block (text, bad).
    pub note: Option<&'a (String, bool)>,
}

fn switch_name(l: usize, s: Switch) -> &'static str {
    match s {
        Switch::Lock => t(l, "app.access.lock"),
        Switch::List => t(l, "app.access.list"),
    }
}

/// The block. Returns what was asked, at most one thing a frame.
pub fn block(ui: &mut Ui, p: &Palette, l: usize, f: &Facts) -> Option<Ask> {
    let mut ask = None;
    let g = f.gate;
    let o = f.offers;
    w::row(ui, p, true, |ui| {
        w::hint(ui, p, t(l, if f.server { "app.access.server.sub" } else { "app.access.session.sub" }));
        if !o.loosen && o.tighten {
            w::hint(ui, p, t(l, "app.access.moderator"));
        } else if !o.tighten {
            w::hint(ui, p, t(l, "app.access.readOnly"));
        }
    });
    if let Some((text, bad)) = f.note {
        w::row(ui, p, false, |ui| {
            if w::notice(ui, p, if *bad { Tone::Bad } else { Tone::Ok }, text, Some(t(l, "app.common.dismiss"))) {
                ask = Some(Ask::InviteDone);
            }
        });
    }
    for (s, on, hint) in [
        (Switch::Lock, g.locked, if f.server { "app.access.lock.server.hint" } else { "app.access.lock.session.hint" }),
        (Switch::List, g.allow_list, if f.server { "app.access.list.server.hint" } else { "app.access.list.session.hint" }),
    ] {
        w::form_row(ui, p, false, switch_name(l, s), t(l, hint), |ui, lab| {
            let mut want = on;
            // A moderator may turn it on, never off: a switch already on is shown, not offered.
            let can = if on { o.loosen } else { o.tighten };
            let word = t(l, if on { "app.access.on" } else { "app.access.off" });
            let r = ui.add_enabled(can && !f.busy, egui::Checkbox::new(&mut want, word)).labelled_by(lab.id);
            if r.changed() && want != on {
                ask = Some(Ask::Switch(s, want));
            }
        });
    }
    // The list itself: who is on it, when and by whom they were added.
    w::row(ui, p, false, |ui| {
        ui.horizontal_wrapped(|ui| {
            ui.spacing_mut().item_spacing.x = w::S2;
            w::label(ui, p, t(l, "app.access.people"));
            let count = if g.people.is_empty() { t(l, "app.access.nobody").to_string() } else { tn(l, "app.access.nPeople", g.people.len(), &[]) };
            w::badge(ui, p, &count, if g.allow_list && g.people.is_empty() { Tone::Warn } else { Tone::Neutral });
            if g.invites > 0 {
                w::badge(ui, p, &tn(l, "app.access.nInvites", g.invites as usize, &[]), Tone::Neutral);
            }
        });
        if g.allow_list && g.people.is_empty() {
            w::hint(ui, p, t(l, "app.access.emptyOn"));
        }
    });
    let now = crate::core::paths::now_ms();
    for x in &g.people {
        let name = if x.name.is_empty() { x.person.clone() } else { x.name.clone() };
        w::row(ui, p, false, |ui| {
            ui.horizontal(|ui| {
                ui.spacing_mut().item_spacing.x = w::S2;
                ui.add(egui::Label::new(RichText::new(&name).font(semibold(w::T_BODY)).color(c(p.ink))).truncate());
                ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                    if o.tighten {
                        let r = w::quiet(ui, p, t(l, "app.access.remove"));
                        let spoken = format!("{}: {}", t(l, "app.access.remove"), name);
                        r.widget_info(|| egui::WidgetInfo::labeled(egui::Role::Button, !f.busy, &spoken));
                        if r.clicked() && !f.busy {
                            ask = Some(Ask::Remove(x.person.clone(), name.clone()));
                        }
                    }
                });
            });
            let when = super::pages::when(l, now, x.added_at).unwrap_or_default();
            let said = match (when.is_empty(), x.by.is_empty()) {
                (false, false) => tf(l, "app.access.addedBy", &[&when, &x.by]),
                (false, true) => tf(l, "app.access.added", &[&when]),
                (true, false) => tf(l, "app.access.by", &[&x.by]),
                (true, true) => String::new(),
            };
            if !said.is_empty() {
                w::hint(ui, p, &said);
            }
        });
    }
    // Members of the session who are not on its list yet.
    if !f.server && o.loosen {
        let out: Vec<&Member> = f.members.iter().filter(|m| !m.3).collect();
        if !out.is_empty() {
            w::row(ui, p, false, |ui| {
                w::label(ui, p, t(l, "app.access.members"));
                w::hint(ui, p, t(l, "app.access.members.hint"));
                ui.horizontal_wrapped(|ui| {
                    ui.spacing_mut().item_spacing.x = w::S2;
                    for m in out.iter().take(24) {
                        let label = tf(l, "app.access.addMember", &[&m.1]);
                        if w::quiet(ui, p, &label).clicked() && !f.busy {
                            ask = Some(Ask::AddMember(m.0.clone(), m.1.clone()));
                        }
                    }
                });
            });
        }
    }
    if let Some((inv, until)) = f.invite {
        shown(ui, p, l, f.server, inv, *until, &mut ask);
    }
    w::row(ui, p, false, |ui| {
        ui.horizontal_wrapped(|ui| {
            ui.spacing_mut().item_spacing.x = w::S2;
            if o.loosen {
                if w::secondary(ui, p, t(l, "app.access.invite"), !f.busy).on_hover_text(t(l, "app.access.invite.hint")).clicked() {
                    ask = Some(Ask::Invite);
                }
                if f.server && o.by_person && w::secondary(ui, p, t(l, "app.access.addPerson"), !f.busy).clicked() {
                    ask = Some(Ask::AddPerson);
                }
            }
            if o.tighten && g.invites > 0 && w::quiet(ui, p, t(l, "app.access.revoke")).clicked() && !f.busy {
                ask = Some(Ask::Revoke);
            }
            if f.busy {
                ui.add(egui::Spinner::new().size(12.0).color(c(p.ink_2)));
            }
        });
    });
    ask
}

/// The invite just made, once: the text, how long it works, Copy and Done.
fn shown(ui: &mut Ui, p: &Palette, l: usize, server: bool, inv: &Secret, until: i64, ask: &mut Option<Ask>) {
    let now = crate::core::paths::now_ms();
    let days = ((until - now).max(0) + 43_200_000) / 86_400_000;
    let mut copy = false;
    w::row(ui, p, false, |ui| {
        w::notice(ui, p, Tone::Warn, &tf(l, "app.access.invite.made", &[&days.to_string()]), None);
        ui.add(egui::Label::new(RichText::new(&inv.0).family(egui::FontFamily::Monospace).size(w::T_DATA).color(c(p.ink))).wrap());
        w::hint(ui, p, t(l, if server { "app.access.invite.server" } else { "app.access.invite.session" }));
        ui.horizontal_wrapped(|ui| {
            ui.spacing_mut().item_spacing.x = w::S2;
            copy = w::secondary(ui, p, t(l, "app.access.invite.copy"), true).clicked();
            if w::quiet(ui, p, t(l, "app.server.key.made.done")).clicked() {
                *ask = Some(Ask::InviteDone);
            }
        });
    });
    if copy {
        ui.ctx().copy_text(inv.0.clone());
        *ask = Some(Ask::InviteDone);
    }
}

/// The question's title, body, and its button (text, a change that keeps people out or lets them in).
pub fn confirm_words(l: usize, server: bool, q: &Confirm, g: &Gate) -> (String, Vec<(String, Tone)>, String, bool) {
    match q {
        Confirm::Switch { s, on } => {
            let key = match (s, on, server) {
                (Switch::Lock, true, true) => "app.access.ask.lockServer",
                (Switch::Lock, true, false) => "app.access.ask.lockSession",
                (Switch::List, true, true) => "app.access.ask.listServer",
                (Switch::List, true, false) => "app.access.ask.listSession",
                (Switch::Lock, false, _) => "app.access.ask.unlock",
                (Switch::List, false, _) => "app.access.ask.unlist",
            };
            let title = tf(l, if *on { "app.access.ask.on.title" } else { "app.access.ask.off.title" }, &[switch_name(l, *s)]);
            let mut body = vec![(t(l, key).to_string(), Tone::Neutral)];
            if *on {
                body.push((t(l, if server { "app.access.ask.stillServer" } else { "app.access.ask.stillSession" }).to_string(), Tone::Info));
            }
            if crate::core::access::empty_list_warning(*s, *on, g) {
                body.push((t(l, "app.access.ask.empty").to_string(), Tone::Warn));
            }
            let go = t(l, if *on { "app.access.ask.on.go" } else { "app.access.ask.off.go" }).to_string();
            (title, body, go, *on)
        }
        Confirm::Remove { name, .. } => (tf(l, "app.access.ask.remove.title", &[name]), vec![(t(l, "app.access.ask.remove").to_string(), Tone::Neutral)], t(l, "app.access.remove").to_string(), true),
        Confirm::Revoke { n } => (t(l, "app.access.ask.revoke.title").to_string(), vec![(tn(l, "app.access.ask.revoke", *n as usize, &[]), Tone::Neutral)], t(l, "app.access.revoke").to_string(), true),
        Confirm::AddPerson { .. } => (t(l, "app.access.addPerson").to_string(), vec![(t(l, "app.access.ask.addPerson").to_string(), Tone::Neutral)], t(l, "app.access.ask.addPerson.go").to_string(), false),
    }
}

/// The dialog's body for a question; for AddPerson, the people the server knows to pick from (only
/// those who hold an identity secret can be listed by id: the others get an invite).
pub fn confirm_body(ui: &mut Ui, p: &Palette, l: usize, server: bool, q: &mut Confirm, g: &Gate, known: &[(String, String, bool)]) -> bool {
    let (_, body, _, _) = confirm_words(l, server, q, g);
    for (text, tone) in &body {
        if *tone == Tone::Neutral {
            w::note(ui, p, text);
        } else {
            w::notice(ui, p, *tone, text, None);
        }
    }
    if let Confirm::AddPerson { pick } = q {
        let can: Vec<&(String, String, bool)> = known.iter().filter(|k| k.2 && !g.people.iter().any(|x| x.person == k.0)).collect();
        if can.is_empty() {
            w::hint(ui, p, t(l, "app.access.ask.addPerson.none"));
            return false;
        }
        let shown = can.iter().find(|k| k.0 == *pick).map(|k| if k.1.is_empty() { k.0.clone() } else { k.1.clone() }).unwrap_or_else(|| t(l, "app.access.ask.addPerson.pick").to_string());
        let spoken = format!("{}: {}", t(l, "app.access.addPerson"), shown);
        w::combo(ui, "access-person", &shown, ui.available_width(), |ui| {
            for k in &can {
                let name = if k.1.is_empty() { k.0.clone() } else { format!("{}  ·  {}", k.1, k.0) };
                ui.selectable_value(pick, k.0.clone(), name);
            }
        })
        .widget_info(|| egui::WidgetInfo::labeled(egui::Role::ComboBox, true, &spoken));
        return can.iter().any(|k| k.0 == *pick);
    }
    true
}

/// The dialog's title line.
pub fn title(ui: &mut Ui, p: &Palette, s: &str) {
    ui.add(egui::Label::new(RichText::new(s).font(semibold(crate::gen::theme::TYPE_TITLE)).color(c(p.ink))).wrap());
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::access::Listed;

    /// Turning a list on with nobody on it says so, and every switch says who still gets in.
    #[test]
    fn every_question_says_who_still_gets_in() {
        let empty = Gate::default();
        for l in 0..crate::gen::i18n::LANGS.len() {
            for server in [true, false] {
                let (_, body, _, keeps_out) = confirm_words(l, server, &Confirm::Switch { s: Switch::List, on: true }, &empty);
                assert!(keeps_out);
                assert_eq!(body.len(), 3, "what it does, who still gets in, and the empty list");
                assert_eq!(body[2].1, Tone::Warn);
                let one = Gate { people: vec![Listed { person: "per_0123456789abcdef".into(), ..Listed::default() }], ..Gate::default() };
                assert_eq!(confirm_words(l, server, &Confirm::Switch { s: Switch::List, on: true }, &one).1.len(), 2);
                assert_eq!(confirm_words(l, server, &Confirm::Switch { s: Switch::Lock, on: false }, &empty).1.len(), 1);
                for (text, _) in body {
                    assert!(!text.starts_with("app."), "{text}");
                }
            }
        }
    }
}
