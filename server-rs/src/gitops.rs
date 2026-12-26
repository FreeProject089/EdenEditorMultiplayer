//! Branch arithmetic on folded states, shared by the 0.6 branch frames and by projects: state
//! diffs and their reader form, the ops that turn one state into another (revert, restore, merge
//! replay), branch lists and lineage, and the 0.6 entity-level three-way merge. It is a port of
//! server/src/gitops.ts, and `merge_and_resolve_match_node` hashes the output against Node's.

use crate::json::{self, js_len, js_slice_to, js_sort, Obj, Value};
use crate::limits::now_ms;
use crate::protocol::branch_ok;
use crate::session::{branch_of, Session, MAIN};
use crate::snapshots::{all_routes, as_state, empty_state, fold_ops, lineage_refs, link_live, Fold};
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
        let same_class = same_value(field(bv, "class"), field(av, "class"));
        let fields: Vec<String> = FIELDS
            .iter()
            .filter(|f| !same_value(field(bv, f), field(av, f)))
            // How an entity came to its class (a type op or its create) is bookkeeping: `class` says
            // what it is, and a re-created entity has no objectType to compare.
            .filter(|f| !(same_class && (**f == "objectType" || **f == "logicType")))
            .map(|f| f.to_string())
            .collect();
        if !fields.is_empty() {
            entities.push(row("modified", fields, before, after));
            counts.2 += 1;
        }
    }
    let mut ac: crate::omap::OMap<Value> = crate::omap::OMap::new();
    let mut bc: crate::omap::OMap<Value> = crate::omap::OMap::new();
    let mk = |c: &Value, ch: &str| Value::Obj(Obj::new().with("connection", c.get("connection").clone()).with("from", c.get("from").clone()).with("to", c.get("to").clone()).with("change", ch));
    // Only links between entities that are there: the state keeps the links of a deleted entity,
    // which Eden dropped with it. Read as "still linked", they left a restored unit without its
    // group, since no op ever put the link back.
    for c in a.get("connections").as_arr().cloned().unwrap_or_default().into_iter().filter(|c| link_live(ae, c)) {
        ac.set(&conn_key(&c), mk(&c, "removed"));
    }
    for c in b.get("connections").as_arr().cloned().unwrap_or_default().into_iter().filter(|c| link_live(be, c)) {
        bc.set(&conn_key(&c), mk(&c, "added"));
    }
    // Filtered, not removed: a removal re-indexes every link after it.
    let only = |x: &crate::omap::OMap<Value>, y: &crate::omap::OMap<Value>| -> Vec<Value> { x.iter().filter(|(k, _)| !y.contains(k)).map(|(_, c)| c.clone()).collect() };
    let mut connections = only(&bc, &ac);
    connections.extend(only(&ac, &bc));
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

/// Attributes a synthesised create carries; the rest follow as entity.attribute ops. The game caps
/// its own creates the same way (AGENTS 4.34), and past MAX_OP_JSON the submit path refuses the op,
/// which loses the whole entity.
const CREATE_ATTRS: usize = 100;
const CREATE_ATTR_CHARS: usize = 60_000;

/// The mission keys of a mod's own state (fn_compatBridge) that only mean something together: the
/// header `<addon>|h` and the numbered chunks `<addon>|0`, `|1`... Answers what they share.
/// Keyed bridge entries (`<addon>|k|...`) stand alone and are not part of a set.
pub fn bridge_set(key: &str) -> Option<&str> {
    let rest = key.strip_prefix("EEMCompat.")?;
    let (base, tail) = rest.rsplit_once('|')?;
    let whole = tail == "h" || (!tail.is_empty() && tail.bytes().all(|b| b.is_ascii_digit()));
    if !whole || base.is_empty() || base.ends_with("|k") || base.contains("|k|") {
        return None;
    }
    Some(&key[.."EEMCompat.".len() + base.len()])
}

/// Every key of one bridge set held by a mission map, as one value two sides can be compared by.
fn bridge_values(mission: &Value, set: &str) -> Obj {
    let mut out = Obj::new();
    if let Some(m) = mission.as_obj() {
        let mut keys: Vec<&String> = m.keys().filter(|k| bridge_set(k) == Some(set)).collect();
        keys.sort();
        for k in keys {
            out.set(k, m.get(k).cloned().unwrap_or(Value::Null));
        }
    }
    out
}

