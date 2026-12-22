//! History archive: a session's branches, snapshots and op log as one file (export),
//! and validate_archive for import, where a hostile file is the normal case.
//! Wire format: docs/dev/protocol.md "History archive". A port of server/src/archive.ts, and
//! `matches_the_node_reference` pins every output to the Node one by hash.
//!
//! Never exported: passwords, join code, resume tokens or hashes, IPs, real clientIds.
//! Authors become keys (a1, a2, ...); on import they become imp_a1, ... with no token hash,
//! so nobody can resume them.

use crate::json::{self, js_len, js_string, Obj, Value};
use crate::limits::now_ms;
use crate::logging::iso_time;
use crate::protocol::{branch_ok, is_op_type, validate_op, EEM_VERSION, FORBIDDEN_KEYS, ROLES};
use crate::session::{Session, MAIN};
use crate::snapshots::{as_state, digest_archive, digest_legacy_ops, digest_state, fold_ops, js_text, live_count, new_snapshot_id, snapshot_at};
use std::collections::{HashMap, HashSet};

// The Node importer's limits, except branches: an archive this server writes, it reads back.
pub const MAX_OPS: usize = 200000;
pub const MAX_BYTES: usize = 24 * 1024 * 1024; // an export is refused (too-large), never cut
pub const MAX_IMPORT_BYTES: usize = 32 * 1024 * 1024; // the body of POST /admin/api/import
/// Values one imported file may hold. The server's own export is at most MAX_BYTES (24 MB), and
/// its densest content, a unit's loadout (`["",[],0]`), spends about 4 bytes a value; an op ~14.
/// A file of nothing but `[1,1,1,...` spends 2, and the tree for 16 million of those took 1.1 GB.
/// One value per 3 bytes of the largest export passes every real export and refuses the bomb.
pub const MAX_IMPORT_NODES: usize = MAX_BYTES / 3;
/// Members of one object in an imported file (the entity map of a snapshot is the largest: 50000).
pub const MAX_IMPORT_KEYS: usize = 100_000;

/// Deleted branches whose operations a file may still hold (`validate_archive`).
const MAX_ORPHAN_BRANCHES: usize = 1000;

/// An archive's text, parsed with the import bounds. Called where the body is read, before any
/// lock (transport.rs), and by the socket upload; never the unbounded `json::parse`.
pub fn parse_import(text: &str) -> Result<Value, crate::json::ParseError> {
    std::panic::catch_unwind(|| crate::json::parse_capped(text, crate::json::MAX_DEPTH, MAX_IMPORT_NODES, MAX_IMPORT_KEYS)).unwrap_or(Err(crate::json::ParseError::Syntax))
}
pub const MAX_AUTHORS: usize = 256;
/// The session cap itself (main included), so every session that exports imports again. It was 32,
/// Node's cap, while a session here grows to 64: such a session exported an archive its own import
/// refused (`too-large`). Node still refuses an archive of more than 32.
pub const MAX_BRANCHES: usize = crate::server::MAX_BRANCHES;
pub const MAX_SNAPSHOTS: usize = 10;
pub const MAX_STATE_ENTITIES: i64 = 50000; // across all snapshots of one archive
pub const MAX_WS_BYTES: usize = 900 * 1024; // session.export answers inline only below this
pub const MAX_CHANGELOG_LINES: usize = 2000;

/// What `nameOf(clientId)` answers: the display name, role and colour of a member.
#[derive(Clone, Debug, Default)]
pub struct NameInfo {
    pub name: String,
    pub role: Option<String>,
    pub color: Option<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ArchiveErr {
    pub error: &'static str,
    pub message: String,
}

fn fail<T>(error: &'static str, message: impl Into<String>) -> Result<T, ArchiveErr> {
    Err(ArchiveErr { error, message: message.into() })
}

#[derive(Clone, Debug, PartialEq)]
pub struct Author {
    pub key: String,
    pub name: String,
    pub color: String,
    pub role: String,
    pub ops: usize,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ArchBranch {
    pub name: String,
    pub parent: String,
    pub base: i64,
    pub head: i64,
    pub merged: bool,
    pub created_at: f64,
    pub by: String,
    pub label: String,
    pub ops: usize,
}

/// A validated archive. `snapshots` and `ops` are in the server's Snapshot / Op shape.
#[derive(Clone, Debug)]
pub struct Parsed {
    pub title: String,
    pub topic: String,
    pub world: String,
    pub map: String,
    pub compacted_before: i64,
    #[allow(dead_code)]
    pub created_at: f64,
    pub authors: Vec<Author>,
    pub branches: Vec<ArchBranch>,
    pub snapshots: Vec<Value>,
    pub ops: Vec<Value>,
    /// `session.requiredMods`, cleaned like a session setting; empty in an archive from before 0.7.
    pub required_mods: Vec<Value>,
    /// Live entities on main at the last op (or at the newest version when the log was compacted).
    pub entities: usize,
    /// Some op or version state holds code (init lines and the like): a code-off session refuses it.
    pub holds_code: bool,
    pub exported_at: String,
    pub generator: String,
    /// `session.visibility` as exported ("public" or "private"), "" when the file has neither.
    pub visibility: String,
    /// `session.enforceMods`: joiners without the required mods are refused.
    pub enforce_mods: bool,
    /// Operations left out because their branch is gone (see `validate_archive`), and those branches.
    pub dropped_ops: usize,
    pub dropped_branches: Vec<String>,
}

impl Parsed {
    /// What an answer says of the operations left out; nothing when there are none.
    pub fn dropped(&self) -> Option<Value> {
        if self.dropped_ops == 0 {
            return None;
        }
        let names = self.dropped_branches.iter().map(|b| Value::from(b.as_str())).collect();
        Some(Value::Obj(Obj::new().with("ops", self.dropped_ops).with("branches", Value::Arr(names))))
    }
}

fn key_ok(s: &str) -> bool {
    (1..=16).contains(&s.len()) && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
}

fn color_ok(s: &str) -> bool {
    let b = s.as_bytes();
    (b.len() == 7 || b.len() == 9) && b[0] == b'#' && b[1..].iter().all(|c| c.is_ascii_hexdigit())
}

fn snap_id_ok(s: &str) -> bool {
    let Some(h) = s.strip_prefix("snap_") else { return false };
    (4..=16).contains(&h.len()) && h.bytes().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}

fn opid_ok(s: &str) -> bool {
    (1..=64).contains(&s.len()) && s.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'.' | b':' | b'-'))
}

/// `clean(v, max)`: a string with control characters and white-space runs as one space, trimmed, cut.
fn clean(v: &Value, max: usize) -> String {
    match v.as_str() {
        Some(s) => crate::mfiles::clean_line(s, max),
        None => String::new(),
    }
}

/// `typeof v === 'object' && !Array.isArray(v)` (and not null).
fn is_obj(v: &Value) -> bool {
    v.is_obj()
}

/// 'YYYY-MM-DD HH:MM' (UTC). A string, because a game client reads numbers as
/// 32-bit floats and a millisecond timestamp loses minutes in that precision.
pub fn at_text(ms: f64) -> String {
    snapshot_at(ms)
}

fn is_main(o: &Value) -> bool {
    !matches!(o.get("branch").as_str(), Some(b) if !b.is_empty() && b != MAIN)
}

struct Authors {
    list: Vec<Author>,
    key_of: HashMap<String, String>,
}

impl Authors {
    fn key(&mut self, cid: &str, name_of: &dyn Fn(&str) -> NameInfo) -> String {
        if let Some(k) = self.key_of.get(cid) {
            return k.clone();
        }
        // Past 256 authors the rest are credited to the last one: wrong for them, but the list
        // stays bounded, and the Node export does exactly the same.
        if self.list.len() >= MAX_AUTHORS {
            return self.list[self.list.len() - 1].key.clone();
        }
        let k = format!("a{}", self.list.len() + 1);
        self.key_of.insert(cid.to_string(), k.clone());
        let info = if cid.is_empty() { NameInfo { name: "server".into(), role: None, color: None } } else { name_of(cid) };
        let role = info.role.filter(|r| ROLES.contains(&r.as_str())).unwrap_or_else(|| "editor".into());
        let mut name = crate::mfiles::clean_line(&info.name, 48);
        if name.is_empty() {
            name = if cid.is_empty() { "server".into() } else { "unknown".into() };
        }
        let color = info.color.filter(|c| color_ok(c)).unwrap_or_default();
        self.list.push(Author { key: k.clone(), name, color, role, ops: 0 });
        k
    }
}

fn author_json(a: &Author) -> Value {
    Value::Obj(Obj::new().with("key", a.key.as_str()).with("name", a.name.as_str()).with("color", a.color.as_str()).with("role", a.role.as_str()).with("ops", a.ops))
}

fn opt(v: &Value, k: &str) -> Option<Value> {
    v.get_opt(k).cloned()
}

