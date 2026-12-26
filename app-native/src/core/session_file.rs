//! A whole session in one file, and back: "Export session" saves the server's history archive
//! (`/v1/session/<id>/export?format=json`, kind `eem.history`), "Import session" reads such a file,
//! shows what it holds, says what to look at, and only then sends it.
//!
//! The road in is `/v1/session/import` on a server that announces `sessionImport`
//! (docs/dev/protocol.md "History archive"), with or without the admin token:
//! - a new session, its host seat reserved for this app's client id; the game takes that seat
//!   from the launch order (intent `seat`), so the importer is the host;
//! - with the admin token, under the file's own id when it is free;
//! - over the session that holds the file's id (`replace: true`): with the admin token, or with the
//!   seat the app reserved on it. The old content goes to the server's trash.
//!
//! An older server has `/admin/api/import` only (admin token, new session or own id).
//!
//! The checks in `inspect` mirror the server's own (server-rs archive::validate_archive): a file this
//! module accepts is one the server reads. They run before anything is sent, so a wrong file is
//! named without a round trip. The server's own reading (`.../import/inspect`) then replaces the
//! preview when it answers; when it cannot (an older server, its rate limit), the local one stays.
use super::mods::{self, Required};
use eem_common::json::{self, Obj, Value};

/// The server's cap on the import body (server-rs archive::MAX_IMPORT_BYTES).
pub const MAX_BYTES: u64 = 32 * 1024 * 1024;

/// The feature a server announces (on /v1/health) when it takes imports without the admin token,
/// "replace this session", and the inspect routes.
pub const FEATURE: &str = "sessionImport";

/// Before this, a time is not a date (server-rs limits::real_ms): 0, or a game's uptime kept by an
/// older server.
const FIRST_REAL_MS: i64 = 978_307_200_000;

/// What a session file holds, as shown before importing it.
#[derive(Clone, Debug, PartialEq, Default)]
pub struct Info {
    pub session_id: String,
    pub title: String,
    /// The terrain (world name), as the game names it.
    pub world: String,
    /// When the session was created, ms (0 when the file does not say, or says something that is
    /// not a date).
    pub created_at: i64,
    /// The newest change in the file, ms (0 when unknown). Only the server's reading gives it.
    pub last_at: i64,
    /// When the file was made, as the server wrote it (ISO text).
    pub exported_at: String,
    pub entities: i64,
    pub ops: usize,
    /// Saved versions.
    pub versions: usize,
    pub branches: usize,
    pub authors: usize,
    pub bytes: u64,
    /// Mods the session asks of players (`session.requiredMods`). Archives written before 0.7.0 do
    /// not carry them: empty then.
    pub required: Vec<Required>,
    /// Players without the required mods are refused (`session.enforceMods`).
    pub enforce: bool,
    /// "public" or "private" as the file says; "" when it does not (the server then makes it private).
    pub visibility: String,
    /// Init lines or other code (the server keeps them only where the session shares code).
    pub holds_code: bool,
    /// The preview is the server's own reading of the file, not only this app's.
    pub by_server: bool,
}

impl Info {
    /// Public unless the file says otherwise: the server's own default for a file that does not say
    /// is private.
    pub fn public(&self) -> bool {
        self.visibility == "public"
    }
}

fn real_ms(v: &Value) -> i64 {
    v.as_f64().map(|x| x as i64).filter(|x| *x >= FIRST_REAL_MS).unwrap_or(0)
}

