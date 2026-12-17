//! The Server page's console blocks for this PC's server (core/console.rs): who the app's key is, the
//! live limits and their reset, a new admin key, and the people who can administer. One request in
//! flight per view, a refresh asked meanwhile runs after it; an action is shown as done only on the
//! server's answer (AGENTS.md 4.23). A new key and an invite link live in their own fields here, shown
//! once: never in a toast, a note, the app's log or a settings file.
use super::style::{c, semibold};
use super::tr::{t, tf};
use super::widgets::{self as w, Tone};
use super::Ctx;
use super::access_view::{self as av, Ask, Confirm};
use crate::core::access::{self, Gate, Switch};
use crate::core::admin::{self, ApiErr, Conn, Secret};
use crate::core::console::{self, Account, Invite, Limits, Live, Me};
use eem_common::json::Value;
use eframe::egui::{self, Frame, Layout, Margin, RichText, Ui};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::mpsc::{channel, Receiver};

/// What an account change does, asked before it is sent.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AcctAct {
    Disable,
    Enable,
    Role,
    Reissue,
    Delete,
}

impl AcctAct {
    fn wire(self) -> &'static str {
        match self {
            AcctAct::Disable => "disable",
            AcctAct::Enable => "enable",
            AcctAct::Role => "role",
            AcctAct::Reissue => "reissue",
            AcctAct::Delete => "delete",
        }
    }
}

pub enum SModal {
    /// Make a new admin key: what happens to every other console and app.
    NewKey,
    /// Back to the start values: what goes back and what is not touched.
    Reset,
    /// A new account: a name and a role.
    Add { name: String, role: String },
    /// A change to one account.
    Acct { id: String, name: String, act: AcctAct, role: String },
    /// A change to who may come in (the server's lock and list), asked first.
    Access(Confirm),
}

/// A new admin key, shown once.
pub struct NewKeyShown {
    pub key: Secret,
    /// The server wrote it into the key file this app reads its key from.
    pub on_disk: bool,
    pub survives_restart: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum SView {
    Load,
    Act,
}

/// /me, the live settings, the accounts (owner), the server's lock and list (None: an older server),
/// the people it knows (admins: whom it can list by id).
type Loaded = (Option<Me>, Option<Live>, Option<Vec<Account>>, Option<Gate>, Vec<(String, String, bool)>);

enum SReply {
    Loaded(Result<Loaded, ApiErr>),
    Done(&'static str, Result<Value, ApiErr>, (&'static str, String)),
}

#[derive(Default)]
pub struct State {
    pub conn: Option<Conn>,
    pub me: Option<Me>,
    /// The server has no /me: an older server, nothing of this to show.
    pub unsupported: bool,
    pub live: Option<Live>,
    /// The limits form; differs from `live.now` while the user edits it.
    pub form: Limits,
    pub accounts: Option<Vec<Account>>,
    pub modal: Option<SModal>,
    pub modal_err: Option<String>,
    /// The last outcome in the limits block (text, bad).
    pub note: Option<(String, bool)>,
    /// The last outcome in the accounts block.
    pub acct_note: Option<(String, bool)>,
    pub new_key: Option<NewKeyShown>,
    pub invite: Option<Invite>,
    /// The server's lock and allow-list (None: not offered by this server, or not read yet).
    pub gate: Option<Gate>,
    /// People the server knows, to put on its list by id: (person id, name, holds an identity secret).
    pub known: Vec<(String, String, bool)>,
    /// A list invite just made, shown once.
    pub allow_invite: Option<av::Shown>,
    /// The last outcome in the "Who may come in" block.
    pub gate_note: Option<(String, bool)>,
    /// Why the last load failed (a refused key, no answer).
    pub problem: Option<String>,
    pub fixture: bool,
    loaded_at: f64,
    pending: BTreeMap<SView, Receiver<SReply>>,
    again: BTreeSet<SView>,
}

impl State {
    /// The worker's connection to this PC's server (refreshed every 5 s): a different server or key
    /// starts over.
    pub fn offer(&mut self, c: Option<Conn>) {
        if self.fixture {
            return;
        }
        let same = match (&self.conn, &c) {
            (Some(a), Some(b)) => a.base == b.base && a.key() == b.key(),
            (None, None) => true,
            _ => false,
        };
        if same {
            return;
        }
        if c.is_none() {
            *self = State::default();
            return;
        }
        self.conn = c;
        self.me = None;
        self.live = None;
        self.accounts = None;
        self.gate = None;
        self.known.clear();
        self.allow_invite = None;
        self.unsupported = false;
        self.problem = None;
        self.loaded_at = f64::NEG_INFINITY;
    }

    pub fn busy(&self) -> bool {
        self.pending.contains_key(&SView::Act)
    }

    fn start(&mut self, ctx: &egui::Context, v: SView, job: impl FnOnce(&Conn) -> SReply + Send + 'static) {
        let Some(conn) = self.conn.clone() else { return };
        if self.pending.contains_key(&v) {
            self.again.insert(v);
            return;
        }
        let (tx, rx) = channel();
        let ctx = ctx.clone();
        let spawned = std::thread::Builder::new().name("eem-srv-admin".into()).spawn(move || {
            let _ = tx.send(job(&conn));
            ctx.request_repaint();
        });
        if spawned.is_ok() {
            self.pending.insert(v, rx);
        }
    }

