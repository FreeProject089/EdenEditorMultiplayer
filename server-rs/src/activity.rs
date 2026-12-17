//! Activity feed: turns the op log into "who did what" sentences (port of activity.ts).
//! Kept apart from snapshots.rs (which must stay exact): here an unknown op type still produces
//! a line, since a hole in the feed reads as "nothing happened". Read-only.
//!
//! Ops are JSON values; a field the op lacks is `undefined` in the TS and is left out of the
//! rows here too. `name_of(clientId)` returns `{name, role, color?}`.

use crate::json::{js_len, js_slice_to, js_string, js_string_or_empty, num_to_string, stringify, Obj, Value};
use crate::omap::OMap;
use crate::json::js_number;
use crate::limits::real_ms;
use crate::presence::js_round;
use crate::session::Session;
use std::cmp::Ordering;
use std::collections::HashSet;

pub type NameOf<'a> = &'a dyn Fn(&str) -> Value;

pub const HISTORY_SCAN_CAP: usize = 50000;
pub const ENTITY_CHANGES: usize = 20;

/// `str(v, fallback)`: a non-empty string, else the fallback.
fn str_or<'a>(v: Option<&'a Value>, fallback: &'a str) -> &'a str {
    match v {
        Some(Value::Str(s)) if !s.is_empty() => s,
        _ => fallback,
    }
}

/// `x || fallback` on a raw field.
fn or_val(v: Option<&Value>, fallback: &str) -> Value {
    match v {
        Some(x) if x.truthy() => x.clone(),
        _ => Value::from(fallback),
    }
}

fn raw(v: Option<&Value>) -> Option<Value> {
    v.cloned()
}

/// An op's time for the feeds, or nothing: an op stored by an older server carries the game's
/// uptime instead of a date (limits::real_ms), and "1970" is worse than no time at all.
fn op_at(op: &Value) -> Option<Value> {
    real_ms(op.get("timestamp").as_f64()).map(Value::Num)
}

/// A Map/Set key for a raw value (`undefined` distinct from every JSON value).
fn key_of(v: Option<&Value>) -> String {
    match v {
        None => "\u{0}undefined".into(),
        Some(x) => stringify(x),
    }
}

/// The op's payload object, or an empty one.
fn payload(op: &Value) -> &Value {
    static EMPTY: Value = Value::Null;
    match op.get_opt("payload") {
        Some(p @ Value::Obj(_)) => p,
        _ => &EMPTY,
    }
}

/// Round to 1 decimal and drop the trailing zero: "x 1200", not "x 1200.0000001".
fn num(v: Option<&Value>) -> String {
    let n = js_number(v);
    if !n.is_finite() {
        return "?".into();
    }
    num_to_string(js_round(n * 10.0) / 10.0)
}

fn pos3(p: Option<&Value>) -> String {
    match p {
        Some(Value::Arr(a)) => (0..3).map(|i| num(a.get(i))).collect::<Vec<_>>().join(" "),
        _ => "?".into(),
    }
}

/// A value as at most `max` UTF-16 units. A cut through a surrogate pair drops the whole
/// character (JS would leave a lone surrogate, which a Rust String cannot hold).
fn short(v: Option<&Value>, max: usize) -> String {
    let s = match v {
        None => return "?".into(),
        Some(Value::Str(s)) => s.clone(),
        Some(x) => stringify(x),
    };
    if js_len(&s) > max {
        format!("{}~", js_slice_to(&s, max - 1))
    } else {
        s
    }
}

/// A class name is more useful as its short form: `Land_CamoBox` rather than the full path.
fn class_name(op: &Value) -> String {
    let p = payload(op);
    let c = str_or(p.get_opt("class"), "");
    if c.is_empty() {
        return str_or(p.get_opt("kind"), "object").to_string();
    }
    match c.rfind('\\') {
        Some(i) => c[i + 1..].to_string(),
        None => c.to_string(),
    }
}

fn entity_name(op: &Value) -> String {
    let e = match op.get_opt("entityId") {
        Some(x) if x.truthy() => js_string(x),
        _ => "?".into(),
    };
    if js_len(&e) > 20 {
        format!("{}~", js_slice_to(&e, 19))
    } else {
        e
    }
}

/// `String(op.type)`.
fn type_text(op: &Value) -> String {
    match op.get_opt("type") {
        None => "undefined".into(),
        Some(t) => js_string(t),
    }
}

/// What the activity feed shows in place of a code value (an init line, an expression): the feed
/// reaches every member and the admin pages, code-off sessions included, and 28 characters of a
/// script are enough to leak one.
const CODE: &str = "(code)";

/// The sentence: present tense, no trailing full stop. Every op type returns something.
pub fn describe_op(op: &Value) -> String {
    let p = payload(op);
    let g = |k: &str| p.get_opt(k);
    let e = entity_name(op);
    match op.get("type").as_str().unwrap_or("") {
        "entity.create" => format!("created {} {} at {}", class_name(op), e, pos3(g("position"))),
        "entity.delete" => format!("deleted {}", e),
        "entity.transform" => {
            // Position and rotation may ride in one op: name only what is present.
            let mut bits: Vec<String> = Vec::new();
            if p.get("position").truthy() {
                bits.push(format!("to {}", pos3(g("position"))));
            }
            if p.get("rotation").truthy() {
                bits.push(format!("facing {}", pos3(g("rotation"))));
            }
            if p.get("scale").truthy() {
                bits.push(format!("scaled {}", pos3(g("scale"))));
            }
            if bits.is_empty() {
                format!("moved {}", e)
            } else {
                format!("moved {} {}", e, bits.join(", "))
            }
        }
        "entity.attribute" => {
            if p.get("remove") == &Value::Bool(true) {
                format!("removed attribute {} from {}", str_or(g("key"), "?"), e)
            } else {
                let k = str_or(g("key"), "?");
                format!("set {} on {} to {}", k, e, if crate::protocol::entity_attr_code(&k, p.get("value")) { CODE.to_string() } else { short(g("value"), 28) })
            }
        }
        "entity.type" => format!("changed the type of {}", e),
        "connection.add" => format!("connected {} to {}", str_or(g("connection"), "?"), str_or(g("to"), "?")),
        "connection.remove" => format!("disconnected {} from {}", str_or(g("connection"), "?"), str_or(g("to"), "?")),
        "mission.attribute" => {
            let (sec, k) = (str_or(g("section"), "Scenario"), str_or(g("key"), "?"));
            let code = crate::protocol::mission_attr_code(Some(&sec), &k, p.get("value"));
            format!("set {}.{} to {}", sec, k, if code { CODE.to_string() } else { short(g("value"), 28) })
        }
        "undo.inverse" => format!("undid {} on {}", str_or(g("type"), "a change"), e),
        // An unknown op type still happened: show it rather than hide it.
        _ => format!("{} on {}", type_text(op), e),
    }
}

/// `op.conflict ? op.conflict.withRevision : undefined`
fn conflict_of(op: &Value) -> Option<Value> {
    match op.get_opt("conflict") {
        Some(c) if c.truthy() => raw(c.get_opt("withRevision")),
        _ => None,
    }
}

