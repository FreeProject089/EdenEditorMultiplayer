//! Branch arithmetic on folded states, shared by the 0.6 branch frames and by projects: state
//! diffs and their reader form, the ops that turn one state into another (revert, restore, merge
//! replay), branch lists and lineage, and the 0.6 entity-level three-way merge. It is a port of
//! server/src/gitops.ts, and `merge_and_resolve_match_node` hashes the output against Node's.

use crate::json::{self, js_len, js_slice_to, js_sort, Obj, Value};
use crate::limits::now_ms;
use crate::protocol::branch_ok;
use crate::session::{branch_of, Session, MAIN};
use crate::snapshots::{as_state, empty_state, fold_ops, lineage_refs};
use std::cmp::Ordering;
use std::sync::atomic::{AtomicU64, Ordering as AO};

pub const SERVER_CLIENT: &str = "server:revert";
const FIELDS: [&str; 8] = ["kind", "class", "position", "rotation", "scale", "objectType", "logicType", "attrs"];

fn is_live(e: Option<&Value>) -> bool {
    matches!(e, Some(v) if v.truthy() && v.get("deleted").as_bool() != Some(true))
}

/// JSON.stringify equality, with a missing value equal only to another missing value.
pub fn same_value(a: Option<&Value>, b: Option<&Value>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(x), Some(y)) => x == y || json::stringify(x) == json::stringify(y),
        _ => false,
    }
}

fn conn_key(c: &Value) -> String {
    format!("{}|{}|{}", json::js_string(c.get("connection")), json::js_string(c.get("from")), json::js_string(c.get("to")))
}

/// Approximation of String.prototype.localeCompare (root collation): case-insensitive first, lower case first on a tie.
pub fn locale_cmp(a: &str, b: &str) -> Ordering {
    let la = a.to_lowercase();
    let lb = b.to_lowercase();
    match la.cmp(&lb) {
        Ordering::Equal => b.cmp(a),
        o => o,
    }
}

fn field<'a>(e: &'a Value, f: &str) -> Option<&'a Value> {
    e.get_opt(f)
}

fn union_sorted(maps: &[&Value]) -> Vec<String> {
    let mut keys: Vec<String> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for m in maps {
        if let Some(o) = m.as_obj() {
            for k in o.keys() {
                if seen.insert(k.clone()) {
                    keys.push(k.clone());
                }
            }
        }
    }
    js_sort(&mut keys);
    keys
}

pub fn diff_states(a0: &Value, b0: &Value) -> Value {
    let a = as_state(a0);
    let b = as_state(b0);
    let (ae, be) = (a.get("entities"), b.get("entities"));
    let mut entities = Vec::new();
    let mut counts = (0, 0, 0);
    for id in union_sorted(&[ae, be]) {
        let before = ae.get_opt(&id).filter(|v| v.truthy());
        let after = be.get_opt(&id).filter(|v| v.truthy());
        let (bl, al) = (is_live(before), is_live(after));
        let row = |change: &str, fields: Vec<String>, before: Option<&Value>, after: Option<&Value>| {
            Value::Obj(
                Obj::new()
                    .with("entityId", id.as_str())
                    .with("change", change)
                    .with("fields", Value::Arr(fields.into_iter().map(Value::from).collect()))
                    .with("before", before.cloned().unwrap_or(Value::Null))
                    .with("after", after.cloned().unwrap_or(Value::Null)),
            )
        };
        if bl && !al {
            entities.push(row("deleted", vec![], before, None));
            counts.1 += 1;
            continue;
        }
        if !bl && al {
            entities.push(row("created", vec![], None, after));
            counts.0 += 1;
            continue;
        }
        if !bl && !al {
            continue;
        }
        let (bv, av) = (before.unwrap(), after.unwrap());
        let fields: Vec<String> = FIELDS.iter().filter(|f| !same_value(field(bv, f), field(av, f))).map(|f| f.to_string()).collect();
        if !fields.is_empty() {
            entities.push(row("modified", fields, before, after));
            counts.2 += 1;
        }
    }
    let mut ac: crate::omap::OMap<Value> = crate::omap::OMap::new();
    let mut bc: crate::omap::OMap<Value> = crate::omap::OMap::new();
    let mk = |c: &Value, ch: &str| Value::Obj(Obj::new().with("connection", c.get("connection").clone()).with("from", c.get("from").clone()).with("to", c.get("to").clone()).with("change", ch));
    for c in a.get("connections").as_arr().cloned().unwrap_or_default() {
        ac.set(&conn_key(&c), mk(&c, "removed"));
    }
    for c in b.get("connections").as_arr().cloned().unwrap_or_default() {
        bc.set(&conn_key(&c), mk(&c, "added"));
    }
    for k in ac.key_list() {
        if bc.contains(&k) {
            bc.remove(&k);
            ac.remove(&k);
        }
    }
    let mut connections: Vec<Value> = bc.values().cloned().chain(ac.values().cloned()).collect();
    connections.sort_by(|x, y| locale_cmp(&conn_key(x), &conn_key(y)));
    let (am, bm) = (a.get("mission"), b.get("mission"));
    let mut mission = Vec::new();
    for k in union_sorted(&[am, bm]) {
        let (x, y) = (am.get_opt(&k), bm.get_opt(&k));
        if !same_value(x, y) {
            let mut o = Obj::new().with("key", k.as_str());
            if let Some(x) = x {
                o.set("before", x.clone());
            }
            if let Some(y) = y {
                o.set("after", y.clone());
            }
            mission.push(Value::Obj(o));
        }
    }
    let c = Obj::new()
        .with("created", counts.0)
        .with("deleted", counts.1)
        .with("modified", counts.2)
        .with("connections", connections.len())
        .with("mission", mission.len());
    Value::Obj(Obj::new().with("entities", Value::Arr(entities)).with("connections", Value::Arr(connections)).with("mission", Value::Arr(mission)).with("counts", c))
}

/// Entity rows a diff answer carries in full; past this the rows are cut, the counts stay whole.
pub const DIFF_ROWS_MAX: usize = 2000;

/// What a person calls an entity: its Eden name attribute, else its class, else its kind.
pub fn entity_name(e: &Value) -> String {
    let attrs = e.get("attrs");
    for k in ["name", "a.name", "x.name"] {
        if let Some(n) = attrs.get(k).as_str().filter(|n| !n.trim().is_empty()) {
            return n.to_string();
        }
    }
    for k in ["class", "kind"] {
        if let Some(n) = e.get(k).as_str().filter(|n| !n.is_empty()) {
            return n.to_string();
        }
    }
    "entity".into()
}