    pub fn load(&mut self, ctx: &egui::Context, now: f64) {
        self.loaded_at = now;
        self.start(ctx, SView::Load, |c| {
            SReply::Loaded((|| {
                let (st, j) = c.call("GET", "/admin/api/me", None)?;
                if st == 404 {
                    return Ok((None, None, None, None, Vec::new()));
                }
                let me = admin::outcome(st, &j).map(|j| console::me(&j))?;
                let live = match &me {
                    Some(_) => Some(c.get("/admin/api/server/settings").and_then(|j| console::live(&j).ok_or(ApiErr { code: "bad-reply".into(), message: String::new(), data: Value::Null }))?),
                    None => None,
                };
                let accounts = match &me {
                    Some(m) if m.owner() => c.get("/admin/api/accounts").ok().and_then(|j| console::accounts(&j)),
                    _ => None,
                };
                // Who may come in: a server without the route (older) answers 404 and shows nothing.
                let gate = match &me {
                    Some(_) => c.get("/admin/api/server/allow").ok().and_then(|j| access::gate(&j)),
                    None => None,
                };
                let known = match &me {
                    Some(m) if m.admin() && gate.is_some() => c.get("/admin/api/people").map(|j| access::known_people(&j)).unwrap_or_default(),
                    _ => Vec::new(),
                };
                Ok((me, live, accounts, gate, known))
            })())
        });
    }

    /// Every 15 s while the Server page is shown, and at once after a new connection.
    pub fn tick(&mut self, ctx: &egui::Context, l: usize, now: f64) {
        self.poll(ctx, l, now);
        if self.conn.is_some() && !self.fixture && now - self.loaded_at >= 15.0 {
            self.load(ctx, now);
        }
    }

    fn act(&mut self, ctx: &egui::Context, what: &'static str, path: &'static str, body: Value, reach: (&'static str, String)) {
        if self.pending.contains_key(&SView::Act) {
            return;
        }
        self.modal_err = None;
        self.start(ctx, SView::Act, move |c| SReply::Done(what, c.post(path, &body), reach));
    }

    fn poll(&mut self, ctx: &egui::Context, l: usize, now: f64) {
        let mut done = Vec::new();
        for (v, rx) in &self.pending {
            if let Ok(r) = rx.try_recv() {
                done.push((*v, r));
            }
        }
        for (v, r) in done {
            self.pending.remove(&v);
            self.apply(ctx, l, now, r);
            if self.again.remove(&v) && v == SView::Load {
                self.load(ctx, now);
            }
        }
        if !self.pending.is_empty() {
            ctx.request_repaint_after(std::time::Duration::from_millis(250));
        }
    }

    fn apply(&mut self, ctx: &egui::Context, l: usize, now: f64, r: SReply) {
        match r {
            SReply::Loaded(Ok((me, live, accounts, gate, known))) => {
                self.gate = gate;
                self.known = known;
                self.problem = None;
                self.unsupported = me.is_none();
                self.me = me;
                if let Some(lv) = live {
                    // A form the user has not touched follows the server.
                    if self.live.as_ref().map(|x| x.now == self.form).unwrap_or(true) {
                        self.form = lv.now.clone();
                    }
                    self.live = Some(lv);
                }
                self.accounts = accounts;
            }
            SReply::Loaded(Err(e)) => self.problem = Some(err_text(l, &e)),
            SReply::Done(what, Ok(v), reach) => self.done(ctx, l, now, what, v, reach),
            SReply::Done(what, Err(e), _) => {
                let list = what.starts_with("allow") || what == "gate";
                let text = match access::list_err_key(&e).filter(|_| list) {
                    Some(k) => t(l, k).to_string(),
                    None => err_text(l, &e),
                };
                if self.modal.is_some() {
                    self.modal_err = Some(text);
                } else if list {
                    self.gate_note = Some((text, true));
                } else {
                    self.note = Some((text, true));
                }
            }
        }
    }

    fn done(&mut self, ctx: &egui::Context, l: usize, now: f64, what: &'static str, v: Value, reach: (&'static str, String)) {
        self.modal = None;
        match what {
            "limits" => match console::live(&v) {
                Some(lv) => {
                    self.form = lv.now.clone();
                    self.live = Some(lv);
                    self.note = Some((t(l, "app.server.live.saved").into(), false));
                }
                None => self.note = Some((t(l, "app.server.live.odd").into(), true)),
            },
            "reset" => match console::reset(&v) {
                Some(r) => {
                    let names: Vec<&str> = r.reset.iter().map(|k| setting_name(l, k)).collect();
                    let text = if names.is_empty() { t(l, "app.server.reset.nothing").to_string() } else { tf(l, "app.server.reset.done", &[&names.join(", ")]) };
                    let text = if r.backup.is_empty() { text } else { format!("{} {}", text, tf(l, "app.server.reset.backup", &[&r.backup])) };
                    self.form = r.live.now.clone();
                    self.live = Some(r.live);
                    self.note = Some((text, false));
                }
                None => self.note = Some((t(l, "app.server.live.odd").into(), true)),
            },
            // Every Conn of this process (this page, Sessions, the worker) sends the new key from now on.
            "key" => match self.conn.as_ref().and_then(|c| console::take_new_key(c, &v)) {
                Some((k, on_disk)) => self.new_key = Some(NewKeyShown { key: k.key, on_disk, survives_restart: k.survives_restart }),
                None => self.note = Some((t(l, "app.server.key.odd").into(), true)),
            },
            "create" | "reissue" => {
                self.invite = console::invite(&v, reach);
                if self.invite.is_none() {
                    self.acct_note = Some((t(l, "app.acct.odd").into(), true));
                } else {
                    self.acct_note = None;
                }
            }
            "gate" => self.gate_note = Some((t(l, "app.access.saved").into(), false)),
            "allow-add" | "allow-remove" | "allow-revoke" | "allow-invite" => {
                if let Some(g) = access::gate(&v) {
                    self.gate = Some(g);
                }
                match what {
                    "allow-invite" => {
                        self.allow_invite = access::made_invite(&v);
                        self.gate_note = self.allow_invite.is_none().then(|| (t(l, "app.access.odd").to_string(), true));
                    }
                    "allow-add" => self.gate_note = Some((t(l, "app.access.added.done").into(), false)),
                    "allow-remove" => self.gate_note = Some((t(l, "app.access.removed").into(), false)),
                    _ => self.gate_note = Some((t(l, "app.access.revoked").into(), false)),
                }
                return;
            }
            "delete" => self.acct_note = Some((t(l, "app.acct.deleted").into(), false)),
            _ => self.acct_note = Some((t(l, "app.acct.changed").into(), false)),
        }
        if !matches!(what, "limits" | "reset") {
            self.load(ctx, now);
        }
    }
}