/// Why a file is not a session file, as an i18n key.
pub fn inspect(bytes: &[u8]) -> Result<Info, &'static str> {
    if bytes.len() as u64 > MAX_BYTES {
        return Err("app.import.err.tooLarge");
    }
    let text = std::str::from_utf8(bytes).map_err(|_| "app.import.err.notSession")?;
    let raw = json::parse(text.trim_start_matches('\u{feff}')).map_err(|_| "app.import.err.notSession")?;
    if raw.get("kind").as_str() != Some("eem.history") {
        return Err("app.import.err.notSession");
    }
    if raw.get("v").as_f64() != Some(1.0) || raw.get("format").as_f64() != Some(1.0) {
        return Err("app.import.err.version");
    }
    let s = raw.get("session");
    if s.as_obj().is_none() {
        return Err("app.import.err.notSession");
    }
    let (Some(ops), Some(authors), Some(branches), Some(snaps)) =
        (raw.get("ops").as_arr(), raw.get("authors").as_arr(), raw.get("branches").as_arr(), raw.get("snapshots").as_arr())
    else {
        return Err("app.import.err.notSession");
    };
    let st = raw.get("stats");
    // Text from the file, shown on one line: eem_common::text (no control, bidi or invisible characters).
    let text_of = |v: &Value, k: &str| eem_common::text::line(v.str_of(k).unwrap_or(""), 96);
    let world = {
        let w = text_of(s, "world");
        if w.is_empty() {
            text_of(s, "map")
        } else {
            w
        }
    };
    let visibility = match s.str_of("visibility") {
        Some(v @ ("public" | "private")) => v.to_string(),
        _ => String::new(),
    };
    let required = mods::parse_required(s.get("requiredMods"));
    Ok(Info {
        session_id: text_of(s, "id"),
        title: text_of(s, "title"),
        world,
        created_at: real_ms(s.get("createdAt")),
        last_at: 0,
        exported_at: text_of(&raw, "exportedAt"),
        entities: st.get("entities").as_f64().map(|x| x as i64).unwrap_or(-1),
        ops: ops.len(),
        versions: snaps.len(),
        // The main line, plus the others: a real export lists "main" too (server-rs archive.rs
        // export_archive), the server's reading skips it and adds one; so does this.
        branches: branches.iter().filter(|b| b.str_of("name") != Some("main")).count() + 1,
        authors: authors.len(),
        bytes: bytes.len() as u64,
        enforce: s.get("enforceMods").as_bool() == Some(true) && !required.is_empty(),
        required,
        visibility,
        holds_code: false,
        by_server: false,
    })
}

/// What the server's inspect said, for the preview.
#[derive(Clone, Debug, PartialEq)]
pub enum Read {
    /// The server read the file: its figures replace the local ones.
    Ok(Info),
    /// The server refuses the file (code, its message): nothing would be imported.
    Refused(String, String),
    /// No answer worth showing (an older server without the route, its rate limit, busy, the
    /// network): the local reading stays, the import itself will say what is wrong.
    Unavailable,
}

/// The inspect route: the admin's has no rate limit, the open one is for everyone.
pub fn inspect_path(admin: bool) -> &'static str {
    if admin {
        "/admin/api/import/inspect"
    } else {
        "/v1/session/import/inspect"
    }
}

/// Merge the server's inspect answer (server-rs archive::inspect) into the local reading. The id
/// and the size stay the local ones: the answer has no id, and its size is of the body as sent.
pub fn server_read(local: &Info, status: u16, j: &Value) -> Read {
    let refused = |j: &Value| (j.str_of("error").unwrap_or("").to_string(), j.str_of("message").unwrap_or("").chars().take(200).collect::<String>());
    match status {
        200 if j.get("ok").as_bool() == Some(true) => {}
        // The file itself is wrong: the server says why.
        400 | 413 => {
            let (code, message) = refused(j);
            return if code.is_empty() { Read::Unavailable } else { Read::Refused(code, message) };
        }
        _ => return Read::Unavailable,
    }
    let txt = |k: &str| j.str_of(k).unwrap_or("").trim().chars().take(96).collect::<String>();
    let count = |k: &str, or: usize| j.get(k).as_f64().map(|x| x.max(0.0) as usize).unwrap_or(or);
    let mut i = local.clone();
    let title = txt("title");
    if !title.is_empty() {
        i.title = title;
    }
    let world = txt("world");
    if !world.is_empty() {
        i.world = world;
    }
    i.entities = j.get("entities").as_f64().map(|x| x as i64).unwrap_or(local.entities);
    i.ops = count("ops", local.ops);
    i.versions = j.get("versions").as_arr().map(|a| a.len()).unwrap_or(local.versions);
    i.branches = count("branches", local.branches);
    i.authors = count("authors", local.authors);
    i.created_at = real_ms(j.get("createdAt"));
    i.last_at = real_ms(j.get("lastAt"));
    if j.has("requiredMods") {
        i.required = mods::parse_required(j.get("requiredMods"));
    }
    i.enforce = j.get("enforceMods").as_bool() == Some(true) && !i.required.is_empty();
    if let Some(v @ ("public" | "private")) = j.str_of("visibility") {
        i.visibility = v.to_string();
    }
    i.holds_code = j.get("holdsCode").as_bool() == Some(true);
    i.by_server = true;
    Read::Ok(i)
}