/// Adds to a diff_states() answer what a reader needs (additive): a `name` per entity row,
/// `changes` [{field, before, after}] per modified row (attributes one by one), the rows cut at
/// DIFF_ROWS_MAX with `truncated`, and `byKind` counts.
pub fn enrich_diff(d: &mut Value) {
    let mut by_kind = Obj::new();
    let mut bump = |kind: &str, what: &str| {
        let row = by_kind.get(kind).and_then(|v| v.as_obj()).cloned().unwrap_or_else(|| Obj::new().with("added", 0).with("changed", 0).with("removed", 0));
        let n = row.get(what).and_then(|v| v.as_f64()).unwrap_or(0.0) + 1.0;
        by_kind.set(kind, Value::Obj(row.with(what, n)));
    };
    let mut truncated = false;
    if let Some(Value::Arr(rows)) = d.as_obj_mut().and_then(|o| o.get_mut("entities")) {
        for row in rows.iter_mut() {
            let (before, after) = (row.get("before").clone(), row.get("after").clone());
            let live = if after.truthy() { &after } else { &before };
            let kind = live.get("kind").as_str().filter(|k| !k.is_empty()).unwrap_or("Object").to_string();
            let change = row.get("change").as_str().unwrap_or("").to_string();
            bump(&kind, match change.as_str() { "created" => "added", "deleted" => "removed", _ => "changed" });
            let Some(o) = row.as_obj_mut() else { continue };
            o.set("name", entity_name(live).into());
            if change == "modified" {
                let mut changes = Vec::new();
                for f in FIELDS {
                    let (x, y) = (field(&before, f), field(&after, f));
                    if same_value(x, y) {
                        continue;
                    }
                    if f == "attrs" {
                        for k in union_sorted(&[before.get("attrs"), after.get("attrs")]) {
                            let (a, b) = (before.get("attrs").get_opt(&k), after.get("attrs").get_opt(&k));
                            if !same_value(a, b) {
                                changes.push(Value::Obj(Obj::new().with("field", format!("attrs.{}", k)).with("before", a.cloned().unwrap_or(Value::Null)).with("after", b.cloned().unwrap_or(Value::Null))));
                            }
                        }
                    } else {
                        changes.push(Value::Obj(Obj::new().with("field", f).with("before", x.cloned().unwrap_or(Value::Null)).with("after", y.cloned().unwrap_or(Value::Null))));
                    }
                }
                o.set("changes", Value::Arr(changes));
            }
        }
        if rows.len() > DIFF_ROWS_MAX {
            rows.truncate(DIFF_ROWS_MAX);
            truncated = true;
        }
    }
    for (key, label) in [("connections", "connections"), ("mission", "mission")] {
        for row in d.get(key).as_arr().cloned().unwrap_or_default() {
            let what = match (row.get("change").as_str(), row.get_opt("before").is_some(), row.get_opt("after").is_some()) {
                (Some("added"), _, _) | (None, false, true) => "added",
                (Some("removed"), _, _) | (None, true, false) => "removed",
                _ => "changed",
            };
            bump(label, what);
        }
    }
    let total = |w: &str| by_kind.values().map(|r| r.get(w).as_f64().unwrap_or(0.0)).sum::<f64>();
    let (a, c, r) = (total("added"), total("changed"), total("removed"));
    if let Some(o) = d.as_obj_mut() {
        if let Some(Value::Obj(counts)) = o.get_mut("counts") {
            counts.set("added", a.into());
            counts.set("changed", c.into());
            counts.set("removed", r.into());
            counts.set("byKind", Value::Obj(by_kind));
        }
        o.set("truncated", truncated.into());
        o.set("rowsMax", DIFF_ROWS_MAX.into());
    }
}

static REVERT_COUNTER: AtomicU64 = AtomicU64::new(0);
fn revert_op_id() -> String {
    let n = REVERT_COUNTER.fetch_add(1, AO::Relaxed) + 1;
    format!("op_revert_{}_{}", now_ms() as u64, n)
}

fn zero3() -> Value {
    Value::Arr(vec![Value::Num(0.0), Value::Num(0.0), Value::Num(0.0)])
}

pub fn entity_payload_of(e: &Value) -> Obj {
    let or = |k: &str, d: Value| if e.get(k).truthy() { e.get(k).clone() } else { d };
    let mut p = Obj::new()
        .with("kind", or("kind", "Object".into()))
        .with("class", or("class", "".into()))
        .with("position", or("position", zero3()))
        .with("rotation", or("rotation", zero3()))
        .with("attrs", e.get("attrs").as_obj().cloned().unwrap_or_default());
    if let Some(m) = e.get("mod").as_str() {
        p.set("mod", m.into());
    }
    if let Some(g) = e.get("group").as_str() {
        p.set("group", g.into());
    }
    if e.get("kind").as_str() == Some("Waypoint") && e.get("wpIndex").is_num() {
        p.set("wpIndex", e.get("wpIndex").clone());
    }
    p
}