fn err_text(l: usize, e: &ApiErr) -> String {
    if e.message == admin::KEY_STALE {
        return t(l, "app.server.keyStale").into();
    }
    if let Some(k) = admin::limit_key(e) {
        return t(l, k).into();
    }
    match e.code.as_str() {
        "net" => t(l, "app.adm.err.net").into(),
        "rate-limited" | "http-429" => t(l, "app.adm.err.rate").into(),
        "not-allowed" => t(l, "app.server.owner.only").into(),
        _ => tf(l, "app.err.failed", &[&console::err_words(e)]),
    }
}

/// A live setting's name in words.
pub fn setting_name(l: usize, k: &str) -> &'static str {
    match k {
        "requirePassword" => t(l, "app.server.live.password"),
        "maxSessions" => t(l, "app.server.live.sessions"),
        "maxPlayers" => t(l, "app.server.live.players"),
        "maxDataMb" => t(l, "app.server.live.data"),
        "locked" => t(l, "app.access.lock"),
        "allowList" => t(l, "app.access.list"),
        _ => t(l, "app.server.live.other"),
    }
}

fn value_words(l: usize, k: &str, v: &Limits) -> String {
    match k {
        // The lock and the list are not limits: their words come from the gate (reset_line).
        "locked" | "allowList" => String::new(),
        "requirePassword" => t(l, if v.require_password { "app.common.yes" } else { "app.common.no" }).to_string(),
        "maxSessions" if v.max_sessions == 0 => t(l, "app.server.live.noLimit").to_string(),
        "maxSessions" => v.max_sessions.to_string(),
        "maxPlayers" => v.max_players.to_string(),
        "maxDataMb" if v.max_data_mb == 0 => t(l, "app.server.live.noLimit").to_string(),
        _ => w::size_text(v.max_data_mb as u64 * 1024 * 1024),
    }
}

fn role_words(l: usize, r: &str) -> &'static str {
    match r {
        "admin" => t(l, "app.acct.role.admin"),
        "moderator" => t(l, "app.acct.role.moderator"),
        "owner" => t(l, "app.acct.role.owner"),
        _ => t(l, "app.acct.role.other"),
    }
}

/// Server text on one line: eem_common::text (no control, bidi or invisible characters), 60 at most.
fn plain(s: &str) -> String {
    eem_common::text::line(s, 60)
}

/// The address an invite is made for, from this PC's server as hosting.json says it runs.
fn reach_of(cx: &Ctx) -> (&'static str, String) {
    let h = &cx.m.hosting;
    let port = cx.m.srv.conn.as_ref().and_then(|c| crate::core::url::Url::parse(&c.base)).map(|u| u.port_or_default()).unwrap_or(h.server.port);
    console::reach(h, port)
}

// ---- drawing ---------------------------------------------------------------------------------------

/// Under the admin key: "New admin key…", and the new key once made.
pub fn key_block(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    if cx.m.srv.new_key.is_some() {
        new_key_shown(ui, cx);
        return;
    }
    let owner = cx.m.srv.me.as_ref().map(|m| m.owner());
    w::row(ui, p, false, |ui| match owner {
        Some(true) => {
            ui.horizontal_wrapped(|ui| {
                ui.spacing_mut().item_spacing.x = w::S2;
                if w::secondary(ui, p, t(l, "app.server.key.new"), !cx.m.srv.busy()).on_hover_text(t(l, "app.server.key.new.hint")).clicked() {
                    cx.m.srv.modal_err = None;
                    cx.m.srv.modal = Some(SModal::NewKey);
                }
            });
        }
        Some(false) => {
            w::hint(ui, p, t(l, "app.server.owner.only"));
        }
        None => {
            if let Some(pr) = cx.m.srv.problem.clone() {
                w::hint(ui, p, &pr);
            }
        }
    });
}