/// What the user should know before importing, in the order shown.
#[derive(Clone, Debug, PartialEq)]
pub enum Warn {
    /// The server already holds a session with the file's id: a new session beside it, or (with the
    /// admin token, on a server that can) a replace of that session.
    SameId,
    /// A session with the same title is there (a second import of the same file, likely).
    SameTitle,
    /// The file's terrain is not the one picked on Play: (the file's, the picked one).
    OtherTerrain(String, String),
    /// The file's terrain is not installed on this PC.
    TerrainMissing(String),
    /// Mods the session asks for that this PC does not have.
    ModsMissing(Vec<Required>),
}

/// `existing`: (id, title) of every session on the server. `picked`: the terrain chosen on Play.
/// `has_terrain`: whether a terrain is installed here (None when the list is not known).
pub fn warnings(
    info: &Info,
    existing: &[(String, String)],
    picked: &str,
    has_terrain: &dyn Fn(&str) -> Option<bool>,
    found: &[mods::Discovered],
) -> Vec<Warn> {
    let mut v = Vec::new();
    if !info.session_id.is_empty() && existing.iter().any(|(id, _)| *id == info.session_id) {
        v.push(Warn::SameId);
    } else if !info.title.is_empty() && existing.iter().any(|(_, t)| t.eq_ignore_ascii_case(&info.title)) {
        v.push(Warn::SameTitle);
    }
    if !info.world.is_empty() {
        if has_terrain(&info.world) == Some(false) {
            v.push(Warn::TerrainMissing(info.world.clone()));
        } else if !picked.is_empty() && !picked.eq_ignore_ascii_case(&info.world) {
            v.push(Warn::OtherTerrain(info.world.clone(), picked.to_string()));
        }
    }
    let missing = mods::add_required("", &info.required, found).1;
    if !missing.is_empty() {
        let rows: Vec<Required> = info.required.iter().filter(|r| missing.contains(&r.name)).cloned().collect();
        v.push(Warn::ModsMissing(rows));
    }
    v
}

/// How the file comes in.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    /// Under the file's own id (the admin token only, and only while that id is free).
    KeepId,
    /// Under an id the server picks.
    New,
    /// Over the session that holds the file's id: its content is swapped, its people, code and
    /// rules stay, the old content goes to the server's trash.
    Replace,
}

/// "Replace this session" is offered when the file's id is a session on this server that announces
/// the feature, and the app may replace it: with the admin token, or holding the host seat it
/// reserved when it imported that session (`own_seat`).
pub fn can_replace(info: &Info, existing: &[String], admin: bool, own_seat: bool, features: &[String]) -> bool {
    (admin || own_seat) && !info.session_id.is_empty() && existing.iter().any(|id| *id == info.session_id) && features.iter().any(|f| f == FEATURE)
}

/// The feature of a server that lets a replace move a session to the file's terrain.
pub const FEATURE_WORLD: &str = "importWorld";