/// The op sequence that turns `from` into `to` (revision 0: the submit path stamps them). Every
/// caller replays it through the submit path, which drops a refused op without a word, so each op
/// here has to pass validate_op: mission ops carry the entity id "mission", never "" (an empty id
/// is refused, and a restore would lose every mission value that way).
pub fn revert_ops(from: &Value, to: &Value) -> Vec<Value> {
    let d = diff_states(from, to);
    let mut out = Vec::new();
    let now = now_ms();
    let mut push = |t: &str, eid: &str, payload: Option<Obj>| {
        let mut op = Obj::new()
            .with("operationId", revert_op_id())
            .with("clientId", SERVER_CLIENT)
            .with("sessionId", "")
            .with("revision", 0)
            .with("entityId", eid)
            .with("type", t)
            .with("timestamp", now);
        if let Some(p) = payload {
            op.set("payload", Value::Obj(p));
        }
        out.push(Value::Obj(op));
    };
    let ents = d.get("entities").as_arr().cloned().unwrap_or_default();
    // Deletions go first, so a delete and a re-create of the same id cannot collide.
    for e in &ents {
        if e.get("change").as_str() == Some("deleted") {
            push("entity.delete", e.get("entityId").as_str().unwrap_or(""), Some(Obj::new()));
        }
    }
    for e in &ents {
        if e.get("change").as_str() == Some("created") && e.get("after").truthy() {
            push("entity.create", e.get("entityId").as_str().unwrap_or(""), Some(entity_payload_of(e.get("after"))));
        }
    }
    for e in &ents {
        if e.get("change").as_str() != Some("modified") || !e.get("after").truthy() {
            continue;
        }
        let id = e.get("entityId").as_str().unwrap_or("");
        let fields: Vec<String> = e.get("fields").as_arr().map(|a| a.iter().filter_map(|f| f.as_str().map(String::from)).collect()).unwrap_or_default();
        let has = |f: &str| fields.iter().any(|x| x == f);
        let after = e.get("after");
        if has("position") || has("rotation") {
            let mut p = Obj::new();
            if has("position") {
                p.set("position", if after.get("position").truthy() { after.get("position").clone() } else { zero3() });
            }
            if has("rotation") {
                p.set("rotation", if after.get("rotation").truthy() { after.get("rotation").clone() } else { zero3() });
            }
            push("entity.transform", id, Some(p));
        }
        if has("scale") {
            let mut p = Obj::new();
            if let Some(s) = after.get_opt("scale") {
                p.set("scale", s.clone());
            }
            push("entity.transform", id, Some(p));
        }
        if has("attrs") {
            let ba = e.get("before").get("attrs");
            let aa = after.get("attrs");
            for k in union_sorted(&[ba, aa]) {
                if same_value(ba.get_opt(&k), aa.get_opt(&k)) {
                    continue;
                }
                match aa.get_opt(&k) {
                    None => push("entity.attribute", id, Some(Obj::new().with("key", k.as_str()).with("remove", true))),
                    Some(v) => push("entity.attribute", id, Some(Obj::new().with("key", k.as_str()).with("value", v.clone()))),
                }
            }
        }
        let type_swap = !has("kind")
            && (has("objectType") || has("logicType"))
            && after.get("kind").as_str() != Some("Waypoint")
            && after.get("class").as_str().map(|c| !c.is_empty()).unwrap_or(false);
        if (has("kind") || has("class")) && !type_swap {
            push("entity.create", id, Some(entity_payload_of(after)));
        }
        if type_swap {
            let c = after.get("class").clone();
            push("entity.type", id, Some(if after.get("kind").as_str() == Some("Logic") { Obj::new().with("logicType", c) } else { Obj::new().with("objectType", c) }));
        } else if has("objectType") || has("logicType") {
            let mut p = Obj::new();
            if has("objectType") {
                if let Some(v) = after.get_opt("objectType") {
                    p.set("objectType", v.clone());
                }
            }
            if has("logicType") {
                if let Some(v) = after.get_opt("logicType") {
                    p.set("logicType", v.clone());
                }
            }
            push("entity.type", id, Some(p));
        }
    }
    // diff_states(from, to) calls a link "added" when only `to` has it: getting there adds it.
    // (Node's revertOps has these two the other way round, and so did this port.)
    for c in d.get("connections").as_arr().cloned().unwrap_or_default() {
        let t = if c.get("change").as_str() == Some("added") { "connection.add" } else { "connection.remove" };
        push(t, "connection", Some(Obj::new().with("connection", c.get("connection").clone()).with("from", c.get("from").clone()).with("to", c.get("to").clone())));
    }
    for m in d.get("mission").as_arr().cloned().unwrap_or_default() {
        let key = m.get("key").as_str().unwrap_or("").to_string();
        let mut parts = key.split('.');
        let section = parts.next().unwrap_or("").to_string();
        let rest: Vec<&str> = parts.collect();
        let mut p = Obj::new().with("section", section).with("key", rest.join("."));
        if let Some(v) = m.get_opt("after") {
            p.set("value", v.clone());
        }
        push("mission.attribute", "mission", Some(p));
    }
    out
}

pub fn valid_branch_name(name: &Value) -> bool {
    match name.as_str() {
        Some(n) => n != MAIN && branch_ok(n) && n.to_lowercase() != MAIN,
        None => false,
    }
}

pub fn branch_list(session: &Session) -> Vec<Value> {
    let mut counts: std::collections::HashMap<&str, usize> = std::collections::HashMap::new();
    for o in &session.ops {
        *counts.entry(branch_of(o)).or_insert(0) += 1;
    }
    let mut out: Vec<(String, Value)> = session
        .branches
        .values()
        .map(|b| {
            (
                b.name.clone(),
                Value::Obj(
                    Obj::new()
                        .with("name", b.name.as_str())
                        .with("parent", if b.name == MAIN { "" } else if b.parent.is_empty() { MAIN } else { b.parent.as_str() })
                        .with("base", b.base)
                        .with("head", b.head)
                        .with("seq", b.seq)
                        .with("merged", b.merged)
                        .with("commits", *counts.get(b.name.as_str()).unwrap_or(&0))
                        .with("createdAt", b.created_at)
                        .with("by", b.by.as_str())
                        .with("label", b.label.as_str())
                        .with("ahead", session.ahead_behind(b).0)
                        .with("behind", session.ahead_behind(b).1)
                        .with("lastAt", crate::limits::real_ms(Some(b.last_at)).map(Value::Num).unwrap_or(Value::Null))
                        .with(
                            "forkedFrom",
                            if b.name == MAIN {
                                Value::Null
                            } else {
                                Value::Obj(Obj::new().with("branch", if b.parent.is_empty() { MAIN } else { b.parent.as_str() }).with("revision", b.base))
                            },
                        ),
                ),
            )
        })
        .collect();
    // A project also counts commits (docs/PROJECTS.md): commits reachable from the branch head and
    // not from its parent's head, and the reverse. Additive fields; ahead/behind stay op counts (0.6).
    if let Some(p) = session.project.as_deref() {
        let mut anc: std::collections::HashMap<String, std::collections::HashSet<String>> = std::collections::HashMap::new();
        let mut set_of = |name: &str| -> std::collections::HashSet<String> {
            let head = p.refs.get(name).map(|r| r.head.clone()).unwrap_or_default();
            anc.entry(head.clone()).or_insert_with(|| if head.is_empty() { Default::default() } else { p.ancestors(&head) }).clone()
        };
        for (name, row) in out.iter_mut() {
            let head = p.refs.get(name.as_str()).map(|r| r.head.clone()).unwrap_or_default();
            let (ahead, behind) = if name == MAIN {
                (0, 0)
            } else {
                let parent = session.branches.get(name.as_str()).map(|b| if b.parent.is_empty() { MAIN.to_string() } else { b.parent.clone() }).unwrap_or_else(|| MAIN.to_string());
                let (mine, theirs) = (set_of(name), set_of(&parent));
                (mine.difference(&theirs).count(), theirs.difference(&mine).count())
            };
            row.set("headCommit", if head.is_empty() { Value::Null } else { Value::from(head.as_str()) });
            row.set("commitsAhead", ahead);
            row.set("commitsBehind", behind);
        }
    }
    out.sort_by(|x, y| {
        if x.0 == MAIN {
            Ordering::Less
        } else if y.0 == MAIN {
            Ordering::Greater
        } else {
            locale_cmp(&x.0, &y.0)
        }
    });
    out.into_iter().map(|(_, v)| v).collect()
}