fn new_key_shown(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    let Some(k) = cx.m.srv.new_key.as_ref() else { return };
    let key = k.key.0.clone();
    let stored = if k.on_disk { t(l, "app.server.key.made.stored") } else { t(l, "app.server.key.made.memory") };
    // The app starts its server with admin.token every time: a key the server wrote there comes back
    // after a restart even when the server calls its own key source the environment.
    let restart = (!k.survives_restart && !k.on_disk).then(|| t(l, "app.server.key.made.restart"));
    let mut copy = false;
    let mut done = false;
    w::row(ui, p, false, |ui| {
        w::notice(ui, p, Tone::Warn, t(l, "app.server.key.made"), None);
        ui.add(egui::Label::new(RichText::new(&key).family(egui::FontFamily::Monospace).size(w::T_DATA).color(c(p.ink))).wrap());
        w::hint(ui, p, stored);
        if let Some(r) = restart {
            w::hint(ui, p, r);
        }
        ui.horizontal_wrapped(|ui| {
            ui.spacing_mut().item_spacing.x = w::S2;
            copy = w::secondary(ui, p, t(l, "app.server.key.made.copy"), true).clicked();
            done = w::quiet(ui, p, t(l, "app.server.key.made.done")).clicked();
        });
    });
    if copy {
        ui.ctx().copy_text(key);
        cx.m.toast = Some(super::model::Toast::new(t(l, "app.common.copied"), false));
    }
    if done {
        cx.m.srv.new_key = None;
    }
}

/// The live limits, in the Server page's folded technical block.
pub fn limits_block(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    if cx.m.srv.unsupported || cx.m.srv.conn.is_none() && !cx.m.srv.fixture {
        return;
    }
    let me = cx.m.srv.me.clone();
    let Some(live) = cx.m.srv.live.clone() else {
        if let Some(pr) = cx.m.srv.problem.clone() {
            w::row(ui, p, false, |ui| {
                w::hint(ui, p, &pr);
            });
        }
        return;
    };
    let can = me.as_ref().map(|m| m.admin()).unwrap_or(false);
    let owner = me.as_ref().map(|m| m.owner()).unwrap_or(false);
    let busy = cx.m.srv.busy();
    w::row(ui, p, false, |ui| {
        w::label(ui, p, t(l, "app.server.live.title"));
        w::hint(ui, p, t(l, if can { "app.server.live.sub" } else { "app.server.live.readOnly" }));
    });
    let f = &mut cx.m.srv.form;
    w::form_row(ui, p, false, t(l, "app.server.live.password"), t(l, "app.server.live.password.hint"), |ui, lab| {
        ui.add_enabled(can, egui::Checkbox::new(&mut f.require_password, t(l, "app.server.live.password.on"))).labelled_by(lab.id);
    });
    let num = |ui: &mut Ui, v: &mut i64, lo: i64, hi: i64, lab: &egui::Response, zero: bool, unit: &str| {
        ui.horizontal(|ui| {
            ui.spacing_mut().item_spacing.x = w::S2;
            let mut d = egui::DragValue::new(v).range(lo..=hi).speed(1.0);
            if zero {
                let none = t(l, "app.server.live.noLimit").to_string();
                d = d.custom_formatter(move |x, _| if x == 0.0 { none.clone() } else { format!("{}", x as i64) });
            }
            ui.add_enabled(can, d.min_decimals(0).max_decimals(0)).labelled_by(lab.id);
            if !unit.is_empty() {
                w::hint(ui, p, unit);
            }
        });
    };
    w::form_row(ui, p, false, t(l, "app.server.live.sessions"), t(l, "app.server.live.sessions.hint"), |ui, lab| num(ui, &mut f.max_sessions, 0, 100_000, lab, true, ""));
    w::form_row(ui, p, false, t(l, "app.server.live.players"), t(l, "app.server.live.players.hint"), |ui, lab| num(ui, &mut f.max_players, 1, 256, lab, false, ""));
    w::form_row(ui, p, false, t(l, "app.server.live.data"), t(l, "app.server.live.data.hint"), |ui, lab| num(ui, &mut f.max_data_mb, 0, 10_000_000, lab, true, "MB"));
    let form = cx.m.srv.form.clone();
    let dirty = form != live.now;
    let problem = console::limits_problem(&live.now, &form);
    let mut save = false;
    let mut cancel = false;
    let mut reset = false;
    w::row(ui, p, false, |ui| {
        if let Some(pr) = problem.filter(|_| dirty) {
            w::hint(ui, p, t(l, pr));
        }
        if let Some((text, bad)) = cx.m.srv.note.clone() {
            if w::notice(ui, p, if bad { Tone::Bad } else { Tone::Ok }, &text, Some(t(l, "app.common.dismiss"))) {
                cx.m.srv.note = None;
            }
        }
        ui.horizontal_wrapped(|ui| {
            ui.spacing_mut().item_spacing.x = w::S2;
            if can {
                save = w::primary(ui, p, t(l, "app.server.live.save"), dirty && problem.is_none() && !busy).clicked();
                cancel = w::secondary(ui, p, t(l, "app.common.cancel"), dirty).clicked();
            }
            if owner {
                reset = w::secondary(ui, p, t(l, "app.server.reset"), !busy).on_hover_text(t(l, "app.server.reset.hint")).clicked();
            }
            if busy {
                ui.add(egui::Spinner::new().size(12.0).color(c(p.ink_2)));
            }
        });
        if !owner && me.is_some() {
            w::hint(ui, p, t(l, "app.server.owner.only"));
        }
    });
    if cancel {
        cx.m.srv.form = live.now.clone();
    }
    if save {
        if let Some(body) = console::limits_body(&live.now, &form) {
            cx.m.srv.note = None;
            let ctx = ui.ctx().clone();
            cx.m.srv.act(&ctx, "limits", "/admin/api/server/settings", body, ("", String::new()));
        }
    }
    if reset {
        cx.m.srv.modal_err = None;
        cx.m.srv.modal = Some(SModal::Reset);
    }
}