/// `-n` as `Array.prototype.slice` reads it: the start index of the last `n` items.
fn slice_last_start(len: usize, n: f64) -> usize {
    let rel = -n;
    if rel.is_nan() {
        return 0;
    }
    let rel = rel.trunc();
    if rel < 0.0 {
        let s = len as f64 + rel;
        if s < 0.0 {
            0
        } else {
            s as usize
        }
    } else {
        (rel.min(len as f64)) as usize
    }
}

/// One line per op, newest first:
/// `{revision, seq?, branch, clientId, author, color?, role, entityId, type, text, at, conflict?}`.
/// `limit` is a hard cap (1..1000): the log is unbounded, so only the tail is read.
pub fn activity_feed(session: &Session, limit: f64, name_of: NameOf) -> Vec<Value> {
    let cap = if limit.is_nan() { f64::NAN } else { limit.min(1000.0).max(1.0) };
    let ops = &session.ops[slice_last_start(session.ops.len(), cap)..];
    let mut out = Vec::with_capacity(ops.len());
    for op in ops.iter().rev() {
        let who = name_of(&js_string_or_empty(op.get("clientId")));
        out.push(Value::Obj(
            Obj::new()
                .with_opt("revision", raw(op.get_opt("revision")))
                .with_opt("seq", raw(op.get_opt("seq")))
                .with("branch", or_val(op.get_opt("branch"), "main"))
                .with("clientId", or_val(op.get_opt("clientId"), ""))
                .with_opt("author", raw(who.get_opt("name")))
                .with_opt("color", raw(who.get_opt("color")))
                .with_opt("role", raw(who.get_opt("role")))
                .with("entityId", or_val(op.get_opt("entityId"), ""))
                .with_opt("type", raw(op.get_opt("type")))
                .with("text", describe_op(op))
                .with_opt("at", op_at(op))
                .with_opt("conflict", conflict_of(op)),
        ));
    }
    out
}

/// Per-author totals over the whole log (`{clientId, name, role, ops, entities, lastAt}`), most
/// ops first. A non-numeric timestamp never counts as later (ops are server-stamped).
pub fn author_stats(session: &Session, name_of: NameOf) -> Vec<Value> {
    struct Acc {
        id: Value,
        ops: usize,
        ents: HashSet<String>,
        last_at: f64,
    }
    let mut by: OMap<Acc> = OMap::new();
    for op in &session.ops {
        let id = or_val(op.get_opt("clientId"), "?");
        let k = key_of(Some(&id));
        if !by.contains(&k) {
            by.set(&k, Acc { id: id.clone(), ops: 0, ents: HashSet::new(), last_at: 0.0 });
        }
        let cur = by.get_mut(&k).unwrap();
        cur.ops += 1;
        if let Some(e) = op.get_opt("entityId").filter(|e| e.truthy()) {
            cur.ents.insert(key_of(Some(e)));
        }
        if let Some(t) = real_ms(op.get("timestamp").as_f64()) {
            if t > cur.last_at {
                cur.last_at = t;
            }
        }
    }
    let mut rows: Vec<(usize, Value)> = by
        .values()
        .map(|v| {
            let who = name_of(&js_string(&v.id));
            let row = Obj::new()
                .with("clientId", v.id.clone())
                .with_opt("name", raw(who.get_opt("name")))
                .with_opt("role", raw(who.get_opt("role")))
                .with("ops", v.ops)
                .with("entities", v.ents.len())
                .with("lastAt", v.last_at);
            (v.ops, Value::Obj(row))
        })
        .collect();
    rows.sort_by(|a, b| b.0.cmp(&a.0));
    rows.into_iter().map(|r| r.1).collect()
}

/// Verb, noun, and whether distinct entities are counted, for a whole group of ops.
fn group_words(t: &str) -> (&'static str, &'static str, bool) {
    match t {
        "entity.create" => ("created", "object", true),
        "entity.delete" => ("deleted", "object", true),
        "entity.transform" => ("moved", "object", true),
        "entity.attribute" => ("edited", "object", true),
        "entity.type" => ("retyped", "object", true),
        "connection.add" => ("connected", "link", false),
        "connection.remove" => ("disconnected", "link", false),
        "mission.attribute" => ("changed", "mission setting", false),
        "undo.inverse" => ("undid", "change", false),
        _ => ("changed", "thing", false),
    }
}

/// `a === b` for JSON values (objects and arrays are never identical across values).
fn strict_eq(a: Option<&Value>, b: Option<&Value>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(Value::Obj(_)), _) | (Some(Value::Arr(_)), _) => false,
        (Some(x), Some(y)) => x == y,
        _ => false,
    }
}

/// `Math.max(a, b)` (NaN wins).
fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else {
        a.max(b)
    }
}

/// A comparator result `x` (a JS number) as an Ordering; NaN counts as equal, like V8's sort.
fn ord_of(x: f64) -> Ordering {
    if x < 0.0 {
        Ordering::Less
    } else if x > 0.0 {
        Ordering::Greater
    } else {
        Ordering::Equal
    }
}