pub fn branch_state(session: &Session, name: &str) -> Value {
    if !session.branches.contains(name) {
        return empty_state();
    }
    fold_ops(lineage_refs(session, name, i64::MAX, 0), 0)
}

pub fn children_of(session: &Session, name: &str) -> Vec<String> {
    session
        .branches
        .values()
        .filter(|b| b.name != MAIN && (if b.parent.is_empty() { MAIN } else { b.parent.as_str() }) == name)
        .map(|b| b.name.clone())
        .collect()
}

pub fn chain_of(session: &Session, name: &str) -> Vec<(String, i64)> {
    let mut out = Vec::new();
    let mut cur = name.to_string();
    for _ in 0..40 {
        let b = session.branches.get(&cur);
        if cur == MAIN || b.is_none() {
            out.push((MAIN.to_string(), 0));
            break;
        }
        let b = b.unwrap();
        out.push((cur.clone(), b.base));
        cur = if !b.parent.is_empty() && b.parent != cur { b.parent.clone() } else { MAIN.into() };
    }
    if out.last().map(|x| x.0 != MAIN).unwrap_or(true) {
        out.push((MAIN.to_string(), 0));
    }
    out
}

/// (ancestor, rev); rev is None for "no limit".
pub fn merge_base(session: &Session, from: &str, into: &str) -> (String, Option<i64>) {
    let cf = chain_of(session, from);
    let ci = chain_of(session, into);
    let ai = cf.iter().position(|c| ci.iter().any(|x| x.0 == c.0)).unwrap_or(cf.len() - 1);
    let ancestor = cf[ai].0.clone();
    let fork_from = if ai == 0 { None } else { Some(cf[ai - 1].1) };
    let ii = ci.iter().position(|c| c.0 == ancestor);
    let fork_into = match ii {
        Some(i) if i > 0 => Some(ci[i - 1].1),
        _ => None,
    };
    let rev = match (fork_from, fork_into) {
        (Some(a), Some(b)) => Some(a.min(b)),
        (Some(a), None) => Some(a),
        (None, Some(b)) => Some(b),
        (None, None) => None,
    };
    (ancestor, rev)
}

#[derive(Default, Clone)]
pub struct Resolve {
    pub by_id: Option<Obj>,
    pub by_kind: Option<Obj>,
}

pub fn clean_resolve(v: &Value) -> Option<Resolve> {
    let o = v.as_obj()?;
    let mut out = Resolve::default();
    for f in ["byId", "byKind"] {
        let Some(m) = o.get(f).and_then(|m| m.as_obj()) else { continue };
        let mut r = Obj::new();
        let mut n = 0;
        for (k, side) in m.iter() {
            if n >= 5000 {
                break;
            }
            let l = js_len(k);
            if l == 0 || l > 128 {
                continue;
            }
            if side.as_str() != Some("ours") && side.as_str() != Some("theirs") {
                continue;
            }
            r.set(k, side.clone());
            n += 1;
        }
        if f == "byId" {
            out.by_id = Some(r);
        } else {
            out.by_kind = Some(r);
        }
    }
    Some(out)
}

fn short(v: Option<&Value>) -> String {
    let t = match v {
        None => "unset".to_string(),
        Some(v) => json::stringify(v),
    };
    if js_len(&t) > 40 {
        format!("{}~", js_slice_to(&t, 39))
    } else {
        t
    }
}

fn resolution_text(p: &str) -> String {
    if p == "fail" {
        "unresolved".into()
    } else {
        format!("kept {}", p)
    }
}

fn short_id(id: &str) -> String {
    if js_len(id) > 20 {
        format!("{}~", js_slice_to(id, 19))
    } else {
        id.to_string()
    }
}

fn sel(e: Option<&Value>) -> Value {
    let Some(e) = e.filter(|e| e.truthy()) else { return Value::Null };
    if e.get("deleted").truthy() {
        return Value::Obj(Obj::new().with("deleted", true));
    }
    let or = |k: &str, d: Value| if e.get(k).truthy() { e.get(k).clone() } else { d };
    let opt = |k: &str| e.get_opt(k).cloned().unwrap_or(Value::Null);
    Value::Obj(
        Obj::new()
            .with("kind", or("kind", "Object".into()))
            .with("class", or("class", "".into()))
            .with("position", or("position", zero3()))
            .with("rotation", or("rotation", zero3()))
            .with("scale", opt("scale"))
            .with("objectType", opt("objectType"))
            .with("logicType", opt("logicType"))
            .with("attrs", or("attrs", Value::obj())),
    )
}

fn first_truthy(vals: &[Option<&Value>], k: &str, d: &str) -> String {
    for v in vals.iter().flatten() {
        if v.get(k).truthy() {
            return json::js_string(v.get(k));
        }
    }
    d.to_string()
}