/// The terrain a replace would move the session to: the file's, when the session is on another.
/// Said before the button, and sent as `changeWorld` (the server refuses the replace without it).
pub fn moves_to(info: &Info, session_world: &str) -> Option<String> {
    (!info.world.is_empty() && !session_world.is_empty() && !info.world.eq_ignore_ascii_case(session_world)).then(|| info.world.clone())
}

/// The import route: the open one wherever the server has it (it also serves the admin token, and
/// it is the one that reserves a host seat); the admin one on an older server.
pub fn import_path(admin: bool, features: &[String]) -> &'static str {
    if admin && !features.iter().any(|f| f == FEATURE) {
        "/admin/api/import"
    } else {
        "/v1/session/import"
    }
}

/// Who asks: for a new session, the host seat to reserve (client id, name); for a replace, the seat
/// that proves the caller hosts it (client id, resume token). None with the admin token alone.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Who<'a> {
    Nobody,
    NewSeat { client_id: &'a str, name: &'a str },
    Host { client_id: &'a str, token: &'a str },
}

/// The import request: the archive as read, wrapped with what the user chose. `public` is ignored
/// by a replace (the session keeps its own rules). A new session reserves its host seat for the
/// app's client id: the server answers that seat's resume token, and the game joins as that seat
/// (`seat` in the launch order), so nobody who reads the code first takes the host.
pub fn import_body(raw: &Value, mode: Mode, info: &Info, public: bool, who: Who, moves: bool) -> Value {
    let mut o = Obj::new().with("archive", raw.clone());
    let vis = if public { "public" } else { "private" };
    match mode {
        Mode::Replace => {
            o.set("sessionId", info.session_id.as_str().into());
            o.set("replace", true.into());
            if moves {
                o.set("changeWorld", true.into());
            }
        }
        Mode::KeepId if !info.session_id.is_empty() => {
            o.set("sessionId", info.session_id.as_str().into());
            o.set("visibility", vis.into());
        }
        _ => o.set("visibility", vis.into()),
    }
    match (mode, who) {
        (Mode::Replace, Who::Host { client_id, token }) => {
            o.set("clientId", client_id.into());
            o.set("token", token.into());
        }
        (Mode::KeepId | Mode::New, Who::NewSeat { client_id, name }) => {
            o.set("clientId", client_id.into());
            o.set("name", name.chars().take(48).collect::<String>().into());
        }
        _ => {}
    }
    Value::Obj(o)
}
/// Where a replaced session's old content went (the answer's `previous`).
#[derive(Clone, Debug, PartialEq, Default)]
pub struct Previous {
    pub project_id: String,
    pub revision: i64,
    pub ops: i64,
    /// The trash entry's name, as the console's Trash lists it.
    pub trash: String,
}

/// The server's answer to an import.
#[derive(Clone, PartialEq, Default)]
pub struct Imported {
    pub session_id: String,
    pub title: String,
    pub code: String,
    pub revision: i64,
    /// The content of an existing session was replaced (false: it came in as a session of its own).
    pub replaced: bool,
    /// "kept" (a replace), "reserved", or "firstJoin".
    pub host: String,
    /// The reserved seat: its client id and the resume token it joins with (a credential).
    pub host_id: String,
    pub resume_token: String,
    /// Lets its holder be host at the first join of a public import, and lists a private one to them.
    /// A credential: never shown, never logged, not written to disk.
    pub creator_token: String,
    pub previous: Option<Previous>,
}

impl std::fmt::Debug for Imported {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Imported")
            .field("session_id", &self.session_id)
            .field("title", &self.title)
            .field("revision", &self.revision)
            .field("replaced", &self.replaced)
            .field("host", &self.host)
            .field("previous", &self.previous)
            .finish_non_exhaustive()
    }
}