/// Builds the op list of revert_ops and folds each op into a copy of the starting state, so the
/// route ranks (which one waypoint op changes for its whole group) can be read back.
struct Replay {
    out: Vec<Value>,
    sim: Value,
    fold: Fold,
    now: f64,
    rev: i64,
}

impl Replay {
    fn push(&mut self, t: &str, eid: &str, payload: Obj) {
        let mut op = Obj::new()
            .with("operationId", revert_op_id())
            .with("clientId", SERVER_CLIENT)
            .with("sessionId", "")
            .with("revision", 0)
            .with("entityId", eid)
            .with("type", t)
            .with("timestamp", self.now);
        op.set("payload", Value::Obj(payload));
        let op = Value::Obj(op);
        // Only what is read back: entities, their kind and their rank.
        if matches!(t, "entity.create" | "entity.delete" | "entity.transform") {
            self.rev += 1;
            let mut folded = op.clone();
            folded.set("revision", self.rev);
            self.fold.apply(&mut self.sim, &folded);
        }
        self.out.push(op);
    }

    fn link(&mut self, t: &str, c: &Value) {
        self.push(t, "connection", Obj::new().with("connection", c.get("connection").clone()).with("from", c.get("from").clone()).with("to", c.get("to").clone()));
    }

    fn mission(&mut self, key: &str, after: Option<&Value>) {
        let (section, name) = key.split_once('.').unwrap_or((key, ""));
        let mut p = Obj::new().with("section", section).with("key", name);
        if let Some(v) = after {
            p.set("value", v.clone());
        }
        self.push("mission.attribute", "mission", p);
    }

    /// The create, the attributes that did not fit in it, and the scale (no create carries one).
    fn create(&mut self, id: &str, e: &Value) {
        let mut p = entity_payload_of(e);
        let all = p.get("attrs").and_then(|a| a.as_obj()).cloned().unwrap_or_default();
        let mut head = Obj::new();
        let mut tail = Vec::new();
        let mut chars = 0;
        for (k, v) in all.iter() {
            let n = js_len(k) + js_len(&json::stringify(v)) + 4;
            if head.len() < CREATE_ATTRS && chars + n <= CREATE_ATTR_CHARS {
                chars += n;
                head.set(k, v.clone());
            } else {
                tail.push((k.clone(), v.clone()));
            }
        }
        p.set("attrs", Value::Obj(head));
        self.push("entity.create", id, p);
        for (k, v) in tail {
            self.push("entity.attribute", id, Obj::new().with("key", k.as_str()).with("value", v));
        }
        if let Some(sc) = e.get_opt("scale").filter(|x| x.is_num()) {
            self.push("entity.transform", id, Obj::new().with("scale", sc.clone()));
        }
    }
}

fn kind_of(e: &Value) -> &str {
    e.get("kind").as_str().unwrap_or("Object")
}

/// How deep a layer sits in the target (0 = top), so a parent is made before what it holds.
fn layer_depth(ents: &Value, id: &str) -> usize {
    let mut at = id.to_string();
    let mut n = 0;
    while n < 64 {
        match ents.get(&at).get("attrs").get("a._layer").as_str().filter(|p| !p.is_empty() && *p != at) {
            Some(p) => at = p.to_string(),
            None => break,
        }
        n += 1;
    }
    n
}