fn entity_conflict(id: &str, bv: Option<&Value>, ov: Option<&Value>, tv: Option<&Value>, policy: &str) -> Value {
    let o = sel(ov);
    let t = sel(tv);
    let mut fields = Vec::new();
    let cls = first_truthy(&[ov, tv, bv], "class", "object");
    let who = format!("{} {}", cls, short_id(id));
    let o_del = o.get("deleted").truthy() || ov.is_none();
    let t_del = t.get("deleted").truthy() || tv.is_none();
    let text = if o_del && !t_del {
        format!("{}: deleted on ours, modified on theirs", who)
    } else if !o_del && t_del {
        format!("{}: modified on ours, deleted on theirs", who)
    } else {
        for f in FIELDS {
            if !same_value(o.get_opt(f), t.get_opt(f)) {
                fields.push(Value::from(f));
            }
        }
        let names: Vec<String> = fields.iter().filter_map(|f| f.as_str().map(String::from)).collect();
        format!("{}: both sides changed {}", who, if names.is_empty() { "it".into() } else { names.join(", ") })
    };
    let res = if policy == "fail" { "unresolved" } else if policy == "theirs" { "theirs" } else { "ours" };
    Value::Obj(
        Obj::new()
            .with("kind", "entity")
            .with("id", id)
            .with("base", sel(bv))
            .with("ours", o)
            .with("theirs", t)
            .with("text", format!("{} ({})", text, resolution_text(policy)))
            .with("fields", Value::Arr(fields))
            .with("resolution", res)
            .with("ekind", first_truthy(&[ov, tv, bv], "kind", "Object")),
    )
}

pub struct MergeResult {
    pub state: Value,
    pub conflicts: Vec<Value>,
    pub conflicted_entities: Vec<String>,
}

pub fn merge_states(base0: &Value, ours0: &Value, theirs0: &Value, strategy: &str, resolve: Option<&Resolve>) -> MergeResult {
    let base = as_state(base0);
    let ours = as_state(ours0);
    let theirs = as_state(theirs0);
    let policy = if strategy == "theirs" || strategy == "fail" { strategy } else { "ours" };
    let pick = |id: &str, kind: &str| -> String {
        if let Some(r) = resolve {
            if let Some(s) = r.by_id.as_ref().and_then(|m| m.get(id)).and_then(|v| v.as_str()) {
                return s.into();
            }
            if let Some(s) = r.by_kind.as_ref().and_then(|m| m.get(kind)).and_then(|v| v.as_str()) {
                return s.into();
            }
        }
        policy.into()
    };
    let mut ments = Obj::new();
    let mut mmission = Obj::new();
    let mut mconns = Vec::new();
    let mut conflicts = Vec::new();
    let mut conflicted = Vec::new();
    let (be, oe, te) = (base.get("entities"), ours.get("entities"), theirs.get("entities"));
    for id in union_sorted(&[be, oe, te]) {
        let bv = be.get_opt(&id).filter(|v| v.truthy());
        let ov = oe.get_opt(&id).filter(|v| v.truthy());
        let tv = te.get_opt(&id).filter(|v| v.truthy());
        let (sb, so, st) = (sel(bv), sel(ov), sel(tv));
        let oc = !same_value(Some(&sb), Some(&so));
        let tc = !same_value(Some(&sb), Some(&st));
        if (oc && !tc) || (!oc && !tc) || (oc && tc && same_value(Some(&so), Some(&st))) {
            if let Some(v) = ov {
                ments.set(&id, v.clone());
            }
            continue;
        }
        if !oc && tc {
            if let Some(v) = tv {
                ments.set(&id, v.clone());
            }
            continue;
        }
        conflicted.push(id.clone());
        let kind = first_truthy(&[ov, tv, bv], "kind", "Object");
        let p = pick(&id, &kind);
        conflicts.push(entity_conflict(&id, bv, ov, tv, &p));
        if p == "fail" {
            continue;
        }
        let w = if p == "theirs" { tv } else { ov };
        if let Some(v) = w {
            ments.set(&id, v.clone());
        }
    }
    let keys_of = |s: &Value| -> Vec<(String, Value)> { s.get("connections").as_arr().map(|a| a.iter().map(|c| (conn_key(c), c.clone())).collect()).unwrap_or_default() };
    let bc: Vec<String> = keys_of(&base).into_iter().map(|x| x.0).collect();
    let mut oc: crate::omap::OMap<Value> = crate::omap::OMap::new();
    let mut tcm: crate::omap::OMap<Value> = crate::omap::OMap::new();
    for (k, c) in keys_of(&ours) {
        oc.set(&k, c);
    }
    for (k, c) in keys_of(&theirs) {
        tcm.set(&k, c);
    }
    let mut all: Vec<String> = Vec::new();
    for k in bc.iter().chain(oc.keys()).chain(tcm.keys()) {
        if !all.contains(k) {
            all.push(k.clone());
        }
    }
    js_sort(&mut all);
    for k in all {
        let (ib, io, it) = (bc.contains(&k), oc.contains(&k), tcm.contains(&k));
        let present = if it != ib && io == ib { it } else { io };
        if !present {
            continue;
        }
        mconns.push(oc.get(&k).or_else(|| tcm.get(&k)).cloned().unwrap_or(Value::Null));
    }
    let (bm, om, tm) = (base.get("mission"), ours.get("mission"), theirs.get("mission"));
    for k in union_sorted(&[bm, om, tm]) {
        let (b, o, t) = (bm.get_opt(&k), om.get_opt(&k), tm.get_opt(&k));
        let ochg = !same_value(b, o);
        let tchg = !same_value(b, t);
        if ochg && tchg && !same_value(o, t) {
            let pol = pick(&format!("mission:{}", k), "mission");
            let mut c = Obj::new().with("kind", "mission").with("id", k.as_str());
            if let Some(b) = b {
                c.set("base", b.clone());
            }
            if let Some(o) = o {
                c.set("ours", o.clone());
            }
            if let Some(t) = t {
                c.set("theirs", t.clone());
            }
            c.set("text", format!("mission attribute {}: ours {}, theirs {} ({})", k, short(o), short(t), resolution_text(&pol)).into());
            c.set("resolution", (if pol == "fail" { "unresolved" } else if pol == "theirs" { "theirs" } else { "ours" }).into());
            conflicts.push(Value::Obj(c));
            if pol == "fail" {
                continue;
            }
            if let Some(w) = if pol == "theirs" { t } else { o } {
                mmission.set(&k, w.clone());
            }
        } else if let Some(w) = if tchg && !ochg { t } else { o } {
            mmission.set(&k, w.clone());
        }
    }
    let state = Value::Obj(Obj::new().with("entities", ments).with("mission", mmission).with("connections", Value::Arr(mconns)));
    MergeResult { state, conflicts, conflicted_entities: conflicted }
}