/// `buildArchive(session, nameOf, { states, now })`. `now` None (or 0) is the current time.
pub fn build_archive(session: &Session, name_of: &dyn Fn(&str) -> NameInfo, states: bool, now: Option<f64>) -> Result<Value, ArchiveErr> {
    let ops = &session.ops;
    if ops.len() > MAX_OPS {
        return fail("too-large", format!("more than {} operations", MAX_OPS));
    }
    let mut au = Authors { list: Vec::new(), key_of: HashMap::new() };
    let mut per_branch: HashMap<String, usize> = HashMap::new();
    let mut out_ops = Vec::with_capacity(ops.len());
    // The newest revision a version may name: importers refuse one past the last operation.
    let mut last_rev = session.compacted_before;
    for op in ops {
        // Deleting a branch leaves its operations in the log. They belong to nothing the file
        // lists, and an importer refuses the whole file over the first of them.
        if !is_main(op) && !op.get("branch").as_str().map(|b| session.branches.contains(b)).unwrap_or(false) {
            continue;
        }
        last_rev = last_rev.max(crate::session::rev_of(op));
        let a = au.key(op.get("clientId").as_str().unwrap_or(""), name_of);
        if let Some(x) = au.list.iter_mut().find(|x| x.key == a) {
            x.ops += 1;
        }
        let b = match op.get("branch").as_str() {
            Some(s) if !s.is_empty() => s.to_string(),
            _ => MAIN.to_string(),
        };
        *per_branch.entry(b.clone()).or_insert(0) += 1;
        let mut o = Obj::new()
            .with_opt("operationId", opt(op, "operationId"))
            .with_opt("revision", opt(op, "revision"))
            .with_opt("type", opt(op, "type"))
            .with_opt("entityId", opt(op, "entityId"))
            .with("author", a.as_str())
            .with_opt("timestamp", opt(op, "timestamp"));
        if op.get("seq").is_int() {
            o.set("seq", op.get("seq").clone());
        }
        if b != MAIN {
            o.set("branch", b.as_str().into());
        }
        if op.get("baseRevision").is_int() {
            o.set("baseRevision", op.get("baseRevision").clone());
        }
        if op.get("batch").is_str() {
            o.set("batch", op.get("batch").clone());
        }
        if let Some(p) = op.get_opt("payload") {
            o.set("payload", p.clone());
        }
        out_ops.push(Value::Obj(o));
    }
    let mut branches = Vec::new();
    for b in session.branches.values() {
        let parent = if b.name == MAIN { String::new() } else if b.parent.is_empty() { MAIN.to_string() } else { b.parent.clone() };
        let by = if b.by.is_empty() { String::new() } else { au.key(&b.by, name_of) };
        branches.push(Value::Obj(
            Obj::new()
                .with("name", b.name.as_str())
                .with("parent", parent)
                .with("base", b.base)
                .with("head", b.head)
                .with("merged", b.merged)
                .with("createdAt", b.created_at)
                .with("by", by)
                .with("label", crate::mfiles::clean_line(&b.label, 80))
                .with("ops", per_branch.get(&b.name).copied().unwrap_or(0)),
        ));
    }
    let mut snaps = Vec::new();
    let all = &session.snapshots;
    for s in &all[all.len().saturating_sub(MAX_SNAPSHOTS)..] {
        let id = if s.get("id").truthy() { s.get("id").clone() } else { Value::from("") };
        let author = match s.get("by").as_str() {
            Some(by) if !by.is_empty() => au.key(by, name_of),
            _ => String::new(),
        };
        let mut o = Obj::new()
            .with("id", id)
            .with_opt("revision", opt(s, "revision").map(|r| if r.as_f64().unwrap_or(0.0) > last_rev as f64 { Value::from(last_rev) } else { r }))
            .with_opt("createdAt", opt(s, "createdAt"))
            .with("at", at_text(s.get("createdAt").as_f64().unwrap_or(f64::NAN)))
            .with("label", clean(s.get("label"), 80))
            .with_opt("digest", opt(s, "digest"))
            .with("author", author)
            .with("authorName", clean(s.get("byName"), 48));
        if states {
            if let Some(st) = s.get_opt("state") {
                o.set("state", st.clone());
            }
        }
        snaps.push(Value::Obj(o));
    }
    let head = fold_ops(ops.iter().filter(|o| is_main(o)), 0);
    let live = live_count(&head);
    let st = &session.settings;
    let n_ops = out_ops.len();
    let n_branches = branches.len();
    let n_snaps = snaps.len();
    let now = match now {
        Some(n) if n != 0.0 && !n.is_nan() => n,
        _ => now_ms(),
    };
    let sess = Obj::new()
        .with("id", session.session_id.as_str())
        .with("title", crate::mfiles::clean_line(&st.title, 64))
        .with("topic", crate::mfiles::clean_line(&st.topic, 96))
        .with("world", crate::mfiles::clean_line(if st.world.is_empty() { &st.map } else { &st.world }, 64))
        .with("map", crate::mfiles::clean_line(&st.map, 64))
        .with("visibility", st.visibility.as_str())
        .with("createdAt", session.created_at)
        .with("revision", session.revision)
        .with("compactedBefore", session.compacted_before);
    // The mods a joiner needs, so an import (and its inspect) can say so before anyone opens it.
    // Left out when there are none: an archive of a session without mods reads as before.
    let mut sess = sess;
    if !st.required_mods.is_empty() {
        sess.set("requiredMods", Value::Arr(st.required_mods.clone()));
    }
    if st.enforce_mods {
        sess.set("enforceMods", true.into());
    }
    let stats = Obj::new()
        .with("ops", n_ops)
        .with("entities", live)
        .with("branches", n_branches)
        .with("snapshots", n_snaps)
        .with("headDigest", digest_archive(&head))
        .with("headRevision", session.revision);
    let archive = Obj::new()
        .with("v", 1)
        .with("kind", "eem.history")
        .with("format", 1)
        .with("exportedAt", iso_time(now))
        .with("generator", format!("eem-server {}", EEM_VERSION))
        .with("session", sess)
        .with("authors", Value::Arr(au.list.iter().map(author_json).collect()))
        .with("branches", Value::Arr(branches))
        .with("snapshots", Value::Arr(snaps))
        .with("ops", Value::Arr(out_ops))
        .with("stats", stats);
    let mut archive = Value::Obj(archive);
    let mut size = json::stringify(&archive).len();
    if size > MAX_BYTES && states {
        // The states are the bulk and the op log rebuilds them: drop them before giving up.
        if let Some(ss) = archive.as_obj_mut().and_then(|a| a.get_mut("snapshots")).and_then(|s| s.as_arr_mut()) {
            for s in ss.iter_mut() {
                s.remove("state");
            }
        }
        archive.set("statesOmitted", true);
        size = json::stringify(&archive).len();
    }
    if size > MAX_BYTES {
        return fail("too-large", format!("the archive exceeds {} bytes", MAX_BYTES));
    }
    Ok(archive)
}

fn describe(ops: &[&Value]) -> String {
    let of = |t: &str| -> Vec<&Value> { ops.iter().copied().filter(|o| o.get("type").as_str() == Some(t)).collect() };
    let n = |t: &str| of(t).len();
    let ents = |t: &str| {
        let mut seen: Vec<&Value> = Vec::new();
        for o in of(t) {
            let id = o.get("entityId");
            if !seen.contains(&id) {
                seen.push(id);
            }
        }
        seen.len()
    };
    let plural = |k: usize, one: &str, many: &str| format!("{} {}", k, if k == 1 { one } else { many });
    let mut parts: Vec<String> = Vec::new();
    if n("entity.create") > 0 {
        parts.push(format!("created {}", plural(ents("entity.create"), "object", "objects")));
    }
    if n("entity.transform") > 0 {
        parts.push(format!("moved {}", plural(ents("entity.transform"), "object", "objects")));
    }
    if n("entity.attribute") > 0 {
        parts.push(format!("changed {}", plural(n("entity.attribute"), "attribute", "attributes")));
    }
    if n("entity.type") > 0 {
        parts.push(format!("changed the type of {}", plural(ents("entity.type"), "object", "objects")));
    }
    if n("entity.delete") > 0 {
        parts.push(format!("deleted {}", plural(ents("entity.delete"), "object", "objects")));
    }
    if n("connection.add") > 0 || n("connection.remove") > 0 {
        parts.push(format!("changed {}", plural(n("connection.add") + n("connection.remove"), "link", "links")));
    }
    if n("mission.attribute") > 0 {
        parts.push(format!("changed {}", plural(n("mission.attribute"), "mission setting", "mission settings")));
    }
    if n("undo.inverse") > 0 {
        parts.push(format!("undid {}", plural(n("undo.inverse"), "change", "changes")));
    }
    if parts.is_empty() {
        "edited".into()
    } else {
        parts.join(", ")
    }
}

struct Group<'a> {
    author: &'a Value,
    branch: String,
    from: f64,
    to: f64,
    ops: Vec<&'a Value>,
}

/// Consecutive ops of one author on one branch, closer than two minutes, are one line.
fn group_ops(ops: &[Value]) -> Vec<Group<'_>> {
    let mut out: Vec<Group> = Vec::new();
    for o in ops {
        let b = if o.get("branch").truthy() { js_string(o.get("branch")) } else { MAIN.to_string() };
        // An older server's op holds the game's uptime, not a time (limits::real_ms): no time, and
        // two of those in a row are as close as can be.
        let ts = crate::limits::real_ms(o.get("timestamp").as_f64()).unwrap_or(f64::NAN);
        if let Some(g) = out.last_mut() {
            if g.author == o.get("author") && g.branch == b && (ts - g.to <= 120000.0 || (ts.is_nan() && g.to.is_nan())) {
                g.to = ts;
                g.ops.push(o);
                continue;
            }
        }
        out.push(Group { author: o.get("author"), branch: b, from: ts, to: ts, ops: vec![o] });
    }
    out
}

