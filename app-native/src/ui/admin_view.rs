//! Sessions: the server's admin API (core/admin.rs), drawn natively. One request in flight per view, a refresh
//! asked meanwhile runs after it; an action is shown as done only on the server's answer (AGENTS.md 4.23).
use super::style::{c, semibold};
use super::tr::{t, tf, tn};
use super::widgets::{self as w, Tone};
use super::{Action, Ctx};
use crate::core::admin::{self, ApiErr, Auth, Conn, Side};
use eem_common::json::{Obj, Value};
use eframe::egui::{self, Frame, Layout, Margin, RichText, Ui};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::mpsc::{channel, Receiver};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Where {
    Local,
    Remote,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum With {
    Token,
    Code,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tab {
    Members,
    Branches,
    Versions,
    Activity,
    Settings,
    /// Who may come in: the session's lock, allow-list and invites (core::access).
    Access,
}

/// What a new session starts from (Sessions > New session).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum From {
    /// Empty, no terrain: the first person who joins hosts it, on the terrain they open.
    Empty,
    /// Empty, on a terrain: whoever joins from the app starts Arma on it.
    Terrain,
    /// A mission saved on this PC: hosted from here through Play, which sends its content.
    Mission,
    /// A session file: the import dialog.
    File,
}

/// The sentence that says what will happen, for the choice in the New session dialog.
pub fn create_sentence(l: usize, from: From, world: &str, terrain_mod: &str, mission: Option<(&str, &str)>) -> String {
    match from {
        From::Empty => t(l, "app.adm.new.from.empty.says").to_string(),
        From::Terrain if world.is_empty() => t(l, "app.adm.new.from.terrain.pick").to_string(),
        From::Terrain if !terrain_mod.is_empty() => tf(l, "app.adm.new.from.terrain.saysMod", &[world, terrain_mod]),
        From::Terrain => tf(l, "app.adm.new.from.terrain.says", &[world]),
        From::Mission => match mission {
            Some((name, w)) => tf(l, "app.adm.new.from.mission.says", &[w, name]),
            None => t(l, "app.adm.new.from.mission.pick").to_string(),
        },
        From::File => t(l, "app.adm.new.from.file.says").to_string(),
    }
}

pub const TABS: [Tab; 6] = [
    Tab::Members,
    Tab::Branches,
    Tab::Versions,
    Tab::Activity,
    Tab::Settings,
    Tab::Access,
];

pub enum Modal {
    Create {
        title: String,
        public: bool,
        max: u32,
        password: String,
        from: From,
        /// The terrain (From::Terrain), a world class name.
        world: String,
        /// The mission's id in the missions list (From::Mission).
        mission: String,
    },
    Kick {
        cid: String,
        name: String,
    },
    Close {
        title: String,
    },
    Restore {
        id: String,
        label: String,
        shrinks: Option<String>,
    },
    Diff {
        label: String,
        diff: Option<Result<admin::Diff, String>>,
    },
    NewBranch {
        name: String,
        from: String,
    },
    DeleteBranch {
        name: String,
    },
    Merge {
        from: String,
        into: String,
        conflicts: Vec<admin::Conflict>,
        by_id: Vec<(String, Side)>,
        by_kind: Vec<(String, Side)>,
    },
    Settings {
        st: admin::SessionSettings,
        password: String,
        clear: bool,
    },
    SaveVersion {
        label: String,
    },
    /// A new name for the open session.
    Rename {
        title: String,
    },
    /// The server forgets what it knows of a member (its record in /admin/api/people).
    Forget {
        id: String,
        name: String,
    },
    /// Lets somebody a kick keeps out come back.
    Unban {
        cid: String,
        name: String,
    },
    /// A change to who may come in to the open session (its lock and list), asked first.
    Access(crate::ui::access_view::Confirm),
    /// A session file read and shown before it is sent (core::session_file). `mode`: under the file's
    /// own id (admin, id free), as a new session, or over the session holding that id. `public`: the
    /// visibility a new session gets (the file's by default).
    Import {
        path: std::path::PathBuf,
        info: crate::core::session_file::Info,
        mode: crate::core::session_file::Mode,
        public: bool,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum View {
    Conn,
    List,
    Session,
    Act,
    Diff,
    Pick,
}

enum Reply {
    /// The features, the session a join code opens, and who the key is (/me; None: an older server).
    SignedIn(Result<(Vec<String>, Option<String>, Option<crate::core::console::Me>), ApiErr>),
    List(Result<Vec<admin::Session>, ApiErr>),
    Session(
        String,
        Result<
            (
                admin::Git,
                Vec<admin::ActGroup>,
                Option<admin::SessionSettings>,
                Option<BTreeMap<String, crate::core::console::Mark>>,
                Option<crate::core::access::Gate>,
                Option<Vec<crate::core::console::Ban>>,
            ),
            ApiErr,
        >,
    ),
    Done(&'static str, Result<Value, ApiErr>),
    Diff(Result<admin::Diff, ApiErr>),
    /// The session file picked for import: None when the dialog was cancelled. A local refusal is an
    /// ApiErr with code "local" and the i18n key as its message.
    Picked(Option<Result<(std::path::PathBuf, crate::core::session_file::Info), ApiErr>>),
    /// The server's answer to an import, with the seat reserved for it (if any) and the visibility asked.
    Imported(Result<(crate::core::session_file::Imported, Option<crate::core::intent::Seat>, bool), ApiErr>),
}

/// What the last import did, shown on the page with a Join button (core::session_file::Imported).
#[derive(Clone, Debug)]
pub struct ImportNote {
    pub session_id: String,
    pub title: String,
    pub code: String,
    pub host: String,
    pub public: bool,
}

#[derive(Default)]
pub struct SessionData {
    pub git: Option<admin::Git>,
    pub act: Vec<admin::ActGroup>,
    pub settings: Option<admin::SessionSettings>,
    /// The server's mark on each member, by client id (admin key; None: not asked or not offered).
    pub people: Option<BTreeMap<String, crate::core::console::Mark>>,
    /// Its lock, allow-list and live invites (None: not offered by the server, or not readable).
    pub gate: Option<crate::core::access::Gate>,
    /// Who a kick keeps out of it (None: not asked, or an older server).
    pub bans: Option<Vec<crate::core::console::Ban>>,
    pub gone: bool,
}

pub struct State {
    pub place: Where,
    pub with: With,
    pub url: String,
    pub secret: String,
    pub remember: bool,
    /// (url, token) the user asked the app to remember, read at start.
    pub saved: Option<(String, String)>,
    pub conn: Option<Conn>,
    /// A connection offered by the job thread (the local server and its token), signed in on the next frame.
    pub offered: Option<Conn>,
    pub caps: Vec<String>,
    pub member_sid: Option<String>,
    pub sessions: Vec<admin::Session>,
    pub listed: bool,
    pub open: Option<String>,
    pub tab: Tab,
    pub data: BTreeMap<String, SessionData>,
    pub modal: Option<Modal>,
    pub note: Option<(String, bool)>,
    pub modal_err: Option<String>,
    pub fixture: bool,
    /// The last export: the file written (with "Open folder"), or why it failed.
    pub export: Option<Result<std::path::PathBuf, String>>,
    /// The last import's outcome, with Join.
    pub imported: Option<ImportNote>,
    /// Host seats this app reserved on sessions it imported, by "<server>|<session id>". Kept in
    /// memory only: they are credentials, and a restart forgets them.
    pub seats: BTreeMap<String, crate::core::intent::Seat>,
    /// Who the key is (/me): what "Who may come in" offers follows its role.
    pub me: Option<crate::core::console::Me>,
    /// A session's list invite just made, shown once (session id, invite).
    pub allow_invite: Option<(String, crate::ui::access_view::Shown)>,
    /// The last outcome in "Who may come in".
    pub gate_note: Option<(String, bool)>,
    /// When the list was last asked (egui time, seconds): it refreshes itself every 5 s while shown.
    listed_at: f64,
    pending: BTreeMap<View, Receiver<Reply>>,
    again: BTreeSet<View>,
}

impl Default for State {
    fn default() -> Self {
        State {
            place: Where::Local,
            with: With::Token,
            url: String::new(),
            secret: String::new(),
            remember: false,
            saved: None,
            conn: None,
            offered: None,
            caps: Vec::new(),
            member_sid: None,
            sessions: Vec::new(),
            listed: false,
            open: None,
            tab: Tab::Members,
            data: BTreeMap::new(),
            modal: None,
            note: None,
            modal_err: None,
            fixture: false,
            export: None,
            imported: None,
            seats: BTreeMap::new(),
            me: None,
            allow_invite: None,
            gate_note: None,
            listed_at: 0.0,
            pending: BTreeMap::new(),
            again: BTreeSet::new(),
        }
    }
}

impl State {
    pub fn busy(&self) -> bool {
        !self.pending.is_empty()
    }
    fn is_admin(&self) -> bool {
        self.conn.as_ref().map(|c| c.is_admin()).unwrap_or(false)
    }
    pub fn signed_in(&self) -> bool {
        self.conn.is_some() && (self.listed || self.member_sid.is_some() || self.fixture)
    }
    /// The open session's title for the sidebar.
    pub fn current(&self) -> Option<String> {
        let id = self.open.as_ref()?;
        let s = self.sessions.iter().find(|s| &s.id == id);
        Some(
            s.map(|s| {
                if s.title.is_empty() {
                    s.id.clone()
                } else {
                    s.title.clone()
                }
            })
            .unwrap_or_else(|| id.clone()),
        )
    }
    pub fn sign_out(&mut self) {
        *self = State {
            place: self.place,
            with: self.with,
            url: self.url.clone(),
            saved: self.saved.clone(),
            seats: std::mem::take(&mut self.seats),
            ..State::default()
        };
    }

    fn start(
        &mut self,
        ctx: &egui::Context,
        v: View,
        job: impl FnOnce(&Conn) -> Reply + Send + 'static,
        conn: Conn,
    ) {
        if self.pending.contains_key(&v) {
            self.again.insert(v);
            return;
        }
        let (tx, rx) = channel();
        let ctx = ctx.clone();
        let spawned = std::thread::Builder::new()
            .name("eem-admin".into())
            .spawn(move || {
                let r = job(&conn);
                let _ = tx.send(r);
                ctx.request_repaint();
            });
        if spawned.is_ok() {
            self.pending.insert(v, rx);
        }
    }

    fn sign_in(&mut self, ctx: &egui::Context, conn: Conn) {
        // Asked by the user: a key once refused gets one honest try again.
        if let Auth::Token(k) = &conn.auth {
            admin::key_retry(&admin::key_now(k));
        }
        self.conn = Some(conn.clone());
        self.note = None;
        // An import's note (code, Join) belongs to the server it was made on.
        self.imported = None;
        self.start(
            ctx,
            View::Conn,
            |c| {
                Reply::SignedIn((|| {
                    let member = match &c.auth {
                        Auth::Token(_) => {
                            c.get("/admin/api/overview")?;
                            None
                        }
                        Auth::Code(_) | Auth::Member { .. } => {
                            let j = c.get("/admin/api/session")?;
                            Some(
                                j.get("session")
                                    .str_of("sessionId")
                                    .filter(|s| !s.is_empty())
                                    .ok_or(ApiErr {
                                        code: "code-refused".into(),
                                        message: String::new(),
                                        data: Value::Null,
                                    })?
                                    .to_string(),
                            )
                        }
                    };
                    let mut caps = if c.is_admin() {
                        c.get("/admin/api/capabilities").map(|j| admin::features(&j)).unwrap_or_default()
                    } else {
                        Vec::new()
                    };
                    // What the server adds to v:1 (sessionImport among them) is on /v1/health,
                    // for everyone.
                    for f in c.get("/v1/health").map(|j| admin::features(&j)).unwrap_or_default() {
                        if !caps.contains(&f) {
                            caps.push(f);
                        }
                    }
                    // Who the key is: the owner's key, an admin or a moderator account. An older
                    // server has no /me (404): nothing of the gates is offered then.
                    let me = if c.is_admin() {
                        match c.call("GET", "/admin/api/me", None) {
                            Ok((200, j)) => crate::core::console::me(&j),
                            _ => None,
                        }
                    } else {
                        None
                    };
                    Ok((caps, member, me))
                })())
            },
            conn,
        );
    }

    fn list(&mut self, ctx: &egui::Context) {
        let Some(conn) = self.conn.clone() else {
            return;
        };
        if !conn.is_admin() {
            return;
        }
        self.start(
            ctx,
            View::List,
            |c| {
                Reply::List((|| {
                    let ov = c.get("/admin/api/overview")?;
                    let lob = c.get("/v1/sessions?all=1").unwrap_or(Value::Null);
                    Ok(admin::sessions(&ov, &lob))
                })())
            },
            conn,
        );
    }

    fn load(&mut self, ctx: &egui::Context, sid: &str) {
        let Some(conn) = self.conn.clone() else {
            return;
        };
        let sid = sid.to_string();
        let want_settings = conn.is_admin() && self.caps.iter().any(|f| f == "sessionSettings");
        let want_people = conn.is_admin();
        let want_gate = conn.is_admin() && crate::core::access::supported(&self.caps);
        self.start(
            ctx,
            View::Session,
            move |c| {
                let q = format!("?sessionId={}", admin::q(&sid));
                let r = (|| {
                    let g = admin::git(&c.get(&format!("/admin/api/git{}", q))?);
                    let act = c
                        .get(&format!("/admin/api/activity{}&limit=80", q))
                        .map(|j| admin::activity(&j))
                        .unwrap_or_default();
                    let st = if want_settings {
                        c.get(&format!("/admin/api/session/settings{}", q))
                            .ok()
                            .and_then(|j| admin::session_settings(&j))
                    } else {
                        None
                    };
                    // The server's mark on each member; an older server has no such route (404).
                    let people = if want_people {
                        c.get(&format!("/admin/api/people{}", q)).ok().and_then(|j| crate::core::console::marks(&j))
                    } else {
                        None
                    };
                    let gate = if want_gate {
                        c.get(&crate::core::access::session_allow_path(&sid)).ok().and_then(|j| crate::core::access::gate(&j))
                    } else {
                        None
                    };
                    let bans = if want_people { c.get("/admin/api/bans").ok().and_then(|j| crate::core::console::bans(&j, &sid)) } else { None };
                    Ok((g, act, st, people, gate, bans))
                })();
                Reply::Session(sid, r)
            },
            conn,
        );
    }

    fn act(&mut self, ctx: &egui::Context, what: &'static str, path: &'static str, body: Value) {
        let Some(conn) = self.conn.clone() else {
            return;
        };
        // Unlike a refresh, an action is never queued: a second click while one is in flight is
        // dropped, so a double click cannot kick or restore twice.
        if self.pending.contains_key(&View::Act) {
            return;
        }
        self.modal_err = None;
        self.start(
            ctx,
            View::Act,
            move |c| Reply::Done(what, c.post(path, &body)),
            conn,
        );
    }

    fn create(
        &mut self,
        ctx: &egui::Context,
        title: String,
        public: bool,
        max: u32,
        password: String,
        world: String,
        terrain: Option<(String, String, String)>,
    ) {
        let Some(conn) = self.conn.clone() else {
            return;
        };
        self.modal_err = None;
        self.start(
            ctx,
            View::Act,
            move |c| {
                Reply::Done(
                    "create",
                    (|| {
                        let mut body = Obj::new()
                            .with("title", title.as_str())
                            .with("visibility", if public { "public" } else { "private" })
                            .with("maxPlayers", max.clamp(2, 64));
                        // The terrain whoever joins from the app starts Arma on (protocol: session settings, terrain).
                        if !world.is_empty() {
                            body.set("world", world.as_str().into());
                        }
                        if let Some((w, m, id)) = &terrain {
                            body.set("terrain", Value::Obj(Obj::new().with("world", w.as_str()).with("mod", m.as_str()).with("workshopId", id.as_str())));
                        }
                        if !password.is_empty() {
                            let tk = c.post(
                                "/v1/ticket",
                                &Value::Obj(Obj::new().with("password", password.as_str())),
                            )?;
                            body.set("ticket", tk.str_of("ticket").unwrap_or("").into());
                        }
                        let j = c.post("/v1/session", &Value::Obj(body))?;
                        let (id, code) = admin::created(&j).ok_or(ApiErr {
                            code: "bad-reply".into(),
                            message: String::new(),
                            data: Value::Null,
                        })?;
                        Ok(Value::Obj(
                            Obj::new()
                                .with("sessionId", id.as_str())
                                .with("code", code.as_str()),
                        ))
                    })(),
                )
            },
            conn,
        );
    }

    fn diff(&mut self, ctx: &egui::Context, sid: &str, id: &str) {
        let Some(conn) = self.conn.clone() else {
            return;
        };
        let body = Value::Obj(Obj::new().with("sessionId", sid).with("id", id));
        self.start(
            ctx,
            View::Diff,
            move |c| {
                Reply::Diff(
                    c.post("/admin/api/snapshot/diff", &body)
                        .map(|d| admin::diff(&d)),
                )
            },
            conn,
        );
    }

    /// Take the answers that arrived; replay a refresh asked while its view was busy.
    fn poll(&mut self, ctx: &egui::Context, l: usize) {
        let mut done: Vec<(View, Reply)> = Vec::new();
        for (v, rx) in &self.pending {
            if let Ok(r) = rx.try_recv() {
                done.push((*v, r));
            }
        }
        for (v, r) in done {
            self.pending.remove(&v);
            self.apply(ctx, l, r);
            if self.again.remove(&v) {
                match v {
                    View::List => self.list(ctx),
                    View::Session => {
                        if let Some(s) = self.open.clone() {
                            self.load(ctx, &s);
                        }
                    }
                    _ => {}
                }
            }
        }
        if !self.pending.is_empty() {
            ctx.request_repaint_after(std::time::Duration::from_millis(250));
        }
    }

    fn apply(&mut self, ctx: &egui::Context, l: usize, r: Reply) {
        match r {
            Reply::SignedIn(Ok((caps, member, me))) => {
                self.caps = caps;
                self.me = me;
                self.member_sid = member.clone();
                if let Some(m) = member {
                    self.open = Some(m.clone());
                    self.listed = true;
                    self.load(ctx, &m);
                } else {
                    self.list(ctx);
                }
            }
            Reply::SignedIn(Err(e)) => {
                let text = self.code_read_refused(l, &e).unwrap_or_else(|| err_text(l, &e, true));
                self.conn = None;
                self.note = Some((text, true));
            }
            Reply::List(Ok(v)) => {
                self.listed = true;
                if self
                    .open
                    .as_ref()
                    .map(|o| !v.iter().any(|s| &s.id == o))
                    .unwrap_or(false)
                {
                    self.open = None;
                }
                if self.open.is_none() {
                    self.open = v.first().map(|s| s.id.clone());
                    if let Some(s) = self.open.clone() {
                        self.load(ctx, &s);
                    }
                }
                self.sessions = v;
            }
            Reply::List(Err(e)) => self.lost(l, &e),
            Reply::Session(sid, Ok((g, act, st, people, gate, bans))) => {
                let d = self.data.entry(sid).or_default();
                d.bans = bans;
                d.gate = gate;
                d.git = Some(g);
                d.act = act;
                d.settings = st;
                d.people = people;
                d.gone = false;
            }
            Reply::Session(sid, Err(e)) => {
                if e.code == "unknown-session" {
                    self.data.entry(sid).or_default().gone = true;
                } else {
                    self.lost(l, &e);
                }
            }
            Reply::Diff(r) => {
                if let Some(Modal::Diff { diff, .. }) = self.modal.as_mut() {
                    *diff = Some(r.map_err(|e| err_text(l, &e, false)));
                }
            }
            Reply::Done(what, r) => self.done(ctx, l, what, r),
            Reply::Picked(None) => {}
            Reply::Picked(Some(Err(e))) => self.note = Some((import_err_text(l, &e), true)),
            Reply::Picked(Some(Ok((path, info)))) => {
                let taken = self.sessions.iter().any(|s| s.id == info.session_id);
                // Its own id only with the admin token and while that id is free; else a new id.
                let mode = if !taken && self.is_admin() { Mode::KeepId } else { Mode::New };
                self.modal_err = None;
                let public = info.public();
                self.modal = Some(Modal::Import { path, info, mode, public });
            }
            Reply::Imported(Ok((imp, seat, public))) => {
                let base = self.conn.as_ref().map(|c| c.base.clone()).unwrap_or_default();
                if let Some(s) = seat {
                    // Signed in with this session's code: from now on its reads carry the seat too.
                    if let Some(c) = self.conn.as_mut() {
                        if let Some(code) = c.auth.code().map(String::from) {
                            if admin::same_code(&code, &s.code) {
                                c.auth = Auth::code_with(&code, Some(&s));
                            }
                        }
                    }
                    self.seats.insert(seat_key(&base, &imp.session_id), s);
                }
                let msg = if imp.replaced {
                    match &imp.previous {
                        Some(pr) => tf(l, "app.import.replaced", &[&plain(&imp.title), &imp.revision.to_string(), &pr.revision.to_string(), &plain(&pr.trash)]),
                        None => tf(l, "app.import.replacedNoPrev", &[&plain(&imp.title), &imp.revision.to_string()]),
                    }
                } else {
                    tf(l, "app.import.done", &[&plain(&imp.title)])
                };
                self.open = Some(imp.session_id.clone());
                self.tab = Tab::Versions;
                self.imported = (!imp.replaced).then(|| ImportNote {
                    session_id: imp.session_id.clone(),
                    title: imp.title.clone(),
                    code: imp.code.clone(),
                    host: imp.host.clone(),
                    public,
                });
                self.modal = None;
                // A new session's outcome is the import note (with Join); a replace's is a note.
                self.note = imp.replaced.then_some((msg, false));
                self.list(ctx);
                if self.is_admin() {
                    self.load(ctx, &imp.session_id);
                }
            }
            Reply::Imported(Err(e)) => {
                // The id is taken on the server (on its disk, or the list here is behind): the
                // dialog stays open as "Import as a new session".
                if e.code == "session-exists" {
                    if let Some(Modal::Import { mode, .. }) = self.modal.as_mut() {
                        *mode = Mode::New;
                    }
                }
                // A timeout may hide an import that went through: the list shows it if so.
                if e.code == "net" {
                    self.list(ctx);
                }
                let text = import_err_text(l, &e);
                if self.modal.is_some() {
                    self.modal_err = Some(text);
                } else {
                    self.note = Some((text, true));
                }
            }
        }
    }

    /// Who may come in, answered: the list as the server now has it, an invite shown once, or why not.
    fn gate_done(&mut self, ctx: &egui::Context, l: usize, what: &'static str, r: Result<Value, ApiErr>) {
        let sid = self.open.clone().unwrap_or_default();
        match r {
            Ok(v) => {
                self.modal = None;
                if what == "gate" {
                    self.gate_note = Some((t(l, "app.access.saved").into(), false));
                    self.load(ctx, &sid);
                    return;
                }
                if let Some(g) = crate::core::access::gate(&v) {
                    self.data.entry(sid.clone()).or_default().gate = Some(g);
                }
                self.gate_note = match what {
                    "allow-invite" => {
                        self.allow_invite = crate::core::access::made_invite(&v).map(|i| (sid.clone(), i));
                        self.allow_invite.is_none().then(|| (t(l, "app.access.odd").to_string(), true))
                    }
                    "allow-add" => Some((t(l, "app.access.added.done").into(), false)),
                    "allow-remove" => Some((t(l, "app.access.removed").into(), false)),
                    _ => Some((t(l, "app.access.revoked").into(), false)),
                };
            }
            Err(e) => {
                if e.code == "admin-denied" {
                    return self.lost(l, &e);
                }
                let text = match crate::core::access::list_err_key(&e) {
                    Some(k) => t(l, k).to_string(),
                    None => err_text(l, &e, false),
                };
                if self.modal.is_some() {
                    self.modal_err = Some(text);
                } else {
                    self.gate_note = Some((text, true));
                }
            }
        }
    }

    /// The seat this app holds on `base` in the session whose join code is `code`.
    pub fn seat_by_code(&self, base: &str, code: &str) -> Option<crate::core::intent::Seat> {
        let pre = format!("{}|", base);
        self.seats.iter().find(|(k, s)| k.starts_with(&pre) && admin::same_code(&s.code, code)).map(|(_, s)| s.clone())
    }

    /// The seat this app holds on a session of the server it is connected to.
    pub fn seat_for(&self, sid: &str) -> Option<crate::core::intent::Seat> {
        let base = self.conn.as_ref()?.base.clone();
        self.seats.get(&seat_key(&base, sid)).cloned()
    }

    /// "Import session": pick a file and read it, off the UI thread: first here (the guard: a wrong
    /// file is named without a round trip), then by the server when it has the route, whose reading
    /// becomes the preview. Nothing is imported yet.
    fn pick_import(&mut self, ctx: &egui::Context, title: String) {
        let Some(conn) = self.conn.clone() else { return };
        let features = self.caps.clone();
        self.start(
            ctx,
            View::Pick,
            move |c| {
                let Some(f) = crate::core::sys::pick_file(&title, &[("EEM session (JSON)", "*.json")]) else {
                    return Reply::Picked(None);
                };
                Reply::Picked(Some(read_session_file(c, &features, f)))
            },
            conn,
        );
    }

    /// Send the file. A new session reserves its host seat for this app (a fresh client id the game
    /// then joins as); a replace proves the right with the admin token or the seat held on it.
    fn import(&mut self, ctx: &egui::Context, path: std::path::PathBuf, mode: Mode, public: bool, name: String) {
        let Some(conn) = self.conn.clone() else { return };
        if self.pending.contains_key(&View::Act) {
            return;
        }
        self.modal_err = None;
        let features = self.caps.clone();
        let admin = conn.is_admin();
        let held = |sid: &str| self.seats.get(&seat_key(&conn.base, sid)).cloned();
        let mut held_seat = None;
        let mut moves = false;
        if mode == Mode::Replace {
            if let Ok(b) = std::fs::read(&path) {
                if let Ok(i) = crate::core::session_file::inspect(&b) {
                    held_seat = held(&i.session_id);
                    // The dialog said it with the same test, on the same list.
                    moves = self.moves_to(&i).is_some();
                }
            }
        }
        self.start(
            ctx,
            View::Act,
            move |c| Reply::Imported(send_import(c, &features, admin, &path, mode, public, &name, held_seat, moves)),
            conn,
        );
    }

    /// The terrain a replace with this file would move its session to (core::session_file::moves_to).
    fn moves_to(&self, info: &crate::core::session_file::Info) -> Option<String> {
        let s = self.sessions.iter().find(|s| s.id == info.session_id)?;
        crate::core::session_file::moves_to(info, &s.world)
    }

    /// A read with the join code refused by a gate: the code alone no longer opens a locked or
    /// listed session from another machine (the seat would). Said as such, never as a failure.
    fn code_read_refused(&self, l: usize, e: &ApiErr) -> Option<String> {
        self.conn.as_ref()?.auth.code()?;
        crate::core::access::read_err_key(e).map(|k| t(l, k).to_string())
    }

    fn lost(&mut self, l: usize, e: &ApiErr) {
        if let Some(text) = self.code_read_refused(l, e) {
            self.note = Some((text, true));
            return;
        }
        // This PC's server refuses the key and its files hold no newer one: say what to do.
        if e.message == admin::KEY_STALE {
            self.sign_out();
            self.note = Some((t(l, "app.adm.keyStale").into(), true));
        } else if e.code == "admin-denied" || e.code == "code-denied" || e.code == "http-403" {
            self.sign_out();
            self.note = Some((t(l, "app.adm.expired").into(), true));
        } else {
            self.note = Some((err_text(l, e, false), true));
        }
    }

    fn done(
        &mut self,
        ctx: &egui::Context,
        l: usize,
        what: &'static str,
        r: Result<Value, ApiErr>,
    ) {
        if what == "gate" || what.starts_with("allow") {
            return self.gate_done(ctx, l, what, r);
        }
        match r {
            Ok(v) => {
                let msg = match what {
                    "create" => {
                        let id = v.str_of("sessionId").unwrap_or("").to_string();
                        self.open = Some(id);
                        self.tab = Tab::Members;
                        tf(l, "app.adm.created", &[v.str_of("code").unwrap_or("")])
                    }
                    "close" => {
                        self.open = None;
                        t(l, "app.adm.closed").into()
                    }
                    "restore" => t(l, "app.adm.restored").into(),
                    "merge" => t(l, "app.adm.merged").into(),
                    "snapshot" => t(l, "app.adm.saved").into(),
                    "branch" => t(l, "app.adm.branchDone").into(),
                    "settings" => t(l, "app.adm.settingsSaved").into(),
                    "kick" => t(l, "app.adm.kicked").into(),
                    // The kick retired the code they hold: the one to send them now.
                    "unban" => match v.str_of("code").filter(|c| !c.is_empty()) {
                        Some(c) => tf(l, "app.adm.unbanned.code", &[&plain(c)]),
                        None => t(l, "app.adm.unbanned").into(),
                    },
                    "rename" => {
                        // The name the server kept, at once; the list's next answer says the same.
                        if let (Some(name), Some(open)) = (crate::core::console::renamed(&v), self.open.clone()) {
                            if let Some(s) = self.sessions.iter_mut().find(|s| s.id == open) {
                                s.title = name.clone();
                            }
                            tf(l, "app.adm.renamed", &[&plain(&name)])
                        } else {
                            t(l, "app.adm.settingsSaved").into()
                        }
                    }
                    "forget" => t(l, "app.people.forgotten").into(),
                    _ => t(l, "app.adm.roleSet").into(),
                };
                self.modal = None;
                self.note = Some((msg, false));
                self.list(ctx);
                if let Some(s) = self.open.clone() {
                    self.load(ctx, &s);
                }
            }
            // Two refusals are questions, not failures: a restore to a version with fewer
            // objects waits for a confirm, and a merge conflict waits for picked sides. Both
            // keep their dialog open with the server's answer in it.
            Err(e) => {
                if what == "restore" && admin::restore_shrinks(&e) {
                    if let Some(Modal::Restore { shrinks, .. }) = self.modal.as_mut() {
                        *shrinks = Some(if e.message.is_empty() {
                            t(l, "app.adm.shrinks").into()
                        } else {
                            e.message.chars().take(200).collect()
                        });
                        return;
                    }
                }
                if what == "merge" {
                    if let (Some(cs), Some(Modal::Merge { conflicts, .. })) =
                        (admin::conflicts(&e), self.modal.as_mut())
                    {
                        *conflicts = cs;
                        return;
                    }
                }
                if e.code == "admin-denied" {
                    return self.lost(l, &e);
                }
                // A new session from another machine, under the server's gates: where one may be made.
                let text = match crate::core::access::create_err_key(&e).filter(|_| what == "create") {
                    Some(k) => t(l, k).to_string(),
                    None => err_text(l, &e, false),
                };
                if self.modal.is_some() {
                    self.modal_err = Some(text);
                } else {
                    self.note = Some((text, true));
                }
            }
        }
    }
}

fn err_text(l: usize, e: &ApiErr, signin: bool) -> String {
    // A read refused by a gate (a code alone, no seat, from another machine) says which gate.
    if let Some(k) = crate::core::access::read_err_key(e) {
        return t(l, k).into();
    }
    if let Some(k) = admin::limit_key(e) {
        return t(l, k).into();
    }
    let known = match e.code.as_str() {
        "net" => Some("app.adm.err.net"),
        "admin-denied" | "http-403" | "http-401" => Some(if signin {
            "app.adm.err.refused"
        } else {
            "app.adm.expired"
        }),
        "code-refused" | "http-404" => Some("app.adm.err.code"),
        "rate-limited" | "http-429" => Some("app.adm.err.rate"),
        "unknown-session" => Some("app.adm.gone"),
        "session-exists" => Some("app.import.err.exists"),
        "server-full" => Some("app.import.err.full"),
        "too-large" | "http-413" => Some("app.import.err.tooLarge"),
        "import-read" => Some("app.import.err.read"),
        "import-changed" => Some("app.import.err.notSession"),
        _ => None,
    };
    match known {
        Some(k) => t(l, k).into(),
        None => {
            let m: String = e.message.chars().take(160).collect();
            if m.is_empty() {
                tf(l, "app.err.failed", &[&e.code])
            } else {
                tf(l, "app.err.failed", &[&m])
            }
        }
    }
}

use crate::core::session_file::Mode;

fn seat_key(base: &str, sid: &str) -> String {
    format!("{}|{}", base, sid)
}

fn local_err(key: &'static str) -> ApiErr {
    ApiErr { code: "local".into(), message: key.into(), data: Value::Null }
}

/// Read a session file here, then by the server when it announces the route (its reading is the
/// preview). A refusal from the server stops here; its silence keeps the local reading.
pub fn read_session_file(c: &Conn, features: &[String], f: std::path::PathBuf) -> Result<(std::path::PathBuf, crate::core::session_file::Info), ApiErr> {
    use crate::core::session_file as sf;
    let bytes = match std::fs::metadata(&f) {
        Ok(m) if m.len() > sf::MAX_BYTES => return Err(local_err("app.import.err.tooLarge")),
        Ok(_) => std::fs::read(&f).map_err(|_| local_err("app.import.err.read"))?,
        Err(_) => return Err(local_err("app.import.err.read")),
    };
    let info = sf::inspect(&bytes).map_err(local_err)?;
    if !features.iter().any(|x| x == sf::FEATURE) {
        return Ok((f, info));
    }
    let raw = String::from_utf8_lossy(&bytes);
    let body = match eem_common::json::parse(raw.trim_start_matches('\u{feff}')) {
        Ok(v) => v,
        Err(_) => return Ok((f, info)),
    };
    match c.call_for("POST", sf::inspect_path(c.is_admin()), Some(&body), std::time::Duration::from_secs(60)) {
        Ok((st, j)) => match sf::server_read(&info, st, &j) {
            sf::Read::Ok(i) => Ok((f, i)),
            sf::Read::Refused(code, message) => Err(ApiErr { code, message, data: Value::Null }),
            sf::Read::Unavailable => Ok((f, info)),
        },
        Err(_) => Ok((f, info)),
    }
}

/// The import request and the server's answer, with the seat reserved for a new session.
#[allow(clippy::too_many_arguments)]
pub fn send_import(
    c: &Conn,
    features: &[String],
    admin: bool,
    path: &std::path::Path,
    mode: Mode,
    public: bool,
    name: &str,
    held: Option<crate::core::intent::Seat>,
    moves: bool,
) -> Result<(crate::core::session_file::Imported, Option<crate::core::intent::Seat>, bool), ApiErr> {
    use crate::core::{intent, session_file as sf};
    let fail = |code: &str| ApiErr { code: code.into(), message: String::new(), data: Value::Null };
    let bytes = std::fs::read(path).map_err(|_| fail("import-read"))?;
    let info = sf::inspect(&bytes).map_err(|_| fail("import-changed"))?;
    let raw = eem_common::json::parse(String::from_utf8_lossy(&bytes).trim_start_matches('\u{feff}')).map_err(|_| fail("import-changed"))?;
    let route = sf::import_path(admin, features);
    let open = route == "/v1/session/import";
    let client = intent::new_seat_client();
    let who = match (mode, &held) {
        (Mode::Replace, Some(s)) if !admin => sf::Who::Host { client_id: &s.client_id, token: &s.resume_token },
        (Mode::Replace, _) => sf::Who::Nobody,
        _ if open => sf::Who::NewSeat { client_id: &client, name },
        _ => sf::Who::Nobody,
    };
    // The server writes every op of the file: up to 32 MB takes longer than an ordinary call.
    let (st, j) = c.call_for("POST", route, Some(&sf::import_body(&raw, mode, &info, public, who, moves)), std::time::Duration::from_secs(120))?;
    let imp = sf::imported(st, &j).map_err(|(code, message)| ApiErr { code, message, data: Value::Null })?;
    // The seat the server reserved (host "reserved", its client id ours), or the creator token alone.
    let seat = if imp.replaced {
        held
    } else if imp.host == "reserved" && imp.host_id == client && !imp.resume_token.is_empty() {
        Some(intent::Seat { session_id: imp.session_id.clone(), client_id: client.clone(), resume_token: imp.resume_token.clone(), creator_token: imp.creator_token.clone(), code: imp.code.clone() })
    } else if !imp.creator_token.is_empty() {
        Some(intent::Seat { session_id: imp.session_id.clone(), creator_token: imp.creator_token.clone(), code: imp.code.clone(), ..Default::default() })
    } else {
        None
    };
    Ok((imp, seat, public))
}

/// An import's refusal in plain words: every code the import routes answer, then the general ones.
pub fn import_err_text(l: usize, e: &ApiErr) -> String {
    if e.code == "local" {
        return t(l, &e.message).to_string();
    }
    // An import as a new session from another machine, under the server's gates: where one may be made.
    if let Some(k) = crate::core::access::create_err_key(e) {
        return t(l, k).into();
    }
    let k = match e.code.as_str() {
        "import-busy" => "app.import.err.busy",
        "import-rate-limited" => "app.import.err.rate",
        "rate-limited" => "app.import.err.rateNew",
        "unknown-session" => "app.import.err.unknown",
        "forbidden" | "http-403" => "app.import.err.forbidden",
        "replace-needs-flag" => "app.import.err.flag",
        "trash-failed" => "app.import.err.trash",
        "no-trash" => "app.import.err.noTrash",
        "world-mismatch" => "app.import.err.world",
        "code-disabled" => "app.import.err.code",
        "moved" | "moving" => "app.import.err.moved",
        "bad-client-id" => "app.import.err.seat",
        _ => return err_text(l, e, false),
    };
    t(l, k).into()
}

/// Server text on one line: eem_common::text (no control, bidi or invisible characters), 80 at most.
fn plain(s: &str) -> String {
    eem_common::text::line(s, 80)
}

pub fn page(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    let ctx = ui.ctx().clone();
    cx.m.admin.poll(&ctx, l);
    if let Some(c) = cx.m.admin.offered.take() {
        cx.m.admin.sign_in(&ctx, c);
    }
    let signed = cx.m.admin.signed_in();
    // Live: players come and go, sessions open and close. Not in fixtures (no server there).
    let now = ctx.input(|i| i.time);
    if signed && cx.m.admin.is_admin() && !cx.m.admin.fixture {
        if now - cx.m.admin.listed_at >= 5.0 {
            cx.m.admin.listed_at = now;
            cx.m.admin.list(&ctx);
            if let Some(sid) = cx.m.admin.open.clone() {
                cx.m.admin.load(&ctx, &sid);
            }
        }
        ctx.request_repaint_after(std::time::Duration::from_secs(5));
    }
    super::pages::header_pub(ui, cx, "app.adm.title", "app.adm.sub", |ui, cx| {
        if cx.m.admin.signed_in() {
            if cx.m.admin.is_admin() && w::primary(ui, cx.p, t(cx.l, "app.adm.new"), true).clicked()
            {
                cx.m.admin.modal = Some(Modal::Create {
                    title: String::new(),
                    // Public by default, as the game's Host card and the Play page.
                    public: true,
                    max: 8,
                    password: String::new(),
                    from: From::Empty,
                    world: String::new(),
                    mission: String::new(),
                });
            }
            // Without the admin token, a server that takes imports from everyone (feature sessionImport).
            let can_import = cx.m.admin.is_admin() || cx.m.admin.caps.iter().any(|f| f == crate::core::session_file::FEATURE);
            if can_import && w::secondary(ui, cx.p, t(cx.l, "app.import.go"), !cx.m.admin.pending.contains_key(&View::Pick)).on_hover_text(t(cx.l, "app.import.go.hint")).clicked() {
                let c = ui.ctx().clone();
                cx.m.admin.pick_import(&c, t(cx.l, "app.import.pick").to_string());
            }
            if w::secondary(ui, cx.p, t(cx.l, "app.common.refresh"), true).clicked() {
                let c = ui.ctx().clone();
                cx.m.admin.list(&c);
                if let Some(s) = cx.m.admin.open.clone() {
                    cx.m.admin.load(&c, &s);
                }
            }
        }
    });
    if let Some((text, bad)) = cx.m.admin.note.clone() {
        if w::notice(
            ui,
            p,
            if bad { Tone::Bad } else { Tone::Ok },
            &text,
            Some(t(l, "app.common.dismiss")),
        ) {
            cx.m.admin.note = None;
        }
        ui.add_space(w::S4);
    }
    if let Some(n) = cx.m.admin.imported.clone() {
        import_note(ui, cx, &n);
        ui.add_space(w::S4);
    }
    // A Join from this page held by the session's or the server's lock: the same question as on Play,
    // here where the click was made.
    if cx.m.join_gate.is_some() {
        super::pages::join_gate(ui, cx);
        ui.add_space(w::S4);
    }
    if !signed {
        connect(ui, cx, &ctx);
    } else {
        signed_in(ui, cx, &ctx);
    }
    modal(ui, cx, &ctx);
}

fn connect(ui: &mut Ui, cx: &mut Ctx, ctx: &egui::Context) {
    let (p, l) = (cx.p, cx.l);
    let waiting = cx.m.admin.pending.contains_key(&View::Conn);
    let running = cx.m.server_running();
    w::section(
        ui,
        p,
        t(l, "app.adm.connect"),
        "",
        |_| {},
        |ui| {
            w::form_row(
                ui,
                p,
                true,
                t(l, "app.adm.where"),
                if cx.m.admin.place == Where::Local {
                    t(l, "app.adm.where.local.hint")
                } else {
                    t(l, "app.adm.where.remote.hint")
                },
                |ui, _| {
                    w::segmented(
                        ui,
                        p,
                        &mut cx.m.admin.place,
                        &[
                            (Where::Local, t(l, "app.adm.where.local")),
                            (Where::Remote, t(l, "app.adm.where.remote")),
                        ],
                    );
                },
            );
            if cx.m.admin.place == Where::Local {
                w::row(ui, p, false, |ui| {
                    if !running {
                        if w::notice(
                            ui,
                            p,
                            Tone::Neutral,
                            t(l, "app.adm.localOff"),
                            Some(t(l, "app.nav.server")),
                        ) {
                            cx.out.push(Action::Go(super::Page::Server));
                        }
                        return;
                    }
                    if w::primary(
                        ui,
                        p,
                        if waiting {
                            t(l, "app.adm.connecting")
                        } else {
                            t(l, "app.adm.connectLocal")
                        },
                        !waiting,
                    )
                    .clicked()
                    {
                        cx.out.push(Action::AdminLocal);
                    }
                    w::hint(ui, p, t(l, "app.adm.localHint"));
                });
                return;
            }
            if cx.m.admin.url.is_empty() {
                if let Some((u, _)) = cx.m.admin.saved.clone() {
                    cx.m.admin.url = u;
                    cx.m.admin.remember = true;
                }
            }
            w::form_row(
                ui,
                p,
                false,
                t(l, "app.adm.address"),
                t(l, "app.adm.address.hint"),
                |ui, lab| {
                    w::input(
                        ui,
                        &mut cx.m.admin.url,
                        "https://eem.example.org",
                        f32::INFINITY,
                        200,
                    )
                    .labelled_by(lab.id);
                },
            );
            w::form_row(
                ui,
                p,
                false,
                t(l, "app.adm.with"),
                if cx.m.admin.with == With::Token {
                    t(l, "app.adm.with.token.hint")
                } else {
                    t(l, "app.adm.with.code.hint")
                },
                |ui, lab| {
                    w::segmented(
                        ui,
                        p,
                        &mut cx.m.admin.with,
                        &[
                            (With::Token, t(l, "app.adm.with.token")),
                            (With::Code, t(l, "app.adm.with.code")),
                        ],
                    );
                    ui.add_space(w::S2);
                    let saved =
                        cx.m.admin
                            .saved
                            .as_ref()
                            .map(|(u, _)| *u == cx.m.admin.url)
                            .unwrap_or(false)
                            && cx.m.admin.with == With::Token;
                    let ph = if saved {
                        t(l, "app.adm.savedToken")
                    } else if cx.m.admin.with == With::Token {
                        t(l, "app.adm.tokenPh")
                    } else {
                        t(l, "app.adm.codePh")
                    };
                    w::password(ui, &mut cx.m.admin.secret, ph, f32::INFINITY).labelled_by(lab.id);
                    if cx.m.admin.with == With::Token {
                        ui.checkbox(&mut cx.m.admin.remember, t(l, "app.adm.remember"))
                            .on_hover_text(t(l, "app.adm.remember.hint"));
                    }
                },
            );
            let base = crate::core::url::clean_server_url(&cx.m.admin.url);
            let saved_tok =
                cx.m.admin
                    .saved
                    .as_ref()
                    .filter(|(u, _)| *u == cx.m.admin.url)
                    .map(|(_, tk)| tk.clone());
            let secret = if cx.m.admin.secret.trim().is_empty() && cx.m.admin.with == With::Token {
                saved_tok.unwrap_or_default()
            } else {
                cx.m.admin.secret.trim().to_string()
            };
            w::row(ui, p, false, |ui| {
                let ok = base.is_some() && !secret.is_empty() && !waiting;
                if w::primary(
                    ui,
                    p,
                    if waiting {
                        t(l, "app.adm.connecting")
                    } else {
                        t(l, "app.adm.connectRemote")
                    },
                    ok,
                )
                .clicked()
                {
                    if let Some(b) = base.clone() {
                        let auth = if cx.m.admin.with == With::Token {
                            Auth::Token(secret.clone())
                        } else {
                            // The seat this app holds in that session goes with the code: from another
                            // machine, a locked or listed session reads only beside a seat.
                            let code = secret.to_ascii_uppercase();
                            Auth::code_with(&code, cx.m.admin.seat_by_code(&b, &code).as_ref())
                        };
                        let had =
                            cx.m.admin
                                .saved
                                .as_ref()
                                .map(|(u, _)| *u == cx.m.admin.url)
                                .unwrap_or(false);
                        if cx.m.admin.with == With::Token && cx.m.admin.remember {
                            cx.out.push(Action::AdminRemember(Some((
                                cx.m.admin.url.clone(),
                                admin::Secret(secret.clone()),
                            ))));
                        } else if cx.m.admin.with == With::Token && had {
                            // Unticked by the user while a token was remembered for this address.
                            cx.out.push(Action::AdminRemember(None));
                        }
                        cx.m.admin.secret.clear();
                        cx.m.admin.sign_in(ctx, Conn { base: b, auth });
                    }
                }
                if base.is_none() && !cx.m.admin.url.trim().is_empty() {
                    w::hint(ui, p, t(l, "app.adm.badAddress"));
                } else if base
                    .as_ref()
                    .map(|b| {
                        b.starts_with("http://")
                            && !crate::core::url::Url::parse(b)
                                .map(|u| u.is_loopback())
                                .unwrap_or(false)
                    })
                    .unwrap_or(false)
                {
                    w::hint(ui, p, t(l, "app.adm.plainHttp"));
                }
            });
        },
    );
}

fn signed_in(ui: &mut Ui, cx: &mut Ctx, ctx: &egui::Context) {
    let (p, l) = (cx.p, cx.l);
    let base =
        cx.m.admin
            .conn
            .as_ref()
            .map(|c| c.base.clone())
            .unwrap_or_default();
    let role = if cx.m.admin.is_admin() {
        t(l, "app.adm.asAdmin")
    } else {
        t(l, "app.adm.asMember")
    };
    let mut out = false;
    w::group(ui, p, |ui| {
        Frame::new()
            .inner_margin(Margin::symmetric(w::ROW_X as i8, w::S2 as i8))
            .show(ui, |ui| {
                ui.set_width(ui.available_width());
                // Disconnect placed first, from the right, so the address wraps in what is left
                // instead of pushing the button (and the page after it) past the window.
                ui.horizontal(|ui| {
                    ui.with_layout(Layout::right_to_left(egui::Align::Center), |ui| {
                        ui.spacing_mut().item_spacing.x = w::S2;
                        if w::quiet(ui, p, t(l, "app.adm.disconnect")).clicked() {
                            out = true;
                        }
                        ui.with_layout(Layout::left_to_right(egui::Align::Center), |ui| {
                            ui.spacing_mut().item_spacing.x = w::S2;
                            w::dot(ui, p, Tone::Ok);
                            ui.add(
                                egui::Label::new(
                                    RichText::new(tf(l, "app.adm.connectedTo", &[&base, role]))
                                        .size(w::T_BLOCK)
                                        .color(c(p.ink)),
                                )
                                .wrap(),
                            );
                        });
                    });
                });
            });
    });
    ui.add_space(w::S4);
    if out {
        cx.m.admin.sign_out();
        return;
    }
    let width = cx.width;
    let two = w::panes_for(width) == 2;
    let member = cx.m.admin.member_sid.is_some();
    if member {
        detail(ui, cx, ctx);
        return;
    }
    if two {
        w::two_panes(
            ui,
            width,
            0.34,
            cx,
            |ui, cx| list(ui, cx, ctx),
            |ui, cx| detail(ui, cx, ctx),
        );
    } else if cx.m.admin.open.is_some() && cx.f.adm_detail {
        if w::quiet(ui, p, t(l, "app.common.back")).clicked() {
            cx.f.adm_detail = false;
        }
        detail(ui, cx, ctx);
    } else {
        list(ui, cx, ctx);
    }
}

fn list(ui: &mut Ui, cx: &mut Ctx, ctx: &egui::Context) {
    let (p, l) = (cx.p, cx.l);
    let n = cx.m.admin.sessions.len();
    w::section(
        ui,
        p,
        t(l, "app.adm.sessions"),
        &if n > 0 { n.to_string() } else { String::new() },
        |_| {},
        |ui| {
            if n == 0 {
                if w::empty(
                    ui,
                    p,
                    t(l, "app.adm.none"),
                    t(l, "app.adm.none.hint"),
                    Some(t(l, "app.adm.new")),
                ) {
                    cx.m.admin.modal = Some(Modal::Create {
                        title: String::new(),
                        public: true,
                        max: 8,
                        password: String::new(),
                        from: From::Empty,
                        world: String::new(),
                        mission: String::new(),
                    });
                }
                return;
            }
            let rows = cx.m.admin.sessions.clone();
            let gates: BTreeMap<String, (bool, bool)> = cx.m.admin.data.iter().filter_map(|(k, d)| d.gate.as_ref().map(|g| (k.clone(), (g.locked, g.allow_list)))).collect();
            let base = cx.m.admin.conn.as_ref().map(|c| c.base.clone()).unwrap_or_default();
            let now = crate::core::paths::now_ms();
            for (i, s) in rows.iter().enumerate() {
                let sel = cx.m.admin.open.as_deref() == Some(s.id.as_str());
                let title = if s.title.is_empty() {
                    s.id.clone()
                } else {
                    plain(&s.title)
                };
                let missing = crate::core::mods::add_required("", &s.required, &cx.m.found).1;
                let terrain_ok = terrain_installed(&cx.m.terrains, &s.world);
                let says = join_sentence(l, s, terrain_ok, &title);
                let mut join = false;
                let r = w::row(ui, p, i == 0, |ui| {
                    let jw = w::text_width(ui, t(l, "app.adm.join"), egui::FontId::proportional(w::T_BLOCK)) + 28.0;
                    let full = ui.available_width();
                    let (rect, resp) = ui.allocate_exact_size(
                        egui::vec2((full - jw - w::S2).max(80.0), 54.0),
                        egui::Sense::click(),
                    );
                    let bt = egui::Rect::from_min_size(egui::pos2(rect.right() + w::S2, rect.center().y - w::CTL_SM / 2.0), egui::vec2(jw, w::CTL_SM));
                    resp.widget_info(|| {
                        egui::WidgetInfo::selected(egui::Role::Button, true, sel, &title)
                    });
                    // The whole row, Join included: a band that stopped short of the button read as
                    // a second, narrower box inside the row.
                    if sel || resp.hovered() {
                        ui.painter().rect_filled(
                            rect.union(bt).expand2(egui::vec2(w::S2, 2.0)),
                            egui::CornerRadius::same(4),
                            c(p.sunken),
                        );
                    }
                    let jr = ui.put(bt, egui::Button::new(RichText::new(t(l, "app.adm.join")).size(w::T_BLOCK)).min_size(egui::vec2(jw, w::CTL_SM)));
                    let jr = if s.has_password { jr.on_hover_text(format!("{} {}", says, t(l, "app.adm.join.password"))) } else { jr.on_hover_text(says.as_str()) };
                    join = jr.clicked();
                    ui.painter().text(
                        rect.left_top() + egui::vec2(0.0, 2.0),
                        egui::Align2::LEFT_TOP,
                        &title,
                        semibold(w::T_BODY),
                        c(p.ink),
                    );
                    let (sub, who) = row_lines(l, s, &missing, terrain_ok, now);
                    // Who may come in: the session's own list when it is loaded (fresher after a change), else the row.
                    let (lk, ls) = gates.get(&s.id).copied().unwrap_or((s.locked, s.allow_list));
                    let who = match crate::core::access::mark(lk, ls) {
                        Some(k) => format!("{} · {}", who, t(l, k)),
                        None => who,
                    };
                    let font = egui::FontId::proportional(w::T_LABEL);
                    let g1 = ui.painter().layout_no_wrap(sub, font.clone(), c(p.ink_3));
                    let g2 = ui.painter().layout_no_wrap(who, font, c(if missing.is_empty() { p.ink_3 } else { p.warn }));
                    let clip = ui.painter().with_clip_rect(rect);
                    clip.galley(rect.left_top() + egui::vec2(0.0, 21.0), g1, c(p.ink_3));
                    clip.galley(rect.left_top() + egui::vec2(0.0, 37.0), g2, c(p.ink_3));
                    resp.clicked()
                });
                if join {
                    match crate::core::admin::invite(&base, &s.code) {
                        Some(inv) if !s.has_password => cx.out.push(Action::Join { input: inv, password: String::new(), seat: cx.m.admin.seat_for(&s.id) }),
                        Some(inv) => {
                            // The password is typed on the Play page, with the invite already there.
                            cx.f.play_kind = super::PlayKind::Join;
                            cx.f.join_input = inv;
                            cx.out.push(Action::Go(super::Page::Play));
                        }
                        None => {}
                    }
                }
                if r {
                    cx.m.admin.open = Some(s.id.clone());
                    cx.f.adm_detail = true;
                    cx.m.admin.load(ctx, &s.id);
                }
            }
        },
    );
}

/// Whether this PC has the terrain a session is on (no terrain said: nothing to lack).
pub fn terrain_installed(terrains: &[crate::core::mods::Terrain], world: &str) -> bool {
    world.is_empty() || terrains.iter().any(|t| t.world.eq_ignore_ascii_case(world))
}

/// What Join from the app does, in one sentence: on which terrain Arma starts, or why it cannot yet.
pub fn join_sentence(l: usize, s: &admin::Session, terrain_ok: bool, title: &str) -> String {
    if s.world.is_empty() {
        tf(l, "app.adm.join.says.noWorld", &[title])
    } else if !terrain_ok {
        let m = if s.terrain_mod.is_empty() { s.world.clone() } else { s.terrain_mod.clone() };
        tf(l, "app.adm.join.says.missing", &[&s.world, &m])
    } else {
        tf(l, "app.adm.join.says", &[&s.world, title])
    }
}

/// The two lines under a session's title: host, visibility, players (and who), terrain, age; then
/// what it asks of players and what this PC lacks.
pub fn row_lines(l: usize, s: &admin::Session, missing: &[String], terrain_ok: bool, now: i64) -> (String, String) {
    let on: Vec<&str> = s.players.iter().filter(|x| x.connected).map(|x| x.name.as_str()).collect();
    let mut a = Vec::new();
    if !s.host_name.is_empty() {
        a.push(tf(l, "app.adm.row.host", &[&plain(&s.host_name)]));
    }
    a.push(t(l, if s.public { "app.host.public" } else { "app.host.private" }).to_string());
    let mut players = format!("{} / {}", on.len(), s.max_players);
    if !on.is_empty() {
        let names: Vec<String> = on.iter().take(3).map(|n| plain(n)).collect();
        players = format!("{} ({}{})", players, names.join(", "), if on.len() > 3 { ", …" } else { "" });
    }
    a.push(players);
    if !s.world.is_empty() {
        a.push(if terrain_ok { s.world.clone() } else { tf(l, "app.adm.row.noTerrain", &[&s.world]) });
    }
    // Last activity (an op or a member seen), else when it was made.
    if let Some(age) = super::pages::when(l, now, s.last_at.max(s.created_at)) {
        a.push(age);
    }
    let b = if s.required.is_empty() {
        t(l, "app.adm.row.noMods").to_string()
    } else if missing.is_empty() {
        tn(l, "app.adm.row.modsOk", s.required.len(), &[])
    } else {
        let names: Vec<String> = missing.iter().take(3).map(|n| plain(n)).collect();
        tf(l, if s.enforce { "app.adm.row.modsMissingStrict" } else { "app.adm.row.modsMissing" }, &[&names.join(", ")])
    };
    let b = if s.has_password { format!("{} · {}", b, t(l, "app.adm.row.password")) } else { b };
    (a.join(" · "), b)
}

fn tab_label(l: usize, tb: Tab) -> &'static str {
    match tb {
        Tab::Members => t(l, "app.adm.tab.members"),
        Tab::Branches => t(l, "app.adm.tab.branches"),
        Tab::Versions => t(l, "app.adm.tab.versions"),
        Tab::Activity => t(l, "app.adm.tab.activity"),
        Tab::Settings => t(l, "app.adm.tab.settings"),
        Tab::Access => t(l, "app.adm.tab.access"),
    }
}

fn detail(ui: &mut Ui, cx: &mut Ctx, ctx: &egui::Context) {
    let (p, l) = (cx.p, cx.l);
    let Some(sid) = cx.m.admin.open.clone() else {
        w::section(
            ui,
            p,
            t(l, "app.adm.session"),
            "",
            |_| {},
            |ui| {
                w::empty(ui, p, t(l, "app.adm.pick"), t(l, "app.adm.pick.hint"), None);
            },
        );
        return;
    };
    if !cx.m.admin.data.contains_key(&sid)
        && !cx.m.admin.pending.contains_key(&View::Session)
        && !cx.m.admin.fixture
    {
        cx.m.admin.data.insert(sid.clone(), SessionData::default());
        cx.m.admin.load(ctx, &sid);
    }
    let admin = cx.m.admin.is_admin();
    let sess = cx.m.admin.sessions.iter().find(|s| s.id == sid).cloned();
    let title = sess
        .as_ref()
        .map(|s| {
            if s.title.is_empty() {
                s.id.clone()
            } else {
                plain(&s.title)
            }
        })
        .unwrap_or_else(|| sid.clone());
    let busy = cx.m.admin.pending.contains_key(&View::Act);
    // The id, then who can see the session: the same word as in the list.
    let mut meta = match sess.as_ref() {
        Some(s) => format!("{} · {}", sid, t(l, if s.public { "app.host.public" } else { "app.host.private" })),
        None => sid.clone(),
    };
    if let Some(k) = cx.m.admin.data.get(&sid).and_then(|d| d.gate.as_ref()).and_then(|g| crate::core::access::mark(g.locked, g.allow_list)) {
        meta = format!("{} · {}", meta, t(l, k));
    }
    w::section_head(ui, p, &title, &meta, |ui| {
        if admin {
            if w::button(ui, p, t(l, "app.adm.close"), w::Kind::Danger, !busy, true).clicked() {
                cx.m.admin.modal = Some(Modal::Close {
                    title: title.clone(),
                });
            }
            if w::small(ui, p, t(l, "app.adm.saveVersion"), !busy).clicked() {
                cx.m.admin.modal = Some(Modal::SaveVersion {
                    label: String::new(),
                });
            }
            // The whole session in one file, for "Import session" here or on another server.
            // Small, like Save version and Close session beside it: one height for the header's buttons.
            if w::small(ui, p, t(l, "app.export.go"), cx.m.busy.is_none()).on_hover_text(t(l, "app.export.go.hint")).clicked() {
                if let Some(conn) = cx.m.admin.conn.clone() {
                    cx.m.admin.export = None;
                    cx.out.push(Action::SessionExport { base: conn.base.clone(), auth: conn.auth.clone(), sid: sid.clone(), title: title.clone(), kind: admin::Export::Backup });
                }
            }
        }
    });
    export_notice(ui, cx);
    // What Join from the app does with this session, before anyone clicks it.
    if let Some(s) = sess.as_ref() {
        let ok = terrain_installed(&cx.m.terrains, &s.world);
        w::notice(ui, p, if ok { Tone::Info } else { Tone::Warn }, &join_sentence(l, s, ok, &title), None);
        ui.add_space(w::S3);
    }
    let data = cx.m.admin.data.get(&sid);
    let gone = data.map(|d| d.gone).unwrap_or(false);
    let git = data.and_then(|d| d.git.clone());
    let act = data.map(|d| d.act.clone()).unwrap_or_default();
    let settings = data.and_then(|d| d.settings.clone());
    let gate = data.and_then(|d| d.gate.clone());
    let gate_shown = gate.is_some() && crate::core::access::offers(cx.m.admin.me.as_ref().map(|m| m.role.as_str()).unwrap_or(""), false).see;
    w::section_body(ui, p, |ui| {
        if gone {
            w::empty(ui, p, t(l, "app.adm.gone"), t(l, "app.adm.gone.hint"), None);
            return;
        }
        let Some(g) = git else {
            w::row(ui, p, true, |ui| {
                ui.horizontal(|ui| {
                    ui.add(egui::Spinner::new().size(12.0).color(c(p.ink_2)));
                    w::note(ui, p, t(l, "app.adm.loading"));
                });
            });
            return;
        };
        if let Some(s) = sess.as_ref() {
            let code = s.code.clone();
            let mut copy = false;
            let mut rename = false;
            let on = g.players.iter().filter(|x| x.connected).count();
            // The name in the list. The admin key renames it here; the game's host renames it from Eden.
            w::data_row(ui, p, true, t(l, "app.adm.name"), &title, false, |ui| {
                if admin {
                    let r = w::quiet(ui, p, t(l, "app.adm.rename"));
                    let spoken = format!("{}: {}", t(l, "app.adm.rename"), title);
                    r.widget_info(|| egui::WidgetInfo::labeled(egui::Role::Button, !busy, &spoken));
                    rename = r.clicked() && !busy;
                }
            });
            if rename {
                cx.m.admin.modal_err = None;
                cx.m.admin.modal = Some(Modal::Rename { title: if s.title.is_empty() { String::new() } else { plain(&s.title) } });
            }
            w::data_row(ui, p, false, t(l, "app.adm.code"), &code, true, |ui| {
                copy = w::quiet(ui, p, t(l, "app.common.copy")).clicked()
            });
            if copy {
                ui.ctx().copy_text(code);
                cx.m.toast = Some(super::model::Toast::new(t(l, "app.common.copied"), false));
            }
            w::data_row(
                ui,
                p,
                false,
                t(l, "app.adm.players"),
                &format!("{} / {}", on, s.max_players),
                true,
                |_| {},
            );
            console_row(ui, cx, &sid, &g, admin);
        }
        w::row(ui, p, sess.is_none(), |ui| {
            let mut tabs = vec![
                (Tab::Members, tab_label(l, Tab::Members)),
                (Tab::Branches, tab_label(l, Tab::Branches)),
                (Tab::Versions, tab_label(l, Tab::Versions)),
                (Tab::Activity, tab_label(l, Tab::Activity)),
            ];
            if admin && settings.is_some() {
                tabs.push((Tab::Settings, tab_label(l, Tab::Settings)));
            }
            if gate_shown {
                tabs.push((Tab::Access, tab_label(l, Tab::Access)));
            }
            if !tabs.iter().any(|(x, _)| *x == cx.m.admin.tab) {
                cx.m.admin.tab = Tab::Members;
            }
            w::segmented(ui, p, &mut cx.m.admin.tab, &tabs);
        });
        let ctx2 = ctx.clone();
        match cx.m.admin.tab {
            Tab::Members => members(ui, cx, &sid, &g, admin, busy, &ctx2),
            Tab::Branches => branches(ui, cx, &g, admin, busy),
            Tab::Versions => versions(ui, cx, &sid, &g, admin, busy, &ctx2),
            Tab::Activity => activity(ui, cx, &act),
            Tab::Settings => settings_tab(ui, cx, settings.as_ref()),
            Tab::Access => access_tab(ui, cx, &sid, &g, busy, &ctx2),
        }
    });
}

fn members(
    ui: &mut Ui,
    cx: &mut Ctx,
    sid: &str,
    g: &admin::Git,
    admin: bool,
    busy: bool,
    ctx: &egui::Context,
) {
    let (p, l) = (cx.p, cx.l);
    if g.players.is_empty() {
        w::empty(
            ui,
            p,
            t(l, "app.adm.noMembers"),
            t(l, "app.adm.noMembers.hint"),
            None,
        );
        kept_out(ui, cx, sid, busy);
        return;
    }
    // A moderator leaves a session admin alone, as the server does.
    let moderator = cx.m.admin.me.as_ref().map(|m| m.role == "moderator").unwrap_or(false);
    let mut role_set: Option<(String, String)> = None;
    let marks = cx.m.admin.data.get(sid).and_then(|d| d.people.clone());
    let mut forget: Option<(String, String)> = None;
    for pl in &g.players {
        let name = plain(&pl.name);
        let mark = marks.as_ref().and_then(|m| m.get(&pl.client_id)).cloned();
        w::row(ui, p, false, |ui| {
            ui.horizontal(|ui| {
                ui.spacing_mut().item_spacing.x = w::S2;
                w::dot(
                    ui,
                    p,
                    if pl.connected {
                        Tone::Ok
                    } else {
                        Tone::Neutral
                    },
                );
                ui.add(
                    egui::Label::new(RichText::new(&name).color(c(if pl.connected {
                        p.ink
                    } else {
                        p.ink_3
                    })))
                    .truncate(),
                );
                if !pl.branch.is_empty() && pl.branch != "main" {
                    w::badge(ui, p, &plain(&pl.branch), Tone::Neutral);
                }
                // The server's mark: new here, seen before, or a known id that came without its proof.
                if let Some(mk) = mark.as_ref() {
                    let (word, warn) = mk.word();
                    let hint = match word {
                        "app.people.new" => "app.people.new.hint",
                        "app.people.verified" => "app.people.verified.hint",
                        "app.people.unverified" => "app.people.unverified.hint",
                        _ => "app.people.known.hint",
                    };
                    let mut tip = t(l, hint).to_string();
                    if !mk.protected && !mk.person.is_empty() && mk.status != "unverified" {
                        tip = format!("{} {}", tip, t(l, "app.people.unprotected.hint"));
                    }
                    if !mk.note.is_empty() {
                        tip = format!("{} {}", tip, tf(l, "app.people.note", &[&plain(&mk.note)]));
                    }
                    w::badge(ui, p, t(l, word), if warn { Tone::Warn } else { Tone::Neutral }).on_hover_text(tip);
                }
                ui.with_layout(Layout::right_to_left(egui::Align::Center), |ui| {
                    ui.spacing_mut().item_spacing.x = w::S2;
                    if let Some(person) = mark.as_ref().map(|m| m.person.clone()).filter(|p| admin && !p.is_empty()) {
                        let r = w::quiet(ui, p, t(l, "app.people.forget"));
                        let spoken = format!("{}: {}", t(l, "app.people.forget"), name);
                        r.widget_info(|| egui::WidgetInfo::labeled(egui::Role::Button, !busy, &spoken));
                        if r.clicked() && !busy {
                            forget = Some((person, name.clone()));
                        }
                    }
                    if admin && pl.role != "host" && !(moderator && pl.role == "admin") {
                        if w::quiet(ui, p, t(l, "app.adm.remove")).clicked() && !busy {
                            cx.m.admin.modal = Some(Modal::Kick {
                                cid: pl.client_id.clone(),
                                name: name.clone(),
                            });
                        }
                        let mut r = pl.role.clone();
                        let combo = egui::ComboBox::from_id_salt(("role", &pl.client_id))
                            .selected_text(role_word(l, &r))
                            .width(110.0)
                            .show_ui(ui, |ui| {
                                for x in admin::ROLES.iter().skip(1) {
                                    ui.selectable_value(&mut r, x.to_string(), role_word(l, x));
                                }
                            });
                        let spoken = format!("{}: {}", name, role_word(l, &pl.role));
                        combo.response.widget_info(|| egui::WidgetInfo::labeled(egui::Role::ComboBox, true, &spoken));
                        if r != pl.role && !busy {
                            role_set = Some((pl.client_id.clone(), r));
                        }
                    } else {
                        w::badge(ui, p, role_word(l, &pl.role), Tone::Neutral);
                    }
                });
            });
        });
    }
    if let Some((id, name)) = forget {
        cx.m.admin.modal_err = None;
        cx.m.admin.modal = Some(Modal::Forget { id, name });
    }
    if let Some((cid, role)) = role_set {
        cx.m.admin.act(
            ctx,
            "role",
            "/admin/api/role",
            Value::Obj(
                Obj::new()
                    .with("sessionId", sid)
                    .with("clientId", cid.as_str())
                    .with("role", role.as_str()),
            ),
        );
    }
    kept_out(ui, cx, sid, busy);
}

/// Who a kick keeps out of this session, and the way to let each one back.
fn kept_out(ui: &mut Ui, cx: &mut Ctx, sid: &str, busy: bool) {
    let (p, l) = (cx.p, cx.l);
    let bans = cx.m.admin.data.get(sid).and_then(|d| d.bans.clone()).unwrap_or_default();
    if bans.is_empty() {
        return;
    }
    ui.add_space(w::S3);
    w::label(ui, p, t(l, "app.adm.bans"));
    w::hint(ui, p, t(l, "app.adm.bans.sub"));
    let now = crate::core::paths::now_ms();
    for b in &bans {
        let name = plain(if b.name.is_empty() { &b.client_id } else { &b.name });
        let by = match b.by_role.as_str() {
            "host" => tf(l, "app.adm.bans.by.host", &[&plain(&b.by_name)]),
            "admin" => tf(l, "app.adm.bans.by.admin", &[&plain(&b.by_name)]),
            "owner" => t(l, "app.adm.bans.by.owner").to_string(),
            "server-admin" | "moderator" => tf(l, "app.adm.bans.by.server", &[&plain(&b.by_name)]),
            _ => t(l, "app.adm.bans.by.unknown").to_string(),
        };
        w::row(ui, p, false, |ui| {
            ui.horizontal(|ui| {
                ui.spacing_mut().item_spacing.x = w::S2;
                // The button first, from the right: a long name is cut, never the way back in.
                ui.with_layout(Layout::right_to_left(egui::Align::Center), |ui| {
                    let ok = !busy && b.can_lift;
                    let r = w::small(ui, p, t(l, "app.adm.unban"), ok);
                    let spoken = format!("{}: {}", t(l, "app.adm.unban"), name);
                    r.widget_info(|| egui::WidgetInfo::labeled(egui::Role::Button, ok, &spoken));
                    let r = if b.can_lift { r } else { r.on_disabled_hover_text(t(l, "app.adm.unban.notYours")) };
                    if r.clicked() && ok {
                        cx.m.admin.modal_err = None;
                        cx.m.admin.modal = Some(Modal::Unban { cid: b.client_id.clone(), name: name.clone() });
                    }
                    ui.with_layout(Layout::left_to_right(egui::Align::Center), |ui| {
                        ui.vertical(|ui| {
                            ui.add(egui::Label::new(RichText::new(&name).color(c(p.ink))).truncate());
                            let line = tf(l, "app.adm.bans.row", &[&super::pages::left(l, b.until - now), &by]);
                            ui.add(egui::Label::new(RichText::new(line).size(w::T_LABEL).color(c(p.ink_3))).truncate());
                        });
                    });
                });
            });
        });
    }
}

/// "Manage in the console": with the admin key, the console opened on this session (it asks for the
/// key itself: the key never goes into the address). A host or session admin through this app's seat
/// gets their console pass from the game: the app does not make one.
fn console_row(ui: &mut Ui, cx: &mut Ctx, sid: &str, g: &admin::Git, admin: bool) {
    let (p, l) = (cx.p, cx.l);
    let base = cx.m.admin.conn.as_ref().map(|c| c.base.clone()).unwrap_or_default();
    let seat_role = cx.m.admin.seat_for(sid).and_then(|st| g.players.iter().find(|x| x.client_id == st.client_id).map(|x| x.role.clone()));
    let privileged = matches!(seat_role.as_deref(), Some("host") | Some("admin"));
    if !admin && !privileged {
        return;
    }
    let mut open = false;
    w::row(ui, p, false, |ui| {
        ui.horizontal_wrapped(|ui| {
            ui.spacing_mut().item_spacing.x = w::S2;
            if admin {
                open = w::secondary(ui, p, t(l, "app.adm.console"), true).on_hover_text(t(l, "app.adm.console.hint")).clicked();
            }
        });
        if !admin {
            w::hint(ui, p, t(l, "app.adm.console.pass"));
        }
    });
    if open {
        match crate::core::console::console_session_url(&base, sid) {
            Some(u) => cx.out.push(Action::OpenConsole(u)),
            None => cx.m.toast = Some(super::model::Toast::new(tf(l, "app.err.cannotOpen", &["/admin/"]), true)),
        }
    }
}

fn role_word(l: usize, r: &str) -> &'static str {
    match r {
        "host" => t(l, "app.adm.role.host"),
        "admin" => t(l, "app.adm.role.admin"),
        "editor" => t(l, "app.adm.role.editor"),
        "viewer" => t(l, "app.adm.role.viewer"),
        _ => t(l, "app.adm.role.member"),
    }
}

fn branches(ui: &mut Ui, cx: &mut Ctx, g: &admin::Git, admin: bool, busy: bool) {
    let (p, l) = (cx.p, cx.l);
    w::row(ui, p, false, |ui| {
        ui.horizontal_wrapped(|ui| {
            w::note(ui, p, t(l, "app.adm.branch.switch"));
            if admin {
                ui.with_layout(Layout::right_to_left(egui::Align::Center), |ui| {
                    if w::small(ui, p, t(l, "app.adm.branch.new"), !busy).clicked() {
                        cx.m.admin.modal = Some(Modal::NewBranch {
                            name: String::new(),
                            from: "main".into(),
                        });
                    }
                });
            }
        });
    });
    for b in &g.branches {
        let on: Vec<String> = g
            .players
            .iter()
            .filter(|x| x.branch == b.name || (x.branch.is_empty() && b.name == "main"))
            .map(|x| plain(&x.name))
            .collect();
        w::row(ui, p, false, |ui| {
            ui.horizontal(|ui| {
                ui.spacing_mut().item_spacing.x = w::S2;
                ui.label(
                    RichText::new(plain(&b.name))
                        .font(semibold(w::T_BODY))
                        .color(c(p.ink)),
                );
                if b.merged {
                    w::badge(ui, p, t(l, "app.adm.branch.merged"), Tone::Neutral);
                }
                if !b.parent.is_empty() {
                    w::hint(
                        ui,
                        p,
                        &tf(
                            l,
                            "app.adm.branch.from",
                            &[&plain(&b.parent), &b.commits.to_string()],
                        ),
                    );
                }
                ui.with_layout(Layout::right_to_left(egui::Align::Center), |ui| {
                    ui.spacing_mut().item_spacing.x = w::S2;
                    if admin && b.name != "main" {
                        if w::quiet(ui, p, t(l, "app.adm.branch.delete")).clicked() && !busy {
                            cx.m.admin.modal = Some(Modal::DeleteBranch {
                                name: b.name.clone(),
                            });
                        }
                        if !b.merged
                            && !b.parent.is_empty()
                            && w::small(
                                ui,
                                p,
                                &tf(l, "app.adm.branch.merge", &[&plain(&b.parent)]),
                                !busy,
                            )
                            .clicked()
                        {
                            cx.m.admin.modal = Some(Modal::Merge {
                                from: b.name.clone(),
                                into: b.parent.clone(),
                                conflicts: Vec::new(),
                                by_id: Vec::new(),
                                by_kind: Vec::new(),
                            });
                        }
                    }
                });
            });
            if !on.is_empty() {
                w::hint(ui, p, &tf(l, "app.adm.branch.on", &[&on.join(", ")]));
            }
        });
    }
}

fn versions(
    ui: &mut Ui,
    cx: &mut Ctx,
    sid: &str,
    g: &admin::Git,
    admin: bool,
    busy: bool,
    ctx: &egui::Context,
) {
    let (p, l) = (cx.p, cx.l);
    exports(ui, cx, sid, admin);
    if g.snapshots.is_empty() {
        w::empty(
            ui,
            p,
            t(l, "app.adm.noVersions"),
            t(l, "app.adm.noVersions.hint"),
            None,
        );
        return;
    }
    // A server clock ahead of this PC's reads as "just now" (pages::when).
    let now = crate::core::paths::now_ms();
    for s in g.snapshots.iter().rev() {
        let label = if s.label.is_empty() {
            format!("rev {}", s.revision)
        } else {
            plain(&s.label)
        };
        w::row(ui, p, false, |ui| {
            ui.horizontal(|ui| {
                ui.spacing_mut().item_spacing.x = w::S2;
                ui.add(egui::Label::new(RichText::new(&label).color(c(p.ink))).truncate());
                w::hint(
                    ui,
                    p,
                    &[format!("rev {}", s.revision), super::pages::ago_pub(l, now, s.created_at), plain(&s.by_name)]
                        .into_iter()
                        .filter(|x| !x.is_empty())
                        .collect::<Vec<_>>()
                        .join(" · "),
                );
                ui.with_layout(Layout::right_to_left(egui::Align::Center), |ui| {
                    ui.spacing_mut().item_spacing.x = w::S2;
                    if admin && w::small(ui, p, t(l, "app.adm.restore"), !busy).clicked() {
                        cx.m.admin.modal = Some(Modal::Restore {
                            id: s.id.clone(),
                            label: label.clone(),
                            shrinks: None,
                        });
                    }
                    if w::quiet(ui, p, t(l, "app.adm.compare")).clicked() {
                        cx.m.admin.modal = Some(Modal::Diff {
                            label: label.clone(),
                            diff: None,
                        });
                        cx.m.admin.diff(ctx, sid, &s.id);
                    }
                });
            });
        });
    }
}

/// "Copies": the mission for Eden, the history as a page, a backup the server can import back.
/// History and backup need the admin token; a join code only gets the mission.
fn exports(ui: &mut Ui, cx: &mut Ctx, sid: &str, admin: bool) {
    let (p, l) = (cx.p, cx.l);
    let Some(conn) = cx.m.admin.conn.clone() else { return };
    let title = cx.m.admin.sessions.iter().find(|s| s.id == sid).map(|s| s.title.clone()).unwrap_or_default();
    let busy = cx.m.busy.is_some();
    w::row(ui, p, false, |ui| {
        ui.horizontal_wrapped(|ui| {
            ui.spacing_mut().item_spacing.x = w::S2;
            ui.label(RichText::new(t(l, "app.adm.export")).size(w::T_BLOCK).color(c(p.ink_2)));
            for kind in admin::Export::ALL {
                // The whole-session file has its own button by the session's name.
                if (kind.needs_admin() && !admin) || kind == admin::Export::Backup {
                    continue;
                }
                let (label, tip) = match kind {
                    admin::Export::Mission => ("app.adm.export.mission", "app.adm.export.mission.hint"),
                    admin::Export::History => ("app.adm.export.history", "app.adm.export.history.hint"),
                    admin::Export::Backup => ("app.adm.export.backup", "app.adm.export.backup.hint"),
                };
                if w::small(ui, p, t(l, label), !busy).on_hover_text(t(l, tip)).clicked() {
                    cx.m.admin.export = None;
                    cx.out.push(Action::SessionExport {
                        base: conn.base.clone(),
                        auth: conn.auth.clone(),
                        sid: sid.to_string(),
                        title: title.clone(),
                        kind,
                    });
                }
            }
        });
    });
}

/// The last export's outcome, above the tabs: Export session sits in the header, so its "saved,
/// Open folder" must show whichever tab is open.
fn export_notice(ui: &mut Ui, cx: &mut Ctx) {
    let (p, l) = (cx.p, cx.l);
    match cx.m.admin.export.clone() {
        Some(Ok(file)) => {
            let text = tf(l, "app.adm.export.done", &[&file.to_string_lossy()]);
            if w::notice(ui, p, Tone::Ok, &text, Some(t(l, "app.adm.export.open"))) {
                if let Some(dir) = file.parent() {
                    cx.out.push(Action::OpenFolder(dir.to_path_buf()));
                }
            }
        }
        Some(Err(e)) => {
            if w::notice(ui, p, Tone::Bad, &e, Some(t(l, "app.common.dismiss"))) {
                cx.m.admin.export = None;
            }
        }
        None => {}
    }
}

fn activity(ui: &mut Ui, cx: &mut Ctx, act: &[admin::ActGroup]) {
    let (p, l) = (cx.p, cx.l);
    if act.is_empty() {
        w::empty(
            ui,
            p,
            t(l, "app.adm.noActivity"),
            t(l, "app.adm.noActivity.hint"),
            None,
        );
        return;
    }
    // An op stamped by the game carries its clock, not a date: no age is shown for it (pages::when).
    let now = crate::core::paths::now_ms();
    for a in act.iter().take(80) {
        w::data_row(
            ui,
            p,
            false,
            &plain(&a.text),
            &super::pages::ago_pub(l, now, a.last_at),
            false,
            |_| {},
        );
    }
}

fn settings_tab(ui: &mut Ui, cx: &mut Ctx, st: Option<&admin::SessionSettings>) {
    let (p, l) = (cx.p, cx.l);
    let Some(st) = st.cloned() else { return };
    let yes = |b: bool| {
        if b {
            t(l, "app.common.yes")
        } else {
            t(l, "app.common.no")
        }
    };
    w::data_row(
        ui,
        p,
        false,
        t(l, "app.adm.set.visibility"),
        if st.visibility == "public" {
            t(l, "app.adm.set.public")
        } else {
            t(l, "app.adm.set.private")
        },
        false,
        |_| {},
    );
    w::data_row(
        ui,
        p,
        false,
        t(l, "app.adm.set.max"),
        &st.max_players.to_string(),
        false,
        |_| {},
    );
    w::data_row(
        ui,
        p,
        false,
        t(l, "app.adm.set.password"),
        yes(st.has_password),
        false,
        |_| {},
    );
    w::data_row(
        ui,
        p,
        false,
        t(l, "app.adm.set.strict"),
        yes(st.strict_locks),
        false,
        |_| {},
    );
    if let Some(r) = st.editors_restore {
        w::data_row(ui, p, false, t(l, "app.adm.set.restore"), yes(r), false, |_| {});
    }
    w::data_row(
        ui,
        p,
        false,
        t(l, "app.adm.set.init"),
        yes(st.allow_init),
        false,
        |_| {},
    );
    let cc = match st.compat_code.as_str() {
        "off" => t(l, "app.adm.set.compat.off"),
        "all" => t(l, "app.adm.set.compat.all"),
        _ => t(l, "app.adm.set.compat.reviewed"),
    };
    w::data_row(ui, p, false, t(l, "app.adm.set.compat"), cc, false, |_| {});
    w::row(ui, p, false, |ui| {
        if w::secondary(ui, p, t(l, "app.adm.set.edit"), true).clicked() {
            cx.m.admin.modal = Some(Modal::Settings {
                st: st.clone(),
                password: String::new(),
                clear: false,
            });
        }
    });
}

/// The dialogs: one at a time, Escape or a click outside cancels, the confirm button waits for the server.
fn modal(ui: &mut Ui, cx: &mut Ctx, ctx: &egui::Context) {
    let (p, l) = (cx.p, cx.l);
    let Some(mut m) = cx.m.admin.modal.take() else {
        return;
    };
    let sid = cx.m.admin.open.clone().unwrap_or_default();
    let busy = cx.m.admin.pending.contains_key(&View::Act);
    let err = cx.m.admin.modal_err.clone();
    let mut close = false;
    let mut go: Option<(&'static str, &'static str, Value)> = None;
    let mut create: Option<(String, bool, u32, String, String, Option<(String, String, String)>)> = None;
    let mut pick = false;
    let mut host_mission: Option<(String, String, bool, u32, String)> = None;
    let mut import: Option<(std::path::PathBuf, Mode, bool)> = None;
    let frame = Frame::new()
        .fill(c(p.surface))
        .stroke(egui::Stroke::new(1.0, c(p.rule_2)))
        .corner_radius(egui::CornerRadius::same(crate::gen::theme::RADIUS_MD as u8))
        .inner_margin(Margin::same(20));
    let resp = egui::Modal::new(egui::Id::unique("adm-modal"))
        .frame(frame)
        .show(ctx, |ui| {
            ui.set_width(460.0f32.min(cx.width));
            ui.spacing_mut().item_spacing.y = w::S3;
            let title = |ui: &mut Ui, s: &str| {
                ui.label(
                    RichText::new(s)
                        .font(semibold(crate::gen::theme::TYPE_TITLE))
                        .color(c(p.ink)),
                );
            };
            let replace_label: String;
            let access_label: String;
            let mut confirm: Option<(&str, w::Kind, bool)> = None;
            match &mut m {
                Modal::Create {
                    title: tt,
                    public,
                    max,
                    password,
                    from,
                    world,
                    mission,
                } => {
                    title(ui, t(l, "app.adm.new"));
                    w::label(ui, p, t(l, "app.adm.new.from"));
                    w::segmented(
                        ui,
                        p,
                        from,
                        &[
                            (From::Empty, t(l, "app.adm.new.from.empty")),
                            (From::Terrain, t(l, "app.adm.new.from.terrain")),
                            (From::Mission, t(l, "app.adm.new.from.mission")),
                            (From::File, t(l, "app.adm.new.from.file")),
                        ],
                    );
                    let mut tmod = String::new();
                    match *from {
                        From::Terrain => {
                            let terrains = cx.m.terrains.clone();
                            let cur = terrains.iter().find(|x| x.world == *world).cloned();
                            let shown = cur.as_ref().map(|x| if x.label.is_empty() || x.label == "Arma 3" { x.world.clone() } else { format!("{}  ·  {}", x.world, x.label) }).unwrap_or_else(|| t(l, "app.adm.new.pickTerrain").to_string());
                            let spoken = format!("{}: {}", t(l, "app.adm.new.from.terrain"), shown);
                            w::combo(ui, "new-world", &shown, ui.available_width(), |ui| {
                                for tr in &terrains {
                                    let text = if tr.label.is_empty() || tr.label == "Arma 3" { tr.world.clone() } else { format!("{}  ·  {}", tr.world, tr.label) };
                                    ui.selectable_value(world, tr.world.clone(), text);
                                }
                            })
                            .widget_info(|| egui::WidgetInfo::labeled(egui::Role::ComboBox, true, &spoken));
                            if let Some(x) = cur.filter(|x| !x.mod_key.is_empty()) {
                                tmod = x.label.clone();
                            }
                        }
                        From::Mission => {
                            let list: Vec<crate::core::missions::Mission> = cx.m.missions.iter().filter(|m| !m.pbo).cloned().collect();
                            let cur = list.iter().find(|m| m.id == *mission).cloned();
                            let shown = cur.as_ref().map(|m| format!("{}  ·  {}", m.name, m.world)).unwrap_or_else(|| t(l, "app.adm.new.pickMission").to_string());
                            let spoken = format!("{}: {}", t(l, "app.adm.new.from.mission"), shown);
                            w::combo(ui, "new-mission", &shown, ui.available_width(), |ui| {
                                if list.is_empty() {
                                    ui.label(RichText::new(t(l, "app.adm.new.noMission")).size(w::T_BLOCK).color(c(p.ink_3)));
                                }
                                for m in &list {
                                    ui.selectable_value(mission, m.id.clone(), format!("{}  ·  {}", m.name, m.world));
                                }
                            })
                            .widget_info(|| egui::WidgetInfo::labeled(egui::Role::ComboBox, true, &spoken));
                            if let Some(m) = &cur {
                                if tt.trim().is_empty() {
                                    *tt = m.name.clone();
                                }
                            }
                        }
                        _ => {}
                    }
                    let mi = cx.m.missions.iter().find(|m| m.id == *mission && *from == From::Mission).map(|m| (m.name.clone(), m.world.clone()));
                    let said = create_sentence(l, *from, world, &tmod, mi.as_ref().map(|(a, b)| (a.as_str(), b.as_str())));
                    w::notice(ui, p, Tone::Info, &said, None);
                    if *from == From::File {
                        confirm = Some((t(l, "app.adm.new.from.file.go"), w::Kind::Primary, true));
                    } else {
                    w::label(ui, p, t(l, "app.host.name"));
                    w::input(ui, tt, t(l, "app.host.namePh"), f32::INFINITY, 64);
                    w::segmented(
                        ui,
                        p,
                        public,
                        &[
                            (false, t(l, "app.host.private")),
                            (true, t(l, "app.host.public")),
                        ],
                    );
                    ui.horizontal(|ui| {
                        let lab = w::label(ui, p, t(l, "app.host.max"));
                        ui.add(egui::DragValue::new(max).range(2..=64)).labelled_by(lab.id);
                    });
                    w::label(ui, p, t(l, "app.host.password"));
                    w::password(ui, password, t(l, "app.host.passwordPh"), f32::INFINITY);
                    if !cx.m.admin.caps.is_empty() || cx.m.admin.is_admin() {
                        w::hint(ui, p, t(l, "app.adm.new.hint"));
                    }
                    confirm = Some(match *from {
                        From::Mission => (t(l, "app.adm.new.from.mission.go"), w::Kind::Primary, mi.is_some()),
                        From::Terrain => (t(l, "app.adm.new.go"), w::Kind::Primary, !world.is_empty()),
                        _ => (t(l, "app.adm.new.go"), w::Kind::Primary, true),
                    });
                    }
                }
                Modal::Kick { name, .. } => {
                    title(ui, &tf(l, "app.adm.remove.title", &[name]));
                    w::note(ui, p, t(l, "app.adm.remove.body"));
                    confirm = Some((t(l, "app.adm.remove"), w::Kind::Danger, true));
                }
                Modal::Unban { name, .. } => {
                    title(ui, &tf(l, "app.adm.unban.title", &[name]));
                    w::note(ui, p, t(l, "app.adm.unban.body"));
                    confirm = Some((t(l, "app.adm.unban"), w::Kind::Primary, true));
                }
                Modal::Close { title: tt } => {
                    title(ui, &tf(l, "app.adm.close.title", &[tt]));
                    w::note(ui, p, t(l, "app.adm.close.body"));
                    confirm = Some((t(l, "app.adm.close"), w::Kind::Danger, true));
                }
                Modal::Import { info, mode, public, .. } => {
                    title(ui, t(l, "app.import.title"));
                    import_preview(ui, cx, info, mode, public);
                    confirm = Some(match mode {
                        Mode::KeepId => (t(l, "app.import.confirm"), w::Kind::Primary, true),
                        Mode::New => (t(l, "app.import.asNew"), w::Kind::Primary, true),
                        Mode::Replace => {
                            let to = cx.m.admin.moves_to(info);
                            let can = to.is_none() || cx.m.admin.caps.iter().any(|f| f == crate::core::session_file::FEATURE_WORLD);
                            replace_label = match to {
                                Some(to) => tf(l, "app.import.replace.goMove", &[&to]),
                                None => tf(l, "app.import.replace.go", &[&replace_name(cx, info)]),
                            };
                            (replace_label.as_str(), w::Kind::Danger, can)
                        }
                    });
                }
                Modal::Rename { title: tt } => {
                    title(ui, t(l, "app.adm.rename.title"));
                    w::input(ui, tt, t(l, "app.adm.rename.ph"), f32::INFINITY, crate::core::console::TITLE_MAX);
                    w::hint(ui, p, t(l, "app.adm.rename.says"));
                    confirm = Some((t(l, "app.adm.rename.go"), w::Kind::Primary, crate::core::console::clean_title(tt).is_some()));
                }
                Modal::Access(q) => {
                    let g = cx.m.admin.data.get(&sid).and_then(|d| d.gate.clone()).unwrap_or_default();
                    let (head, _, go, keeps_out) = crate::ui::access_view::confirm_words(l, false, q, &g);
                    title(ui, &head);
                    let ok = crate::ui::access_view::confirm_body(ui, p, l, false, q, &g, &[]);
                    access_label = go;
                    confirm = Some((access_label.as_str(), if keeps_out { w::Kind::Danger } else { w::Kind::Primary }, ok));
                }
                Modal::Forget { name, .. } => {
                    title(ui, &tf(l, "app.people.forget.title", &[name]));
                    w::note(ui, p, t(l, "app.people.forget.body"));
                    confirm = Some((t(l, "app.people.forget.go"), w::Kind::Danger, true));
                }
                Modal::SaveVersion { label } => {
                    title(ui, t(l, "app.adm.saveVersion"));
                    w::input(ui, label, t(l, "app.adm.versionPh"), f32::INFINITY, 80);
                    confirm = Some((t(l, "app.adm.saveVersion"), w::Kind::Primary, true));
                }
                Modal::Restore { label, shrinks, .. } => {
                    title(ui, &tf(l, "app.adm.restore.title", &[label]));
                    w::note(ui, p, t(l, "app.adm.restore.body"));
                    if let Some(s) = shrinks {
                        w::notice(
                            ui,
                            p,
                            Tone::Warn,
                            &format!("{} {}", t(l, "app.adm.shrinks"), s),
                            None,
                        );
                        confirm = Some((t(l, "app.adm.restore.anyway"), w::Kind::Danger, true));
                    } else {
                        confirm = Some((t(l, "app.adm.restore"), w::Kind::Primary, true));
                    }
                }
                Modal::Diff { label, diff } => {
                    title(ui, &tf(l, "app.adm.diff.title", &[label]));
                    match diff {
                        None => {
                            ui.add(egui::Spinner::new().size(14.0).color(c(p.ink_2)));
                        }
                        Some(Err(e)) => {
                            w::notice(ui, p, Tone::Bad, e, None);
                        }
                        Some(Ok(d)) if d.identical => {
                            w::note(ui, p, t(l, "app.adm.diff.same"));
                        }
                        Some(Ok(d)) => {
                            w::note(
                                ui,
                                p,
                                &tf(
                                    l,
                                    "app.adm.diff.counts",
                                    &[
                                        &d.created.to_string(),
                                        &d.deleted.to_string(),
                                        &d.modified.to_string(),
                                        &d.mission.to_string(),
                                    ],
                                ),
                            );
                            egui::ScrollArea::vertical()
                                .max_height(220.0)
                                .show(ui, |ui| {
                                    for ln in &d.lines {
                                        w::mono(ui, p, ln);
                                    }
                                });
                        }
                    }
                }
                Modal::NewBranch { name, from } => {
                    title(ui, t(l, "app.adm.branch.new"));
                    w::input(ui, name, t(l, "app.adm.branch.namePh"), f32::INFINITY, 40);
                    let ok = admin::branch_name_ok(name.trim());
                    if !name.is_empty() && !ok {
                        w::hint(ui, p, t(l, "app.adm.branch.nameRule"));
                    }
                    let names: Vec<String> =
                        cx.m.admin
                            .data
                            .get(&sid)
                            .and_then(|d| d.git.as_ref())
                            .map(|g| {
                                g.branches
                                    .iter()
                                    .filter(|b| !b.merged)
                                    .map(|b| b.name.clone())
                                    .collect()
                            })
                            .unwrap_or_default();
                    ui.horizontal(|ui| {
                        w::label(ui, p, t(l, "app.adm.branch.base"));
                        let combo = egui::ComboBox::from_id_salt("branch-from")
                            .selected_text(from.as_str())
                            .show_ui(ui, |ui| {
                                for n in names {
                                    ui.selectable_value(from, n.clone(), n);
                                }
                            });
                        let spoken = format!("{}: {}", t(l, "app.adm.branch.base"), from);
                        combo.response.widget_info(|| egui::WidgetInfo::labeled(egui::Role::ComboBox, true, &spoken));
                    });
                    confirm = Some((t(l, "app.adm.branch.create"), w::Kind::Primary, ok));
                }
                Modal::DeleteBranch { name } => {
                    title(ui, &tf(l, "app.adm.branch.deleteTitle", &[name]));
                    w::note(ui, p, t(l, "app.adm.branch.deleteBody"));
                    confirm = Some((t(l, "app.adm.branch.delete"), w::Kind::Danger, true));
                }
                Modal::Merge {
                    from,
                    into,
                    conflicts,
                    by_id,
                    by_kind,
                } => {
                    title(ui, &tf(l, "app.adm.merge.title", &[from, into]));
                    if conflicts.is_empty() {
                        w::note(ui, p, t(l, "app.adm.merge.body"));
                        confirm = Some((t(l, "app.adm.merge.go"), w::Kind::Primary, true));
                    } else {
                        w::notice(
                            ui,
                            p,
                            Tone::Warn,
                            &tf(
                                l,
                                "app.adm.merge.conflicts",
                                &[&conflicts.len().to_string()],
                            ),
                            None,
                        );
                        let mut kinds: Vec<String> =
                            conflicts.iter().map(|c| c.kind_key()).collect();
                        kinds.sort();
                        kinds.dedup();
                        let ours = tf(l, "app.adm.merge.keep", &[into]);
                        let theirs = tf(l, "app.adm.merge.keep", &[from]);
                        for k in kinds {
                            ui.horizontal(|ui| {
                                let cnt = conflicts.iter().filter(|c| c.kind_key() == k).count();
                                w::label(
                                    ui,
                                    p,
                                    &tf(l, "app.adm.merge.all", &[&k, &cnt.to_string()]),
                                );
                                let mut cur =
                                    by_kind.iter().find(|(x, _)| *x == k).map(|(_, s)| *s);
                                if w::segmented(
                                    ui,
                                    p,
                                    &mut cur,
                                    &[
                                        (Some(Side::Ours), ours.as_str()),
                                        (Some(Side::Theirs), theirs.as_str()),
                                    ],
                                ) {
                                    by_kind.retain(|(x, _)| *x != k);
                                    if let Some(s) = cur {
                                        by_kind.push((k.clone(), s));
                                    }
                                }
                            });
                        }
                        egui::ScrollArea::vertical()
                            .max_height(220.0)
                            .show(ui, |ui| {
                                for cf in conflicts.iter() {
                                    ui.add(
                                        egui::Label::new(
                                            RichText::new(plain(&cf.text))
                                                .size(w::T_BLOCK)
                                                .color(c(p.ink)),
                                        )
                                        .wrap(),
                                    );
                                    let mut cur = admin::side_of(cf, by_id, by_kind);
                                    if w::segmented(
                                        ui,
                                        p,
                                        &mut cur,
                                        &[
                                            (Some(Side::Ours), ours.as_str()),
                                            (Some(Side::Theirs), theirs.as_str()),
                                        ],
                                    ) {
                                        by_id.retain(|(x, _)| *x != cf.pick_key());
                                        if let Some(s) = cur {
                                            by_id.push((cf.pick_key(), s));
                                        }
                                    }
                                }
                            });
                        let left = conflicts
                            .iter()
                            .filter(|cf| admin::side_of(cf, by_id, by_kind).is_none())
                            .count();
                        if left > 0 {
                            w::hint(ui, p, &tf(l, "app.adm.merge.left", &[&left.to_string()]));
                        }
                        confirm = Some((t(l, "app.adm.merge.apply"), w::Kind::Primary, left == 0));
                    }
                }
                Modal::Settings {
                    st,
                    password,
                    clear,
                } => {
                    title(ui, t(l, "app.adm.set.edit"));
                    let mut public = st.visibility == "public";
                    ui.horizontal(|ui| {
                        w::label(ui, p, t(l, "app.adm.set.visibility"));
                        if w::segmented(
                            ui,
                            p,
                            &mut public,
                            &[
                                (false, t(l, "app.adm.set.private")),
                                (true, t(l, "app.adm.set.public")),
                            ],
                        ) {
                            st.visibility = if public {
                                "public".into()
                            } else {
                                "private".into()
                            };
                        }
                    });
                    ui.horizontal(|ui| {
                        let lab = w::label(ui, p, t(l, "app.adm.set.max"));
                        ui.add(egui::DragValue::new(&mut st.max_players).range(1..=256)).labelled_by(lab.id);
                    });
                    ui.checkbox(&mut st.strict_locks, t(l, "app.adm.set.strict.long"));
                    if let Some(r) = st.editors_restore.as_mut() {
                        ui.checkbox(r, t(l, "app.adm.set.restore.long"));
                    }
                    ui.checkbox(&mut st.allow_init, t(l, "app.adm.set.init.long"));
                    if st.allow_init {
                        w::hint(ui, p, t(l, "app.adm.set.init.warn"));
                    }
                    ui.horizontal(|ui| {
                        w::label(ui, p, t(l, "app.adm.set.compat"));
                        let mut cc: &str = match st.compat_code.as_str() {
                            "off" => "off",
                            "all" => "all",
                            _ => "reviewed",
                        };
                        if w::segmented(
                            ui,
                            p,
                            &mut cc,
                            &[
                                ("off", t(l, "app.adm.set.compat.off")),
                                ("reviewed", t(l, "app.adm.set.compat.reviewed")),
                                ("all", t(l, "app.adm.set.compat.all")),
                            ],
                        ) {
                            st.compat_code = cc.to_string();
                        }
                    });
                    w::label(ui, p, t(l, "app.adm.set.password"));
                    w::password(ui, password, t(l, "app.adm.set.pwKeep"), f32::INFINITY);
                    ui.checkbox(clear, t(l, "app.adm.set.pwClear"));
                    confirm = Some((t(l, "app.settings.save"), w::Kind::Primary, true));
                }
            }
            if let Some(e) = &err {
                w::notice(ui, p, Tone::Bad, e, None);
            }
            ui.add_space(w::S2);
            ui.horizontal(|ui| {
                ui.spacing_mut().item_spacing.x = w::S2;
                if let Some((label, kind, ok)) = confirm {
                    if w::button(ui, p, label, kind, ok && !busy, false).clicked() {
                        match &m {
                            Modal::Create {
                                title,
                                public,
                                max,
                                password,
                                from,
                                world,
                                mission,
                            } => match from {
                                From::File => pick = true,
                                From::Mission => host_mission = Some((mission.clone(), title.trim().to_string(), *public, *max, password.clone())),
                                _ => {
                                    let w = if *from == From::Terrain { world.clone() } else { String::new() };
                                    let terrain = cx.m.terrains.iter().find(|x| x.world == w && !w.is_empty()).map(|x| {
                                        if x.mod_key.is_empty() { (x.world.clone(), String::new(), String::new()) } else { (x.world.clone(), x.label.clone(), x.workshop_id.clone()) }
                                    });
                                    create = Some((title.trim().to_string(), *public, *max, password.clone(), w, terrain))
                                }
                            },
                            Modal::Kick { cid, .. } => {
                                go = Some((
                                    "kick",
                                    "/admin/api/kick",
                                    Value::Obj(
                                        Obj::new()
                                            .with("sessionId", sid.as_str())
                                            .with("clientId", cid.as_str()),
                                    ),
                                ))
                            }
                            Modal::Unban { cid, .. } => go = Some(("unban", "/admin/api/unban", crate::core::console::unban_body(&sid, cid))),
                            Modal::Import { path, mode, public, .. } => import = Some((path.clone(), *mode, *public)),
                            Modal::Close { .. } => {
                                go = Some((
                                    "close",
                                    "/admin/api/close",
                                    Value::Obj(Obj::new().with("sessionId", sid.as_str())),
                                ))
                            }
                            Modal::Rename { title } => {
                                if let Some(tt) = crate::core::console::clean_title(title) {
                                    go = Some(("rename", "/admin/api/session/settings", crate::core::console::rename_body(&sid, &tt)));
                                }
                            }
                            Modal::Forget { id, .. } => go = Some(("forget", "/admin/api/people", crate::core::console::forget_body(id))),
                            Modal::Access(q) => go = Some(session_access_request(&sid, q)),
                            Modal::SaveVersion { label } => {
                                go = Some((
                                    "snapshot",
                                    "/admin/api/snapshot",
                                    Value::Obj(
                                        Obj::new()
                                            .with("sessionId", sid.as_str())
                                            .with("label", label.trim()),
                                    ),
                                ))
                            }
                            Modal::Restore { id, shrinks, .. } => {
                                go = Some((
                                    "restore",
                                    "/admin/api/snapshot/restore",
                                    admin::restore_body(&sid, id, shrinks.is_some()),
                                ))
                            }
                            Modal::NewBranch { name, from } => {
                                go = Some((
                                    "branch",
                                    "/admin/api/branch",
                                    Value::Obj(
                                        Obj::new()
                                            .with("sessionId", sid.as_str())
                                            .with("action", "create")
                                            .with("name", name.trim())
                                            .with("label", name.trim())
                                            .with("from", from.as_str()),
                                    ),
                                ))
                            }
                            Modal::DeleteBranch { name } => {
                                go = Some((
                                    "branch",
                                    "/admin/api/branch",
                                    Value::Obj(
                                        Obj::new()
                                            .with("sessionId", sid.as_str())
                                            .with("action", "delete")
                                            .with("name", name.as_str()),
                                    ),
                                ))
                            }
                            Modal::Merge {
                                from,
                                into,
                                by_id,
                                by_kind,
                                ..
                            } => {
                                go = Some((
                                    "merge",
                                    "/admin/api/branch",
                                    admin::merge_body(&sid, from, into, by_id, by_kind),
                                ))
                            }
                            Modal::Settings {
                                st,
                                password,
                                clear,
                            } => {
                                // Some("") removes the password, None leaves it as it is.
                                let pw = if *clear {
                                    Some("")
                                } else if password.is_empty() {
                                    None
                                } else {
                                    Some(password.as_str())
                                };
                                go = Some((
                                    "settings",
                                    "/admin/api/session/settings",
                                    admin::settings_body(&sid, st, pw),
                                ));
                            }
                            Modal::Diff { .. } => {}
                        }
                    }
                }
                let cancel = if matches!(m, Modal::Diff { .. }) {
                    t(l, "app.common.close")
                } else {
                    t(l, "app.common.cancel")
                };
                if w::secondary(ui, p, cancel, true).clicked() {
                    close = true;
                }
                if busy {
                    ui.add(egui::Spinner::new().size(12.0).color(c(p.ink_2)));
                }
            });
        });
    if pick {
        cx.m.admin.modal_err = None;
        cx.m.admin.pick_import(ctx, t(l, "app.import.pick").to_string());
        return;
    }
    if let Some((id, tt, public, max, pw)) = host_mission {
        // Hosted from this PC through Play: the game opens the mission and sends its content.
        cx.m.admin.modal_err = None;
        cx.f.play_kind = super::PlayKind::Host;
        cx.f.eden_kind = super::EdenKind::Mission;
        cx.f.eden_mission = id;
        cx.f.host_title = tt;
        cx.f.host_public = public;
        cx.f.host_max = max;
        cx.f.host_password = pw;
        cx.out.push(Action::Go(super::Page::Play));
        return;
    }
    if (resp.should_close() && !busy) || close {
        cx.m.admin.modal_err = None;
        return;
    }
    cx.m.admin.modal = Some(m);
    if let Some((what, path, body)) = go {
        cx.m.admin.act(ctx, what, path, body);
    }
    if let Some((tt, public, max, pw, world, terrain)) = create {
        cx.m.admin.create(ctx, tt, public, max, pw, world, terrain);
    }
    if let Some((path, mode, public)) = import {
        let name = cx.m.identity.name.clone();
        cx.m.admin.import(ctx, path, mode, public, name);
    }
    let _ = ui;
}

/// What a question about a session's gates sends once confirmed.
fn session_access_request(sid: &str, q: &crate::ui::access_view::Confirm) -> (&'static str, &'static str, Value) {
    use crate::core::access;
    use crate::ui::access_view::Confirm;
    const LIST: &str = "/admin/api/session/allow";
    match q {
        Confirm::Switch { s, on } => ("gate", "/admin/api/session/settings", access::session_switch_body(sid, *s, *on)),
        Confirm::Remove { person, .. } => ("allow-remove", LIST, access::allow_body(sid, "remove", None, Some(person))),
        Confirm::Revoke { .. } => ("allow-revoke", LIST, access::allow_body(sid, "revoke", None, None)),
        Confirm::AddPerson { pick } => ("allow-add", LIST, access::allow_body(sid, "add", None, Some(pick))),
    }
}

/// "Who may come in" for the open session: its lock, its list and invites. Offered by the key's role
/// (/me): a moderator closes, never opens.
fn access_tab(ui: &mut Ui, cx: &mut Ctx, sid: &str, g: &admin::Git, busy: bool, ctx: &egui::Context) {
    use crate::core::access;
    use crate::ui::access_view::{self as av, Ask, Confirm};
    let (p, l) = (cx.p, cx.l);
    let Some(gate) = cx.m.admin.data.get(sid).and_then(|d| d.gate.clone()) else { return };
    let role = cx.m.admin.me.as_ref().map(|m| m.role.clone()).unwrap_or_default();
    let offers = access::offers(&role, false);
    let marks = cx.m.admin.data.get(sid).and_then(|d| d.people.clone()).unwrap_or_default();
    let members: Vec<av::Member> = g
        .players
        .iter()
        .map(|pl| {
            let person = marks.get(&pl.client_id).map(|m| m.person.clone()).unwrap_or_default();
            let listed = !person.is_empty() && gate.people.iter().any(|x| x.person == person);
            (pl.client_id.clone(), plain(&pl.name), person, listed)
        })
        .collect();
    let invite = cx.m.admin.allow_invite.as_ref().filter(|(s, _)| s == sid).map(|(_, i)| i.clone());
    let note = cx.m.admin.gate_note.clone();
    let asked = av::block(ui, p, l, &av::Facts { server: false, gate: &gate, offers, busy, invite: invite.as_ref(), members: &members, note: note.as_ref() });
    let ask = |cx: &mut Ctx, q: Confirm| {
        cx.m.admin.modal_err = None;
        cx.m.admin.modal = Some(Modal::Access(q));
    };
    match asked {
        Some(Ask::Switch(s, on)) => ask(cx, Confirm::Switch { s, on }),
        Some(Ask::Remove(person, name)) => ask(cx, Confirm::Remove { person, name }),
        Some(Ask::Revoke) => ask(cx, Confirm::Revoke { n: gate.invites }),
        Some(Ask::AddMember(cid, _)) => {
            cx.m.admin.gate_note = None;
            cx.m.admin.act(ctx, "allow-add", "/admin/api/session/allow", access::allow_body(sid, "add", Some(&cid), None));
        }
        Some(Ask::Invite) => {
            cx.m.admin.allow_invite = None;
            cx.m.admin.gate_note = None;
            cx.m.admin.act(ctx, "allow-invite", "/admin/api/session/allow", access::allow_body(sid, "invite", None, None));
        }
        Some(Ask::InviteDone) => {
            if cx.m.admin.allow_invite.is_some() {
                cx.m.admin.allow_invite = None;
                cx.m.toast = Some(super::model::Toast::new(t(l, "app.access.invite.gone"), false));
            } else {
                cx.m.admin.gate_note = None;
            }
        }
        // A person by id goes on the server's list (the Server page), not a session's.
        Some(Ask::AddPerson) | None => {}
    }
}

/// What a session file holds and what to look at before importing it (core::session_file::warnings).
fn import_preview(ui: &mut Ui, cx: &mut Ctx, info: &crate::core::session_file::Info, mode: &mut Mode, public: &mut bool) {
    use crate::core::session_file::Warn;
    let (p, l) = (cx.p, cx.l);
    let ids: Vec<String> = cx.m.admin.sessions.iter().map(|s| s.id.clone()).collect();
    let own_seat = cx.m.admin.seat_for(&info.session_id).map(|s| !s.resume_token.is_empty()).unwrap_or(false);
    let replace_ok = crate::core::session_file::can_replace(info, &ids, cx.m.admin.is_admin(), own_seat, &cx.m.admin.caps);
    if *mode == Mode::Replace && !replace_ok {
        *mode = Mode::New;
    }
    let name = if info.title.is_empty() { info.session_id.clone() } else { plain(&info.title) };
    let now = crate::core::paths::now_ms();
    let mut facts = vec![
        (t(l, "app.import.name"), name),
        (t(l, "app.import.terrain"), if info.world.is_empty() { "—".to_string() } else { info.world.clone() }),
        (t(l, "app.import.content"), {
            let ents = if info.entities >= 0 { tn(l, "app.import.entities", info.entities as usize, &[]) } else { String::new() };
            [ents, tn(l, "app.import.versions", info.versions, &[]), tn(l, "app.import.branches", info.branches, &[])].into_iter().filter(|x| !x.is_empty()).collect::<Vec<_>>().join(" · ")
        }),
        (t(l, "app.import.size"), w::size_text(info.bytes)),
    ];
    if let Some(age) = super::pages::when(l, now, info.created_at) {
        facts.push((t(l, "app.import.created"), age));
    }
    if let Some(age) = super::pages::when(l, now, info.last_at) {
        facts.push((t(l, "app.import.lastAt"), age));
    }
    egui::Grid::new("import-facts").num_columns(2).spacing([w::S4, w::S2]).show(ui, |ui| {
        for (k, v) in facts {
            ui.label(RichText::new(k).size(w::T_BLOCK).color(c(p.ink_2)));
            ui.add(egui::Label::new(RichText::new(v).size(w::T_BLOCK).color(c(p.ink))).truncate());
            ui.end_row();
        }
    });
    let existing: Vec<(String, String)> = cx.m.admin.sessions.iter().map(|s| (s.id.clone(), s.title.clone())).collect();
    let terrains = &cx.m.terrains;
    let known = !terrains.is_empty();
    let has = |wld: &str| known.then(|| terrains.iter().any(|x| x.world.eq_ignore_ascii_case(wld)));
    let warns = crate::core::session_file::warnings(info, &existing, &cx.f.eden_world, &has, &cx.m.found);
    if warns.contains(&Warn::SameId) && *mode == Mode::KeepId {
        *mode = Mode::New;
    }
    for wn in warns {
        match wn {
            Warn::SameId => {
                w::notice(ui, p, Tone::Warn, t(l, if replace_ok { "app.import.sameIdReplace" } else { "app.import.sameId" }), None);
            }
            Warn::SameTitle => {
                w::notice(ui, p, Tone::Info, t(l, "app.import.sameTitle"), None);
            }
            Warn::OtherTerrain(want, picked) => {
                if w::notice(ui, p, Tone::Warn, &tf(l, "app.import.otherTerrain", &[&want, &picked]), Some(&tf(l, "app.import.useTerrain", &[&want]))) {
                    cx.f.eden_world = want.clone();
                    cx.f.eden_kind = super::EdenKind::Terrain;
                    cx.m.toast = Some(super::model::Toast::new(tf(l, "app.import.terrainSet", &[&want]), false));
                }
            }
            Warn::TerrainMissing(want) => {
                w::notice(ui, p, Tone::Warn, &tf(l, "app.import.noTerrain", &[&want]), None);
            }
            Warn::ModsMissing(rows) => {
                w::notice(ui, p, Tone::Warn, t(l, "app.import.modsMissing"), None);
                ui.horizontal_wrapped(|ui| {
                    for r in rows {
                        if r.workshop_id.is_empty() {
                            ui.label(RichText::new(plain(&r.name)).size(w::T_BLOCK).color(c(p.ink)));
                        } else if ui.link(RichText::new(plain(&r.name)).size(w::T_BLOCK)).on_hover_text(t(l, "app.import.workshop")).clicked() {
                            cx.out.push(Action::OpenUrl(format!("https://steamcommunity.com/sharedfiles/filedetails/?id={}", r.workshop_id)));
                        }
                    }
                });
            }
        }
    }
    if info.holds_code {
        w::hint(ui, p, t(l, "app.import.holdsCode"));
    }
    // New, or over the session holding the file's id (when the app may: admin token or its seat).
    if replace_ok {
        // A row of known height, so the label sits on the buttons' middle.
        ui.allocate_ui_with_layout(egui::vec2(ui.available_width(), w::CTL), egui::Layout::left_to_right(egui::Align::Center), |ui| {
            ui.spacing_mut().item_spacing.x = w::S2;
            ui.add(egui::Label::new(RichText::new(t(l, "app.import.as")).size(w::T_LABEL).color(c(p.ink_2))).extend());
            let mut m = if *mode == Mode::Replace { Mode::Replace } else { Mode::New };
            if w::segmented(ui, p, &mut m, &[(Mode::New, t(l, "app.import.mode.new")), (Mode::Replace, t(l, "app.import.mode.replace"))]) {
                *mode = m;
            }
        });
    }
    if *mode == Mode::Replace {
        // What is lost, said before the button: the content up to its revision, everyone reloads,
        // and where the old content goes.
        let s = cx.m.admin.sessions.iter().find(|s| s.id == info.session_id);
        let rev = s.map(|s| s.revision).unwrap_or(0).to_string();
        w::notice(ui, p, Tone::Warn, &tf(l, "app.import.replace.warn", &[&replace_name(cx, info), &rev]), None);
        if let Some(to) = cx.m.admin.moves_to(info) {
            if cx.m.admin.caps.iter().any(|f| f == crate::core::session_file::FEATURE_WORLD) {
                let from = s.map(|s| s.world.clone()).unwrap_or_default();
                w::notice(ui, p, Tone::Warn, &tf(l, "app.import.replace.move", &[&plain(&from), &plain(&to)]), None);
            } else {
                w::notice(ui, p, Tone::Warn, t(l, "app.import.err.world"), None);
            }
        }
        let on: Vec<String> = s.map(|s| s.players.iter().filter(|x| x.connected).take(6).map(|x| plain(&x.name)).collect()).unwrap_or_default();
        if !on.is_empty() {
            w::hint(ui, p, &tf(l, "app.import.replace.online", &[&on.join(", ")]));
        }
        return;
    }
    ui.allocate_ui_with_layout(egui::vec2(ui.available_width(), w::CTL), egui::Layout::left_to_right(egui::Align::Center), |ui| {
        ui.spacing_mut().item_spacing.x = w::S2;
        ui.add(egui::Label::new(RichText::new(t(l, "app.host.visibility")).size(w::T_LABEL).color(c(p.ink_2))).extend());
        w::segmented(ui, p, public, &[(false, t(l, "app.host.private")), (true, t(l, "app.host.public"))]);
    });
    let open = crate::core::session_file::import_path(cx.m.admin.is_admin(), &cx.m.admin.caps) == "/v1/session/import";
    let mut hint = t(l, "app.import.private").to_string();
    if open {
        hint = format!("{} {}", hint, t(l, "app.import.seatHint"));
    }
    if info.by_server {
        hint = format!("{} {}", hint, t(l, "app.import.bySrv"));
    }
    w::hint(ui, p, &hint);
}

/// The session a replace overwrites, as the list names it.
fn replace_name(cx: &Ctx, info: &crate::core::session_file::Info) -> String {
    cx.m.admin
        .sessions
        .iter()
        .find(|s| s.id == info.session_id)
        .map(|s| if s.title.is_empty() { s.id.clone() } else { plain(&s.title) })
        .unwrap_or_else(|| info.session_id.clone())
}

/// A new session's outcome: its code, who hosts it, and Join (on the seat reserved for this app).
fn import_note(ui: &mut Ui, cx: &mut Ctx, n: &ImportNote) {
    let (p, l) = (cx.p, cx.l);
    let seat = cx.m.admin.seat_for(&n.session_id);
    let host = match n.host.as_str() {
        "reserved" if seat.as_ref().map(|s| !s.resume_token.is_empty()).unwrap_or(false) => t(l, "app.import.hostReserved"),
        _ if !n.public => t(l, "app.import.hostFirst"),
        _ => t(l, "app.import.hostWait"),
    };
    let text = format!("{} {}", tf(l, "app.import.doneCode", &[&plain(&n.title), &n.code]), host);
    let base = cx.m.admin.conn.as_ref().map(|c| c.base.clone()).unwrap_or_default();
    let inv = crate::core::admin::invite(&base, &n.code);
    if w::notice(ui, p, Tone::Ok, &text, inv.as_ref().map(|_| t(l, "app.adm.join"))) {
        if let Some(input) = inv {
            cx.out.push(Action::Join { input, password: String::new(), seat });
        }
    }
    if w::quiet(ui, p, t(l, "app.common.dismiss")).clicked() {
        cx.m.admin.imported = None;
    }
}

impl State {
    /// One of each dialog, for render tests and screenshots.
    pub fn sample_modals() -> Vec<Modal> {
        vec![
            Modal::Create {
                title: "Night op".into(),
                public: false,
                max: 12,
                password: String::new(),
                from: From::Terrain,
                world: "Altis".into(),
                mission: String::new(),
            },
            Modal::Kick {
                cid: "c1".into(),
                name: "Osprey".into(),
            },
            Modal::Close {
                title: "Operation Harbor".into(),
            },
            Modal::Import {
                path: std::path::PathBuf::from("Operation Harbor EEM session.json"),
                info: crate::core::session_file::Info {
                    session_id: "sess_harbor".into(),
                    title: "Operation Harbor".into(),
                    world: "Tanoa".into(),
                    created_at: 1797319809024,
                    entities: 214,
                    ops: 640,
                    versions: 3,
                    branches: 2,
                    authors: 2,
                    bytes: 412_000,
                    required: vec![crate::core::mods::Required { name: "CUP Terrains - Core".into(), workshop_id: "583496184".into() }],
                    ..Default::default()
                },
                mode: Mode::New,
                public: false,
            },
            Modal::Import {
                path: std::path::PathBuf::from("Operation Harbor EEM session.json"),
                info: crate::core::session_file::Info {
                    session_id: "sess_north".into(),
                    title: "Operation Harbor".into(),
                    world: "Altis".into(),
                    created_at: 1797319809024,
                    last_at: 1797319859450,
                    entities: 214,
                    ops: 640,
                    versions: 3,
                    branches: 2,
                    authors: 2,
                    bytes: 412_000,
                    visibility: "public".into(),
                    by_server: true,
                    ..Default::default()
                },
                mode: Mode::Replace,
                public: true,
            },
            Modal::Restore {
                id: "v3".into(),
                label: "Before the convoy".into(),
                shrinks: Some("214 → 120".into()),
            },
            Modal::Diff {
                label: "Before the convoy".into(),
                diff: Some(Ok(admin::Diff {
                    created: 4,
                    deleted: 1,
                    modified: 7,
                    connections: 0,
                    mission: 1,
                    identical: false,
                    ..Default::default()
                })),
            },
            Modal::Diff {
                label: "Loading".into(),
                diff: None,
            },
            Modal::NewBranch {
                name: "night".into(),
                from: "main".into(),
            },
            Modal::DeleteBranch {
                name: "night".into(),
            },
            Modal::Settings {
                st: admin::SessionSettings::default(),
                password: String::new(),
                clear: false,
            },
            Modal::SaveVersion {
                label: String::new(),
            },
            Modal::Rename {
                title: "Operation Harbor".into(),
            },
            Modal::Forget {
                id: "per_0b9e66123a9c217f".into(),
                name: "Mallory".into(),
            },
            Modal::Unban {
                cid: "cli_gamma_0b1d2e3f".into(),
                name: "Mallory".into(),
            },
            Modal::Access(crate::ui::access_view::Confirm::Switch { s: crate::core::access::Switch::Lock, on: true }),
            Modal::Access(crate::ui::access_view::Confirm::Switch { s: crate::core::access::Switch::List, on: false }),
            Modal::Access(crate::ui::access_view::Confirm::Remove { person: "per_3a9c217f0b9e6612".into(), name: "Hanna".into() }),
            Modal::Access(crate::ui::access_view::Confirm::Revoke { n: 2 }),
        ]
    }

    /// A session's list invite just made, as shown once (staged by the layout test and the shots).
    pub fn stage_allow_invite(&mut self) {
        if let Some(sid) = self.open.clone() {
            self.allow_invite = Some((sid, (crate::core::admin::Secret(format!("eeml_{}", "7c2e".repeat(16))), crate::core::paths::now_ms() + 7 * 86_400_000)));
        }
    }

    /// A believable signed-in state for the screenshots: nothing is asked of a server. The shared
    /// fixture carries markup in names and labels to test the web console's escaping; here they
    /// are swapped for plain text so the screenshots stay readable.
    pub fn fixture() -> State {
        let f = eem_common::json::parse(include_str!("../../../tests/fixtures/console_api.json"))
            .unwrap_or(Value::Null);
        let lob = eem_common::json::parse(r#"{"lobbies":[{"sessionId":"sess_north","title":"Operation Harbor","map":"Altis","hostName":"Hanna","visibility":"public","requiredMods":[{"name":"CBA_A3","workshopId":"450814997"}]},{"sessionId":"sess_range","title":"Training range","map":"Stratis","hostName":"Theo","requiredMods":[{"name":"CUP Terrains - Core","workshopId":"583496184"}],"enforceMods":true}]}"#).unwrap_or(Value::Null);
        let mut s = State {
            fixture: true,
            ..State::default()
        };
        s.conn = Some(Conn {
            base: "http://127.0.0.1:8090".into(),
            auth: Auth::Token(String::new()),
        });
        s.caps = vec!["sessionSettings".into(), "serverInfo".into(), "sessionImport".into(), "lock".into(), "allowList".into()];
        s.me = Some(crate::core::console::Me { kind: "owner".into(), role: "owner".into(), name: "owner".into() });
        s.listed = true;
        s.sessions = admin::sessions(f.get("overview"), &lob);
        for x in s.sessions.iter_mut() {
            for pl in x.players.iter_mut() {
                if pl.name.contains('<') {
                    pl.name = "Mallory".into();
                }
            }
        }
        let mut g = admin::git(f.get("git"));
        for pl in g.players.iter_mut() {
            if pl.name.contains('<') {
                pl.name = "Mallory".into();
            }
        }
        for sn in g.snapshots.iter_mut() {
            sn.label = sn.label.replace("<b>", "").replace("</b>", "");
        }
        s.open = Some("sess_north".into());
        s.data.insert(
            "sess_north".into(),
            SessionData {
                git: Some(g),
                act: admin::activity(f.get("activity")),
                settings: Some(admin::SessionSettings {
                    visibility: "private".into(),
                    max_players: 12,
                    strict_locks: true,
                    editors_restore: Some(true),
                    allow_init: false,
                    compat_code: "reviewed".into(),
                    has_password: true,
                }),
                people: crate::core::console::marks(&eem_common::json::parse(r#"{"people":[{"id":"per_3a9c217f0b9e6612","clientId":"cli_alpha_7f3a9c21","status":"verified","visits":14},{"id":"per_0b9e66123a9c217f","clientId":"cli_evil_0b9e6612","status":"unverified","note":"Asked twice for the host role"}]}"#).unwrap_or(Value::Null)),
                gate: Some(crate::core::access::Gate {
                    locked: false,
                    allow_list: true,
                    people: vec![crate::core::access::Listed { person: "per_3a9c217f0b9e6612".into(), name: "Hanna".into(), added_at: 1_789_500_000_000, by: "Hanna".into() }],
                    invites: 2,
                }),
                // One this key may lift, one it may not (as a moderator sees it).
                bans: Some(vec![
                    crate::core::console::Ban { client_id: "cli_gamma_0b1d2e3f".into(), name: "Mallory".into(), until: crate::core::paths::now_ms() + 82_000_000, by_name: "Hanna".into(), by_role: "host".into(), can_lift: true },
                    crate::core::console::Ban { client_id: "cli_delta_5c6d7e8f".into(), name: "A player with quite a long name for one row".into(), until: crate::core::paths::now_ms() + 2_900_000, by_name: "Theo of the night shift".into(), by_role: "moderator".into(), can_lift: false },
                ]),
                gone: false,
            },
        );
        s
    }
}

#[cfg(test)]
mod row_tests {
    use super::*;

    // A session row says who hosts, who is in, and what this PC lacks, in plain words.
    #[test]
    fn a_session_row_reads_as_a_sentence() {
        let ov = eem_common::json::parse(r#"{"sessions":[{"sessionId":"s1","code":"K7Q42M","maxPlayers":8,"createdAt":1797319809024,"players":[{"name":"Pat","connected":true},{"name":"Lou","connected":false}]}]}"#).unwrap();
        let lob = eem_common::json::parse(r#"{"lobbies":[{"sessionId":"s1","map":"Altis","hostName":"Pat","visibility":"public","requiredMods":[{"name":"CBA_A3","workshopId":"450814997"}],"enforceMods":true}]}"#).unwrap();
        let s = &admin::sessions(&ov, &lob)[0];
        let (a, b) = row_lines(0, s, &["CBA_A3".into()], true, 1797319809024 + 120_000);
        assert_eq!(a, format!("{} · {} · 1 / 8 (Pat) · Altis · {}", tf(0, "app.adm.row.host", &["Pat"]), t(0, "app.host.public"), tf(0, "app.when.min", &["2"])));
        assert_eq!(b, tf(0, "app.adm.row.modsMissingStrict", &["CBA_A3"]));
        let (_, ok) = row_lines(0, s, &[], true, 0);
        assert_eq!(ok, tn(0, "app.adm.row.modsOk", 1, &[]));
        // A terrain this PC lacks is said on the row and by Join, with the mod that gives it.
        let (a, _) = row_lines(0, s, &[], false, 1797319809024 + 120_000);
        assert!(a.contains(&tf(0, "app.adm.row.noTerrain", &["Altis"])), "{}", a);
        let terrains = vec![crate::core::mods::Terrain::official("Altis", "Arma 3")];
        assert!(terrain_installed(&terrains, "altis") && terrain_installed(&terrains, "") && !terrain_installed(&terrains, "Chernarus_2035"));
        assert_eq!(join_sentence(0, s, true, "Night raid"), tf(0, "app.adm.join.says", &["Altis", "Night raid"]));
        let mut cup = s.clone();
        cup.world = "Chernarus_2035".into();
        cup.terrain_mod = "CUP Terrains - Maps 2.0".into();
        assert_eq!(join_sentence(0, &cup, false, "x"), tf(0, "app.adm.join.says.missing", &["Chernarus_2035", "CUP Terrains - Maps 2.0"]));
    }

    // The New session dialog says what each choice will do.
    #[test]
    fn the_new_session_dialog_says_what_will_happen() {
        assert_eq!(create_sentence(0, From::Terrain, "Altis", "", None), tf(0, "app.adm.new.from.terrain.says", &["Altis"]));
        assert_eq!(create_sentence(0, From::Terrain, "", "", None), t(0, "app.adm.new.from.terrain.pick"));
        assert_eq!(create_sentence(0, From::Mission, "", "", Some(("Operation Harbor", "Altis"))), tf(0, "app.adm.new.from.mission.says", &["Altis", "Operation Harbor"]));
        assert_eq!(create_sentence(0, From::Empty, "", "", None), t(0, "app.adm.new.from.empty.says"));
    }
}