/// "People who can administer": the owner's list of accounts.
pub fn accounts_section(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    if cx.m.srv.unsupported || (cx.m.srv.conn.is_none() && !cx.m.srv.fixture) {
        return;
    }
    let Some(me) = cx.m.srv.me.clone() else { return };
    let list = cx.m.srv.accounts.clone();
    let n = list.as_ref().map(|a| a.len()).unwrap_or(0);
    let mut add = false;
    w::section_head(ui, p, t(l, "app.acct.title"), &if n > 0 { n.to_string() } else { String::new() }, |ui| {
        if me.owner() && w::small(ui, p, t(l, "app.acct.add"), !cx.m.srv.busy()).clicked() {
            add = true;
        }
    });
    if add {
        cx.m.srv.modal_err = None;
        cx.m.srv.invite = None;
        cx.m.srv.modal = Some(SModal::Add { name: String::new(), role: "moderator".into() });
    }
    w::section_body(ui, p, |ui| {
        if !me.owner() {
            w::row(ui, p, true, |ui| {
                w::hint(ui, p, t(l, "app.acct.ownerOnly"));
            });
            return;
        }
        w::row(ui, p, true, |ui| {
            w::hint(ui, p, t(l, "app.acct.sub"));
        });
        if cx.m.srv.invite.is_some() {
            invite_shown(ui, cx);
        }
        if let Some((text, bad)) = cx.m.srv.acct_note.clone() {
            w::row(ui, p, false, |ui| {
                if w::notice(ui, p, if bad { Tone::Bad } else { Tone::Ok }, &text, Some(t(l, "app.common.dismiss"))) {
                    cx.m.srv.acct_note = None;
                }
            });
        }
        let Some(list) = list else { return };
        if list.is_empty() {
            w::row(ui, p, false, |ui| {
                w::note(ui, p, t(l, "app.acct.none"));
            });
            return;
        }
        let now = crate::core::paths::now_ms();
        let mut ask: Option<(String, String, AcctAct, String)> = None;
        for a in &list {
            let name = plain(&a.name);
            w::row(ui, p, false, |ui| {
                ui.horizontal(|ui| {
                    ui.spacing_mut().item_spacing.x = w::S2;
                    ui.add(egui::Label::new(RichText::new(&name).font(semibold(w::T_BODY)).color(c(if a.disabled { p.ink_3 } else { p.ink }))).truncate());
                    w::badge(ui, p, role_words(l, &a.role), Tone::Neutral);
                    let st = console::account_state(a);
                    w::badge(ui, p, t(l, st), if a.disabled { Tone::Warn } else if a.active { Tone::Ok } else { Tone::Neutral });
                });
                let used = match super::pages::when(l, now, a.last_used_at) {
                    Some(x) => tf(l, "app.acct.lastUsed", &[&x]),
                    None => t(l, "app.acct.neverUsed").to_string(),
                };
                w::hint(ui, p, &used);
                ui.horizontal_wrapped(|ui| {
                    ui.spacing_mut().item_spacing.x = w::S2;
                    let other = if a.role == "admin" { "moderator" } else { "admin" };
                    let role_label = tf(l, "app.acct.makeRole", &[role_words(l, other)]);
                    let items: [(AcctAct, String, bool); 4] = [
                        (if a.disabled { AcctAct::Enable } else { AcctAct::Disable }, t(l, if a.disabled { "app.acct.enable" } else { "app.acct.disable" }).to_string(), true),
                        (AcctAct::Role, role_label, true),
                        (AcctAct::Reissue, t(l, "app.acct.reissue").to_string(), true),
                        (AcctAct::Delete, t(l, "app.acct.delete").to_string(), true),
                    ];
                    for (act, label, _) in items {
                        let spoken = format!("{}: {}", label, name);
                        let r = w::quiet(ui, p, &label);
                        r.widget_info(|| egui::WidgetInfo::labeled(egui::Role::Button, true, &spoken));
                        if r.clicked() {
                            ask = Some((a.id.clone(), name.clone(), act, other.to_string()));
                        }
                    }
                });
            });
        }
        if let Some((id, name, act, role)) = ask {
            cx.m.srv.modal_err = None;
            cx.m.srv.modal = Some(SModal::Acct { id, name, act, role });
        }
    });
    ui.add_space(w::S5);
}