/// Coalesce feed entries into "Alice moved 3 objects" groups: consecutive entries of ONE
/// author with the same type, each within `window_ms` (default 2000) of the previous one, are
/// one group. Entries may come in any order; groups come back newest first:
/// `{clientId, author, color?, verb, count, ops, firstAt, lastAt, firstRevision, lastRevision, text}`.
pub fn coalesce_activity(entries: &[Value], window_ms: Option<f64>) -> Vec<Value> {
    struct Open {
        g: Obj,
        ops: usize,
        last_at: Option<Value>,
        last_rev: Option<Value>,
        typ: Option<Value>,
        ents: HashSet<String>,
    }
    let win = window_ms.unwrap_or(2000.0);
    let mut chrono: Vec<&Value> = entries.iter().collect();
    chrono.sort_by(|a, b| ord_of(js_number(a.get_opt("revision")) - js_number(b.get_opt("revision"))));
    let mut open: OMap<Open> = OMap::new();
    let mut done: Vec<Obj> = Vec::new();
    let finish = |o: Open, done: &mut Vec<Obj>| {
        let t = o.typ.as_ref().and_then(|t| t.as_str()).unwrap_or("");
        let (verb, noun, entity) = group_words(t);
        let count = if entity { o.ents.len() } else { o.ops };
        let noun = if count == 1 {
            noun.to_string()
        } else {
            match noun {
                "mission setting" => "mission settings".into(),
                "thing" => "things".into(),
                n => format!("{}s", n),
            }
        };
        let mut g = o.g;
        let author = match g.get("author") {
            Some(a) => js_string(a),
            None => "undefined".into(),
        };
        g.set("verb", verb.into());
        g.set("count", count.into());
        g.set("ops", o.ops.into());
        match o.last_at {
            Some(v) => g.set("lastAt", v),
            None => {
                g.remove("lastAt");
            }
        }
        match o.last_rev {
            Some(v) => g.set("lastRevision", v),
            None => {
                g.remove("lastRevision");
            }
        }
        g.set("text", format!("{} {} {} {}", author, verb, count, noun).into());
        done.push(g);
    };
    for e in chrono {
        let k = key_of(e.get_opt("clientId"));
        let at = js_number(e.get_opt("at"));
        let extend = match open.get(&k) {
            Some(cur) => {
                let last = js_number(cur.last_at.as_ref());
                let d = at - last;
                // Two ops with no time (stored by an older server, see op_at) are not "far apart":
                // without this, an old session's history fell apart into one group per op.
                let near = (d <= win && d >= -win) || (at.is_nan() && last.is_nan());
                strict_eq(cur.typ.as_ref(), e.get_opt("type")) && near
            }
            None => false,
        };
        if extend {
            let cur = open.get_mut(&k).unwrap();
            cur.ops += 1;
            cur.last_at = Some(Value::Num(js_max(js_number(cur.last_at.as_ref()), at)));
            cur.last_rev = raw(e.get_opt("revision"));
            cur.ents.insert(key_of(e.get_opt("entityId")));
            continue;
        }
        let g = Obj::new()
            .with_opt("clientId", raw(e.get_opt("clientId")))
            .with_opt("author", raw(e.get_opt("author")))
            .with_opt("color", raw(e.get_opt("color")))
            .with("verb", "")
            .with("count", 0)
            .with("ops", 1)
            .with_opt("firstAt", raw(e.get_opt("at")))
            .with_opt("lastAt", raw(e.get_opt("at")))
            .with_opt("firstRevision", raw(e.get_opt("revision")))
            .with_opt("lastRevision", raw(e.get_opt("revision")))
            .with("text", "");
        let mut ents = HashSet::new();
        ents.insert(key_of(e.get_opt("entityId")));
        let o = Open { g, ops: 1, last_at: raw(e.get_opt("at")), last_rev: raw(e.get_opt("revision")), typ: raw(e.get_opt("type")), ents };
        // Map.set on an existing key keeps its place: the replacement takes the old slot.
        match open.get_mut(&k) {
            Some(slot) => {
                let prev = std::mem::replace(slot, o);
                finish(prev, &mut done);
            }
            None => open.set(&k, o),
        }
    }
    let rest: Vec<String> = open.key_list();
    for k in rest {
        if let Some(o) = open.remove(&k) {
            finish(o, &mut done);
        }
    }
    let mut done: Vec<(f64, Obj)> = done.into_iter().map(|g| (js_number(g.get("lastRevision")), g)).collect();
    done.sort_by(|a, b| ord_of(b.0 - a.0));
    done.into_iter().map(|d| Value::Obj(d.1)).collect()
}

/// The coarse kind a history row is filtered by. Unknown types are 'other'.
pub fn op_kind(t: &str) -> &'static str {
    match t {
        "entity.create" => "create",
        "entity.delete" => "delete",
        "entity.transform" => "move",
        "entity.attribute" | "entity.type" => "edit",
        "connection.add" | "connection.remove" => "link",
        "mission.attribute" => "mission",
        "undo.inverse" => "undo",
        _ => "other",
    }
}