/// The server's answer (server-rs admin.rs import_parsed and replace_session), or (code, message).
pub fn imported(status: u16, j: &Value) -> Result<Imported, (String, String)> {
    let v = super::admin::outcome(status, j).map_err(|e| (e.code, e.message))?;
    let sid = v.str_of("sessionId").filter(|s| !s.is_empty()).ok_or_else(|| ("bad-answer".to_string(), String::new()))?;
    let cut = |k: &str, n: usize| v.str_of(k).unwrap_or("").chars().take(n).collect::<String>();
    let int = |x: &Value, k: &str| x.get(k).as_f64().map(|n| n as i64).unwrap_or(0);
    let pr = v.get("previous");
    let replaced = v.get("replaced").as_bool() == Some(true);
    Ok(Imported {
        session_id: sid.chars().take(64).collect(),
        title: cut("title", 96),
        code: cut("code", 16),
        revision: int(&v, "revision"),
        replaced,
        host: cut("host", 16),
        host_id: cut("hostId", 64),
        resume_token: cut("resumeToken", 128),
        creator_token: cut("creatorToken", 128),
        previous: (replaced && pr.as_obj().is_some()).then(|| Previous {
            project_id: pr.str_of("projectId").unwrap_or("").chars().take(96).collect(),
            revision: int(pr, "revision"),
            ops: int(pr, "ops"),
            trash: pr.str_of("trash").unwrap_or("").chars().take(160).collect(),
        }),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// An archive as eem-server 0.7.0 writes it (the keys of server-rs archive.rs export_archive).
    fn archive(id: &str, title: &str, world: &str) -> String {
        format!(
            r#"{{"v":1,"kind":"eem.history","format":1,"exportedAt":"2026-12-15T07:30:00.000Z","generator":"eem-server 0.7.0","session":{{"id":"{id}","title":"{title}","topic":"","world":"{world}","map":"{world}","visibility":"public","createdAt":1797319809024,"revision":3,"compactedBefore":0}},"authors":[{{"key":"a1","name":"Hanna"}}],"branches":[{{"name":"alt","parent":"main","base":3}}],"snapshots":[{{"id":"snap_1","revision":3}}],"ops":[{{"revision":1}},{{"revision":2}},{{"revision":3}}],"stats":{{"ops":3,"entities":3,"branches":2,"snapshots":1,"headRevision":3}}}}"#
        )
    }

    #[test]
    fn a_session_file_is_read_before_anything_is_sent() {
        let a = archive("sess_dates", "Date check", "Altis");
        let i = inspect(a.as_bytes()).unwrap();
        assert_eq!((i.session_id.as_str(), i.title.as_str(), i.world.as_str()), ("sess_dates", "Date check", "Altis"));
        assert_eq!((i.entities, i.ops, i.versions, i.branches, i.authors), (3, 3, 1, 2, 1));
        assert_eq!(i.created_at, 1797319809024);
        assert_eq!(i.bytes, a.len() as u64);
        assert!(i.public() && !i.by_server);
        assert!(i.required.is_empty() && !i.enforce, "this archive asks for no mods");
        // Not one: another JSON, a mission, a newer format, a binary.
        assert_eq!(inspect(br#"{"kind":"eem.mission"}"#), Err("app.import.err.notSession"));
        assert_eq!(inspect(b"class Mission {};"), Err("app.import.err.notSession"));
        assert_eq!(inspect(a.replace(r#""format":1"#, r#""format":2"#).as_bytes()), Err("app.import.err.version"));
        assert_eq!(inspect(&[0xff, 0xfe, 0x00]), Err("app.import.err.notSession"));
        assert_eq!(inspect(a.replace(r#""ops":[{"revision":1},{"revision":2},{"revision":3}],"#, "").as_bytes()), Err("app.import.err.notSession"));
        // A UTF-8 BOM, as Notepad saves it, is not a reason to refuse.
        assert!(inspect(format!("\u{feff}{}", a).as_bytes()).is_ok());
        // An older server kept the game's uptime as a date: not one.
        let old = a.replace("1797319809024", "754000").replace(r#""visibility":"public","#, "");
        let o = inspect(old.as_bytes()).unwrap();
        assert_eq!(o.created_at, 0);
        assert!(!o.public(), "no visibility in the file: private, as the server makes it");
    }

    /// A session file's names are shown on one line without what would hide or reorder them.
    #[test]
    fn names_from_the_file_lose_hidden_characters() {
        let a = archive("sess_x", "Ho\\u200Bst", "a\\u202Eb").replace(r#""exportedAt":"2026"#, r#""exportedAt":"\u0085x2026"#);
        let i = inspect(a.as_bytes()).unwrap();
        assert_eq!((i.title.as_str(), i.world.as_str()), ("Host", "ab"));
        assert!(i.exported_at.starts_with("x2026"), "{}", i.exported_at);
    }

    /// Random bytes and every cut of a good file: an error or a reading, never a panic.
    #[test]
    fn random_and_truncated_files_never_panic() {
        let a = archive("sess_dates", "Date check", "Altis");
        let b = a.as_bytes();
        for n in 0..b.len() {
            let _ = inspect(&b[..n]);
        }
        let mut x = 0x853c49e6748fea9bu64;
        let alphabet = b"{}[]\":,0123456789.eE-+truefalsenull \\u00ffkindeem.historyformatsessionops";
        for round in 0..3000 {
            let v: Vec<u8> = (0..(round % 200)).map(|_| { x ^= x << 13; x ^= x >> 7; x ^= x << 17; if round % 2 == 0 { alphabet[(x % alphabet.len() as u64) as usize] } else { x as u8 } }).collect();
            let _ = inspect(&v);
        }
    }

    /// The required mods come from the file's own session block (0.7.0 exports), with their
    /// Workshop ids, and "enforced" only when there is something to enforce.
    #[test]
    fn the_required_mods_come_from_the_file() {
        let a = archive("s", "T", "Altis").replace(
            r#""compactedBefore":0}"#,
            r#""compactedBefore":0,"enforceMods":true,"requiredMods":[{"name":"@CBA_A3","version":"3.18","workshopId":"450814997"},{"name":"CUP Terrains - Core","workshopId":"x"}]}"#,
        );
        let i = inspect(a.as_bytes()).unwrap();
        assert_eq!(
            i.required,
            vec![Required { name: "@CBA_A3".into(), workshop_id: "450814997".into() }, Required { name: "CUP Terrains - Core".into(), workshop_id: String::new() }]
        );
        assert!(i.enforce);
        let none = inspect(archive("s", "T", "Altis").replace(r#""compactedBefore":0}"#, r#""compactedBefore":0,"enforceMods":true}"#).as_bytes()).unwrap();
        assert!(!none.enforce, "nothing to enforce");
    }

    #[test]
    fn each_warning_comes_from_its_own_case() {
        let mut i = inspect(archive("sess_dates", "Date check", "Altis").as_bytes()).unwrap();
        let yes = |_: &str| Some(true);
        let none: Vec<(String, String)> = vec![];
        assert!(warnings(&i, &none, "Altis", &yes, &[]).is_empty());
        // Same id on the server.
        let same = vec![("sess_dates".to_string(), "Other".to_string())];
        assert_eq!(warnings(&i, &same, "Altis", &yes, &[]), vec![Warn::SameId]);
        // Same title, other id.
        let twin = vec![("imp_1".to_string(), "date CHECK".to_string())];
        assert_eq!(warnings(&i, &twin, "Altis", &yes, &[]), vec![Warn::SameTitle]);
        // Another terrain picked on Play, or none installed.
        assert_eq!(warnings(&i, &none, "Stratis", &yes, &[]), vec![Warn::OtherTerrain("Altis".into(), "Stratis".into())]);
        assert_eq!(warnings(&i, &none, "Stratis", &|_| Some(false), &[]), vec![Warn::TerrainMissing("Altis".into())]);
        assert!(warnings(&i, &none, "", &|_| None, &[]).is_empty(), "nothing picked, list unknown: nothing to say");
        // Required mods this PC lacks, named with their Workshop id.
        i.required = vec![Required { name: "CUP Terrains - Core".into(), workshop_id: "583496184".into() }];
        assert_eq!(warnings(&i, &none, "Altis", &yes, &[]), vec![Warn::ModsMissing(i.required.clone())]);
    }

    /// The server's reading replaces the local one when it answers, and only then.
    #[test]
    fn the_servers_inspect_is_the_preview_when_it_answers() {
        let local = inspect(archive("sess_h", "Harbor", "Altis").as_bytes()).unwrap();
        // server-rs archive::inspect, as the real server answered it (versions is a list, unknown
        // dates are null).
        let ans = json::parse(r#"{"ok":true,"title":"Harbor","topic":"","world":"Tanoa","map":"Tanoa","entities":214,"ops":640,"revision":640,"branches":3,"versions":[{"revision":3,"label":"a","createdAt":null,"byName":""},{"revision":9,"label":"b","createdAt":1797319809024,"byName":"Hanna"}],"authors":2,"createdAt":null,"lastAt":1797319859450,"exportedAt":"x","generator":"g","bytes":9,"requiredMods":[{"name":"@CBA_A3","workshopId":"450814997"}],"enforceMods":true,"visibility":"private","holdsCode":true}"#).unwrap();
        let Read::Ok(i) = server_read(&local, 200, &ans) else { panic!("read") };
        assert_eq!((i.entities, i.ops, i.versions, i.branches, i.authors), (214, 640, 2, 3, 2));
        assert_eq!((i.world.as_str(), i.created_at, i.last_at), ("Tanoa", 0, 1797319859450));
        assert_eq!((i.session_id.as_str(), i.bytes), (local.session_id.as_str(), local.bytes), "id and size stay the local ones");
        assert!(i.enforce && i.holds_code && i.by_server && !i.public());
        assert_eq!(i.required[0].workshop_id, "450814997");
        // The server refuses the file: say so. Its limits or an older server: keep the local reading.
        let bad = json::parse(r#"{"ok":false,"error":"bad-archive","message":"ops[2]: revision out of order"}"#).unwrap();
        assert_eq!(server_read(&local, 400, &bad), Read::Refused("bad-archive".into(), "ops[2]: revision out of order".into()));
        for st in [429u16, 503, 404, 401, 500] {
            let j = json::parse(r#"{"ok":false,"error":"import-rate-limited"}"#).unwrap();
            assert_eq!(server_read(&local, st, &j), Read::Unavailable, "{st}");
        }
        assert_eq!(inspect_path(true), "/admin/api/import/inspect");
        assert_eq!(inspect_path(false), "/v1/session/import/inspect");
    }

    #[test]
    fn replace_is_offered_only_where_it_can_happen() {
        let i = inspect(archive("sess_h", "Harbor", "Altis").as_bytes()).unwrap();
        let ids = vec!["sess_h".to_string()];
        let f = vec![FEATURE.to_string()];
        assert!(can_replace(&i, &ids, true, false, &f));
        assert!(can_replace(&i, &ids, false, true, &f), "the app's own host seat on a session it imported");
        assert!(!can_replace(&i, &ids, false, false, &f), "a member with neither");
        assert!(!can_replace(&i, &ids, true, false, &[]), "a server that does not announce it");
        assert!(!can_replace(&i, &["other".to_string()], true, false, &f), "nothing to replace");
        assert_eq!(import_path(true, &f), "/v1/session/import", "the open route reserves the seat, the admin token works there too");
        assert_eq!(import_path(false, &f), "/v1/session/import");
        assert_eq!(import_path(true, &[]), "/admin/api/import", "an older server");
    }

    #[test]
    fn the_request_and_the_answer() {
        let raw = json::parse(&archive("sess_dates", "Date check", "Altis")).unwrap();
        let i = inspect(archive("sess_dates", "Date check", "Altis").as_bytes()).unwrap();
        let seat = Who::NewSeat { client_id: "ent_0123456789abcdef", name: "Hanna" };
        let keep = import_body(&raw, Mode::KeepId, &i, true, Who::Nobody, false);
        assert_eq!((keep.str_of("sessionId"), keep.str_of("visibility")), (Some("sess_dates"), Some("public")));
        assert_eq!(keep.get("archive").get("kind").as_str(), Some("eem.history"));
        let new = import_body(&raw, Mode::New, &i, false, seat, true);
        assert!(!new.has("changeWorld"), "a new session moves nobody");
        assert!(new.get("sessionId").as_str().is_none(), "a new id is the server's to pick");
        assert_eq!(new.str_of("visibility"), Some("private"));
        assert_eq!((new.str_of("clientId"), new.str_of("name")), (Some("ent_0123456789abcdef"), Some("Hanna")), "the host seat is reserved");
        let rep = import_body(&raw, Mode::Replace, &i, true, seat, false);
        assert!(!rep.has("changeWorld"), "never sent unless the dialog said it");
        assert_eq!((rep.str_of("sessionId"), rep.get("replace").as_bool()), (Some("sess_dates"), Some(true)));
        assert!(!rep.has("visibility") && !rep.has("clientId"), "a replace keeps the session's rules, and reserves nothing");
        let host = import_body(&raw, Mode::Replace, &i, true, Who::Host { client_id: "ent_1", token: "tok" }, true);
        assert_eq!(host.get("changeWorld").as_bool(), Some(true));
        assert_eq!((moves_to(&i, "altis"), moves_to(&i, ""), moves_to(&i, "Stratis")), (None, None, Some("Altis".to_string())));
        assert_eq!((host.str_of("clientId"), host.str_of("token")), (Some("ent_1"), Some("tok")));
        // The server's answers (server-rs admin.rs import_parsed and replace_session).
        let ok = json::parse(r#"{"ok":true,"sessionId":"imp_3f2a","code":"QWERTY","title":"Date check (imported)","revision":3,"ops":3,"branches":2,"snapshots":1,"authors":1,"replaced":false,"creatorToken":"ct_secret_value_0123456789","host":"reserved","hostId":"ent_0123456789abcdef","resumeToken":"rt_secret_value_0123456789"}"#).unwrap();
        let a = imported(200, &ok).unwrap();
        assert_eq!((a.session_id.as_str(), a.title.as_str(), a.code.as_str(), a.host.as_str()), ("imp_3f2a", "Date check (imported)", "QWERTY", "reserved"));
        assert_eq!((a.host_id.as_str(), a.resume_token.as_str()), ("ent_0123456789abcdef", "rt_secret_value_0123456789"));
        assert!(!a.replaced && a.previous.is_none());
        let dbg = format!("{:?}", a);
        assert!(!dbg.contains("ct_secret") && !dbg.contains("rt_secret"), "no token reaches a log line: {dbg}");
        let rep = json::parse(r#"{"ok":true,"sessionId":"sess_dates","code":"QWERTY","title":"Date check","revision":2,"replaced":true,"host":"kept","hostId":"cli_h","previous":{"projectId":"p_1","revision":7,"ops":7,"trash":"p_1-1797319859450"}}"#).unwrap();
        let r = imported(200, &rep).unwrap();
        assert!(r.replaced);
        assert_eq!(r.previous, Some(Previous { project_id: "p_1".into(), revision: 7, ops: 7, trash: "p_1-1797319859450".into() }));
        let exists = json::parse(r#"{"ok":false,"error":"session-exists","message":"a session with that id already exists"}"#).unwrap();
        assert_eq!(imported(409, &exists).unwrap_err().0, "session-exists");
        let full = json::parse(r#"{"ok":false,"error":"storage-full","message":"x"}"#).unwrap();
        assert_eq!(imported(507, &full).unwrap_err().0, "storage-full");
        // A 200 without an id is not a success.
        assert!(imported(200, &json::parse(r#"{"ok":true}"#).unwrap()).is_err());
    }
}