/// The op sequence that turns `from` into `to` (revision 0: the submit path stamps them). Every
/// caller replays it through the submit path, so each op here has to pass validate_op: mission ops
/// carry the entity id "mission", never "" (an empty id is refused, and a restore would lose every
/// mission value that way).
///
/// The order is the one Eden needs, since every member applies these ops one by one:
///   1. deletions, what is inside before what holds it (waypoints, objects, groups, layers);
///   2. the state of bridged mods (Deformer's ground), so what comes next is placed on it;
///   3. creations: layers, groups, then entities, each followed by its own Group link, so a unit
///      joins its group before the group Eden made for it is taken for a new one;
///   4. changes of what stays;
///   5. links, Group first;
///   6. waypoints: a waypoint is refused while its group is unknown, and a group exists in Eden only
///      once a unit is linked to it;
///   7. the other mission settings.
pub fn revert_ops(from: &Value, to: &Value) -> Vec<Value> {
    let d = diff_states(from, to);
    let target = as_state(to);
    let tents = target.get("entities");
    let start = as_state(from);
    let mut r = Replay { out: Vec::new(), sim: start.clone(), fold: Fold::default(), now: now_ms(), rev: 1 << 40 };
    let ents = d.get("entities").as_arr().cloned().unwrap_or_default();
    let id_of = |e: &Value| e.get("entityId").as_str().unwrap_or("").to_string();

    // A waypoint cannot change group (only its create names one): it is taken out and made again.
    let mut moved_wps: Vec<String> = Vec::new();
    if let Some(t) = tents.as_obj() {
        for (id, e) in t.iter() {
            let c = start.get("entities").get(id);
            if is_live(Some(e)) && is_live(Some(c)) && kind_of(e) == "Waypoint" && kind_of(c) == "Waypoint" && !same_value(e.get_opt("group"), c.get_opt("group")) {
                moved_wps.push(id.clone());
            }
        }
    }
    let mut gone: Vec<(usize, String)> = ents
        .iter()
        .filter(|e| e.get("change").as_str() == Some("deleted"))
        .map(|e| {
            let rank = match kind_of(e.get("before")) {
                "Waypoint" => 0,
                "Group" => 2,
                "Layer" => 3,
                _ => 1,
            };
            (rank, id_of(e))
        })
        .chain(moved_wps.iter().map(|id| (0, id.clone())))
        .collect();
    gone.sort();
    for (_, id) in &gone {
        r.push("entity.delete", id, Obj::new());
    }

    let mission = d.get("mission").as_arr().cloned().unwrap_or_default();
    // Header last: it is what tells a client that its chunks are all there.
    let mut bridged: Vec<&Value> = mission.iter().filter(|m| m.get("key").as_str().unwrap_or("").starts_with("EEMCompat.")).collect();
    bridged.sort_by_key(|m| m.get("key").as_str().unwrap_or("").ends_with("|h"));
    for m in bridged {
        r.mission(m.get("key").as_str().unwrap_or(""), m.get_opt("after"));
    }

    let links = d.get("connections").as_arr().cloned().unwrap_or_default();
    let mut added: Vec<Value> = links.iter().filter(|c| c.get("change").as_str() == Some("added")).cloned().collect();
    // The delete of a moved waypoint took its links out of Eden while the state still has them.
    for c in target.get("connections").as_arr().cloned().unwrap_or_default() {
        let touches = |k: &str| c.get(k).as_str().map(|x| moved_wps.iter().any(|w| w == x)).unwrap_or(false);
        if (touches("from") || touches("to")) && link_live(tents, &c) && !added.iter().any(|a| conn_key(a) == conn_key(&c)) {
            added.push(c);
        }
    }

    let mut made: Vec<(usize, usize, String, Value)> = Vec::new();
    let mut made_wps: Vec<(String, f64, String, Value)> = Vec::new();
    let mut add_wp = |id: &str, e: &Value| {
        let rank = e.get("wpIndex").as_f64().unwrap_or(f64::MAX);
        made_wps.push((json::js_string_or_empty(e.get("group")), rank, id.to_string(), e.clone()));
    };
    for e in ents.iter().filter(|e| e.get("change").as_str() == Some("created") && e.get("after").truthy()) {
        let (id, a) = (id_of(e), e.get("after"));
        match kind_of(a) {
            "Waypoint" => add_wp(&id, a),
            "Layer" => made.push((0, layer_depth(tents, &id), id, a.clone())),
            "Group" => made.push((1, 0, id, a.clone())),
            // A crew member names its vehicle: the vehicle comes first.
            _ => made.push((2, a.get("attrs").has("x.crew") as usize, id, a.clone())),
        }
    }
    for id in &moved_wps {
        add_wp(id, tents.get(id));
    }
    made.sort_by(|a, b| (a.0, a.1, &a.2).cmp(&(b.0, b.1, &b.2)));
    made_wps.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.total_cmp(&b.1)).then_with(|| a.2.cmp(&b.2)));
    // Looked up by id: a big restore creates thousands of units, each with one Group link.
    let mut own_group: std::collections::HashMap<String, Vec<usize>> = std::collections::HashMap::new();
    for (i, c) in added.iter().enumerate() {
        if c.get("connection").as_str() == Some("Group") {
            own_group.entry(json::js_string_or_empty(c.get("from"))).or_default().push(i);
        }
    }
    let mut sent = vec![false; added.len()];
    for (_, _, id, e) in &made {
        r.create(id, e);
        for &i in own_group.get(id).map(|v| v.as_slice()).unwrap_or(&[]) {
            r.link("connection.add", &added[i]);
            sent[i] = true;
        }
    }

    for e in ents.iter().filter(|e| e.get("change").as_str() == Some("modified") && e.get("after").truthy()) {
        let id = id_of(e);
        if moved_wps.contains(&id) {
            continue;
        }
        modify_ops(&mut r, &id, e);
    }
    // `mod` (which mod a class comes from) only travels in a create. For an entity that stays, the
    // game ignores that create; the state and the project trees need it to equal the version.
    if let Some(t) = tents.as_obj() {
        for (id, e) in t.iter() {
            let c = r.sim.get("entities").get(id);
            if is_live(Some(e)) && is_live(Some(c)) && kind_of(e) != "Waypoint" && (!same_value(e.get_opt("mod"), c.get_opt("mod")) || !same_value(e.get_opt("group"), c.get_opt("group"))) {
                r.create(id, e);
            }
        }
    }

    for c in links.iter().filter(|c| c.get("change").as_str() != Some("added")) {
        r.link("connection.remove", c);
    }
    let new_wps: std::collections::HashSet<&str> = made_wps.iter().map(|w| w.2.as_str()).collect();
    let late: Vec<bool> = added.iter().map(|c| ["from", "to"].iter().any(|k| c.get(k).as_str().map(|x| new_wps.contains(x)).unwrap_or(false))).collect();
    for group in [true, false] {
        for (i, c) in added.iter().enumerate() {
            if !sent[i] && !late[i] && (c.get("connection").as_str() == Some("Group")) == group {
                r.link("connection.add", c);
            }
        }
    }

    for (_, _, id, e) in &made_wps {
        r.create(id, e);
    }
    // Taking waypoints out and putting others in renumbers a route as it goes: where the ranks did
    // not end as in the version, the whole route is ranked again, first to last.
    let mut groups: Vec<String> = tents
        .as_obj()
        .map(|t| t.values().filter(|e| is_live(Some(e)) && kind_of(e) == "Waypoint").filter_map(|e| e.get("group").as_str().map(String::from)).collect())
        .unwrap_or_default();
    groups.sort();
    groups.dedup();
    std::mem::take(&mut r.fold).finish(&mut r.sim);
    let (mut wants, mut haves) = (all_routes(tents), all_routes(r.sim.get("entities")));
    for g in groups {
        let want = wants.remove(&g).unwrap_or_default();
        let have = haves.remove(&g).unwrap_or_default();
        if want != have && want.len() == have.len() {
            for (i, id) in want.iter().enumerate() {
                r.push("entity.transform", id, Obj::new().with("wpIndex", i));
            }
        }
    }
    for (i, c) in added.iter().enumerate() {
        if !sent[i] && late[i] {
            r.link("connection.add", c);
        }
    }

    for m in mission.iter().filter(|m| !m.get("key").as_str().unwrap_or("").starts_with("EEMCompat.")) {
        r.mission(m.get("key").as_str().unwrap_or(""), m.get_opt("after"));
    }
    r.out
}