/// "Who changed what", per branch:
/// `{branch, total, window, entries, entity, authors}`. Bounded on every axis: `entries` and
/// `authors` cover the last `limit` (1..200) ops of the branch; `entity` (when `entity_id` is
/// not empty) holds at most ENTITY_CHANGES rows found within HISTORY_SCAN_CAP ops from the end.
/// An op belongs to the branch it was stamped with (absent == main).
pub fn history_view(session: &Session, branch: &str, limit: f64, entity_id: &str, name_of: NameOf) -> Value {
    let all = &session.ops;
    let fl = limit.floor();
    let cap = if fl.is_nan() || fl == 0.0 { 1.0 } else { fl }.min(200.0).max(1.0) as usize;
    let row = |op: &Value| -> Value {
        let who = name_of(&js_string_or_empty(op.get("clientId")));
        Value::Obj(
            Obj::new()
                .with_opt("revision", raw(op.get_opt("revision")))
                .with_opt("seq", raw(op.get_opt("seq")))
                .with("branch", or_val(op.get_opt("branch"), "main"))
                .with("clientId", or_val(op.get_opt("clientId"), ""))
                .with_opt("author", raw(who.get_opt("name")))
                .with_opt("color", raw(who.get_opt("color")))
                .with_opt("type", raw(op.get_opt("type")))
                .with("kind", op_kind(op.get("type").as_str().unwrap_or("")))
                .with("entityId", or_val(op.get_opt("entityId"), ""))
                .with("text", describe_op(op))
                .with_opt("at", op_at(op))
                .with_opt("conflict", conflict_of(op)),
        )
    };
    let mine = |op: &Value| strict_eq(Some(&or_val(op.get_opt("branch"), "main")), Some(&Value::from(branch)));
    let total = all.iter().filter(|op| mine(op)).count();

    struct Author {
        client_id: Value,
        name: Option<Value>,
        color: Option<Value>,
        role: Option<Value>,
        count: usize,
        last_at: f64,
        kinds: Obj,
    }
    let mut entries: Vec<Value> = Vec::new();
    let mut by: OMap<Author> = OMap::new();
    for op in all.iter().rev().take(HISTORY_SCAN_CAP) {
        if entries.len() >= cap {
            break;
        }
        if !mine(op) {
            continue;
        }
        let e = row(op);
        let cid = e.get("clientId").clone();
        let k = key_of(Some(&cid));
        if !by.contains(&k) {
            let role = raw(name_of(&js_string(&cid)).get_opt("role"));
            by.set(&k, Author { client_id: cid, name: raw(e.get_opt("author")), color: raw(e.get_opt("color")), role, count: 0, last_at: 0.0, kinds: Obj::new() });
        }
        let a = by.get_mut(&k).unwrap();
        a.count += 1;
        if let Some(t) = e.get("at").as_f64() {
            if t > a.last_at {
                a.last_at = t;
            }
        }
        let kind = e.get("kind").as_str().unwrap_or("other").to_string();
        let n = a.kinds.get(&kind).and_then(|v| v.as_f64()).unwrap_or(0.0);
        a.kinds.set(&kind, Value::Num(n + 1.0));
        entries.push(e);
    }
    let entity = if entity_id.is_empty() {
        Value::Null
    } else {
        let mut changes = Vec::new();
        let mut n = 0usize;
        for op in all.iter().rev().take(HISTORY_SCAN_CAP) {
            if op.get("entityId").as_str() != Some(entity_id) || !mine(op) {
                continue;
            }
            n += 1;
            if changes.len() < ENTITY_CHANGES {
                changes.push(row(op));
            }
        }
        Value::Obj(Obj::new().with("entityId", entity_id).with("total", n).with("changes", Value::Arr(changes)))
    };
    let mut authors: Vec<&Author> = by.values().collect();
    authors.sort_by(|x, y| y.count.cmp(&x.count).then_with(|| y.last_at.partial_cmp(&x.last_at).unwrap_or(Ordering::Equal)));
    let authors: Vec<Value> = authors
        .into_iter()
        .map(|a| {
            Value::Obj(
                Obj::new()
                    .with("clientId", a.client_id.clone())
                    .with_opt("name", a.name.clone())
                    .with_opt("color", a.color.clone())
                    .with_opt("role", a.role.clone())
                    .with("count", a.count)
                    .with("lastAt", a.last_at)
                    .with("kinds", a.kinds.clone()),
            )
        })
        .collect();
    Value::Obj(
        Obj::new()
            .with("branch", branch)
            .with("total", total)
            .with("window", entries.len())
            .with("entries", Value::Arr(entries))
            .with("entity", entity)
            .with("authors", Value::Arr(authors)),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::json::parse;

    // Expected values: Node running server/src/activity.ts on the same ops, with
    // nameOf = id => ({name: id==='c1' ? 'Al' : id, role: id==='c2' ? 'admin' : 'editor', color: id==='c1' ? '#2e3ba3' : undefined}).
    fn name_of(id: &str) -> Value {
        let o = Obj::new().with("name", if id == "c1" { "Al" } else { id }).with("role", if id == "c2" { "admin" } else { "editor" });
        Value::Obj(if id == "c1" { o.with("color", "#2e3ba3") } else { o })
    }

    fn session() -> Session {
        let mut s = Session::new("s");
        s.ops = parse(OPS).unwrap().as_arr().unwrap().clone();
        s
    }

    fn arr(v: Vec<Value>) -> String {
        stringify(&Value::Arr(v))
    }

    #[test]
    fn feed_like_node() {
        let s = session();
        assert_eq!(arr(activity_feed(&s, 1000.0, &name_of)), FEED);
        assert_eq!(arr(activity_feed(&s, 3.0, &name_of)), FEED3);
        assert_eq!(arr(activity_feed(&s, 2.7, &name_of)), FEED27);
        assert_eq!(activity_feed(&s, f64::NAN, &name_of).len(), 22);
        assert_eq!(activity_feed(&s, -5.0, &name_of).len(), 1);
        assert_eq!(activity_feed(&s, 0.0, &name_of).len(), 1);
        assert_eq!(activity_feed(&s, f64::INFINITY, &name_of).len(), 22);
    }

    #[test]
    fn authors_and_groups_like_node() {
        let s = session();
        assert_eq!(arr(author_stats(&s, &name_of)), AUTHORS);
        let feed = activity_feed(&s, 1000.0, &name_of);
        assert_eq!(arr(coalesce_activity(&feed, Some(2000.0))), GROUPS);
        assert_eq!(arr(coalesce_activity(&feed, None)), GROUPS_DEFAULT);
        assert_eq!(arr(coalesce_activity(&feed, Some(0.0))), GROUPS_0);
        assert!(coalesce_activity(&[], None).is_empty());
    }

    #[test]
    fn history_like_node() {
        let s = session();
        assert_eq!(stringify(&history_view(&s, "main", 10.0, "e1", &name_of)), HIST_MAIN);
        assert_eq!(stringify(&history_view(&s, "b1", 0.0, "e1", &name_of)), HIST_B1);
        assert_eq!(stringify(&history_view(&s, "main", f64::NAN, "", &name_of)), HIST_NAN);
        assert_eq!(stringify(&history_view(&s, "main", 1e9, "e2", &name_of)), HIST_BIG);
    }

    #[test]
    fn hostile_ops() {
        // A cut through a surrogate pair drops the pair (JS would keep a lone surrogate).
        let op = parse(&format!(r#"{{"type":"entity.attribute","entityId":"e","payload":{{"key":"k","value":"{}😀bbb"}}}}"#, "a".repeat(26))).unwrap();
        assert_eq!(describe_op(&op), format!("set k on e to {}~", "a".repeat(26)));
        let op = parse(r#"{"type":"entity.create","entityId":"e","payload":{"position":["Infinity","0x10",[2]]}}"#).unwrap();
        assert_eq!(describe_op(&op), "created object e at ? 16 2");
        assert_eq!(describe_op(&parse("{}").unwrap()), "undefined on ?");
        assert_eq!(describe_op(&parse(r#"{"type":5,"entityId":7}"#).unwrap()), "5 on 7");
        assert_eq!(op_kind("nope"), "other");
        // A huge log is read only up to the cap.
        let mut s = Session::new("s");
        s.ops = (0..3000).map(|i| parse(&format!(r#"{{"revision":{i},"type":"entity.delete","entityId":"e","clientId":"c","timestamp":{i}}}"#)).unwrap()).collect();
        assert_eq!(activity_feed(&s, 5000.0, &name_of).len(), 1000);
        let h = history_view(&s, "main", 500.0, "e", &name_of);
        assert_eq!(h.get("window").as_f64(), Some(200.0));
        assert_eq!(h.get("total").as_f64(), Some(3000.0));
        assert_eq!(h.get("entity").get("changes").as_arr().map(|a| a.len()), Some(20));
        assert_eq!(h.get("entity").get("total").as_f64(), Some(3000.0));
    }

    // Times are real dates (2023-11-14 plus seconds): an uptime-sized stamp is "no time" now
    // (op_at), and these pin the feeds as they read real ones.
    const OPS: &str = r##"[{"revision":1,"timestamp":1700000001000,"type":"entity.create","clientId":"c1","entityId":"e1","seq":1,"payload":{"class":"a3structuresLand_CamoBox","position":[1200.04,0.25,-0.05]}},{"revision":2,"timestamp":1700000002000,"type":"entity.create","clientId":"c1","entityId":"e2","payload":{"kind":"logic","position":["1","x",null]}},{"revision":3,"timestamp":1700000003000,"type":"entity.create","clientId":"c1","entityId":"e3","payload":[1,2]},{"revision":4,"timestamp":1700000004000,"type":"entity.transform","clientId":"c1","entityId":"e1","payload":{"position":[1,2,3],"rotation":[-0.25,0,359.96],"scale":[1]}},{"revision":5,"timestamp":1700000005000,"type":"entity.transform","clientId":"c1","entityId":"e2","payload":{}},{"revision":6,"timestamp":1700000006000,"type":"entity.transform","clientId":"c2","entityId":"e2","payload":{"position":5}},{"revision":7,"timestamp":1700000007000,"type":"entity.attribute","clientId":"c2","entityId":"averyveryverylongentityid_1234","payload":{"key":"name","value":"😀éxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"}},{"revision":8,"timestamp":1700000008000,"type":"entity.attribute","clientId":"c2","entityId":"e1","payload":{"key":"hp","remove":true}},{"revision":9,"timestamp":1700000009000,"type":"entity.attribute","clientId":"c2","entityId":"e1","payload":{"key":"","value":{"a":[1,2],"b":"c"}}},{"revision":10,"timestamp":1700000010000,"type":"entity.attribute","clientId":"c2","entityId":"e1","payload":{"key":"k"}},{"revision":11,"timestamp":1700000011000,"type":"entity.type","clientId":"c2","entityId":"e1","branch":"b1","conflict":{"withRevision":3}},{"revision":12,"timestamp":1700000012000,"type":"connection.add","clientId":"c1","payload":{"connection":"Sync","to":"e2"},"branch":"b1"},{"revision":13,"timestamp":1700000013000,"type":"connection.remove","clientId":"c1","payload":{"to":7},"conflict":5},{"revision":14,"timestamp":1700000014000,"type":"mission.attribute","clientId":"c1","payload":{"key":"briefingName","value":12.5}},{"revision":15,"timestamp":1700000015000,"type":"mission.attribute","clientId":"c1","payload":{"section":"Multiplayer","key":"maxPlayers","value":null}},{"revision":16,"timestamp":1700000016000,"type":"undo.inverse","clientId":"c3","entityId":"e1","payload":{"type":"entity.transform"}},{"revision":17,"timestamp":1700000017000,"type":"undo.inverse","entityId":"e1"},{"revision":18,"timestamp":1700000018000,"type":"foo.bar","clientId":"c3","entityId":""},{"revision":19,"timestamp":1700000019000,"clientId":"c3","entityId":"e9","branch":""},{"revision":20,"timestamp":1700000018500,"type":"entity.delete","clientId":"c1","entityId":"e1"},{"revision":21,"timestamp":1700000019000,"type":"entity.delete","clientId":"c1","entityId":"e2"},{"revision":22,"timestamp":1700000025000,"type":"entity.delete","clientId":"c1","entityId":"e2"}]"##;
    const FEED: &str = r##"[{"revision":22,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","role":"editor","entityId":"e2","type":"entity.delete","text":"deleted e2","at":1700000025000},{"revision":21,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","role":"editor","entityId":"e2","type":"entity.delete","text":"deleted e2","at":1700000019000},{"revision":20,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","role":"editor","entityId":"e1","type":"entity.delete","text":"deleted e1","at":1700000018500},{"revision":19,"branch":"main","clientId":"c3","author":"c3","role":"editor","entityId":"e9","text":"undefined on e9","at":1700000019000},{"revision":18,"branch":"main","clientId":"c3","author":"c3","role":"editor","entityId":"","type":"foo.bar","text":"foo.bar on ?","at":1700000018000},{"revision":17,"branch":"main","clientId":"","author":"","role":"editor","entityId":"e1","type":"undo.inverse","text":"undid a change on e1","at":1700000017000},{"revision":16,"branch":"main","clientId":"c3","author":"c3","role":"editor","entityId":"e1","type":"undo.inverse","text":"undid entity.transform on e1","at":1700000016000},{"revision":15,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","role":"editor","entityId":"","type":"mission.attribute","text":"set Multiplayer.maxPlayers to null","at":1700000015000},{"revision":14,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","role":"editor","entityId":"","type":"mission.attribute","text":"set Scenario.briefingName to 12.5","at":1700000014000},{"revision":13,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","role":"editor","entityId":"","type":"connection.remove","text":"disconnected ? from ?","at":1700000013000},{"revision":12,"branch":"b1","clientId":"c1","author":"Al","color":"#2e3ba3","role":"editor","entityId":"","type":"connection.add","text":"connected Sync to e2","at":1700000012000},{"revision":11,"branch":"b1","clientId":"c2","author":"c2","role":"admin","entityId":"e1","type":"entity.type","text":"changed the type of e1","at":1700000011000,"conflict":3},{"revision":10,"branch":"main","clientId":"c2","author":"c2","role":"admin","entityId":"e1","type":"entity.attribute","text":"set k on e1 to ?","at":1700000010000},{"revision":9,"branch":"main","clientId":"c2","author":"c2","role":"admin","entityId":"e1","type":"entity.attribute","text":"set ? on e1 to {\"a\":[1,2],\"b\":\"c\"}","at":1700000009000},{"revision":8,"branch":"main","clientId":"c2","author":"c2","role":"admin","entityId":"e1","type":"entity.attribute","text":"removed attribute hp from e1","at":1700000008000},{"revision":7,"branch":"main","clientId":"c2","author":"c2","role":"admin","entityId":"averyveryverylongentityid_1234","type":"entity.attribute","text":"set name on averyveryverylongen~ to 😀éxxxxxxxxxxxxxxxxxxxxxxxx~","at":1700000007000},{"revision":6,"branch":"main","clientId":"c2","author":"c2","role":"admin","entityId":"e2","type":"entity.transform","text":"moved e2 to ?","at":1700000006000},{"revision":5,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","role":"editor","entityId":"e2","type":"entity.transform","text":"moved e2","at":1700000005000},{"revision":4,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","role":"editor","entityId":"e1","type":"entity.transform","text":"moved e1 to 1 2 3, facing -0.2 0 360, scaled 1 ? ?","at":1700000004000},{"revision":3,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","role":"editor","entityId":"e3","type":"entity.create","text":"created object e3 at ?","at":1700000003000},{"revision":2,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","role":"editor","entityId":"e2","type":"entity.create","text":"created logic e2 at 1 ? 0","at":1700000002000},{"revision":1,"seq":1,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","role":"editor","entityId":"e1","type":"entity.create","text":"created a3structuresLand_CamoBox e1 at 1200 0.3 0","at":1700000001000}]"##;
    const FEED3: &str = r##"[{"revision":22,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","role":"editor","entityId":"e2","type":"entity.delete","text":"deleted e2","at":1700000025000},{"revision":21,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","role":"editor","entityId":"e2","type":"entity.delete","text":"deleted e2","at":1700000019000},{"revision":20,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","role":"editor","entityId":"e1","type":"entity.delete","text":"deleted e1","at":1700000018500}]"##;
    const FEED27: &str = r##"[{"revision":22,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","role":"editor","entityId":"e2","type":"entity.delete","text":"deleted e2","at":1700000025000},{"revision":21,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","role":"editor","entityId":"e2","type":"entity.delete","text":"deleted e2","at":1700000019000}]"##;
    const AUTHORS: &str = r##"[{"clientId":"c1","name":"Al","role":"editor","ops":12,"entities":3,"lastAt":1700000025000},{"clientId":"c2","name":"c2","role":"admin","ops":6,"entities":3,"lastAt":1700000011000},{"clientId":"c3","name":"c3","role":"editor","ops":3,"entities":2,"lastAt":1700000019000},{"clientId":"?","name":"?","role":"editor","ops":1,"entities":1,"lastAt":1700000017000}]"##;
    const GROUPS: &str = r##"[{"clientId":"c1","author":"Al","color":"#2e3ba3","verb":"deleted","count":1,"ops":1,"firstAt":1700000025000,"lastAt":1700000025000,"firstRevision":22,"lastRevision":22,"text":"Al deleted 1 object"},{"clientId":"c1","author":"Al","color":"#2e3ba3","verb":"deleted","count":2,"ops":2,"firstAt":1700000018500,"lastAt":1700000019000,"firstRevision":20,"lastRevision":21,"text":"Al deleted 2 objects"},{"clientId":"c3","author":"c3","verb":"changed","count":1,"ops":1,"firstAt":1700000019000,"lastAt":1700000019000,"firstRevision":19,"lastRevision":19,"text":"c3 changed 1 thing"},{"clientId":"c3","author":"c3","verb":"changed","count":1,"ops":1,"firstAt":1700000018000,"lastAt":1700000018000,"firstRevision":18,"lastRevision":18,"text":"c3 changed 1 thing"},{"clientId":"","author":"","verb":"undid","count":1,"ops":1,"firstAt":1700000017000,"lastAt":1700000017000,"firstRevision":17,"lastRevision":17,"text":" undid 1 change"},{"clientId":"c3","author":"c3","verb":"undid","count":1,"ops":1,"firstAt":1700000016000,"lastAt":1700000016000,"firstRevision":16,"lastRevision":16,"text":"c3 undid 1 change"},{"clientId":"c1","author":"Al","color":"#2e3ba3","verb":"changed","count":2,"ops":2,"firstAt":1700000014000,"lastAt":1700000015000,"firstRevision":14,"lastRevision":15,"text":"Al changed 2 mission settings"},{"clientId":"c1","author":"Al","color":"#2e3ba3","verb":"disconnected","count":1,"ops":1,"firstAt":1700000013000,"lastAt":1700000013000,"firstRevision":13,"lastRevision":13,"text":"Al disconnected 1 link"},{"clientId":"c1","author":"Al","color":"#2e3ba3","verb":"connected","count":1,"ops":1,"firstAt":1700000012000,"lastAt":1700000012000,"firstRevision":12,"lastRevision":12,"text":"Al connected 1 link"},{"clientId":"c2","author":"c2","verb":"retyped","count":1,"ops":1,"firstAt":1700000011000,"lastAt":1700000011000,"firstRevision":11,"lastRevision":11,"text":"c2 retyped 1 object"},{"clientId":"c2","author":"c2","verb":"edited","count":2,"ops":4,"firstAt":1700000007000,"lastAt":1700000010000,"firstRevision":7,"lastRevision":10,"text":"c2 edited 2 objects"},{"clientId":"c2","author":"c2","verb":"moved","count":1,"ops":1,"firstAt":1700000006000,"lastAt":1700000006000,"firstRevision":6,"lastRevision":6,"text":"c2 moved 1 object"},{"clientId":"c1","author":"Al","color":"#2e3ba3","verb":"moved","count":2,"ops":2,"firstAt":1700000004000,"lastAt":1700000005000,"firstRevision":4,"lastRevision":5,"text":"Al moved 2 objects"},{"clientId":"c1","author":"Al","color":"#2e3ba3","verb":"created","count":3,"ops":3,"firstAt":1700000001000,"lastAt":1700000003000,"firstRevision":1,"lastRevision":3,"text":"Al created 3 objects"}]"##;
    const GROUPS_DEFAULT: &str = r##"[{"clientId":"c1","author":"Al","color":"#2e3ba3","verb":"deleted","count":1,"ops":1,"firstAt":1700000025000,"lastAt":1700000025000,"firstRevision":22,"lastRevision":22,"text":"Al deleted 1 object"},{"clientId":"c1","author":"Al","color":"#2e3ba3","verb":"deleted","count":2,"ops":2,"firstAt":1700000018500,"lastAt":1700000019000,"firstRevision":20,"lastRevision":21,"text":"Al deleted 2 objects"},{"clientId":"c3","author":"c3","verb":"changed","count":1,"ops":1,"firstAt":1700000019000,"lastAt":1700000019000,"firstRevision":19,"lastRevision":19,"text":"c3 changed 1 thing"},{"clientId":"c3","author":"c3","verb":"changed","count":1,"ops":1,"firstAt":1700000018000,"lastAt":1700000018000,"firstRevision":18,"lastRevision":18,"text":"c3 changed 1 thing"},{"clientId":"","author":"","verb":"undid","count":1,"ops":1,"firstAt":1700000017000,"lastAt":1700000017000,"firstRevision":17,"lastRevision":17,"text":" undid 1 change"},{"clientId":"c3","author":"c3","verb":"undid","count":1,"ops":1,"firstAt":1700000016000,"lastAt":1700000016000,"firstRevision":16,"lastRevision":16,"text":"c3 undid 1 change"},{"clientId":"c1","author":"Al","color":"#2e3ba3","verb":"changed","count":2,"ops":2,"firstAt":1700000014000,"lastAt":1700000015000,"firstRevision":14,"lastRevision":15,"text":"Al changed 2 mission settings"},{"clientId":"c1","author":"Al","color":"#2e3ba3","verb":"disconnected","count":1,"ops":1,"firstAt":1700000013000,"lastAt":1700000013000,"firstRevision":13,"lastRevision":13,"text":"Al disconnected 1 link"},{"clientId":"c1","author":"Al","color":"#2e3ba3","verb":"connected","count":1,"ops":1,"firstAt":1700000012000,"lastAt":1700000012000,"firstRevision":12,"lastRevision":12,"text":"Al connected 1 link"},{"clientId":"c2","author":"c2","verb":"retyped","count":1,"ops":1,"firstAt":1700000011000,"lastAt":1700000011000,"firstRevision":11,"lastRevision":11,"text":"c2 retyped 1 object"},{"clientId":"c2","author":"c2","verb":"edited","count":2,"ops":4,"firstAt":1700000007000,"lastAt":1700000010000,"firstRevision":7,"lastRevision":10,"text":"c2 edited 2 objects"},{"clientId":"c2","author":"c2","verb":"moved","count":1,"ops":1,"firstAt":1700000006000,"lastAt":1700000006000,"firstRevision":6,"lastRevision":6,"text":"c2 moved 1 object"},{"clientId":"c1","author":"Al","color":"#2e3ba3","verb":"moved","count":2,"ops":2,"firstAt":1700000004000,"lastAt":1700000005000,"firstRevision":4,"lastRevision":5,"text":"Al moved 2 objects"},{"clientId":"c1","author":"Al","color":"#2e3ba3","verb":"created","count":3,"ops":3,"firstAt":1700000001000,"lastAt":1700000003000,"firstRevision":1,"lastRevision":3,"text":"Al created 3 objects"}]"##;
    const GROUPS_0: &str = r##"[{"clientId":"c1","author":"Al","color":"#2e3ba3","verb":"deleted","count":1,"ops":1,"firstAt":1700000025000,"lastAt":1700000025000,"firstRevision":22,"lastRevision":22,"text":"Al deleted 1 object"},{"clientId":"c1","author":"Al","color":"#2e3ba3","verb":"deleted","count":1,"ops":1,"firstAt":1700000019000,"lastAt":1700000019000,"firstRevision":21,"lastRevision":21,"text":"Al deleted 1 object"},{"clientId":"c1","author":"Al","color":"#2e3ba3","verb":"deleted","count":1,"ops":1,"firstAt":1700000018500,"lastAt":1700000018500,"firstRevision":20,"lastRevision":20,"text":"Al deleted 1 object"},{"clientId":"c3","author":"c3","verb":"changed","count":1,"ops":1,"firstAt":1700000019000,"lastAt":1700000019000,"firstRevision":19,"lastRevision":19,"text":"c3 changed 1 thing"},{"clientId":"c3","author":"c3","verb":"changed","count":1,"ops":1,"firstAt":1700000018000,"lastAt":1700000018000,"firstRevision":18,"lastRevision":18,"text":"c3 changed 1 thing"},{"clientId":"","author":"","verb":"undid","count":1,"ops":1,"firstAt":1700000017000,"lastAt":1700000017000,"firstRevision":17,"lastRevision":17,"text":" undid 1 change"},{"clientId":"c3","author":"c3","verb":"undid","count":1,"ops":1,"firstAt":1700000016000,"lastAt":1700000016000,"firstRevision":16,"lastRevision":16,"text":"c3 undid 1 change"},{"clientId":"c1","author":"Al","color":"#2e3ba3","verb":"changed","count":1,"ops":1,"firstAt":1700000015000,"lastAt":1700000015000,"firstRevision":15,"lastRevision":15,"text":"Al changed 1 mission setting"},{"clientId":"c1","author":"Al","color":"#2e3ba3","verb":"changed","count":1,"ops":1,"firstAt":1700000014000,"lastAt":1700000014000,"firstRevision":14,"lastRevision":14,"text":"Al changed 1 mission setting"},{"clientId":"c1","author":"Al","color":"#2e3ba3","verb":"disconnected","count":1,"ops":1,"firstAt":1700000013000,"lastAt":1700000013000,"firstRevision":13,"lastRevision":13,"text":"Al disconnected 1 link"},{"clientId":"c1","author":"Al","color":"#2e3ba3","verb":"connected","count":1,"ops":1,"firstAt":1700000012000,"lastAt":1700000012000,"firstRevision":12,"lastRevision":12,"text":"Al connected 1 link"},{"clientId":"c2","author":"c2","verb":"retyped","count":1,"ops":1,"firstAt":1700000011000,"lastAt":1700000011000,"firstRevision":11,"lastRevision":11,"text":"c2 retyped 1 object"},{"clientId":"c2","author":"c2","verb":"edited","count":1,"ops":1,"firstAt":1700000010000,"lastAt":1700000010000,"firstRevision":10,"lastRevision":10,"text":"c2 edited 1 object"},{"clientId":"c2","author":"c2","verb":"edited","count":1,"ops":1,"firstAt":1700000009000,"lastAt":1700000009000,"firstRevision":9,"lastRevision":9,"text":"c2 edited 1 object"},{"clientId":"c2","author":"c2","verb":"edited","count":1,"ops":1,"firstAt":1700000008000,"lastAt":1700000008000,"firstRevision":8,"lastRevision":8,"text":"c2 edited 1 object"},{"clientId":"c2","author":"c2","verb":"edited","count":1,"ops":1,"firstAt":1700000007000,"lastAt":1700000007000,"firstRevision":7,"lastRevision":7,"text":"c2 edited 1 object"},{"clientId":"c2","author":"c2","verb":"moved","count":1,"ops":1,"firstAt":1700000006000,"lastAt":1700000006000,"firstRevision":6,"lastRevision":6,"text":"c2 moved 1 object"},{"clientId":"c1","author":"Al","color":"#2e3ba3","verb":"moved","count":1,"ops":1,"firstAt":1700000005000,"lastAt":1700000005000,"firstRevision":5,"lastRevision":5,"text":"Al moved 1 object"},{"clientId":"c1","author":"Al","color":"#2e3ba3","verb":"moved","count":1,"ops":1,"firstAt":1700000004000,"lastAt":1700000004000,"firstRevision":4,"lastRevision":4,"text":"Al moved 1 object"},{"clientId":"c1","author":"Al","color":"#2e3ba3","verb":"created","count":1,"ops":1,"firstAt":1700000003000,"lastAt":1700000003000,"firstRevision":3,"lastRevision":3,"text":"Al created 1 object"},{"clientId":"c1","author":"Al","color":"#2e3ba3","verb":"created","count":1,"ops":1,"firstAt":1700000002000,"lastAt":1700000002000,"firstRevision":2,"lastRevision":2,"text":"Al created 1 object"},{"clientId":"c1","author":"Al","color":"#2e3ba3","verb":"created","count":1,"ops":1,"firstAt":1700000001000,"lastAt":1700000001000,"firstRevision":1,"lastRevision":1,"text":"Al created 1 object"}]"##;
    const HIST_MAIN: &str = r##"{"branch":"main","total":20,"window":10,"entries":[{"revision":22,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","type":"entity.delete","kind":"delete","entityId":"e2","text":"deleted e2","at":1700000025000},{"revision":21,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","type":"entity.delete","kind":"delete","entityId":"e2","text":"deleted e2","at":1700000019000},{"revision":20,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","type":"entity.delete","kind":"delete","entityId":"e1","text":"deleted e1","at":1700000018500},{"revision":19,"branch":"main","clientId":"c3","author":"c3","kind":"other","entityId":"e9","text":"undefined on e9","at":1700000019000},{"revision":18,"branch":"main","clientId":"c3","author":"c3","type":"foo.bar","kind":"other","entityId":"","text":"foo.bar on ?","at":1700000018000},{"revision":17,"branch":"main","clientId":"","author":"","type":"undo.inverse","kind":"undo","entityId":"e1","text":"undid a change on e1","at":1700000017000},{"revision":16,"branch":"main","clientId":"c3","author":"c3","type":"undo.inverse","kind":"undo","entityId":"e1","text":"undid entity.transform on e1","at":1700000016000},{"revision":15,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","type":"mission.attribute","kind":"mission","entityId":"","text":"set Multiplayer.maxPlayers to null","at":1700000015000},{"revision":14,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","type":"mission.attribute","kind":"mission","entityId":"","text":"set Scenario.briefingName to 12.5","at":1700000014000},{"revision":13,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","type":"connection.remove","kind":"link","entityId":"","text":"disconnected ? from ?","at":1700000013000}],"entity":{"entityId":"e1","total":8,"changes":[{"revision":20,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","type":"entity.delete","kind":"delete","entityId":"e1","text":"deleted e1","at":1700000018500},{"revision":17,"branch":"main","clientId":"","author":"","type":"undo.inverse","kind":"undo","entityId":"e1","text":"undid a change on e1","at":1700000017000},{"revision":16,"branch":"main","clientId":"c3","author":"c3","type":"undo.inverse","kind":"undo","entityId":"e1","text":"undid entity.transform on e1","at":1700000016000},{"revision":10,"branch":"main","clientId":"c2","author":"c2","type":"entity.attribute","kind":"edit","entityId":"e1","text":"set k on e1 to ?","at":1700000010000},{"revision":9,"branch":"main","clientId":"c2","author":"c2","type":"entity.attribute","kind":"edit","entityId":"e1","text":"set ? on e1 to {\"a\":[1,2],\"b\":\"c\"}","at":1700000009000},{"revision":8,"branch":"main","clientId":"c2","author":"c2","type":"entity.attribute","kind":"edit","entityId":"e1","text":"removed attribute hp from e1","at":1700000008000},{"revision":4,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","type":"entity.transform","kind":"move","entityId":"e1","text":"moved e1 to 1 2 3, facing -0.2 0 360, scaled 1 ? ?","at":1700000004000},{"revision":1,"seq":1,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","type":"entity.create","kind":"create","entityId":"e1","text":"created a3structuresLand_CamoBox e1 at 1200 0.3 0","at":1700000001000}]},"authors":[{"clientId":"c1","name":"Al","color":"#2e3ba3","role":"editor","count":6,"lastAt":1700000025000,"kinds":{"delete":3,"mission":2,"link":1}},{"clientId":"c3","name":"c3","role":"editor","count":3,"lastAt":1700000019000,"kinds":{"other":2,"undo":1}},{"clientId":"","name":"","role":"editor","count":1,"lastAt":1700000017000,"kinds":{"undo":1}}]}"##;
    const HIST_B1: &str = r##"{"branch":"b1","total":2,"window":1,"entries":[{"revision":12,"branch":"b1","clientId":"c1","author":"Al","color":"#2e3ba3","type":"connection.add","kind":"link","entityId":"","text":"connected Sync to e2","at":1700000012000}],"entity":{"entityId":"e1","total":1,"changes":[{"revision":11,"branch":"b1","clientId":"c2","author":"c2","type":"entity.type","kind":"edit","entityId":"e1","text":"changed the type of e1","at":1700000011000,"conflict":3}]},"authors":[{"clientId":"c1","name":"Al","color":"#2e3ba3","role":"editor","count":1,"lastAt":1700000012000,"kinds":{"link":1}}]}"##;
    const HIST_NAN: &str = r##"{"branch":"main","total":20,"window":1,"entries":[{"revision":22,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","type":"entity.delete","kind":"delete","entityId":"e2","text":"deleted e2","at":1700000025000}],"entity":null,"authors":[{"clientId":"c1","name":"Al","color":"#2e3ba3","role":"editor","count":1,"lastAt":1700000025000,"kinds":{"delete":1}}]}"##;
    const HIST_BIG: &str = r##"{"branch":"main","total":20,"window":20,"entries":[{"revision":22,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","type":"entity.delete","kind":"delete","entityId":"e2","text":"deleted e2","at":1700000025000},{"revision":21,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","type":"entity.delete","kind":"delete","entityId":"e2","text":"deleted e2","at":1700000019000},{"revision":20,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","type":"entity.delete","kind":"delete","entityId":"e1","text":"deleted e1","at":1700000018500},{"revision":19,"branch":"main","clientId":"c3","author":"c3","kind":"other","entityId":"e9","text":"undefined on e9","at":1700000019000},{"revision":18,"branch":"main","clientId":"c3","author":"c3","type":"foo.bar","kind":"other","entityId":"","text":"foo.bar on ?","at":1700000018000},{"revision":17,"branch":"main","clientId":"","author":"","type":"undo.inverse","kind":"undo","entityId":"e1","text":"undid a change on e1","at":1700000017000},{"revision":16,"branch":"main","clientId":"c3","author":"c3","type":"undo.inverse","kind":"undo","entityId":"e1","text":"undid entity.transform on e1","at":1700000016000},{"revision":15,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","type":"mission.attribute","kind":"mission","entityId":"","text":"set Multiplayer.maxPlayers to null","at":1700000015000},{"revision":14,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","type":"mission.attribute","kind":"mission","entityId":"","text":"set Scenario.briefingName to 12.5","at":1700000014000},{"revision":13,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","type":"connection.remove","kind":"link","entityId":"","text":"disconnected ? from ?","at":1700000013000},{"revision":10,"branch":"main","clientId":"c2","author":"c2","type":"entity.attribute","kind":"edit","entityId":"e1","text":"set k on e1 to ?","at":1700000010000},{"revision":9,"branch":"main","clientId":"c2","author":"c2","type":"entity.attribute","kind":"edit","entityId":"e1","text":"set ? on e1 to {\"a\":[1,2],\"b\":\"c\"}","at":1700000009000},{"revision":8,"branch":"main","clientId":"c2","author":"c2","type":"entity.attribute","kind":"edit","entityId":"e1","text":"removed attribute hp from e1","at":1700000008000},{"revision":7,"branch":"main","clientId":"c2","author":"c2","type":"entity.attribute","kind":"edit","entityId":"averyveryverylongentityid_1234","text":"set name on averyveryverylongen~ to 😀éxxxxxxxxxxxxxxxxxxxxxxxx~","at":1700000007000},{"revision":6,"branch":"main","clientId":"c2","author":"c2","type":"entity.transform","kind":"move","entityId":"e2","text":"moved e2 to ?","at":1700000006000},{"revision":5,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","type":"entity.transform","kind":"move","entityId":"e2","text":"moved e2","at":1700000005000},{"revision":4,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","type":"entity.transform","kind":"move","entityId":"e1","text":"moved e1 to 1 2 3, facing -0.2 0 360, scaled 1 ? ?","at":1700000004000},{"revision":3,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","type":"entity.create","kind":"create","entityId":"e3","text":"created object e3 at ?","at":1700000003000},{"revision":2,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","type":"entity.create","kind":"create","entityId":"e2","text":"created logic e2 at 1 ? 0","at":1700000002000},{"revision":1,"seq":1,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","type":"entity.create","kind":"create","entityId":"e1","text":"created a3structuresLand_CamoBox e1 at 1200 0.3 0","at":1700000001000}],"entity":{"entityId":"e2","total":5,"changes":[{"revision":22,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","type":"entity.delete","kind":"delete","entityId":"e2","text":"deleted e2","at":1700000025000},{"revision":21,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","type":"entity.delete","kind":"delete","entityId":"e2","text":"deleted e2","at":1700000019000},{"revision":6,"branch":"main","clientId":"c2","author":"c2","type":"entity.transform","kind":"move","entityId":"e2","text":"moved e2 to ?","at":1700000006000},{"revision":5,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","type":"entity.transform","kind":"move","entityId":"e2","text":"moved e2","at":1700000005000},{"revision":2,"branch":"main","clientId":"c1","author":"Al","color":"#2e3ba3","type":"entity.create","kind":"create","entityId":"e2","text":"created logic e2 at 1 ? 0","at":1700000002000}]},"authors":[{"clientId":"c1","name":"Al","color":"#2e3ba3","role":"editor","count":11,"lastAt":1700000025000,"kinds":{"delete":3,"mission":2,"link":1,"move":2,"create":3}},{"clientId":"c2","name":"c2","role":"admin","count":5,"lastAt":1700000010000,"kinds":{"edit":4,"move":1}},{"clientId":"c3","name":"c3","role":"editor","count":3,"lastAt":1700000019000,"kinds":{"other":2,"undo":1}},{"clientId":"","name":"","role":"editor","count":1,"lastAt":1700000017000,"kinds":{"undo":1}}]}"##;
}