#[derive(Clone, Debug, PartialEq)]
pub struct Line {
    pub when: String,
    pub who: String,
    pub branch: String,
    pub what: String,
}

fn arr(v: &Value) -> &[Value] {
    v.as_arr().map(|a| a.as_slice()).unwrap_or(&[])
}

/// The "who changed what" lines of an archive, and how many of the oldest were left out.
pub fn changelog(a: &Value) -> (Vec<Line>, usize) {
    let mut names: Vec<(&Value, &Value)> = Vec::new();
    for x in arr(a.get("authors")) {
        let k = x.get("key");
        match names.iter_mut().find(|(nk, _)| *nk == k) {
            Some(e) => e.1 = x.get("name"),
            None => names.push((k, x.get("name"))),
        }
    }
    let lines: Vec<Line> = group_ops(arr(a.get("ops")))
        .into_iter()
        .map(|g| {
            let who = names.iter().find(|(k, _)| *k == g.author).map(|(_, n)| *n).filter(|n| n.truthy()).map(js_string).unwrap_or_else(|| "unknown".into());
            let when = if g.from.is_nan() { "-".to_string() } else { at_text(g.from) };
            Line { when, who, branch: g.branch.clone(), what: describe(&g.ops) }
        })
        .collect();
    let omitted = lines.len().saturating_sub(MAX_CHANGELOG_LINES);
    if omitted > 0 {
        return (lines[omitted..].to_vec(), omitted);
    }
    (lines, 0)
}