/// Merge work caps. Measured with every entity in conflict: about 55 us per entity, so a merge
/// of 20000 entities holds the server for about 1.1 s (the trial merge as long as the real one).
/// A merge runs under the state lock, so every session on the server waits for it.
pub const MERGE_MAX_ENTITIES: usize = 20000;
/// Past this the merge answers `merge-too-slow` and applies nothing.
pub const MERGE_BUDGET_MS: f64 = 3000.0;
/// Conflict rows sent; `conflictsTotal` keeps the real count.
pub const MERGE_CONFLICTS_SHOWN: usize = 500;
/// A merge that applies more ops than this sends the target branch's members `resync.required`
/// (`reason: "merge"`) instead of one frame per op.
pub const MERGE_BROADCAST_MAX: usize = 2000;

/// Distinct entities a merge has to look at.
pub fn merge_size(base: &Value, ours: &Value, theirs: &Value) -> usize {
    let mut ids: std::collections::HashSet<&str> = std::collections::HashSet::new();
    for st in [base, ours, theirs] {
        if let Some(o) = st.get("entities").as_obj() {
            ids.extend(o.keys().map(|k| k.as_str()));
        }
    }
    ids.len()
}

/// A conflict with no side chosen keeps the target's value: `merge_states` leaves it out of
/// the merged state, which would read (and apply) as a removal.
pub fn keep_unresolved(state: &mut Value, ours: &Value, conflicts: &[Value]) {
    let ours = as_state(ours);
    for c in conflicts.iter().filter(|c| c.get("resolution").as_str() == Some("unresolved")) {
        let id = c.get("id").as_str().unwrap_or("");
        let key = if c.get("kind").as_str() == Some("mission") { "mission" } else { "entities" };
        let Some(Value::Obj(m)) = state.as_obj_mut().and_then(|o| o.get_mut(key)) else { continue };
        match ours.get(key).get_opt(id).filter(|v| key == "mission" || v.truthy()) {
            Some(v) => m.set(id, v.clone()),
            None => {
                m.remove(id);
            }
        }
    }
}

pub fn describe_diff(d: &Value, cap: usize) -> Vec<String> {
    let max = if cap == 0 { 500 } else { cap };
    let mut all = Vec::new();
    let name = |e: &Value, id: &str| {
        let n = if e.get("class").truthy() {
            json::js_string(e.get("class"))
        } else if e.get("kind").truthy() {
            json::js_string(e.get("kind"))
        } else {
            "entity".into()
        };
        format!("{} {}", n, short_id(id))
    };
    let at = |p: &Value| match p.as_arr() {
        Some(a) => format!(
            " at {}",
            a.iter()
                .take(3)
                .map(|n| {
                    let x = n.as_f64().unwrap_or(f64::NAN) * 10.0;
                    json::num_to_string((x + 0.5).floor() / 10.0)
                })
                .collect::<Vec<_>>()
                .join(" ")
        ),
        None => String::new(),
    };
    for e in d.get("entities").as_arr().cloned().unwrap_or_default() {
        let id = e.get("entityId").as_str().unwrap_or("");
        match e.get("change").as_str() {
            Some("created") => all.push(format!("+ created {}{}", name(e.get("after"), id), at(e.get("after").get("position")))),
            Some("deleted") => all.push(format!("- deleted {}{}", name(e.get("before"), id), at(e.get("before").get("position")))),
            _ => {
                let f: Vec<String> = e.get("fields").as_arr().map(|a| a.iter().map(json::js_string).collect()).unwrap_or_default();
                all.push(format!("~ modified {}: {}", name(e.get("after"), id), f.join(", ")))
            }
        }
    }
    for c in d.get("connections").as_arr().cloned().unwrap_or_default() {
        all.push(format!(
            "{} connection {} {} -> {}",
            if c.get("change").as_str() == Some("added") { "+" } else { "-" },
            json::js_string(c.get("connection")),
            short_id(&json::js_string(c.get("from"))),
            short_id(&json::js_string(c.get("to")))
        ));
    }
    for m in d.get("mission").as_arr().cloned().unwrap_or_default() {
        // A code value is named, not quoted: these lines reach members of code-off sessions too.
        let k = json::js_string(m.get("key"));
        let (sec, key) = k.split_once('.').map(|(a, b)| (Some(a), b)).unwrap_or((None, k.as_str()));
        let side = |v: Option<&Value>| match v {
            Some(x) if crate::protocol::mission_attr_code(sec, key, x) => "(code)".to_string(),
            _ => short(v),
        };
        all.push(format!("~ mission {}: {} -> {}", k, side(m.get_opt("before")), side(m.get_opt("after"))));
    }
    if all.len() <= max {
        return all;
    }
    let extra = all.len() - max;
    all.truncate(max);
    all.push(format!("... and {} more", extra));
    all
}

#[cfg(test)]
mod tests {
    use super::*;

    fn res_value(r: &Resolve) -> Value {
        let mut o = Obj::new();
        if let Some(m) = &r.by_id {
            o.set("byId", Value::Obj(m.clone()));
        }
        if let Some(m) = &r.by_kind {
            o.set("byKind", Value::Obj(m.clone()));
        }
        Value::Obj(o)
    }

    fn merged_value(m: MergeResult) -> Value {
        Value::Obj(
            Obj::new()
                .with("state", m.state)
                .with("conflicts", Value::Arr(m.conflicts))
                .with("conflictedEntities", Value::Arr(m.conflicted_entities.into_iter().map(Value::from).collect())),
        )
    }