fn invite_shown(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    let Some(i) = cx.m.srv.invite.as_ref() else { return };
    let link = i.link.0.clone();
    let name = plain(&i.name);
    let now = crate::core::paths::now_ms();
    let hours = ((i.expires_at - now).max(0) + 1_800_000) / 3_600_000;
    let reach = match i.reach {
        "tunnel" => t(l, "app.acct.invite.tunnel"),
        "lan" => t(l, "app.acct.invite.lan"),
        _ => t(l, "app.acct.invite.local"),
    };
    let mut copy = false;
    let mut done = false;
    w::row(ui, p, false, |ui| {
        w::notice(ui, p, Tone::Warn, &tf(l, "app.acct.invite.made", &[&name, &hours.to_string()]), None);
        ui.add(egui::Label::new(RichText::new(&link).family(egui::FontFamily::Monospace).size(w::T_DATA).color(c(p.ink))).wrap());
        w::hint(ui, p, reach);
        ui.horizontal_wrapped(|ui| {
            ui.spacing_mut().item_spacing.x = w::S2;
            copy = w::secondary(ui, p, t(l, "app.acct.invite.copy"), true).clicked();
            done = w::quiet(ui, p, t(l, "app.server.key.made.done")).clicked();
        });
    });
    if copy {
        ui.ctx().copy_text(link);
        cx.m.toast = Some(super::model::Toast::new(t(l, "app.common.copied"), false));
    }
    if done {
        cx.m.srv.invite = None;
    }
}

/// The Server page's dialogs.
pub fn modal(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    let Some(mut m) = cx.m.srv.modal.take() else { return };
    let ctx = ui.ctx().clone();
    let busy = cx.m.srv.busy();
    let err = cx.m.srv.modal_err.clone();
    let live = cx.m.srv.live.clone();
    let gate = cx.m.srv.gate.clone();
    let known = cx.m.srv.known.clone();
    let mut close = false;
    let mut go: Option<(&'static str, &'static str, Value)> = None;
    let frame = Frame::new()
        .fill(c(p.surface))
        .stroke(egui::Stroke::new(1.0, c(p.rule_2)))
        .corner_radius(egui::CornerRadius::same(crate::gen::theme::RADIUS_MD as u8))
        .inner_margin(Margin::same(20));
    let resp = egui::Modal::new(egui::Id::unique("srv-modal")).frame(frame).show(&ctx, |ui| {
        ui.set_width(460.0f32.min(cx.width));
        ui.spacing_mut().item_spacing.y = w::S3;
        let title = |ui: &mut Ui, s: &str| {
            ui.add(egui::Label::new(RichText::new(s).font(semibold(crate::gen::theme::TYPE_TITLE)).color(c(p.ink))).wrap());
        };
        let confirm: (String, w::Kind, bool);
        match &mut m {
            SModal::NewKey => {
                title(ui, t(l, "app.server.key.new.title"));
                w::note(ui, p, t(l, "app.server.key.new.body"));
                w::note(ui, p, t(l, "app.server.key.new.keeps"));
                confirm = (t(l, "app.server.key.new.go").into(), w::Kind::Danger, true);
            }
            SModal::Reset => {
                title(ui, t(l, "app.server.reset.title"));
                let changed: Vec<String> = live.as_ref().map(|x| x.changed.clone()).unwrap_or_default();
                if changed.is_empty() {
                    w::note(ui, p, t(l, "app.server.reset.none"));
                } else {
                    w::label(ui, p, t(l, "app.server.reset.goes"));
                    if let Some(lv) = live.as_ref() {
                        for k in &changed {
                            // The lock and the list go back to off; their state now is the gate's.
                            let now = match k.as_str() {
                                "locked" => t(l, if gate.as_ref().map(|g| g.locked).unwrap_or(true) { "app.access.on" } else { "app.access.off" }).to_string(),
                                "allowList" => t(l, if gate.as_ref().map(|g| g.allow_list).unwrap_or(true) { "app.access.on" } else { "app.access.off" }).to_string(),
                                _ => value_words(l, k, &lv.now),
                            };
                            let start = if matches!(k.as_str(), "locked" | "allowList") { t(l, "app.access.off").to_string() } else { value_words(l, k, &lv.start) };
                            w::note(ui, p, &format!("• {}: {} → {}", setting_name(l, k), now, start));
                        }
                    }
                }
                w::label(ui, p, t(l, "app.server.reset.kept"));
                w::note(ui, p, t(l, "app.server.reset.keptList"));
                confirm = (t(l, "app.server.reset.go").into(), w::Kind::Danger, true);
            }
            SModal::Add { name, role } => {
                title(ui, t(l, "app.acct.add.title"));
                w::label(ui, p, t(l, "app.acct.add.name"));
                w::input(ui, name, t(l, "app.acct.add.namePh"), f32::INFINITY, 48);
                w::label(ui, p, t(l, "app.acct.add.role"));
                let mut r: &str = if role == "admin" { "admin" } else { "moderator" };
                if w::segmented(ui, p, &mut r, &[("moderator", t(l, "app.acct.role.moderator")), ("admin", t(l, "app.acct.role.admin"))]) {
                    *role = r.to_string();
                }
                w::hint(ui, p, t(l, if role == "admin" { "app.acct.role.admin.says" } else { "app.acct.role.moderator.says" }));
                w::hint(ui, p, t(l, "app.acct.add.says"));
                confirm = (t(l, "app.acct.add.go").into(), w::Kind::Primary, !name.trim().is_empty());
            }
            SModal::Acct { name, act, role, .. } => {
                let (tk, bk, gk, kind) = match act {
                    AcctAct::Disable => ("app.acct.disable.title", "app.acct.disable.body", "app.acct.disable", w::Kind::Danger),
                    AcctAct::Enable => ("app.acct.enable.title", "app.acct.enable.body", "app.acct.enable", w::Kind::Primary),
                    AcctAct::Role => ("app.acct.role.title", "app.acct.role.body", "app.acct.role.go", w::Kind::Primary),
                    AcctAct::Reissue => ("app.acct.reissue.title", "app.acct.reissue.body", "app.acct.reissue", w::Kind::Danger),
                    AcctAct::Delete => ("app.acct.delete.title", "app.acct.delete.body", "app.acct.delete", w::Kind::Danger),
                };
                title(ui, &tf(l, tk, &[name]));
                let body = if *act == AcctAct::Role { tf(l, bk, &[name, role_words(l, role)]) } else { tf(l, bk, &[name]) };
                w::note(ui, p, &body);
                if *act == AcctAct::Role {
                    w::hint(ui, p, t(l, if role == "admin" { "app.acct.role.admin.says" } else { "app.acct.role.moderator.says" }));
                }
                confirm = (t(l, gk).into(), kind, true);
            }
            SModal::Access(q) => {
                let g = gate.clone().unwrap_or_default();
                let (head, _, go, keeps_out) = av::confirm_words(l, true, q, &g);
                av::title(ui, p, &head);
                let ok = av::confirm_body(ui, p, l, true, q, &g, &known);
                confirm = (go, if keeps_out { w::Kind::Danger } else { w::Kind::Primary }, ok);
            }
        }
        if let Some(e) = &err {
            w::notice(ui, p, Tone::Bad, e, None);
        }
        ui.add_space(w::S2);
        ui.horizontal_wrapped(|ui| {
            ui.spacing_mut().item_spacing.x = w::S2;
            if w::button(ui, p, &confirm.0, confirm.1, confirm.2 && !busy, false).clicked() {
                go = Some(match &m {
                    SModal::NewKey => ("key", "/admin/api/admin-key", console::confirm_body()),
                    SModal::Reset => ("reset", "/admin/api/server/reset", console::confirm_body()),
                    SModal::Add { name, role } => ("create", "/admin/api/accounts", console::create_body(name, role)),
                    SModal::Acct { id, act, role, .. } => {
                        let what: &'static str = act.wire();
                        (what, "/admin/api/accounts", console::account_body(what, id, (*act == AcctAct::Role).then_some(role.as_str())))
                    }
                    SModal::Access(q) => access_request(q),
                });
            }
            if w::secondary(ui, p, t(l, "app.common.cancel"), true).clicked() {
                close = true;
            }
            if busy {
                ui.add(egui::Spinner::new().size(12.0).color(c(p.ink_2)));
            }
        });
    });
    if (resp.should_close() && !busy) || close {
        cx.m.srv.modal_err = None;
        return;
    }
    cx.m.srv.modal = Some(m);
    if let Some((what, path, body)) = go {
        let reach = reach_of(cx);
        cx.m.srv.act(&ctx, what, path, body, reach);
    }
    let _ = Layout::left_to_right(egui::Align::Center);
}