/// Names and labels are member text: escaped, so a name cannot break a table row or turn into a
/// link, and line breaks become one space.
fn md(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut nl = false;
    for c in s.chars() {
        if c == '\r' || c == '\n' {
            if !nl {
                out.push(' ');
            }
            nl = true;
            continue;
        }
        nl = false;
        if matches!(c, '\\' | '`' | '*' | '_' | '{' | '}' | '[' | ']' | '<' | '>' | '|' | '#') {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

/// `String(v)` of a property (`undefined` when absent).
fn sv(v: &Value, k: &str) -> String {
    js_text(v.get_opt(k))
}

/// `a || b` of two properties, as text.
fn or_text(v: &Value, k: &str, fallback: &str) -> String {
    if v.get(k).truthy() {
        js_string(v.get(k))
    } else {
        fallback.to_string()
    }
}

/// `Date.parse` of the `toISOString` form (the only form an archive built here carries); NaN otherwise.
fn parse_iso(s: &str) -> f64 {
    let b = s.as_bytes();
    let digits = |r: std::ops::Range<usize>| -> Option<i64> {
        let t = s.get(r)?;
        if t.is_empty() || !t.bytes().all(|c| c.is_ascii_digit()) {
            return None;
        }
        t.parse().ok()
    };
    let parse = || -> Option<f64> {
        if b.len() != 24 || b[4] != b'-' || b[7] != b'-' || b[10] != b'T' || b[13] != b':' || b[16] != b':' || b[19] != b'.' || b[23] != b'Z' {
            return None;
        }
        let (y, mo, d) = (digits(0..4)?, digits(5..7)?, digits(8..10)?);
        let (h, mi, se, ms) = (digits(11..13)?, digits(14..16)?, digits(17..19)?, digits(20..23)?);
        let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
        let mdays = [31, if leap { 29 } else { 28 }, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
        if !(1..=12).contains(&mo) || d < 1 || d > mdays[(mo - 1) as usize] || h > 24 || mi > 59 || se > 59 {
            return None;
        }
        if h == 24 && (mi != 0 || se != 0 || ms != 0) {
            return None;
        }
        let (yy, mm) = if mo <= 2 { (y - 1, mo + 9) } else { (y, mo - 3) };
        let era = yy.div_euclid(400);
        let yoe = yy - era * 400;
        let doy = (153 * mm + 2) / 5 + d - 1;
        let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
        let days = era * 146097 + doe - 719468;
        Some((((days * 24 + h) * 60 + mi) * 60 + se) as f64 * 1000.0 + ms as f64)
    };
    parse().unwrap_or(f64::NAN)
}

fn exported_text(a: &Value) -> String {
    at_text(a.get("exportedAt").as_str().map(parse_iso).unwrap_or(f64::NAN))
}

pub fn archive_to_markdown(a: &Value) -> String {
    let mut l: Vec<String> = Vec::new();
    let s = a.get("session");
    let st = a.get("stats");
    let title = if s.get("title").truthy() { js_string(s.get("title")) } else { sv(s, "id") };
    l.push(format!("# {} - history", md(&title)));
    l.push(String::new());
    let terrain = if s.get("world").truthy() { format!(", terrain {}", md(&js_string(s.get("world")))) } else { String::new() };
    l.push(format!("Session `{}`{}. Exported {} UTC by {}.", sv(s, "id"), terrain, exported_text(a), md(&sv(a, "generator"))));
    l.push(String::new());
    l.push(format!(
        "Revision {}, {} operations, {} objects now, {} branch(es), {} saved version(s).",
        sv(s, "revision"),
        sv(st, "ops"),
        sv(st, "entities"),
        sv(st, "branches"),
        sv(st, "snapshots")
    ));
    l.push(String::new());
    l.push("## People".into());
    l.push(String::new());
    l.push("| Name | Operations |".into());
    l.push("|---|---|".into());
    for x in arr(a.get("authors")) {
        l.push(format!("| {} | {} |", md(&sv(x, "name")), sv(x, "ops")));
    }
    l.push(String::new());
    l.push("## Branches".into());
    l.push(String::new());
    l.push("| Branch | From | Operations | State |".into());
    l.push("|---|---|---|---|".into());
    for b in arr(a.get("branches")) {
        let from = if b.get("parent").truthy() { format!("{} at r{}", md(&js_string(b.get("parent"))), sv(b, "base")) } else { "-".into() };
        l.push(format!("| {} | {} | {} | {} |", md(&sv(b, "name")), from, sv(b, "ops"), branch_state(b)));
    }
    l.push(String::new());
    l.push("## Saved versions".into());
    l.push(String::new());
    let snaps = arr(a.get("snapshots"));
    if snaps.is_empty() {
        l.push("None.".into());
    } else {
        l.push("| When (UTC) | Version | By | Revision |".into());
        l.push("|---|---|---|---|".into());
        for x in snaps {
            l.push(format!("| {} | {} | {} | r{} |", sv(x, "at"), md(&or_text(x, "label", "-")), md(&or_text(x, "authorName", "-")), sv(x, "revision")));
        }
    }
    l.push(String::new());
    l.push("## Who changed what".into());
    l.push(String::new());
    let (lines, omitted) = changelog(a);
    if omitted > 0 {
        l.push(format!("_The {} oldest lines are left out; the JSON archive has everything._", omitted));
        l.push(String::new());
    }
    if lines.is_empty() {
        l.push("Nothing was edited yet.".into());
    }
    for x in &lines {
        let br = if x.branch != MAIN { format!(" [{}]", md(&x.branch)) } else { String::new() };
        l.push(format!("- {} **{}**{}: {}", x.when, md(&x.who), br, x.what));
    }
    l.push(String::new());
    l.join("\n")
}

fn branch_state(b: &Value) -> &'static str {
    if b.get("name").as_str() == Some(MAIN) {
        "main line"
    } else if b.get("merged").truthy() {
        "merged"
    } else {
        "open"
    }
}

/// Member text in the HTML export: everything that could open a tag or an attribute is escaped.
fn esc(s: &str) -> String {
    let mut o = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => o.push_str("&amp;"),
            '<' => o.push_str("&lt;"),
            '>' => o.push_str("&gt;"),
            '"' => o.push_str("&quot;"),
            '\'' => o.push_str("&#39;"),
            _ => o.push(c),
        }
    }
    o
}

fn rows(cells: &[Vec<String>]) -> String {
    cells.iter().map(|r| format!("<tr>{}</tr>", r.iter().map(|c| format!("<td>{}</td>", esc(c))).collect::<String>())).collect()
}

pub fn archive_to_html(a: &Value) -> String {
    let (lines, omitted) = changelog(a);
    let s = a.get("session");
    let st = a.get("stats");
    let title = if s.get("title").truthy() { js_string(s.get("title")) } else { sv(s, "id") };
    let mut h = String::new();
    h.push_str("<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">");
    h.push_str(&format!("<title>{} - history</title>", esc(&title)));
    h.push_str("<style>body{font:15px/1.5 system-ui,sans-serif;max-width:60rem;margin:2rem auto;padding:0 1rem;color:#1d2125;background:#fff}");
    h.push_str("table{border-collapse:collapse;margin:.5rem 0 1.5rem}td,th{border:1px solid #c5ccd3;padding:.25rem .6rem;text-align:left}");
    h.push_str("code{background:#eef1f4;padding:0 .25rem}li{margin:.15rem 0}@media(prefers-color-scheme:dark){body{background:#14181c;color:#e4e8ec}td,th{border-color:#3a434c}code{background:#232a31}}</style></head><body>");
    h.push_str(&format!("<h1>{} - history</h1>", esc(&title)));
    let terrain = if s.get("world").truthy() { format!(", terrain {}", esc(&js_string(s.get("world")))) } else { String::new() };
    h.push_str(&format!("<p>Session <code>{}</code>{}. Exported {} UTC by {}.</p>", esc(&sv(s, "id")), terrain, esc(&exported_text(a)), esc(&sv(a, "generator"))));
    h.push_str(&format!(
        "<p>Revision {}, {} operations, {} objects now, {} branch(es), {} saved version(s).</p>",
        sv(s, "revision"),
        sv(st, "ops"),
        sv(st, "entities"),
        sv(st, "branches"),
        sv(st, "snapshots")
    ));
    let people: Vec<Vec<String>> = arr(a.get("authors")).iter().map(|x| vec![sv(x, "name"), sv(x, "ops")]).collect();
    h.push_str(&format!("<h2>People</h2><table><tr><th>Name</th><th>Operations</th></tr>{}</table>", rows(&people)));
    let brs: Vec<Vec<String>> = arr(a.get("branches"))
        .iter()
        .map(|b| {
            let from = if b.get("parent").truthy() { format!("{} at r{}", js_string(b.get("parent")), sv(b, "base")) } else { "-".into() };
            vec![sv(b, "name"), from, sv(b, "ops"), branch_state(b).into()]
        })
        .collect();
    h.push_str(&format!("<h2>Branches</h2><table><tr><th>Branch</th><th>From</th><th>Operations</th><th>State</th></tr>{}</table>", rows(&brs)));
    h.push_str("<h2>Saved versions</h2>");
    let snaps = arr(a.get("snapshots"));
    if snaps.is_empty() {
        h.push_str("<p>None.</p>");
    } else {
        let sr: Vec<Vec<String>> = snaps.iter().map(|x| vec![sv(x, "at"), or_text(x, "label", "-"), or_text(x, "authorName", "-"), format!("r{}", sv(x, "revision"))]).collect();
        h.push_str(&format!("<table><tr><th>When (UTC)</th><th>Version</th><th>By</th><th>Revision</th></tr>{}</table>", rows(&sr)));
    }
    h.push_str("<h2>Who changed what</h2>");
    if omitted > 0 {
        h.push_str(&format!("<p><em>The {} oldest lines are left out; the JSON archive has everything.</em></p>", omitted));
    }
    if lines.is_empty() {
        h.push_str("<p>Nothing was edited yet.</p>");
    } else {
        h.push_str("<ul>");
        for x in &lines {
            let br = if x.branch != MAIN { format!(" [{}]", esc(&x.branch)) } else { String::new() };
            h.push_str(&format!("<li>{} <strong>{}</strong>{}: {}</li>", esc(&x.when), esc(&x.who), br, esc(&x.what)));
        }
        h.push_str("</ul>");
    }
    h.push_str("</body></html>\n");
    h
}

/// File name stem: `EEM_<session>_<YYYYMMDD-HHMMSS>`, only `[A-Za-z0-9_-]`, so a session id cannot
/// put a path in a download name. `now` None (or 0) is the current time.
pub fn archive_stem(session_id: &str, now: Option<f64>) -> String {
    let now = match now {
        Some(n) if n != 0.0 && !n.is_nan() => n,
        _ => now_ms(),
    };
    let iso: String = iso_time(now).chars().filter(|c| *c != '-' && *c != ':').collect();
    let d: String = iso.replacen('T', "-", 1).chars().take(15).collect();
    let src = if session_id.is_empty() { "session" } else { session_id };
    let mut sid = String::new();
    let mut run = false;
    for c in src.chars() {
        if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
            sid.push(c);
            run = false;
        } else {
            if !run {
                sid.push('_');
            }
            run = true;
        }
    }
    let sid: String = sid.trim_matches('_').chars().take(48).collect();
    format!("EEM_{}_{}", if sid.is_empty() { "session" } else { &sid }, d)
}

/// Re-build a snapshot state from untrusted JSON: only well-formed entities survive.
fn clean_state(raw: &Value, budget: &mut i64) -> Option<Value> {
    if !is_obj(raw) || !is_obj(raw.get("entities")) {
        return None;
    }
    let mut copy = raw.clone();
    let ids = raw.get("entities").as_obj().map(|o| o.key_list()).unwrap_or_default();
    *budget -= ids.len() as i64;
    if *budget < 0 {
        return None;
    }
    {
        let ents = copy.as_obj_mut()?.get_mut("entities")?.as_obj_mut()?;
        for id in &ids {
            let e = ents.get_mut(id)?;
            if FORBIDDEN_KEYS.contains(&id.as_str()) || js_len(id) > 64 || !is_obj(e) {
                return None;
            }
            e.set("entityId", id.as_str());
        }
    }
    if !is_obj(copy.get("mission")) {
        copy.set("mission", Obj::new());
    }
    if let Some(c) = copy.get_opt("connections") {
        if !c.is_arr() {
            copy.remove("connections");
        }
    }
    Some(as_state(&copy))
}

pub fn validate_archive(raw: &Value) -> Result<Parsed, ArchiveErr> {
    if !is_obj(raw) {
        return fail("bad-archive", "the file is not a JSON object");
    }
    if raw.get("kind").as_str() != Some("eem.history") {
        return fail("bad-archive", "not an EEM history archive (kind eem.history expected)");
    }
    if raw.get("v").as_f64() != Some(1.0) || raw.get("format").as_f64() != Some(1.0) {
        return fail("bad-version", "unsupported archive version (this server reads v 1, format 1)");
    }
    let sess = raw.get("session");
    if !is_obj(sess) {
        return fail("bad-archive", "session section is missing");
    }
    let (Some(r_ops), Some(r_authors), Some(r_branches), Some(r_snaps)) = (raw.get("ops").as_arr(), raw.get("authors").as_arr(), raw.get("branches").as_arr(), raw.get("snapshots").as_arr()) else {
        return fail("bad-archive", "ops, authors, branches and snapshots must be lists");
    };
    if r_ops.len() > MAX_OPS {
        return fail("too-large", format!("more than {} operations", MAX_OPS));
    }
    if r_authors.len() > MAX_AUTHORS {
        return fail("too-large", format!("more than {} authors", MAX_AUTHORS));
    }
    if r_branches.len() > MAX_BRANCHES {
        return fail("too-large", format!("more than {} branches", MAX_BRANCHES));
    }
    if r_snaps.len() > MAX_SNAPSHOTS {
        return fail("too-large", format!("more than {} saved versions", MAX_SNAPSHOTS));
    }

    let mut authors: Vec<Author> = Vec::new();
    let mut keys: HashSet<String> = HashSet::new();
    for a in r_authors {
        let k = match a.get("key").as_str() {
            Some(k) if is_obj(a) && key_ok(k) && !keys.contains(k) => k.to_string(),
            _ => return fail("bad-author", "an author has a missing, bad or repeated key"),
        };
        keys.insert(k.clone());
        let mut name = clean(a.get("name"), 48);
        if name.is_empty() {
            name = "unknown".into();
        }
        let color = match a.get("color").as_str() {
            Some(c) if color_ok(c) => c.to_lowercase(),
            _ => String::new(),
        };
        authors.push(Author { key: k, name, color, role: "editor".into(), ops: 0 });
    }

    let mut branches: Vec<ArchBranch> = Vec::new();
    let mut names: HashSet<String> = HashSet::from([MAIN.to_string()]);
    for b in r_branches {
        let name = match b.get("name").as_str() {
            Some(n) if is_obj(b) && branch_ok(n) => n.to_string(),
            _ => return fail("bad-branch", "a branch has a bad name"),
        };
        if name == MAIN {
            continue;
        }
        if names.contains(&name) {
            return fail("bad-branch", format!("branch \"{}\" is listed twice", name));
        }
        names.insert(name.clone());
        let parent = match b.get("parent").as_str() {
            Some(p) if !p.is_empty() && p != name && branch_ok(p) => p.to_string(),
            _ => MAIN.to_string(),
        };
        let base = b.get("base");
        let created = b.get("createdAt").as_f64().filter(|n| n.is_finite());
        branches.push(ArchBranch {
            name,
            parent,
            base: if base.is_int() && base.as_f64().unwrap_or(-1.0) >= 0.0 { base.as_f64().unwrap_or(0.0) as i64 } else { 0 },
            head: 0,
            merged: b.get("merged").as_bool() == Some(true),
            created_at: created.unwrap_or_else(now_ms),
            by: b.get("by").as_str().filter(|k| keys.contains(*k)).unwrap_or("").to_string(),
            label: clean(b.get("label"), 80),
            ops: 0,
        });
    }
    for b in &branches {
        if !names.contains(&b.parent) {
            return fail("bad-branch", format!("branch \"{}\" forks from \"{}\" which is not in the archive", b.name, b.parent));
        }
    }

    let mut ops: Vec<Value> = Vec::new();
    let mut ids: HashSet<String> = HashSet::new();
    let mut last = 0.0f64;
    // Operations of a branch the file does not list. Servers up to 0.7.0 kept the operations of a
    // deleted branch in the log and exported them, so their own files came back as `bad-op`. They
    // are checked like the others, then left out, provided the main line still adds up to the
    // digest the file states (below): a file where main lost operations to a made-up branch stays
    // refused.
    let mut dropped_ops = 0usize;
    let mut dropped_branches: Vec<String> = Vec::new();
    let mut first_orphan = String::new();
    let mut kept_last = 0.0f64;
    for (i, o) in r_ops.iter().enumerate() {
        let at = format!("operation #{}", i + 1);
        if !is_obj(o) {
            return fail("bad-op", format!("{} is not an object", at));
        }
        let rv = o.get("revision");
        let rev = rv.as_f64().unwrap_or(f64::NAN);
        if !rv.is_int() || rev <= last {
            return fail("bad-op", format!("{}: revisions must be whole numbers in strictly increasing order", at));
        }
        let ty = match o.get("type").as_str() {
            Some(t) if is_op_type(t) => t.to_string(),
            _ => return fail("bad-op", format!("{}: unknown operation type", at)),
        };
        let author = match o.get("author").as_str() {
            Some(a) if keys.contains(a) => a.to_string(),
            _ => return fail("bad-op", format!("{}: its author is not in the authors list", at)),
        };
        let branch = match o.get("branch").as_str() {
            Some(b) if !b.is_empty() => b.to_string(),
            _ => MAIN.to_string(),
        };
        let orphan = !names.contains(&branch);
        if orphan {
            let vouched = raw.get("stats").get("headDigest").is_str() || sess.get("compactedBefore").as_f64().unwrap_or(0.0) > 0.0;
            let known = dropped_branches.contains(&branch);
            if !vouched || !branch_ok(&branch) || (!known && dropped_branches.len() >= MAX_ORPHAN_BRANCHES) {
                return fail("bad-op", format!("{}: it names a branch the archive does not list", at));
            }
            if first_orphan.is_empty() {
                first_orphan = at.clone();
            }
            if !known {
                dropped_branches.push(branch.clone());
            }
        }
        let op_id = match o.get("operationId").as_str() {
            Some(s) if opid_ok(s) && !ids.contains(s) => s.to_string(),
            _ => format!("imp_{}", json::num_to_string(rev)),
        };
        if ids.contains(&op_id) {
            return fail("bad-op", format!("{}: operation id repeated", at));
        }
        ids.insert(op_id.clone());
        let mut probe = Obj::new()
            .with("operationId", op_id)
            .with("clientId", format!("imp_{}", author))
            .with("sessionId", "imported")
            .with("revision", 0)
            .with("type", ty)
            .with_opt("entityId", opt(o, "entityId"))
            .with_opt("payload", opt(o, "payload"))
            .with_opt("timestamp", opt(o, "timestamp"));
        if branch != MAIN {
            probe.set("branch", branch.as_str().into());
        }
        if let Some(b) = o.get_opt("batch") {
            probe.set("batch", b.clone());
        }
        if let Some(b) = o.get_opt("baseRevision") {
            probe.set("baseRevision", b.clone());
        }
        let mut op = Value::Obj(probe);
        if let Some(bad) = validate_op(&op) {
            return fail("bad-op", format!("{}: {}", at, bad));
        }
        op.set("revision", rev);
        let seq = o.get("seq");
        if seq.is_int() && seq.as_f64().unwrap_or(0.0) > 0.0 {
            op.set("seq", seq.clone());
        }
        last = rev;
        if orphan {
            dropped_ops += 1;
            continue;
        }
        kept_last = rev;
        ops.push(op);
        if let Some(x) = authors.iter_mut().find(|x| x.key == author) {
            x.ops += 1;
        }
    }

    let mut budget = MAX_STATE_ENTITIES;
    let mut snapshots: Vec<Value> = Vec::new();
    let mut snap_ids: HashSet<String> = HashSet::new();
    for s in r_snaps {
        if !is_obj(s) {
            return fail("bad-snapshot", "a saved version is not an object");
        }
        let rv = s.get("revision");
        let rev = rv.as_f64().unwrap_or(f64::NAN);
        if !rv.is_int() || rev < 0.0 || rev > last {
            return fail("bad-snapshot", "a saved version has a revision outside the history");
        }
        // Taken after the last operation kept: main did not change in between, and a version past
        // the session's head would be refused when someone asks for it.
        let rev = if dropped_ops > 0 { rev.min(kept_last.max(sess.get("compactedBefore").as_f64().unwrap_or(0.0))) } else { rev };
        let id = match s.get("id").as_str() {
            Some(x) if snap_id_ok(x) && !snap_ids.contains(x) => x.to_string(),
            _ => new_snapshot_id(),
        };
        snap_ids.insert(id.clone());
        let state = match s.get_opt("state") {
            // States left out of the archive: rebuilt from the op log (main line, up to that revision).
            None => fold_ops(ops.iter().filter(|o| is_main(o) && o.get("revision").as_f64().unwrap_or(0.0) <= rev), 0),
            Some(raw_state) => match clean_state(raw_state, &mut budget) {
                Some(st) => st,
                None => return fail("bad-snapshot", "a saved version carries a state that is malformed or too large"),
            },
        };
        let by = match s.get("author").as_str() {
            Some(a) if keys.contains(a) => format!("imp_{}", a),
            _ => String::new(),
        };
        let mut label = clean(s.get("label"), 80);
        if label.is_empty() {
            label = "imported".into();
        }
        let created = s.get("createdAt").as_f64().filter(|n| n.is_finite()).unwrap_or(0.0);
        let digest = digest_state(&state, None);
        snapshots.push(Value::Obj(
            Obj::new()
                .with("sessionId", "imported")
                .with("revision", rev)
                .with("createdAt", created)
                .with("label", label)
                .with("digest", digest)
                .with("state", state)
                .with("id", id)
                .with("by", by)
                .with("byName", clean(s.get("authorName"), 48)),
        ));
    }

    let cb = sess.get("compactedBefore");
    let compacted_before = if cb.is_int() && cb.as_f64().unwrap_or(0.0) > 0.0 { cb.as_f64().unwrap_or(0.0) as i64 } else { 0 };
    // The main line's state at the last op, folded once: the digest check and the entity count
    // read it. A compacted log does not fold from zero, so it has none.
    let mut main_head = None;
    if compacted_before > 0 {
        if !snapshots.iter().any(|s| s.get("revision").as_f64().unwrap_or(0.0) >= compacted_before as f64) {
            return fail("needs-base", "the history was compacted and the archive has no saved version to start from");
        }
    } else {
        let main_ops: Vec<Value> = ops.iter().filter(|o| is_main(o)).cloned().collect();
        let head = fold_ops(main_ops.iter(), 0);
        if let Some(hd) = raw.get("stats").get("headDigest").as_str().filter(|_| is_obj(raw.get("stats"))) {
            // The log must fold to the state the archive says it ended in: a file edited by hand,
            // or cut in half, does not. An archive exported before 0.5.0 was digested with the old
            // class rule (entity.type left the class alone): that digest is accepted too, or such
            // a file could never come back.
            if digest_archive(&head) != hd && digest_legacy_ops(&main_ops) != hd {
                if dropped_ops > 0 {
                    return fail("bad-op", format!("{}: it names a branch the archive does not list", first_orphan));
                }
                return fail("digest-mismatch", "the operations do not add up to the state the archive claims (damaged or edited file)");
            }
        }
        main_head = Some(head);
    }

    let entities = match &main_head {
        Some(h) => live_count(h),
        None => snapshots.last().map(|s| live_count(s.get("state"))).unwrap_or(0),
    };
    let holds_code = ops.iter().any(crate::protocol::op_carries_code)
        || snapshots.iter().any(|sn| sn.get("state").get("entities").as_obj().map(|es| es.values().any(|e| crate::protocol::strip_code(&mut e.clone()))).unwrap_or(false));
    let required_mods = match sess.get_opt("requiredMods") {
        Some(rm) => crate::protocol::sanitize_settings(&Value::Obj(Obj::new().with("requiredMods", rm.clone()))).get("requiredMods").and_then(|v| v.as_arr()).cloned().unwrap_or_default(),
        None => vec![],
    };
    let visibility = match sess.get("visibility").as_str() {
        Some(v @ ("public" | "private")) => v.to_string(),
        _ => String::new(),
    };
    Ok(Parsed {
        visibility,
        enforce_mods: sess.get("enforceMods").as_bool() == Some(true),
        required_mods,
        entities,
        holds_code,
        exported_at: clean(raw.get("exportedAt"), 32),
        generator: clean(raw.get("generator"), 64),
        title: clean(sess.get("title"), 64),
        topic: clean(sess.get("topic"), 96),
        world: clean(sess.get("world"), 64),
        map: clean(sess.get("map"), 64),
        compacted_before,
        created_at: sess.get("createdAt").as_f64().filter(|n| n.is_finite()).unwrap_or_else(now_ms),
        authors,
        branches,
        snapshots,
        ops,
        dropped_ops,
        dropped_branches,
    })
}

/// What an archive holds, for the "import this?" question, read from a file that passed
/// validate_archive and was not imported. `bytes` is the file's size as received.
pub fn inspect(p: &Parsed, bytes: usize) -> Value {
    let versions: Vec<Value> = p
        .snapshots
        .iter()
        .map(|s| {
            let at = s.get("createdAt").as_f64().filter(|t| *t > 0.0);
            Value::Obj(
                Obj::new()
                    .with("revision", s.get("revision").clone())
                    .with("label", s.get("label").clone())
                    .with("createdAt", at.map(Value::Num).unwrap_or(Value::Null))
                    .with("byName", s.get("byName").clone()),
            )
        })
        .collect();
    // The date of the last change: the newest real op time (limits::real_ms), else nothing.
    let last_at = p.ops.iter().rev().find_map(|o| crate::limits::real_ms(o.get("timestamp").as_f64()));
    Value::Obj(
        Obj::new()
            .with("ok", true)
            .with("title", p.title.as_str())
            .with("topic", p.topic.as_str())
            .with("world", if p.world.is_empty() { p.map.as_str() } else { p.world.as_str() })
            .with("map", p.map.as_str())
            .with("entities", p.entities)
            .with("ops", p.ops.len())
            .with("revision", p.ops.last().map(|o| o.get("revision").clone()).unwrap_or(Value::from(0)))
            .with("branches", p.branches.len() + 1)
            .with("versions", Value::Arr(versions))
            .with("authors", p.authors.len())
            .with("createdAt", crate::limits::real_ms(Some(p.created_at)).map(Value::Num).unwrap_or(Value::Null))
            .with("lastAt", last_at.map(Value::Num).unwrap_or(Value::Null))
            .with("exportedAt", p.exported_at.as_str())
            .with("generator", p.generator.as_str())
            .with("bytes", bytes)
            .with("requiredMods", Value::Arr(p.required_mods.clone()))
            .with("enforceMods", p.enforce_mods)
            .with("visibility", if p.visibility.is_empty() { "private" } else { p.visibility.as_str() })
            .with("holdsCode", p.holds_code)
            .with_opt("dropped", p.dropped()),
    )
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::json::{parse, stringify};
    use crate::session::Branch;

    pub(crate) const NOW: f64 = 1750000000000.0;

    /// One session with branches (one named "7"), snapshots, an unknown author and a weird snapshot state.
    pub(crate) const FIXTURE: &str = r#"{"sessionId":"Sess ion/1","revision":6,"createdAt":1700000000000,"compactedBefore":0,"settings":{"title":"My  \u0007 Op\n","topic":" t  x ","map":"Altis","world":"","visibility":"public"},"mainCreatedAt":1699999999000,"branches":[{"name":"feat","base":3,"parent":"main","head":6,"merged":false,"createdAt":1700000100000,"by":"c2","label":"Feature\tbranch"},{"name":"7","base":2,"parent":"","head":2,"merged":true,"createdAt":1700000200000,"by":"","label":""}],"ops":[{"operationId":"op1","clientId":"c1","sessionId":"Sess ion/1","revision":1,"seq":1,"type":"entity.create","entityId":"e1","payload":{"kind":"Object","class":"B_Soldier_F","position":[1,2,3],"rotation":[0,0,90],"attrs":{"name":"x"}},"timestamp":1700000000000},{"operationId":"op2","clientId":"c1","sessionId":"Sess ion/1","revision":2,"seq":2,"type":"entity.transform","entityId":"e1","payload":{"position":[1.0005,2,3]},"timestamp":1700000001000},{"operationId":"op3","clientId":"c2","sessionId":"Sess ion/1","revision":3,"seq":3,"type":"entity.attribute","entityId":"e1","payload":{"key":"skill","value":0.5},"timestamp":1700000005000},{"operationId":"op4","clientId":"c2","sessionId":"Sess ion/1","revision":4,"seq":1,"branch":"feat","type":"entity.create","entityId":"e2","payload":{"kind":"Object","class":"C_Car","position":[5,5,0],"rotation":[0,0,0],"attrs":{}},"timestamp":1700000006000},{"operationId":"op5","clientId":"c1","sessionId":"Sess ion/1","revision":5,"seq":4,"type":"mission.attribute","entityId":"mission","payload":{"section":"Scenario","key":"Title","value":"Hi"},"timestamp":1700000300000,"batch":"b1"},{"operationId":"op6","clientId":"c3","sessionId":"Sess ion/1","revision":6,"seq":5,"type":"entity.delete","entityId":"e1","payload":{},"timestamp":1700000400000,"baseRevision":5}],"snapshots":[{"sessionId":"Sess ion/1","revision":3,"createdAt":1700000002000,"label":"v1 | *bold*","digest":"0000abcd","state":{"entities":{"wA":{"entityId":"wA","class":"Land_\"Box\"","position":"abc","rotation":["5",true,null],"attrs":{"z":1,"a b":2,"_ok":"line1\nline2 \"q\"","flag":true,"nested":{"k":[1,2]},"n":-0.0005,"big":1e21,"nul":null,"1x":3,"half":2.5005},"deleted":false},"wB":{"entityId":"wB","kind":"Logic","class":"ModuleX","logicType":"ModuleY","position":[1.23456789,-0.0005,0.0015],"rotation":[0,0,0]},"e1":{"entityId":"e1","kind":"Object","class":"B_Soldier_F","position":[1,2,3],"rotation":[0,0,90],"attrs":{"name":"x"},"deleted":false,"rev":1},"dead":{"deleted":true,"class":"x"}},"mission":{"Scenario.Title":"Old"},"connections":[{"connection":"Sync","from":"wA","to":"wB","rev":2}]},"id":"snap_abcd","by":"c1","byName":"Alice <A>"},{"sessionId":"Sess ion/1","revision":5,"createdAt":1700000350000,"label":"","digest":"00001505","state":{"entities":{},"mission":{}},"id":"snap_ef01","by":"","byName":""}]}"#;

    const HOSTILE: &str = r#"[  null, [], {"kind":"x"}, {"kind":"eem.history","v":2,"format":1},  {"kind":"eem.history","v":1,"format":1,"session":[]},  {"kind":"eem.history","v":1,"format":1,"session":{},"ops":{},"authors":[],"branches":[],"snapshots":[]},  {"kind":"eem.history","v":1,"format":1,"session":{},"ops":[],"authors":[{"key":"a1"},{"key":"a1"}],"branches":[],"snapshots":[]},  {"kind":"eem.history","v":1,"format":1,"session":{},"ops":[],"authors":[{"key":"a b"}],"branches":[],"snapshots":[]},  {"kind":"eem.history","v":1,"format":1,"session":{},"ops":[],"authors":[],"branches":[{"name":"../x"}],"snapshots":[]},  {"kind":"eem.history","v":1,"format":1,"session":{},"ops":[],"authors":[],"branches":[{"name":"b"},{"name":"b"}],"snapshots":[]},  {"kind":"eem.history","v":1,"format":1,"session":{},"ops":[],"authors":[],"branches":[{"name":"b","parent":"c"}],"snapshots":[]},  {"kind":"eem.history","v":1,"format":1,"session":{},"ops":[5],"authors":[],"branches":[],"snapshots":[]},  {"kind":"eem.history","v":1,"format":1,"session":{},"ops":[{"revision":0}],"authors":[],"branches":[],"snapshots":[]},  {"kind":"eem.history","v":1,"format":1,"session":{},"ops":[{"revision":1,"type":"rm -rf"}],"authors":[],"branches":[],"snapshots":[]},  {"kind":"eem.history","v":1,"format":1,"session":{},"ops":[{"revision":1,"type":"entity.delete","author":"zz"}],"authors":[{"key":"a1"}],"branches":[],"snapshots":[]},  {"kind":"eem.history","v":1,"format":1,"session":{},"ops":[{"revision":1,"type":"entity.delete","author":"a1","branch":"nope"}],"authors":[{"key":"a1"}],"branches":[],"snapshots":[]},  {"kind":"eem.history","v":1,"format":1,"session":{},"ops":[{"revision":1,"type":"entity.delete","author":"a1","entityId":"__proto__","timestamp":1}],"authors":[{"key":"a1"}],"branches":[],"snapshots":[]},  {"kind":"eem.history","v":1,"format":1,"session":{},"ops":[{"revision":1,"type":"entity.delete","author":"a1","entityId":"e","timestamp":1,"batch":null}],"authors":[{"key":"a1"}],"branches":[],"snapshots":[]},  {"kind":"eem.history","v":1,"format":1,"session":{},"ops":[{"operationId":"imp_2","revision":1,"type":"entity.delete","author":"a1","entityId":"e","timestamp":1},{"revision":2,"type":"entity.delete","author":"a1","entityId":"e","timestamp":1}],"authors":[{"key":"a1"}],"branches":[],"snapshots":[]},  {"kind":"eem.history","v":1,"format":1,"session":{},"ops":[{"revision":1,"type":"entity.delete","author":"a1","entityId":"e","timestamp":1}],"authors":[{"key":"a1"}],"branches":[],"snapshots":[{"revision":2}]},  {"kind":"eem.history","v":1,"format":1,"session":{},"ops":[{"revision":1,"type":"entity.delete","author":"a1","entityId":"e","timestamp":1}],"authors":[{"key":"a1"}],"branches":[],"snapshots":[{"revision":1,"state":{"entities":{"constructor":{}}}}]},  {"kind":"eem.history","v":1,"format":1,"session":{},"ops":[{"revision":1,"type":"entity.delete","author":"a1","entityId":"e","timestamp":1}],"authors":[{"key":"a1"}],"branches":[],"snapshots":[{"revision":1,"state":{"entities":{"x":[]}}}]},  {"kind":"eem.history","v":1,"format":1,"session":{},"ops":[{"revision":1,"type":"entity.delete","author":"a1","entityId":"e","timestamp":1}],"authors":[{"key":"a1"}],"branches":[],"snapshots":[{"revision":1,"state":null}]},  {"kind":"eem.history","v":1,"format":1,"session":{"compactedBefore":5},"ops":[{"revision":1,"type":"entity.delete","author":"a1","entityId":"e","timestamp":1}],"authors":[{"key":"a1"}],"branches":[],"snapshots":[{"revision":1}]},  {"kind":"eem.history","v":1,"format":1,"session":{},"ops":[{"revision":1,"type":"entity.delete","author":"a1","entityId":"e","timestamp":1}],"authors":[{"key":"a1"}],"branches":[],"snapshots":[],"stats":{"headDigest":"deadbeef"}},  {"kind":"eem.history","v":1,"format":1,"session":{},"ops":[{"revision":1,"type":"entity.delete","author":"a1","entityId":"e","timestamp":1}],"authors":[{"key":"a1"}],"branches":[],"snapshots":[],"stats":{"headDigest":"00001505"}},  {"kind":"eem.history","v":1,"format":1,"session":{},"ops":[{"revision":1,"type":"entity.create","author":"a1","entityId":"e","timestamp":1,"payload":"x"}],"authors":[{"key":"a1"}],"branches":[],"snapshots":[]} ]"#;

    pub(crate) fn fixture_session() -> Session {
        let fx = parse(FIXTURE).unwrap();
        let mut s = Session::new(fx.str_of("sessionId").unwrap());
        s.revision = fx.get("revision").as_int().unwrap();
        s.created_at = fx.get("createdAt").as_f64().unwrap();
        s.compacted_before = fx.get("compactedBefore").as_int().unwrap();
        let st = fx.get("settings");
        s.settings.title = st.str_of("title").unwrap().into();
        s.settings.topic = st.str_of("topic").unwrap().into();
        s.settings.map = st.str_of("map").unwrap().into();
        s.settings.world = st.str_of("world").unwrap().into();
        s.settings.visibility = st.str_of("visibility").unwrap().into();
        s.branches.get_mut(MAIN).unwrap().created_at = fx.get("mainCreatedAt").as_f64().unwrap();
        for b in fx.get("branches").as_arr().unwrap() {
            let name = b.str_of("name").unwrap();
            s.branches.set(
                name,
                Branch {
                    name: name.into(),
                    base: b.get("base").as_int().unwrap(),
                    parent: b.str_of("parent").unwrap().into(),
                    head: b.get("head").as_int().unwrap(),
                    seq: 0,
                    merged: b.get("merged").as_bool().unwrap(),
                    created_at: b.get("createdAt").as_f64().unwrap(),
                    by: b.str_of("by").unwrap().into(),
                    label: b.str_of("label").unwrap().into(),
                    ..Default::default()
                },
            );
        }
        s.ops = fx.get("ops").as_arr().unwrap().clone();
        s.snapshots = fx.get("snapshots").as_arr().unwrap().clone();
        s.snapshot = Some(s.snapshots[0].clone());
        s
    }

    pub(crate) fn name_of(cid: &str) -> NameInfo {
        match cid {
            "c1" => NameInfo { name: "Alice".into(), role: Some("admin".into()), color: Some("#AABBCC".into()) },
            "c2" => NameInfo { name: "Bob\n  the <builder>".into(), role: Some("weird".into()), color: Some("red".into()) },
            _ => NameInfo { name: String::new(), role: Some("editor".into()), color: Some(String::new()) },
        }
    }

    fn parsed_json(p: &Parsed) -> String {
        let authors = p.authors.iter().map(author_json).collect();
        let branches = p
            .branches
            .iter()
            .map(|b| {
                Value::Obj(
                    Obj::new()
                        .with("name", b.name.as_str())
                        .with("parent", b.parent.as_str())
                        .with("base", b.base)
                        .with("head", b.head)
                        .with("merged", b.merged)
                        .with("createdAt", b.created_at)
                        .with("by", b.by.as_str())
                        .with("label", b.label.as_str())
                        .with("ops", b.ops),
                )
            })
            .collect();
        let parsed = Obj::new()
            .with("title", p.title.as_str())
            .with("topic", p.topic.as_str())
            .with("world", p.world.as_str())
            .with("map", p.map.as_str())
            .with("compactedBefore", p.compacted_before)
            .with("createdAt", p.created_at)
            .with("authors", Value::Arr(authors))
            .with("branches", Value::Arr(branches))
            .with("snapshots", Value::Arr(p.snapshots.clone()))
            .with("ops", Value::Arr(p.ops.clone()));
        stringify(&Value::Obj(Obj::new().with("ok", true).with("parsed", parsed)))
    }

    /// The generator names the server version: masked, so a version bump does not move the pins.
    fn unversioned(s: String) -> String {
        s.replace(&format!("eem-server {}", EEM_VERSION), "eem-server VERSION")
    }

    pub(crate) fn scenario() -> Vec<(&'static str, String)> {
        let s = fixture_session();
        let a = build_archive(&s, &name_of, true, Some(NOW)).unwrap();
        let no_states = build_archive(&s, &name_of, false, Some(NOW)).unwrap();
        let parsed = validate_archive(&parse(&stringify(&a)).unwrap()).unwrap();
        let errs: Vec<Value> = parse(HOSTILE)
            .unwrap()
            .as_arr()
            .unwrap()
            .iter()
            .map(|h| match validate_archive(h) {
                Ok(_) => Value::from("ok"),
                Err(e) => Value::from(format!("{}: {}", e.error, e.message)),
            })
            .collect();
        let stems = vec![archive_stem("Sess ion/1", Some(NOW)), archive_stem("__/é__", Some(NOW)), archive_stem("", Some(NOW))];
        vec![
            ("archiveJson", unversioned(stringify(&a))),
            ("archiveMd", unversioned(archive_to_markdown(&a))),
            ("archiveHtml", unversioned(archive_to_html(&a))),
            ("archiveNoStates", unversioned(stringify(&no_states))),
            ("stems", stringify(&Value::Arr(stems.into_iter().map(Value::from).collect()))),
            ("parsed", parsed_json(&parsed)),
            ("archiveErrors", stringify(&Value::Arr(errs))),
        ]
    }

    /// sha256 of each output of the Node reference generator (server/src/archive.ts).
    const PINNED: [(&str, &str); 7] = [
        ("archiveJson", "2589244dd49831377110672fe9ca87af3781069014ba74ec01b471458942e27c"),
        ("archiveMd", "ba61a9b13dd6ad8c20e53225cb667562316da1645cabb7b98c0da01c3c159dc0"),
        ("archiveHtml", "7736e5ee05339e0f4d5885c05b1914787edfa06101dce670e8b08b0243aaeec1"),
        ("archiveNoStates", "3df1b9644bfe83264764324be89fb4e94feaf8f022bc1eb70f9998ea0efa1b52"),
        ("stems", "8b37f99dd966c343287e34165b4fecc18b8ab5d1a92fd6fc5a6497b0f1a66edd"),
        ("parsed", "cfa58c887525310dca5ee8449cdbbdb127550d200ff4f641148ec9575044260b"),
        ("archiveErrors", "a09a65efe9f6ce931650ff663007815ef02db3100d2691fe1565344dae783429"),
    ];

    #[test]
    fn matches_the_node_reference() {
        for (name, got) in scenario() {
            let want = PINNED.iter().find(|(n, _)| *n == name).map(|(_, h)| *h).unwrap();
            assert_eq!(crate::crypto::sha256_hex(got.as_bytes()), want, "{name}: {got}");
        }
    }

    #[test]
    fn markdown_escapes_and_lists() {
        let s = fixture_session();
        let a = build_archive(&s, &name_of, true, Some(NOW)).unwrap();
        let m = archive_to_markdown(&a);
        assert!(m.starts_with("# My Op - history\n\nSession `Sess ion/1`, terrain Altis. Exported 2025-06-15 15:06 UTC by eem-server "));
        assert!(m.contains("| Bob the \\<builder\\> | 2 |"));
        assert!(m.contains("| 2023-11-14 22:13 | v1 \\| \\*bold\\* | Alice \\<A\\> | r3 |"));
        let h = archive_to_html(&a);
        assert!(h.contains("<td>Bob the &lt;builder&gt;</td>") && h.ends_with("</body></html>\n"));
    }

    #[test]
    fn hostile_archives_are_refused() {
        for raw in ["{", "[1,", "\"\\u12\""] {
            assert!(parse(raw).is_err());
        }
        let errs = scenario().into_iter().find(|(n, _)| *n == "archiveErrors").unwrap().1;
        let v = parse(&errs).unwrap();
        assert!(v.as_arr().unwrap().iter().all(|e| e.as_str() != Some("ok")));
        // A state budget shared across snapshots: 50001 entities in two snapshots is too many.
        let mut ents = Obj::new();
        for i in 0..25001 {
            ents.set(&format!("e{i}"), Value::Obj(Obj::new().with("class", "x")));
        }
        let state = Value::Obj(Obj::new().with("entities", ents));
        let op = parse(r#"{"revision":1,"type":"entity.delete","author":"a1","entityId":"e","timestamp":1}"#).unwrap();
        let snap = |id: &str| Value::Obj(Obj::new().with("id", id).with("revision", 1).with("state", state.clone()));
        let raw = Value::Obj(
            Obj::new()
                .with("kind", "eem.history")
                .with("v", 1)
                .with("format", 1)
                .with("session", Obj::new())
                .with("ops", Value::Arr(vec![op]))
                .with("authors", Value::Arr(vec![parse(r#"{"key":"a1"}"#).unwrap()]))
                .with("branches", Value::Arr(vec![]))
                .with("snapshots", Value::Arr(vec![snap("snap_aaaa"), snap("snap_bbbb")])),
        );
        assert_eq!(validate_archive(&raw).unwrap_err().error, "bad-snapshot");
        let one = {
            let mut r = raw.clone();
            r.as_obj_mut().unwrap().set("snapshots", Value::Arr(vec![snap("snap_aaaa")]));
            r
        };
        assert!(validate_archive(&one).is_ok());
    }

    /// A session at the branch cap (main and 63 more) exports an archive that imports; one more
    /// branch in the file is refused.
    /// An archive written before 0.7 has no `requiredMods`: it still reads, with none, and the
    /// pinned exports above (no mods) are byte for byte what they were. One with mods carries them
    /// through an export and back, cleaned like a session setting.
    #[test]
    fn required_mods_travel_and_old_archives_read() {
        let s = fixture_session();
        let old = build_archive(&s, &name_of, true, Some(NOW)).unwrap();
        assert!(old.get("session").get_opt("requiredMods").is_none());
        let p = validate_archive(&old).unwrap();
        assert!(p.required_mods.is_empty());
        assert_eq!(p.entities, 0, "e1 is deleted at the head of main");
        assert!(!p.holds_code);
        let mut s = fixture_session();
        s.settings.required_mods = vec![parse(r#"{"name":"@CBA_A3","mod":"@CBA_A3","version":"3.18","workshopId":"450814997","classes":0}"#).unwrap()];
        let a = build_archive(&s, &name_of, true, Some(NOW)).unwrap();
        let mut raw = parse(&stringify(&a)).unwrap();
        let p = validate_archive(&raw).unwrap();
        assert_eq!(stringify(&Value::Arr(p.required_mods.clone())), stringify(&Value::Arr(s.settings.required_mods.clone())));
        let i = inspect(&p, 1234);
        assert_eq!(i.get("bytes").as_f64(), Some(1234.0));
        assert_eq!(i.get("versions").as_arr().map(|v| v.len()), Some(2));
        // Hostile mods are cleaned, not trusted: no control characters, no official DLC.
        raw.as_obj_mut().unwrap().get_mut("session").unwrap().set("requiredMods", parse(r#"[{"name":"@x\u0007y"},{"name":"Contact"},5,{"name":""}]"#).unwrap());
        let p = validate_archive(&raw).unwrap();
        assert_eq!(p.required_mods.len(), 1, "{:?}", p.required_mods);
    }

    #[test]
    fn a_session_at_the_branch_cap_round_trips() {
        let mut s = fixture_session();
        let mut i = 0;
        while s.branches.len() < crate::server::MAX_BRANCHES {
            let name = format!("b{i}");
            s.branches.set(&name, Branch { name: name.clone(), parent: MAIN.into(), ..Default::default() });
            i += 1;
        }
        let a = build_archive(&s, &name_of, true, Some(NOW)).unwrap();
        assert_eq!(a.get("branches").as_arr().map(|b| b.len()), Some(64));
        let back = validate_archive(&parse(&stringify(&a)).unwrap()).unwrap_or_else(|e| panic!("{e:?}"));
        assert_eq!(back.branches.len(), 63, "every branch but main, which every session has");
        let mut over = a.clone();
        if let Some(Value::Arr(bs)) = over.as_obj_mut().and_then(|o| o.get_mut("branches")) {
            let mut extra = bs.last().unwrap().clone();
            extra.as_obj_mut().unwrap().set("name", "one-too-many".into());
            bs.push(extra);
        }
        assert_eq!(validate_archive(&over).unwrap_err().error, "too-large");
    }

    #[test]
    fn oversized_archive_drops_states_then_refuses() {
        let mut s = fixture_session();
        let big = "x".repeat(MAX_BYTES / 2);
        for sn in s.snapshots.iter_mut() {
            sn.get_mut_state(&big);
        }
        let a = build_archive(&s, &name_of, true, Some(NOW)).unwrap();
        assert_eq!(a.get("statesOmitted"), &Value::Bool(true));
        assert!(a.get("snapshots").as_arr().unwrap().iter().all(|x| !x.has("state")));
        let mut ops = Vec::new();
        for i in 0..(MAX_OPS + 1) {
            ops.push(Value::Obj(Obj::new().with("revision", i as i64 + 1)));
        }
        s.ops = ops;
        assert_eq!(build_archive(&s, &name_of, true, Some(NOW)).unwrap_err().error, "too-large");
    }

    /// The import cap (MAX_IMPORT_NODES) must pass the densest export the server writes: a
    /// version full of soldiers with full loadouts, as big as an export may get. Values per byte
    /// are measured, then the export is parsed back with the import bounds.
    #[test]
    fn the_densest_real_export_imports_back() {
        let mut s = fixture_session();
        let loadout = parse(r#"[["arifle_MX_F","","acc_pointer_IR","optic_Aco",["30Rnd_65x39_caseless_mag",30],[],""],[],["hgun_P07_F","","","",["16Rnd_9x21_Mag",16],[],""],["U_B_CombatUniform_mcam",[["FirstAidKit",1],["30Rnd_65x39_caseless_mag",2,30]]],["V_PlateCarrier1_rgr",[["30Rnd_65x39_caseless_mag",3,30],["16Rnd_9x21_Mag",2,16],["SmokeShell",1,1],["HandGrenade",2,1]]],[],"H_HelmetB","",[],["ItemMap","","ItemRadio","ItemCompass","ItemWatch","NVGoggles"]]"#).unwrap();
        let mut ents = Obj::new();
        let mut i = 0;
        let mut text;
        loop {
            for _ in 0..2000 {
                let mut a = Obj::new();
                a.set("a.unitLoadout", loadout.clone());
                a.set("a.skill", 0.5.into());
                a.set("a.rank", "PRIVATE".into());
                let e = Obj::new().with("entityId", format!("e{i}")).with("kind", "Object").with("class", "B_Soldier_F").with("position", Value::Arr(vec![1234.5.into(), 2345.25.into(), 0.0.into()])).with("rotation", Value::Arr(vec![0.into(), 0.into(), 90.into()])).with("attrs", Value::Obj(a));
                ents.set(&format!("e{i}"), Value::Obj(e));
                i += 1;
            }
            let sn = s.snapshots[0].as_obj_mut().unwrap().get_mut("state").unwrap().as_obj_mut().unwrap();
            sn.set("entities", Value::Obj(ents.clone()));
            text = stringify(&build_archive(&s, &name_of, true, Some(NOW)).unwrap());
            if text.len() > MAX_BYTES * 9 / 10 || i >= MAX_STATE_ENTITIES as usize - 2000 {
                break;
            }
        }
        let nodes = text.matches(|c| c == ',' || c == '[' || c == '{').count();
        assert!(text.len() / nodes.max(1) >= 3, "{} bytes, about {} values", text.len(), nodes);
        // How long the worst file there is takes to parse and check: 2.2 s for 23 MB on the dev
        // PC (2026-12-16, release build), printed, not asserted (a loaded runner doubles it). It
        // is why the socket import does this off the state lock (imports.rs off_lock, and
        // tests/imports.rs a_big_import_is_read_without_holding_everyone_else).
        let t0 = std::time::Instant::now();
        let raw = super::parse_import(&text);
        assert!(raw.is_ok(), "{} bytes, {} entities, about {} values", text.len(), i, nodes);
        assert!(super::validate_archive(&raw.unwrap()).is_ok());
        let held = t0.elapsed();
        eprintln!("densest export: {} bytes, {} entities, parse + check {:?}", text.len(), i, held);
        // And the bomb of the same size is refused.
        let bomb = format!("[{}1]", "1,".repeat(MAX_BYTES / 2 - 2));
        assert!(super::parse_import(&bomb).is_err());
    }

    trait BigState {
        fn get_mut_state(&mut self, big: &str);
    }
    impl BigState for Value {
        fn get_mut_state(&mut self, big: &str) {
            let st = self.as_obj_mut().unwrap().get_mut("state").unwrap();
            st.as_obj_mut().unwrap().get_mut("mission").unwrap().set("Scenario.Big", big);
        }
    }
}