    const BASE: &str = r#"{"entities":{"o1":{"kind":"Object","class":"c_Object","position":[0,0,0]},"o2":{"kind":"Object","class":"c_Object","position":[0,0,0]},"g1":{"kind":"Group","class":"c_Group","position":[0,0,0]},"d1":{"kind":"Object","class":"c_Object","position":[0,0,0]},"d2":{"kind":"Marker","class":"c_Marker","position":[0,0,0]},"s1":{"kind":"Object","class":"c_Object","position":[5,0,0]}},"mission":{"Intel.IntelRainStart":0,"Scenario.Title":"a","keep":1},"connections":[{"type":"Group","from":"o1","to":"g1"},{"type":"Sync","from":"o2","to":"s1"}]}"#;
    const OURS: &str = r#"{"entities":{"o1":{"kind":"Object","class":"c_Object","position":[1,0,0]},"o2":{"kind":"Object","class":"c_Object","position":[1,0,0],"attrs":{"name":"n\"1"}},"g1":{"kind":"Group","class":"c_Group","position":[1,0,0]},"d1":{"kind":"Object","class":"c_Object","position":[3,0,0]},"s1":{"kind":"Object","class":"c_Object","position":[5,0,0]},"n1":{"kind":"Trigger","class":"c_Trigger","position":[7,0,0]}},"mission":{"Intel.IntelRainStart":0.2,"Scenario.Title":"a","keep":1,"added":[1,2]},"connections":[{"type":"Group","from":"o1","to":"g1"}]}"#;
    const THEIRS: &str = r#"{"entities":{"o1":{"kind":"Object","class":"c_Object","position":[2,0,0]},"o2":{"kind":"Object","class":"c_Object","position":[2,0,0]},"g1":{"kind":"Group","class":"c_Group","position":[2,0,0]},"d1":{"kind":"Object","deleted":true},"d2":{"kind":"Marker","class":"c_Marker","position":[4,0,0]},"s1":{"kind":"Object","class":"c_Object","position":[5,0,0]},"n2":{"kind":"Logic","class":"c_Logic","position":[9,0,0]}},"mission":{"Intel.IntelRainStart":0.8,"Scenario.Title":"this is a long title that goes past forty characters","keep":1},"connections":[{"type":"Group","from":"o1","to":"g1"},{"type":"Sync","from":"o2","to":"s1"},{"type":"Sync","from":"n2","to":"s1"}]}"#;
    const RESOLVE: &str = r#"{"byKind":{"Object":"theirs","mission":"ours","Group":"both"},"byId":{"o2":"ours","mission:Scenario.Title":"theirs","":"ours"},"junk":1}"#;
    /// sha256 of the JSON of the same calls on server/src/gitops.ts (mergeStates x5, cleanResolve x3).
    const NODE_SHA: &str = "bd71f79d7f8b8509711d694209e71f817b5c3f86a9116ed563ef2908cd012cbb";