/// What a question about the server's gates sends once confirmed.
fn access_request(q: &Confirm) -> (&'static str, &'static str, Value) {
    const LIST: &str = "/admin/api/server/allow";
    match q {
        Confirm::Switch { s, on } => ("gate", "/admin/api/server/settings", access::server_switch_body(*s, *on)),
        Confirm::Remove { person, .. } => ("allow-remove", LIST, access::allow_body("", "remove", None, Some(person))),
        Confirm::Revoke { .. } => ("allow-revoke", LIST, access::allow_body("", "revoke", None, None)),
        Confirm::AddPerson { pick } => ("allow-add", LIST, access::allow_body("", "add", None, Some(pick))),
    }
}

/// "Who may come in" on the Server page: the server's lock, its allow-list and invites, when the
/// server offers them (`features`: lock, allowList) and the key may read them.
pub fn access_section(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    if cx.m.srv.unsupported || (cx.m.srv.conn.is_none() && !cx.m.srv.fixture) {
        return;
    }
    let (Some(me), Some(gate)) = (cx.m.srv.me.clone(), cx.m.srv.gate.clone()) else { return };
    let offers = access::offers(&me.role, true);
    if !offers.see {
        return;
    }
    let mark = access::mark(gate.locked, gate.allow_list).map(|k| t(l, k)).unwrap_or("");
    w::section_head(ui, p, t(l, "app.access.title"), mark, |_| {});
    let busy = cx.m.srv.busy();
    let invite = cx.m.srv.allow_invite.clone();
    let note = cx.m.srv.gate_note.clone();
    let asked = w::section_body(ui, p, |ui| av::block(ui, p, l, &av::Facts { server: true, gate: &gate, offers, busy, invite: invite.as_ref(), members: &[], note: note.as_ref() }));
    ui.add_space(w::S5);
    let ctx = ui.ctx().clone();
    match asked {
        Some(Ask::Switch(s, on)) => {
            cx.m.srv.modal_err = None;
            cx.m.srv.modal = Some(SModal::Access(Confirm::Switch { s, on }));
        }
        Some(Ask::Remove(person, name)) => {
            cx.m.srv.modal_err = None;
            cx.m.srv.modal = Some(SModal::Access(Confirm::Remove { person, name }));
        }
        Some(Ask::Revoke) => {
            cx.m.srv.modal_err = None;
            cx.m.srv.modal = Some(SModal::Access(Confirm::Revoke { n: gate.invites }));
        }
        Some(Ask::AddPerson) => {
            cx.m.srv.modal_err = None;
            cx.m.srv.modal = Some(SModal::Access(Confirm::AddPerson { pick: String::new() }));
        }
        Some(Ask::Invite) => {
            cx.m.srv.allow_invite = None;
            cx.m.srv.gate_note = None;
            cx.m.srv.act(&ctx, "allow-invite", "/admin/api/server/allow", access::allow_body("", "invite", None, None), ("", String::new()));
        }
        Some(Ask::InviteDone) => {
            // Copied, put away, or the note dismissed: the invite is not shown again.
            if cx.m.srv.allow_invite.is_some() {
                cx.m.srv.allow_invite = None;
                cx.m.toast = Some(super::model::Toast::new(t(l, "app.access.invite.gone"), false));
            } else {
                cx.m.srv.gate_note = None;
            }
        }
        // A member is added by the session's list, not the server's.
        Some(Ask::AddMember(..)) | None => {}
    }
}