/// The ops of one entity that exists on both sides (a "modified" row of diff_states).
fn modify_ops(r: &mut Replay, id: &str, e: &Value) {
    let after = e.get("after");
    let has = |f: &str| e.get("fields").as_arr().map(|a| a.iter().any(|x| x.as_str() == Some(f))).unwrap_or(false);
    // A changed class goes first: the attributes below may only exist on the new one. The game skips
    // the create of an entity it already has, so a create only serves where no type op can say it.
    let class = after.get("class").as_str().unwrap_or("");
    if has("kind") || (has("class") && (class.is_empty() || kind_of(after) == "Group")) {
        r.create(id, after);
        return;
    }
    if has("class") {
        let key = match kind_of(after) {
            "Logic" => "logicType",
            "Waypoint" => "waypointType",
            _ => "objectType",
        };
        r.push("entity.type", id, Obj::new().with(key, class));
    }
    if has("position") || has("rotation") {
        let mut p = Obj::new();
        for f in ["position", "rotation"] {
            if has(f) {
                p.set(f, if after.get(f).truthy() { after.get(f).clone() } else { zero3() });
            }
        }
        r.push("entity.transform", id, p);
    }
    if has("scale") {
        // No op takes a scale away; 1 is what an entity without one has.
        let sc = after.get_opt("scale").filter(|x| x.is_num()).cloned().unwrap_or(Value::Num(1.0));
        r.push("entity.transform", id, Obj::new().with("scale", sc));
    }
    if has("attrs") {
        let (ba, aa) = (e.get("before").get("attrs"), after.get("attrs"));
        for k in union_sorted(&[ba, aa]) {
            if same_value(ba.get_opt(&k), aa.get_opt(&k)) {
                continue;
            }
            let p = Obj::new().with("key", k.as_str());
            r.push("entity.attribute", id, match aa.get_opt(&k) {
                None => p.with("remove", true),
                Some(v) => p.with("value", v.clone()),
            });
        }
    }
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
    let bc: std::collections::HashSet<String> = keys_of(&base).into_iter().map(|x| x.0).collect();
    let mut oc: crate::omap::OMap<Value> = crate::omap::OMap::new();
    let mut tcm: crate::omap::OMap<Value> = crate::omap::OMap::new();
    for (k, c) in keys_of(&ours) {
        oc.set(&k, c);
    }
    for (k, c) in keys_of(&theirs) {
        tcm.set(&k, c);
    }
    let mut all: Vec<String> = bc.iter().chain(oc.keys()).chain(tcm.keys()).cloned().collect();
    js_sort(&mut all);
    all.dedup();
    for k in all {
        let (ib, io, it) = (bc.contains(&k), oc.contains(&k), tcm.contains(&k));
        let present = if it != ib && io == ib { it } else { io };
        if !present {
            continue;
        }
        mconns.push(oc.get(&k).or_else(|| tcm.get(&k)).cloned().unwrap_or(Value::Null));
    }
    let (bm, om, tm) = (base.get("mission"), ours.get("mission"), theirs.get("mission"));
    let mut sets_done = std::collections::HashSet::new();
    for k in union_sorted(&[bm, om, tm]) {
        // One side's chunks with the other side's header would be a state nobody ever had (half a
        // terrain): a bridge set is taken whole, from one side.
        if let Some(set) = bridge_set(&k) {
            if !sets_done.insert(set.to_string()) {
                continue;
            }
            let hk = format!("{}|h", set);
            let (b, o, t) = (Value::Obj(bridge_values(bm, set)), Value::Obj(bridge_values(om, set)), Value::Obj(bridge_values(tm, set)));
            let (ochg, tchg) = (b != o, b != t);
            let mut side = if tchg && !ochg { &t } else { &o };
            if ochg && tchg && o != t {
                let pol = pick(&format!("mission:{}", hk), "mission");
                let mut c = Obj::new().with("kind", "mission").with("id", hk.as_str());
                for (n, v) in [("base", bm), ("ours", om), ("theirs", tm)] {
                    if let Some(v) = v.get_opt(&hk) {
                        c.set(n, v.clone());
                    }
                }
                c.set("text", format!("mission attribute {}: ours {}, theirs {} ({})", hk, short(om.get_opt(&hk)), short(tm.get_opt(&hk)), resolution_text(&pol)).into());
                c.set("resolution", (if pol == "fail" { "unresolved" } else if pol == "theirs" { "theirs" } else { "ours" }).into());
                conflicts.push(Value::Obj(c));
                if pol == "fail" {
                    continue;
                }
                if pol == "theirs" {
                    side = &t;
                }
            }
            if let Some(m) = side.as_obj() {
                for (x, v) in m.iter() {
                    mmission.set(x, v.clone());
                }
            }
            continue;
        }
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

/// The same bound in bytes: a member further behind than its queue (4 MiB) is cut off.
pub const BROADCAST_MAX_BYTES: usize = 1024 * 1024;

/// Too many ops to send a member one frame each: it reloads instead.
pub fn too_many_frames<'a>(ops: impl IntoIterator<Item = &'a Value>) -> bool {
    let (mut n, mut bytes) = (0, 0);
    ops.into_iter().any(|o| {
        n += 1;
        bytes += json::stringify(o).len();
        n > MERGE_BROADCAST_MAX || bytes > BROADCAST_MAX_BYTES
    })
}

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
        if let Some(set) = bridge_set(id).filter(|_| key == "mission") {
            for (k, v) in bridge_values(ours.get("mission"), set).iter() {
                m.set(k, v.clone());
            }
            continue;
        }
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

    fn op(n: usize, ent: &str, t: &str, p: &str) -> Value {
        json::parse(&format!(r#"{{"operationId":"o{n}","revision":{n},"entityId":"{ent}","type":"{t}","payload":{p}}}"#)).unwrap()
    }
    fn link(c: &str, f: &str, t: &str) -> String {
        format!(r#"{{"connection":"{c}","from":"{f}","to":"{t}"}}"#)
    }

    /// Two groups with routes, a crewed vehicle, a layer, links to waypoints, a scaled object and a
    /// bridged mod in several chunks.
    fn rich() -> Vec<Value> {
        let mut v = vec![
            // Ids sort against the order Eden needs: waypoints first, groups last.
            ("zz_grp", "entity.create", r#"{"kind":"Group","class":"west","position":[0,0,0]}"#.to_string()),
            ("zy_grp", "entity.create", r#"{"kind":"Group","class":"east","position":[0,0,0]}"#.into()),
            ("m_unit", "entity.create", r#"{"kind":"Object","class":"B_Soldier_F","position":[1,0,0],"attrs":{"x.crew":["z_car","driver",-1,""]},"mod":"@CBA"}"#.into()),
            ("z_car", "entity.create", r#"{"kind":"Object","class":"B_MRAP_01_F","position":[2,0,0],"attrs":{"a._layer":"zx_layer","a.enh_mass":5}}"#.into()),
            ("zx_layer", "entity.create", r#"{"kind":"Layer","class":"","position":[0,0,0],"attrs":{"name":"Castle"}}"#.into()),
            ("b_unit", "entity.create", r#"{"kind":"Object","class":"O_Soldier_F","position":[3,0,0]}"#.into()),
        ];
        for (id, g, i) in [("a_wp1", "zz_grp", 0), ("a_wp0", "zz_grp", 0), ("a_wp2", "zz_grp", 2), ("a_wp3", "zy_grp", 0)] {
            v.push((id, "entity.create", format!(r#"{{"kind":"Waypoint","class":"Move","position":[9,{i},0],"group":"{g}","wpIndex":{i}}}"#)));
        }
        v.push(("z_car", "entity.transform", r#"{"scale":2.5}"#.into()));
        for (c, f, t) in [("Group", "m_unit", "zz_grp"), ("Group", "b_unit", "zy_grp"), ("Sync", "a_wp1", "z_car"), ("WaypointActivation", "a_wp2", "b_unit")] {
            v.push(("connection", "connection.add", link(c, f, t)));
        }
        for (k, val) in [("def|0", r#""AAA""#), ("def|1", r#""BBB""#), ("def|2", r#""CCC""#), ("def|h", r#"["s1",3]"#), ("cba-settings|k|foo", "1")] {
            v.push(("mission", "mission.attribute", format!(r#"{{"section":"EEMCompat","key":"{k}","value":{val}}}"#)));
        }
        v.push(("mission", "mission.attribute", r#"{"section":"Intel","key":"rain","value":0.5}"#.into()));
        v.iter().enumerate().map(|(i, (e, t, p))| op(i + 1, e, t, p)).collect()
    }

    /// The state as a project tree: group, route rank, scale and mod included, which diff_states
    /// leaves out. The type fields go: `class` says the same.
    fn tree(st: &Value) -> String {
        let mut t = crate::project::tree_of(&as_state(st), "");
        if let Some(Value::Obj(e)) = t.as_obj_mut().and_then(|o| o.get_mut("entities")) {
            for (_, x) in e.iter_mut() {
                for k in ["objectType", "logicType", "waypointType"] {
                    x.as_obj_mut().unwrap().remove(k);
                }
            }
        }
        let ents = t.get("entities").clone();
        if let Some(Value::Arr(cs)) = t.as_obj_mut().and_then(|o| o.get_mut("connections")) {
            cs.retain(|c| [1, 2].iter().all(|i| c.as_arr().and_then(|a| a.get(*i)).and_then(|x| x.as_str()).map(|id| ents.get(id).truthy()).unwrap_or(false)));
        }
        crate::project::cjson(&t)
    }

    /// A deleted unit takes its links with it in Eden, without a removal of their own: bringing the
    /// unit back has to bring them back, and the state in between must not count them.
    #[test]
    fn a_restored_unit_gets_its_links_back() {
        let full = fold_ops(rich().iter(), 0);
        let without = fold_ops(rich().iter().chain([op(101, "b_unit", "entity.delete", "{}")].iter()), 0);
        let rows = |s: &Value| crate::snapshots::link_rows(s).into_iter().map(|r| r.0).collect::<Vec<_>>();
        assert_eq!(rows(&without), ["Group|m_unit|zz_grp", "Sync|a_wp1|z_car"], "links of the deleted unit are no desync");
        let ops = revert_ops(&without, &full);
        let back: Vec<String> = ops.iter().filter(|o| o.str_of("type") == Some("connection.add")).map(|o| conn_key(o.get("payload"))).collect();
        assert_eq!(back, ["Group|b_unit|zy_grp", "WaypointActivation|a_wp2|b_unit"]);
        assert_eq!(rows(&replay(&without, &ops)), rows(&full));
    }

    fn replay(from: &Value, ops: &[Value]) -> Value {
        let mut st = from.clone();
        for (i, o) in ops.iter().enumerate() {
            let mut o = o.clone();
            o.set("sessionId", "s");
            assert_eq!(crate::protocol::validate_op(&o), None, "{}", json::stringify(&o));
            o.set("revision", (1000 + i) as i64);
            crate::snapshots::apply_op(&mut st, &o);
        }
        st
    }

    /// Eden takes the ops one by one, so a group has to be there before its unit and a unit in it
    /// before its waypoints (a waypoint whose group is unknown is refused and lost). The ground of a
    /// bridged mod comes before what stands on it, its header after its chunks.
    #[test]
    fn a_restore_comes_in_the_order_eden_needs() {
        let full = fold_ops(rich().iter(), 0);
        let ops = revert_ops(&empty_state(), &full);
        let at = |t: &str, id: &str| ops.iter().position(|o| o.str_of("type") == Some(t) && o.str_of("entityId") == Some(id)).unwrap_or_else(|| panic!("{t} {id}"));
        let made = |id: &str| at("entity.create", id);
        let linked = |f: &str| ops.iter().position(|o| o.str_of("type") == Some("connection.add") && o.get("payload").str_of("from") == Some(f)).unwrap();
        let key = |k: &str| ops.iter().position(|o| o.get("payload").str_of("key") == Some(k)).unwrap();
        assert!(made("zx_layer") < made("zz_grp") && made("zy_grp") < made("b_unit"));
        assert!(made("z_car") < made("m_unit"), "the vehicle before its crew");
        assert_eq!(linked("m_unit"), made("m_unit") + 1, "a unit joins its group at once");
        for w in ["a_wp0", "a_wp1", "a_wp2", "a_wp3"] {
            assert!(made(w) > linked("m_unit") && made(w) > linked("b_unit"), "{w}");
        }
        assert!(made("a_wp0") < made("a_wp1") && made("a_wp1") < made("a_wp2"), "a route is made in its order");
        assert!(linked("a_wp1") > made("a_wp3") && linked("a_wp2") > made("a_wp3"));
        assert!(key("def|2") < key("def|h") && key("def|h") < made("zx_layer"));
        assert_eq!(tree(&replay(&empty_state(), &ops)), tree(&full));
        // And back to nothing: what is inside goes before what holds it.
        let back = revert_ops(&full, &empty_state());
        let gone = |id: &str| back.iter().position(|o| o.str_of("type") == Some("entity.delete") && o.str_of("entityId") == Some(id)).unwrap();
        assert!(gone("a_wp1") < gone("m_unit") && gone("m_unit") < gone("zz_grp") && gone("zz_grp") < gone("zx_layer"));
        assert_eq!(tree(&replay(&full, &back)), tree(&empty_state()));
    }

    /// Changes diff_states does not list (group, rank) or that no single op says (scale taken away,
    /// a create past the attribute cap) still reach the version, from whatever state the mission is in.
    #[test]
    fn a_revert_carries_groups_ranks_scale_and_long_attribute_lists() {
        let full = fold_ops(rich().iter(), 0);
        let many: Vec<String> = (0..230).map(|i| format!(r#""a.k{i:03}":{i}"#)).collect();
        let long = "y".repeat(15000);
        let mut edits = vec![
            op(101, "a_wp1", "entity.delete", "{}"),
            op(102, "a_wp3", "entity.delete", "{}"),
            op(103, "a_wp3", "entity.create", r#"{"kind":"Waypoint","class":"SAD","position":[9,0,0],"group":"zz_grp","wpIndex":0}"#),
            op(104, "a_wp2", "entity.transform", r#"{"wpIndex":0}"#),
            op(105, "a_wp0", "entity.type", r#"{"waypointType":"Hold"}"#),
            op(106, "z_car", "entity.type", r#"{"objectType":"B_Truck_01_F"}"#),
            op(107, "z_car", "entity.transform", r#"{"scale":1,"position":[7,7,7]}"#),
            op(108, "b_unit", "entity.transform", r#"{"scale":3}"#),
            op(109, "m_unit", "entity.delete", "{}"),
            op(110, "connection", "connection.remove", &link("Group", "m_unit", "zz_grp")),
            op(111, "n_big", "entity.create", r#"{"kind":"Object","class":"B_Soldier_F","position":[4,0,0]}"#),
        ];
        for (i, kv) in many.iter().enumerate() {
            let (k, v) = kv.split_once(':').unwrap();
            edits.push(op(200 + i, "n_big", "entity.attribute", &format!(r#"{{"key":{k},"value":{v}}}"#)));
        }
        for i in 0..8 {
            edits.push(op(500 + i, "n_big", "entity.attribute", &format!(r#"{{"key":"a.long{i}","value":"{long}"}}"#)));
        }
        let changed = fold_ops(rich().iter().chain(edits.iter()), 0);
        assert_ne!(tree(&changed), tree(&full));
        for (from, to) in [(&changed, &full), (&full, &changed), (&empty_state(), &changed)] {
            let ops = revert_ops(from, to);
            let want = tree(to);
            // An entity that once had a scale keeps saying so: 1 is no scale.
            let clean = |t: String| t.replace(r#","scale":1}"#, "}").replace(r#","scale":1,"#, ",");
            assert_eq!(clean(tree(&replay(from, &ops))), clean(want));
            for o in ops.iter().filter(|o| o.str_of("type") == Some("entity.create")) {
                assert!(o.get("payload").get("attrs").as_obj().map(|a| a.len() <= CREATE_ATTRS).unwrap_or(true));
            }
        }
        // The class change of an object that stays is a type op: the game skips the create of an
        // entity it already has.
        let ops = revert_ops(&changed, &full);
        assert!(!ops.iter().any(|o| o.str_of("type") == Some("entity.create") && o.str_of("entityId") == Some("z_car")));
    }

    /// The chunks and the header of one bridged mod come from one side, whatever the strategy: the
    /// sides hold a different number of chunks here, and one chunk happens to be equal.
    #[test]
    fn a_merge_never_mixes_the_chunks_of_two_sides() {
        let st = |h: &str, chunks: &[&str], k: &str| {
            let mut m = Obj::new().with("EEMCompat.def|h", h).with("EEMCompat.cba-settings|k|foo", k);
            for (i, c) in chunks.iter().enumerate() {
                m.set(&format!("EEMCompat.def|{i}"), (*c).into());
            }
            Value::Obj(Obj::new().with("entities", Obj::new()).with("mission", m))
        };
        let base = st("h0", &["A", "B"], "0");
        let ours = st("h1", &["A2", "B", "C"], "0");
        let theirs = st("h2", &["A"], "9");
        let m = |s: &Value| json::stringify(s.get("mission"));
        let sorted = |s: &Value| {
            let mut v: Vec<String> = s.get("mission").as_obj().unwrap().iter().map(|(k, v)| format!("{k}={}", json::js_string(v))).collect();
            v.sort();
            v
        };
        let with_k = |s: &Value| {
            let mut s = s.clone();
            s.as_obj_mut().unwrap().get_mut("mission").unwrap().set("EEMCompat.cba-settings|k|foo", "9");
            sorted(&s)
        };
        for (strategy, want) in [("ours", &ours), ("theirs", &theirs), ("fail", &ours)] {
            let mut r = merge_states(&base, &ours, &theirs, strategy, None);
            keep_unresolved(&mut r.state, &ours, &r.conflicts);
            assert_eq!(sorted(&r.state), with_k(want), "{strategy}: {}", m(&r.state));
            assert_eq!(r.conflicts.len(), 1, "one row for the whole set");
            assert_eq!(r.conflicts[0].str_of("id"), Some("EEMCompat.def|h"));
            let t = |s: &Value| crate::project::tree_of(s, "Altis");
            let r = crate::project::merge_trees(&t(&base), &t(&ours), &t(&theirs), strategy, &Default::default(), "Altis");
            assert_eq!(sorted(&r.tree), with_k(want), "projects, {strategy}");
            assert_eq!((r.conflicts.len(), r.conflicts[0].str_of("key")), (1, Some("m:EEMCompat.def|h")));
        }
        // Changed on one side only: no conflict, and that side's removal of a chunk counts.
        let r = merge_states(&base, &base, &theirs, "fail", None);
        assert_eq!((sorted(&r.state), r.conflicts.len()), (sorted(&theirs), 0));
        assert_eq!(bridge_set("EEMCompat.cba-settings|k|0"), None, "a keyed entry named by a digit is no chunk");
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