    #[test]
    fn a_large_diff_is_capped_with_its_totals() {
        let n = DIFF_ROWS_MAX + 5;
        let ents: Vec<String> = (0..n).map(|i| format!(r#""e{i}":{{"kind":"Object","class":"c","position":[{i},0,0]}}"#)).collect();
        let after = json::parse(&format!(r#"{{"entities":{{{}}}}}"#, ents.join(","))).unwrap();
        let mut d = diff_states(&json::parse(r#"{"entities":{}}"#).unwrap(), &after);
        enrich_diff(&mut d);
        assert_eq!(d.get("truncated").as_bool(), Some(true));
        assert_eq!(d.get("entities").as_arr().map(|a| a.len()), Some(DIFF_ROWS_MAX));
        assert_eq!(d.get("counts").get("added").as_f64(), Some(n as f64), "the total, not the shown rows");
        assert_eq!(d.get("counts").get("byKind").get("Object").get("added").as_f64(), Some(n as f64));
    }

    #[test]
    fn merge_and_resolve_match_node() {
        let (b, o, t) = (json::parse(BASE).unwrap(), json::parse(OURS).unwrap(), json::parse(THEIRS).unwrap());
        let mut out = Vec::new();
        for s in ["ours", "theirs", "fail", "junk"] {
            out.push(merged_value(merge_states(&b, &o, &t, s, None)));
        }
        let r = clean_resolve(&json::parse(RESOLVE).unwrap()).unwrap();
        out.push(res_value(&r));
        out.push(merged_value(merge_states(&b, &o, &t, "fail", Some(&r))));
        out.push(if clean_resolve(&Value::from("x")).is_none() { "undef" } else { "def" }.into());
        out.push(res_value(&clean_resolve(&json::parse(r#"{"byId":[1],"byKind":null}"#).unwrap()).unwrap()));
        let got = json::stringify(&Value::Arr(out));
        assert_eq!(crate::crypto::sha256_hex(got.as_bytes()), NODE_SHA, "{got}");
    }

    /// The merged state itself, spelled out (the hash above only says "same as Node"). Read from
    /// BASE / OURS / THEIRS: o1, g1 moved on both sides, o2 moved on both (ours also named it), d1 moved
    /// by ours and deleted by theirs, d2 deleted by ours and moved by theirs: five conflicts. n1 (ours)
    /// and n2 (theirs) are one-sided additions, s1 is untouched. The rain is a mission conflict, the
    /// title changed on theirs only, `added` on ours only. Connections: ours removed o2-s1, theirs
    /// added n2-s1; neither is a conflict.
    #[test]
    fn merged_states_are_what_the_rules_say() {
        let (b, o, t) = (json::parse(BASE).unwrap(), json::parse(OURS).unwrap(), json::parse(THEIRS).unwrap());
        let ents = |m: &MergeResult| -> Vec<String> {
            let e = m.state.get("entities").as_obj().unwrap();
            let mut v: Vec<String> = e
                .iter()
                .map(|(k, x)| if x.get("deleted").truthy() { format!("{k}=deleted") } else { format!("{k}={}{}", json::stringify(x.get("position")), x.get_opt("attrs").map(json::stringify).unwrap_or_default()) })
                .collect();
            v.sort();
            v
        };
        let res = |m: &MergeResult| -> Vec<String> { m.conflicts.iter().map(|c| format!("{}:{}", json::js_string(c.get("id")), json::js_string(c.get("resolution")))).collect() };
        let conns = |m: &MergeResult| json::stringify(m.state.get("connections"));
        let title = "this is a long title that goes past forty characters";
        let both = r#"[{"type":"Sync","from":"n2","to":"s1"},{"type":"Group","from":"o1","to":"g1"}]"#;
        let five = ["d1", "d2", "g1", "o1", "o2"];

        let m = merge_states(&b, &o, &t, "ours", None);
        assert_eq!(ents(&m), ["d1=[3,0,0]", "g1=[1,0,0]", "n1=[7,0,0]", "n2=[9,0,0]", "o1=[1,0,0]", r#"o2=[1,0,0]{"name":"n\"1"}"#, "s1=[5,0,0]"]);
        assert_eq!(m.state.get("mission").get("Intel.IntelRainStart").as_f64(), Some(0.2));
        assert_eq!(m.state.get("mission").get("Scenario.Title").as_str(), Some(title), "a one-sided change is not a conflict");
        assert_eq!(json::stringify(m.state.get("mission").get("added")), "[1,2]");
        assert_eq!(conns(&m), both);
        assert_eq!(m.conflicted_entities, five);
        assert_eq!(res(&m), ["d1:ours", "d2:ours", "g1:ours", "o1:ours", "o2:ours", "Intel.IntelRainStart:ours"]);
        // An unknown strategy is ours.
        let j = merge_states(&b, &o, &t, "junk", None);
        assert_eq!((ents(&j), json::stringify(&j.state)), (ents(&m), json::stringify(&m.state)));

        let m = merge_states(&b, &o, &t, "theirs", None);
        assert_eq!(ents(&m), ["d1=deleted", "d2=[4,0,0]", "g1=[2,0,0]", "n1=[7,0,0]", "n2=[9,0,0]", "o1=[2,0,0]", "o2=[2,0,0]", "s1=[5,0,0]"]);
        assert_eq!(m.state.get("mission").get("Intel.IntelRainStart").as_f64(), Some(0.8));
        assert_eq!(json::stringify(m.state.get("mission").get("added")), "[1,2]", "theirs never touched it: ours' addition stays");
        assert_eq!(conns(&m), both);
        assert_eq!(res(&m), ["d1:theirs", "d2:theirs", "g1:theirs", "o1:theirs", "o2:theirs", "Intel.IntelRainStart:theirs"]);

        // fail: a conflicted entity or key is left out of the state, everything else merges.
        let m = merge_states(&b, &o, &t, "fail", None);
        assert_eq!(ents(&m), ["n1=[7,0,0]", "n2=[9,0,0]", "s1=[5,0,0]"]);
        assert!(!m.state.get("mission").has("Intel.IntelRainStart"));
        assert_eq!(m.state.get("mission").get("Scenario.Title").as_str(), Some(title));
        assert_eq!(conns(&m), both);
        assert_eq!(m.conflicted_entities, five);
        assert_eq!(res(&m), ["d1:unresolved", "d2:unresolved", "g1:unresolved", "o1:unresolved", "o2:unresolved", "Intel.IntelRainStart:unresolved"]);

        // Bulk resolution over fail: byId (o2 ours) beats byKind (Object theirs); "both" is not a side,
        // so the Group stays unresolved; a Marker has no rule; byKind mission takes ours for the rain.
        let r = clean_resolve(&json::parse(RESOLVE).unwrap()).unwrap();
        let m = merge_states(&b, &o, &t, "fail", Some(&r));
        assert_eq!(ents(&m), ["d1=deleted", "n1=[7,0,0]", "n2=[9,0,0]", "o1=[2,0,0]", r#"o2=[1,0,0]{"name":"n\"1"}"#, "s1=[5,0,0]"]);
        assert_eq!(m.state.get("mission").get("Intel.IntelRainStart").as_f64(), Some(0.2));
        assert_eq!(res(&m), ["d1:theirs", "d2:unresolved", "g1:unresolved", "o1:theirs", "o2:ours", "Intel.IntelRainStart:ours"]);
    }

    /// revert_ops(head, target) applied to head gives target, both ways round, and every op it
    /// makes passes validate_op (the submit path drops a refused op silently, which is how restores
    /// once lost every mission value). Links were inverted here: one only the target had was removed.
    #[test]
    fn replaying_revert_ops_reaches_the_target() {
        let op = |n: usize, ent: &str, t: &str, p: &str| json::parse(&format!(r#"{{"operationId":"o{n}","revision":{n},"entityId":"{ent}","type":"{t}","payload":{p}}}"#)).unwrap();
        let link = |c: &str, f: &str, t: &str| format!(r#"{{"connection":"{c}","from":"{f}","to":"{t}"}}"#);
        let a = vec![
            op(1, "e1", "entity.create", r#"{"kind":"Object","class":"c_Box","position":[1,0,0],"attrs":{"name":"x"}}"#),
            op(2, "e2", "entity.create", r#"{"kind":"Object","class":"c_Box","position":[2,0,0]}"#),
            op(3, "e3", "entity.create", r#"{"kind":"Logic","class":"c_Mod","position":[3,0,0]}"#),
            op(4, "connection", "connection.add", &link("Sync", "e1", "e2")),
            op(5, "connection", "connection.add", &link("Group", "e2", "e3")),
            op(6, "mission", "mission.attribute", r#"{"section":"Scenario","key":"Title","value":"one"}"#),
        ];
        let b = vec![
            op(1, "e2", "entity.create", r#"{"kind":"Object","class":"c_Box","position":[9,0,0]}"#),
            op(2, "e3", "entity.create", r#"{"kind":"Logic","class":"c_Mod","position":[3,0,0],"attrs":{"k":1}}"#),
            op(3, "e4", "entity.create", r#"{"kind":"Object","class":"c_Car","position":[4,0,0]}"#),
            op(4, "connection", "connection.add", &link("Group", "e2", "e3")),
            op(5, "connection", "connection.add", &link("Sync", "e3", "e4")),
            op(6, "mission", "mission.attribute", r#"{"section":"Scenario","key":"Title","value":"two"}"#),
            op(7, "mission", "mission.attribute", r#"{"section":"Intel","key":"rain","value":0.5}"#),
        ];
        let (sa, sb) = (fold_ops(a.iter(), 0), fold_ops(b.iter(), 0));
        for (from, to) in [(&sa, &sb), (&sb, &sa)] {
            let ops = revert_ops(from, to);
            let mut st = from.clone();
            for (i, o) in ops.iter().enumerate() {
                let mut o = o.clone();
                o.set("sessionId", "s");
                assert_eq!(crate::protocol::validate_op(&o), None, "{}", json::stringify(&o));
                o.set("revision", (100 + i) as i64);
                crate::snapshots::apply_op(&mut st, &o);
            }
            let d = diff_states(&st, to);
            assert_eq!(json::stringify(d.get("counts")), r#"{"created":0,"deleted":0,"modified":0,"connections":0,"mission":0}"#, "{}", json::stringify(&d));
        }
    }

    #[test]
    fn resolve_is_bounded() {
        let mut m = Obj::new();
        for i in 0..6000 {
            m.set(&format!("e{i}"), "ours".into());
        }
        m.set(&"x".repeat(129), "ours".into());
        let r = clean_resolve(&Value::Obj(Obj::new().with("byId", Value::Obj(m)))).unwrap();
        assert_eq!(r.by_id.unwrap().len(), 5000);
        assert!(r.by_kind.is_none());
    }
}