impl State {
    /// A believable owner's state for the screenshots and the layout test: nothing asked of a server.
    pub fn fixture() -> State {
        let live = Live {
            now: Limits { require_password: false, max_sessions: 1000, max_players: 20, max_data_mb: 2048 },
            start: Limits { require_password: false, max_sessions: 1000, max_players: 128, max_data_mb: 2048 },
            changed: vec!["maxPlayers".into()],
            data_bytes: 41_943_040,
        };
        State {
            conn: Some(Conn { base: "http://127.0.0.1:8090".into(), auth: admin::Auth::Token(String::new()) }),
            me: Some(Me { kind: "owner".into(), role: "owner".into(), name: "owner".into() }),
            form: live.now.clone(),
            live: Some(live),
            accounts: Some(vec![
                Account { id: "acc_1".into(), name: "Marlin".into(), role: "admin".into(), active: true, last_used_at: 1_790_000_000_000, created_at: 1_789_000_000_000, ..Default::default() },
                Account { id: "acc_2".into(), name: "Osprey".into(), role: "moderator".into(), invite_pending: true, invite_expires_at: 1_790_100_000_000, created_at: 1_789_900_000_000, ..Default::default() },
                Account { id: "acc_3".into(), name: "Heron".into(), role: "moderator".into(), active: true, disabled: true, created_at: 1_789_000_000_000, ..Default::default() },
            ]),
            gate: Some(Gate {
                locked: false,
                allow_list: true,
                people: vec![
                    access::Listed { person: "per_5a1d0c3e9b7f2a41".into(), name: "Marlin".into(), added_at: 1_789_500_000_000, by: "owner (admin key)".into() },
                    access::Listed { person: "per_0b8e44c2d1a97f30".into(), name: "Osprey".into(), added_at: 1_789_600_000_000, by: "Marlin".into() },
                ],
                invites: 1,
            }),
            known: vec![("per_5a1d0c3e9b7f2a41".into(), "Marlin".into(), true), ("per_77c1e0a9d2b4f615".into(), "Heron".into(), true), ("per_1f2e3d4c5b6a7980".into(), "Teal".into(), false)],
            fixture: true,
            ..State::default()
        }
    }

    /// A list invite just made, as shown once (staged by the layout test).
    pub fn stage_allow_invite(&mut self) {
        self.allow_invite = Some((Secret(format!("eeml_{}", "3f9a".repeat(16))), crate::core::paths::now_ms() + 7 * 86_400_000));
    }

    /// One of each dialog, for render tests.
    pub fn sample_modals() -> Vec<SModal> {
        vec![
            SModal::NewKey,
            SModal::Reset,
            SModal::Add { name: "Teal".into(), role: "moderator".into() },
            SModal::Acct { id: "acc_1".into(), name: "Marlin".into(), act: AcctAct::Disable, role: "moderator".into() },
            SModal::Acct { id: "acc_1".into(), name: "Marlin".into(), act: AcctAct::Role, role: "moderator".into() },
            SModal::Acct { id: "acc_2".into(), name: "Osprey".into(), act: AcctAct::Reissue, role: "admin".into() },
            SModal::Acct { id: "acc_3".into(), name: "Heron".into(), act: AcctAct::Delete, role: "admin".into() },
            SModal::Access(Confirm::Switch { s: Switch::Lock, on: true }),
            SModal::Access(Confirm::Switch { s: Switch::List, on: false }),
            SModal::Access(Confirm::Remove { person: "per_0b8e44c2d1a97f30".into(), name: "Osprey".into() }),
            SModal::Access(Confirm::Revoke { n: 1 }),
            SModal::Access(Confirm::AddPerson { pick: String::new() }),
        ]
    }

    /// A key just made, as shown once (staged by the layout test).
    pub fn stage_new_key(&mut self) {
        self.new_key = Some(NewKeyShown { key: Secret("343894eeefa3185be9636490d9182ad57c853325e4748df0".into()), on_disk: true, survives_restart: true });
    }

    /// An invite just made, as shown once (staged by the layout test).
    pub fn stage_invite(&mut self) {
        self.invite = Some(Invite { name: "Teal".into(), link: Secret("http://192.168.1.24:8090/admin/#invite=eemi_a0a0781d577d0b7ff60547a9bb58bd2437c6ab5ff65bd6e03d2501ce7f338272".into()), expires_at: crate::core::paths::now_ms() + 48 * 3_600_000, reach: "lan" });
    }
}
