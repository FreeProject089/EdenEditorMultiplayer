//! The fold: ops into a mission state, the one model every other part reads (branches, versions,
//! trees, diffs). Also the 0.6 version ring, the convergence digest and the authoritative waypoint
//! rank. A port of server/src/snapshots.ts; the digest must also match what SQF computes in Eden,
//! so read the digest notes below before touching a number format.

use crate::json::{self, js_sort, Obj, Value};
use crate::limits::now_ms;
use crate::protocol::forbidden_key;
use crate::session::{branch_of, rev_of, Session, MAIN};
use std::cmp::Ordering;
use std::collections::HashMap;

pub fn empty_state() -> Value {
    Value::Obj(Obj::new().with("entities", Obj::new()).with("mission", Obj::new()))
}

fn non_empty(v: &Value) -> Option<&str> {
    v.as_str().filter(|s| !s.is_empty())
}

pub fn eff_class(e: &Value) -> String {
    let c = e.get("class").as_str().unwrap_or("").to_string();
    let kind = e.get("kind").as_str();
    if kind == Some("Waypoint") {
        return c;
    }
    if kind == Some("Logic") {
        if let Some(l) = non_empty(e.get("logicType")) {
            return l.into();
        }
    }
    if let Some(o) = non_empty(e.get("objectType")) {
        return o.into();
    }
    c
}

/// A state with its maps in canonical shape; a pre-0.5.0 class next to objectType/logicType is lifted.
pub fn as_state(s: &Value) -> Value {
    let mut ents = s.get("entities").as_obj().cloned().unwrap_or_default();
    let mission = s.get("mission").as_obj().cloned().unwrap_or_default();
    for (_, e) in ents.iter_mut() {
        if !e.is_obj() || e.get("deleted").truthy() || !e.get("class").is_str() {
            continue;
        }
        let ec = eff_class(e);
        if e.get("class").as_str() != Some(ec.as_str()) {
            e.set("class", ec);
        }
    }
    let mut out = Obj::new().with("entities", ents).with("mission", mission);
    if let Some(c) = s.get_opt("connections") {
        if c.truthy() {
            out.set("connections", c.clone());
        }
    }
    Value::Obj(out)
}

fn vec3(v: &Value) -> Option<Value> {
    match v {
        Value::Arr(a) if a.len() == 3 && a.iter().all(|n| matches!(n, Value::Num(x) if x.is_finite())) => Some(v.clone()),
        _ => None,
    }
}

fn zero3() -> Value {
    Value::Arr(vec![Value::Num(0.0), Value::Num(0.0), Value::Num(0.0)])
}

/// Where a waypoint stands in its route: its rank, then its revision. A waypoint with no rank (only
/// a state read from a file has one) comes after those that have one, never "equal to anything":
/// the sort panics on an order that contradicts itself, and an imported version could ask for one.
fn route_key(e: &Value) -> (f64, f64) {
    let n = |k: &str| e.get(k).as_f64().filter(|x| !x.is_nan()).unwrap_or(f64::INFINITY);
    (n("wpIndex"), n("rev"))
}

fn route_cmp(a: &(f64, f64), b: &(f64, f64)) -> Ordering {
    a.partial_cmp(b).unwrap_or(Ordering::Equal)
}

/// The route a live waypoint is on.
fn route_of(e: &Value) -> Option<&str> {
    if !e.is_obj() || e.get("deleted").truthy() || e.get("kind").as_str() != Some("Waypoint") {
        return None;
    }
    e.get("group").as_str()
}

/// Every route of a state, its waypoints first to last.
pub fn all_routes(ents: &Value) -> HashMap<String, Vec<String>> {
    let mut m: HashMap<String, Vec<(&String, (f64, f64))>> = HashMap::new();
    for (k, e) in ents.as_obj().into_iter().flat_map(|o| o.iter()) {
        if let Some(g) = route_of(e) {
            m.entry(g.to_string()).or_default().push((k, route_key(e)));
        }
    }
    m.into_iter()
        .map(|(g, mut r)| {
            r.sort_by(|a, b| route_cmp(&a.1, &b.1));
            (g, r.into_iter().map(|(k, _)| k.clone()).collect())
        })
        .collect()
}

/// A place in a route whose waypoint left without the route being numbered again.
const GONE: u32 = u32::MAX;

#[derive(Default)]
struct Route {
    order: Vec<u32>,
    /// `order` is the route's order, and the ranks are the places in it. False until the first op
    /// that ranks the route: what the state says of it stands until then.
    ranked: bool,
}

/// What a fold knows beside the state: the order of every route, and where each link is. Read from
/// the state once, then kept by the ops. Looking both up again on every op made a fold quadratic: a
/// file of 4000 waypoints (700 KB, from anybody) took 25 s, and 400 waypoints sent to a session
/// held the whole server for 20 s. The ranks are written by `finish`, not op by op.
#[derive(Default)]
pub struct Fold {
    read: bool,
    ids: Vec<String>,
    num: HashMap<String, u32>,
    routes: HashMap<String, Route>,
    links: Option<HashMap<String, Vec<usize>>>,
    cut: std::collections::HashSet<usize>,
    /// Settings of the mission ("") or of an entity that `finish` has yet to write.
    late: HashMap<String, Late>,
}

/// A revert takes thousands of settings out and the next one puts them back; in the map itself,
/// each one moved all that came after it.
#[derive(Default)]
struct Late {
    /// Taken out, still in the map.
    out: std::collections::HashSet<String>,
    /// Set since, in the order they came: they go behind the map's own.
    set: HashMap<String, (usize, Value)>,
    n: usize,
}

impl Fold {
    /// `key` of `owner` set (`v`) or taken out (None).
    fn set_or_unset(&mut self, owner: &str, map: &mut Obj, key: &str, v: Option<Value>) {
        let mine = map.contains(key) && !self.late.get(owner).map(|l| l.out.contains(key)).unwrap_or(false);
        match (v, self.late.get_mut(owner)) {
            (Some(v), Some(l)) if !mine => {
                l.n += 1;
                let n = l.n;
                l.set.entry(key.to_string()).or_insert((n, Value::Null)).1 = v;
            }
            (Some(v), _) => map.set(key, v),
            (None, _) if mine => {
                self.late.entry(owner.to_string()).or_default().out.insert(key.to_string());
            }
            (None, Some(l)) => {
                l.set.remove(key);
            }
            (None, None) => {}
        }
    }

    fn num_of(&mut self, id: &str) -> u32 {
        if let Some(n) = self.num.get(id) {
            return *n;
        }
        let n = self.ids.len() as u32;
        self.ids.push(id.to_string());
        self.num.insert(id.to_string(), n);
        n
    }

    /// Before the first op that touches a route.
    fn read_routes(&mut self, ents: &Obj) {
        if std::mem::replace(&mut self.read, true) {
            return;
        }
        for (k, e) in ents.iter() {
            if let Some(g) = route_of(e) {
                let n = self.num_of(k);
                self.routes.entry(g.to_string()).or_default().order.push(n);
            }
        }
    }

    /// The waypoint `id` leaves the route it is on. The others keep their ranks, gap included,
    /// until the next op that ranks the route.
    fn leave(&mut self, ents: &mut Obj, id: &str) {
        let Some(g) = ents.get(id).and_then(route_of).map(String::from) else { return };
        self.read_routes(ents);
        let n = self.num_of(id);
        let Some(r) = self.routes.get_mut(&g) else { return };
        if let Some(i) = r.order.iter().position(|x| *x == n) {
            r.order[i] = GONE;
            if r.ranked {
                if let Some(e) = ents.get_mut(id) {
                    e.set("wpIndex", i);
                }
            }
        }
    }

    /// Ranks the route again, with `put` moved to the place it asks for (the end when it asks for
    /// none, or for one past the end).
    fn rank(&mut self, ents: &mut Obj, group: &str, put: Option<(&str, Option<&Value>)>) {
        let n = put.map(|(id, _)| self.num_of(id));
        let r = self.routes.entry(group.to_string()).or_default();
        r.order.retain(|x| *x != GONE && Some(*x) != n);
        let first = !std::mem::replace(&mut r.ranked, true);
        if first {
            let mut keyed: Vec<(u32, (f64, f64))> = r.order.iter().map(|x| (*x, route_key(ents.get(&self.ids[*x as usize]).unwrap_or(&Value::Null)))).collect();
            keyed.sort_by(|a, b| route_cmp(&a.1, &b.1));
            r.order = keyed.into_iter().map(|(x, _)| x).collect();
        }
        if let (Some(n), Some((id, want))) = (n, put) {
            let at = match want {
                Some(Value::Num(w)) if w.fract() == 0.0 && *w >= 0.0 && (*w as usize) < r.order.len() => *w as usize,
                _ => r.order.len(),
            };
            r.order.insert(at, n);
            if let Some(e) = ents.get_mut(id) {
                e.set("wpIndex", at);
            }
        }
        if first {
            write_ranks(ents, &self.ids, r);
        }
    }

    /// Once, after the last op and before anything reads the state.
    pub fn finish(mut self, state: &mut Value) {
        let Some(st) = state.as_obj_mut() else { return };
        for (owner, l) in std::mem::take(&mut self.late) {
            let map = match owner.as_str() {
                "" => st.get_mut("mission"),
                id => st.get_mut("entities").and_then(|e| e.as_obj_mut()).and_then(|e| e.get_mut(id)).and_then(|e| e.as_obj_mut()).and_then(|e| e.get_mut("attrs")),
            };
            if let Some(m) = map.and_then(|m| m.as_obj_mut()) {
                m.remove_all(&l.out);
                let mut set: Vec<_> = l.set.into_iter().collect();
                set.sort_by_key(|(_, (n, _))| *n);
                for (k, (_, v)) in set {
                    m.set(&k, v);
                }
            }
        }
        if let Some(ents) = st.get_mut("entities").and_then(|e| e.as_obj_mut()) {
            for r in self.routes.values().filter(|r| r.ranked) {
                write_ranks(ents, &self.ids, r);
            }
        }
        if !self.cut.is_empty() {
            if let Some(conns) = st.get_mut("connections").and_then(|c| c.as_arr_mut()) {
                let mut i = 0;
                conns.retain(|_| {
                    i += 1;
                    !self.cut.contains(&(i - 1))
                });
            }
        }
    }

    fn links_of<'a>(&'a mut self, conns: &[Value]) -> &'a mut HashMap<String, Vec<usize>> {
        self.links.get_or_insert_with(|| {
            let mut m: HashMap<String, Vec<usize>> = HashMap::new();
            for (i, c) in conns.iter().enumerate() {
                m.entry(link_key(c)).or_default().push(i);
            }
            m
        })
    }
}

fn write_ranks(ents: &mut Obj, ids: &[String], r: &Route) {
    for (i, n) in r.order.iter().enumerate().filter(|(_, n)| **n != GONE) {
        if let Some(e) = ents.get_mut(&ids[*n as usize]) {
            e.set("wpIndex", i);
        }
    }
}

/// The three fields that make two links the same one.
fn link_key(c: &Value) -> String {
    json::stringify(&Value::Arr(["connection", "from", "to"].iter().map(|k| c.get(k).clone()).collect()))
}

fn payload_obj(op: &Value) -> Obj {
    op.get("payload").as_obj().cloned().unwrap_or_default()
}

/// One op on a finished state. Many ops go through one `Fold`.
#[cfg(test)]
pub fn apply_op(state: &mut Value, op: &Value) {
    let mut f = Fold::default();
    f.apply(state, op);
    f.finish(state);
}

impl Fold {
    pub fn apply(&mut self, state: &mut Value, op: &Value) {
        apply_op_mode(state, op, false, self)
    }
}

/// `legacy`: the fold as it was before 0.5.0, where `entity.type` left `class` alone. Only
/// digest_legacy_ops uses it, to check an archive's headDigest written by an older server.
fn apply_op_mode(state: &mut Value, op: &Value, legacy: bool, fold: &mut Fold) {
    let Some(id) = op.get("entityId").as_str() else { return };
    // Same check as the Node fold: there, an id like __proto__ would land on Object.prototype.
    // Skipping it on both sides keeps the two states, and their digests, equal.
    if forbidden_key(id) {
        return;
    }
    let id = id.to_string();
    let p = payload_obj(op);
    let pv = |k: &str| p.get(k).cloned().unwrap_or(Value::Null);
    let rev = op.get("revision").clone();
    let t = op.get("type").as_str().unwrap_or("").to_string();
    if !state.is_obj() {
        *state = empty_state();
    }
    match t.as_str() {
        "entity.create" => {
            let ents = state.as_obj_mut().unwrap().get_mut("entities").unwrap().as_obj_mut().unwrap();
            let attrs = p.get("attrs").and_then(|a| a.as_obj()).cloned().unwrap_or_default();
            let mut e = Obj::new()
                .with("entityId", id.as_str())
                .with("kind", pv("kind").as_str().unwrap_or("Object"))
                .with("class", pv("class").as_str().unwrap_or(""))
                .with("position", vec3(&pv("position")).unwrap_or_else(zero3))
                .with("rotation", vec3(&pv("rotation")).unwrap_or_else(zero3))
                .with("attrs", attrs)
                .with("deleted", false)
                .with("rev", rev);
            if let Some(m) = p.get("mod").and_then(|v| v.as_str()) {
                e.set("mod", m.into());
            }
            if let Some(g) = p.get("group").and_then(|v| v.as_str()) {
                if json::js_len(g) <= 128 {
                    e.set("group", g.into());
                }
            }
            let wp = e.get("kind").and_then(|v| v.as_str()) == Some("Waypoint");
            let group = e.get("group").and_then(|v| v.as_str()).map(String::from);
            fold.leave(ents, &id);
            fold.late.remove(&id);
            if wp && group.is_some() {
                fold.read_routes(ents);
            }
            ents.set(&id, Value::Obj(e));
            if wp {
                if let Some(g) = group {
                    fold.rank(ents, &g, Some((&id, p.get("wpIndex"))));
                }
            }
        }
        "entity.delete" => {
            let ents = state.as_obj_mut().unwrap().get_mut("entities").unwrap().as_obj_mut().unwrap();
            fold.leave(ents, &id);
            match ents.get_mut(&id) {
                Some(e) if e.truthy() => {
                    e.set("deleted", true);
                    e.set("rev", rev);
                    if e.get("kind").as_str() == Some("Waypoint") {
                        if let Some(g) = e.get("group").as_str().map(String::from) {
                            fold.read_routes(ents);
                            fold.rank(ents, &g, None);
                        }
                    }
                }
                _ => ents.set(&id, Value::Obj(Obj::new().with("entityId", id.as_str()).with("deleted", true).with("rev", rev))),
            }
        }
        "entity.transform" => {
            let ents = state.as_obj_mut().unwrap().get_mut("entities").unwrap().as_obj_mut().unwrap();
            let Some(e) = ents.get_mut(&id) else { return };
            if !e.truthy() || e.get("deleted").truthy() {
                return;
            }
            if pv("position").truthy() {
                if let Some(v) = vec3(&pv("position")) {
                    e.set("position", v);
                } else if !e.get("position").truthy() {
                    e.set("position", zero3());
                }
            }
            if pv("rotation").truthy() {
                if let Some(v) = vec3(&pv("rotation")) {
                    e.set("rotation", v);
                } else if !e.get("rotation").truthy() {
                    e.set("rotation", zero3());
                }
            }
            if let Some(Value::Num(s)) = p.get("scale") {
                if s.is_finite() {
                    e.set("scale", *s);
                }
            }
            e.set("rev", rev);
            let wp = e.get("kind").as_str() == Some("Waypoint");
            let group = e.get("group").as_str().map(String::from);
            if wp {
                if let (Some(g), Some(Value::Num(w))) = (group, p.get("wpIndex")) {
                    if w.fract() == 0.0 && *w >= 0.0 {
                        fold.read_routes(ents);
                        fold.rank(ents, &g, Some((&id, p.get("wpIndex"))));
                    }
                }
            }
        }
        "entity.attribute" => {
            let ents = state.as_obj_mut().unwrap().get_mut("entities").unwrap().as_obj_mut().unwrap();
            let Some(e) = ents.get_mut(&id) else { return };
            if !e.truthy() || e.get("deleted").truthy() {
                return;
            }
            if !e.get("attrs").truthy() {
                e.set("attrs", Obj::new());
            }
            let Some(k) = p.get("key").and_then(|v| v.as_str()) else { return };
            if forbidden_key(k) {
                return;
            }
            let attrs = e.as_obj_mut().unwrap().get_mut("attrs").unwrap();
            if !attrs.is_obj() {
                *attrs = Value::obj();
            }
            let v = if p.get("remove").and_then(|v| v.as_bool()) == Some(true) { None } else { Some(pv("value")) };
            if let Some(a) = attrs.as_obj_mut() {
                fold.set_or_unset(&id, a, k, v);
            }
            e.set("rev", rev);
        }
        "entity.type" => {
            let ents = state.as_obj_mut().unwrap().get_mut("entities").unwrap().as_obj_mut().unwrap();
            let Some(e) = ents.get_mut(&id) else { return };
            if !e.truthy() || e.get("deleted").truthy() {
                return;
            }
            if let Some(v) = p.get("objectType") {
                e.set("objectType", v.clone());
            }
            if let Some(v) = p.get("logicType") {
                e.set("logicType", v.clone());
            }
            let wp = e.get("kind").as_str() == Some("Waypoint");
            if !legacy && !wp {
                let c = eff_class(e);
                e.set("class", c);
            }
            if let Some(w) = p.get("waypointType").and_then(|v| v.as_str()) {
                if !w.is_empty() && wp {
                    e.set("waypointType", w);
                    e.set("class", w);
                }
            }
            e.set("rev", rev);
        }
        "connection.add" => {
            let st = state.as_obj_mut().unwrap();
            if !st.get("connections").map(|c| c.is_arr()).unwrap_or(false) {
                st.set("connections", Value::Arr(vec![]));
            }
            let conns = st.get_mut("connections").unwrap().as_arr_mut().unwrap();
            let at = fold.links_of(conns).entry(link_key(op.get("payload"))).or_default();
            if at.is_empty() {
                at.push(conns.len());
                let mut c = Obj::new();
                for k in ["connection", "from", "to"] {
                    if let Some(v) = p.get(k) {
                        c.set(k, v.clone());
                    }
                }
                c.set("rev", rev);
                conns.push(Value::Obj(c));
            }
        }
        "connection.remove" => {
            let st = state.as_obj_mut().unwrap();
            if !st.get("connections").map(|c| c.is_arr()).unwrap_or(false) {
                st.set("connections", Value::Arr(vec![]));
            }
            let conns = st.get_mut("connections").unwrap().as_arr_mut().unwrap();
            let gone = fold.links_of(conns).remove(&link_key(op.get("payload"))).unwrap_or_default();
            fold.cut.extend(gone);
        }
        "mission.attribute" => {
            let key = format!("{}.{}", pv("section").as_str().unwrap_or("Scenario"), js_text(p.get("key")));
            let mission = state.as_obj_mut().unwrap().get_mut("mission").unwrap();
            if let Some(m) = mission.as_obj_mut() {
                fold.set_or_unset("", m, &key, p.get("value").cloned());
            }
        }
        "undo.inverse" => {
            // One level only: an inverse that is itself an undo.inverse is ignored, so a hostile op
            // cannot nest them to take the fold down by recursion.
            let inner = pv("inverse");
            if let Some(io) = inner.as_obj() {
                let it = io.get("type").cloned().unwrap_or(Value::Null);
                if it.truthy() && it.as_str() != Some("undo.inverse") {
                    let mut o = io.clone();
                    o.set("revision", op.get("revision").clone());
                    o.set("entityId", op.get("entityId").clone());
                    apply_op_mode(state, &Value::Obj(o), legacy, fold);
                }
            }
        }
        _ => {}
    }
}

/// String(v) for a possibly missing value.
pub fn js_text(v: Option<&Value>) -> String {
    match v {
        None => "undefined".into(),
        Some(v) => json::js_string(v),
    }
}

pub fn fold_ops<'a>(ops: impl IntoIterator<Item = &'a Value>, from: i64) -> Value {
    let mut st = empty_state();
    let mut f = Fold::default();
    for op in ops {
        if rev_of(op) > from {
            f.apply(&mut st, op);
        }
    }
    f.finish(&mut st);
    st
}

pub fn is_main_op(o: &Value) -> bool {
    branch_of(o) == MAIN
}

pub fn new_snapshot_id() -> String {
    format!("snap_{}", crate::sys::random_hex(4))
}

fn snap_value(session: &Session, created_at: f64, label: &str, state: Value, digest: String, by: Option<(&str, &str)>) -> Value {
    Value::Obj(
        Obj::new()
            .with("sessionId", session.session_id.as_str())
            .with("revision", session.revision)
            .with("createdAt", created_at)
            .with("label", label)
            .with("digest", digest)
            .with("state", state)
            .with("id", new_snapshot_id())
            .with("by", by.map(|b| b.0).unwrap_or(""))
            .with("byName", by.map(|b| b.1).unwrap_or("")),
    )
}

pub fn build_snapshot(session: &mut Session, label: &str, by: Option<(&str, &str)>) -> Value {
    let state = fold_ops(session.ops.iter().filter(|o| is_main_op(o)), 0);
    let digest = digest_state(&state, None);
    let snap = snap_value(session, now_ms(), if label.is_empty() { "auto" } else { label }, state, digest, by);
    session.snapshot = Some(snap.clone());
    session.snapshots.push(snap.clone());
    prune_snapshots(session);
    snap
}

fn label_of(x: &Value) -> &str {
    match x.get("label").as_str() {
        Some(s) if !s.is_empty() => s,
        _ => "auto",
    }
}

/// Made by the server itself (capped at AUTO_KEEP, 10); a version somebody saved is never pruned.
pub fn is_server_snapshot(label: &str) -> bool {
    let l = if label.is_empty() { "auto" } else { label };
    l == "auto" || l == "pre-restore" || l.starts_with("pre-replace") || l == "test-autosave" || l == "test-start"
}

/// Server-made versions kept per session; named ones are never pruned.
pub const AUTO_KEEP: usize = 10;

pub fn prune_snapshots(session: &mut Session) {
    let list = &mut session.snapshots;
    let mut n = list.iter().filter(|x| is_server_snapshot(label_of(x))).count();
    while n > AUTO_KEEP {
        let Some(i) = list.iter().position(|x| is_server_snapshot(label_of(x))) else { break };
        list.remove(i);
        n -= 1;
    }
}

pub fn live_count(state: &Value) -> usize {
    state.get("entities").as_obj().map(|o| o.values().filter(|e| e.truthy() && !e.get("deleted").truthy()).count()).unwrap_or(0)
}

pub fn build_auto_snapshot(session: &mut Session, min_gap_ms: f64, now: f64) -> Option<Value> {
    let mut last_auto = 0.0f64;
    for x in &session.snapshots {
        let c = x.get("createdAt").as_f64().unwrap_or(0.0);
        if label_of(x) == "auto" && c > last_auto {
            last_auto = c;
        }
    }
    if last_auto != 0.0 && now - last_auto < min_gap_ms {
        return None;
    }
    let state = fold_ops(session.ops.iter().filter(|o| is_main_op(o)), 0);
    if live_count(&state) == 0 {
        return None;
    }
    let digest = digest_state(&state, None);
    if let Some(prev) = session.snapshots.last() {
        if prev.get("digest").as_str() == Some(digest.as_str()) {
            return None;
        }
    }
    let snap = snap_value(session, now, "auto", state, digest, None);
    session.snapshot = Some(snap.clone());
    session.snapshots.push(snap.clone());
    prune_snapshots(session);
    Some(snap)
}

// The convergence digest. Mirrored exactly by SQF (EEM_fnc_stateDigest, EEM_fnc_healLine,
// EEM_fnc_milliStr, EEM_fnc_digestJson) and by server/src/snapshots.ts: change one, change all
// three, or every client reports a desync that is not there. Field rules: docs/dev/protocol.md.
//
// Layer and Comment entities are left out (0.6.0): they travel as entities so a late joiner gets
// them, but an older client refuses their class-less create and SQF keeps them out of its baseline.
fn in_digest(e: &Value) -> bool {
    e.truthy() && !e.get("deleted").truthy() && !matches!(json::js_string_or_empty(e.get("kind")).as_str(), "Layer" | "Comment")
}

fn js_number(v: &Value) -> f64 {
    json::js_number(Some(v))
}

/// A number as integer thousandths, from the text of `fround(x).toFixed(3)`, exactly as
/// EEM_fnc_milliStr does it (sign kept, dot dropped, leading zeros stripped, -0 gives 0). A client
/// holds the float32 of what the server stores, so rounding that float32 is the only rule that agrees
/// with it for every stored value, the 4-6 decimal values written before 0.5.0 included
/// (`Math.round(x*1000)` disagreed on about 11% of those).
pub fn milli(n: f64) -> String {
    let f = (n as f32) as f64;
    let s = json::to_fixed(f, 3);
    let neg = s.starts_with('-');
    let digits: String = s.chars().filter(|c| *c != '-' && *c != '.').collect();
    let trimmed = digits.trim_start_matches('0');
    let s = if trimmed.is_empty() { "0".to_string() } else { trimmed.to_string() };
    if neg && s != "0" {
        format!("-{}", s)
    } else {
        s
    }
}

fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

pub fn entity_line(id: &str, e: &Value, only: Option<&[String]>, legacy: bool) -> String {
    let q = |v: &Value| -> String {
        let Some(a) = v.as_arr() else { return String::new() };
        if legacy {
            return a.iter().map(|n| json::num_to_string(js_round(js_number(n) * 1000.0))).collect::<Vec<_>>().join(",");
        }
        if a.iter().any(|n| !((js_number(n) as f32) as f64).is_finite()) {
            return String::new();
        }
        a.iter().map(|n| milli(js_number(n))).collect::<Vec<_>>().join(",")
    };
    let mut keys: Vec<String> = e
        .get("attrs")
        .as_obj()
        // Only what every peer is guaranteed to hold: `init` (refused unless allowInit) and the `x.`
        // and `a.` attributes (code refused by policy, or a key a build cannot write) may
        // legitimately differ between peers.
        .map(|a| a.keys().filter(|k| *k != "init" && !k.starts_with("x.") && !k.starts_with("a.") && only.map(|o| o.contains(k)).unwrap_or(true)).cloned().collect())
        .unwrap_or_default();
    js_sort(&mut keys);
    let attrs = e.get("attrs");
    let ak = keys.iter().map(|k| format!("{}={}", k, json::stringify(attrs.get(k)))).collect::<Vec<_>>().join(";");
    let class = if legacy { json::js_string_or_empty(e.get("class")) } else { eff_class(e) };
    [id.to_string(), json::js_string_or_empty(e.get("kind")), class, q(e.get("position")), q(e.get("rotation")), ak].join("|")
}

/// `type|from|to`, sorted. No revision: SQF does not track one for connections.
fn conn_lines(state: &Value) -> Vec<String> {
    link_rows(state).into_iter().map(|r| r.0).collect()
}

/// Whether both ends of a link are in the mission. A delete leaves the entity's links in the state
/// (no client sends a removal for them: in Eden they went with the entity), and nobody can hold or
/// repair such a link. Counted in the digest, one deleted unit made every verify fail for good.
pub fn link_live(entities: &Value, c: &Value) -> bool {
    ["from", "to"].iter().all(|k| {
        let e = c.get(k).as_str().map(|id| entities.get(id)).unwrap_or(&Value::Null);
        e.truthy() && !e.get("deleted").truthy()
    })
}

/// The connections as the digest sees them: each `type|from|to` line with its three parts, in the
/// digest's order. canonical_state and the heal's link pages both read this, so a link the whole
/// digest counts is always one a heal can see.
pub fn link_rows(state: &Value) -> Vec<(String, [String; 3])> {
    all_link_rows(state, |c| link_live(state.get("entities"), c))
}

fn all_link_rows(state: &Value, keep: impl Fn(&Value) -> bool) -> Vec<(String, [String; 3])> {
    let mut c: Vec<(String, [String; 3])> = state
        .get("connections")
        .as_arr()
        .map(|a| {
            a.iter()
                .filter(|c| keep(c))
                .map(|c| {
                    let p = [js_text(c.get_opt("connection")), js_text(c.get_opt("from")), js_text(c.get_opt("to"))];
                    (p.join("|"), p)
                })
                .collect()
        })
        .unwrap_or_default();
    c.sort_by(|a, b| json::js_cmp(&a.0, &b.0));
    c
}

/// DJB2 of the part of the canonical string after `#`: what the client hashes for its own links.
pub fn links_digest(state: &Value) -> String {
    djb2(&conn_lines(state).join(";"))
}

pub fn canonical_state(state: &Value, only: Option<&[String]>) -> String {
    canonical_with(state, only, conn_lines(state))
}

/// The digest an archive carries (`headDigest`): every link, those of deleted entities included, as
/// servers up to 0.7.0 wrote and check it. Changing it would make their exports unreadable here and
/// ours there.
pub fn digest_archive(state: &Value) -> String {
    djb2(&canonical_with(state, None, all_link_rows(state, |_| true).into_iter().map(|r| r.0).collect()))
}

fn canonical_with(state: &Value, only: Option<&[String]>, links: Vec<String>) -> String {
    let ents = state.get("entities");
    let mut ids: Vec<String> = ents.as_obj().map(|o| o.key_list()).unwrap_or_default();
    js_sort(&mut ids);
    let parts: Vec<String> = ids.iter().filter(|id| in_digest(ents.get(id))).map(|id| entity_line(id, ents.get(id), only, false)).collect();
    format!("{}#{}", parts.join(";"), links.join(";"))
}

/// Over UTF-16 units, as the JavaScript and SQF versions walk the string. Not a security hash:
/// it only tells two peers that their states differ.
pub fn djb2(s: &str) -> String {
    let mut h: u32 = 5381;
    for u in s.encode_utf16() {
        h = h.wrapping_mul(33).wrapping_add(u as u32);
    }
    format!("{:08x}", h)
}

pub fn digest_state(state: &Value, only: Option<&[String]>) -> String {
    djb2(&canonical_state(state, only))
}

pub fn digest_legacy_ops(ops: &[Value]) -> String {
    let mut st = empty_state();
    let mut f = Fold::default();
    for op in ops {
        if rev_of(op) > 0 {
            apply_op_mode(&mut st, op, true, &mut f);
        }
    }
    f.finish(&mut st);
    let ents = st.get("entities");
    let mut ids: Vec<String> = ents.as_obj().map(|o| o.key_list()).unwrap_or_default();
    js_sort(&mut ids);
    let parts: Vec<String> = ids
        .iter()
        .filter(|id| ents.get(id).truthy() && !ents.get(id).get("deleted").truthy())
        .map(|id| entity_line(id, ents.get(id), None, true))
        .collect();
    let links: Vec<String> = all_link_rows(&st, |_| true).into_iter().map(|r| r.0).collect();
    djb2(&format!("{}#{}", parts.join(";"), links.join(";")))
}

pub fn entity_digests(state: &Value, offset: f64, limit: f64, only: Option<&[String]>) -> (usize, Vec<Value>) {
    let ents = state.get("entities");
    let mut ids: Vec<String> = ents.as_obj().map(|o| o.keys().filter(|id| in_digest(ents.get(id))).cloned().collect()).unwrap_or_default();
    js_sort(&mut ids);
    let off = if offset.is_finite() { offset.floor().max(0.0) as usize } else { 0 };
    let l = if limit.is_finite() { limit.floor() } else { 0.0 };
    let lim = (if l == 0.0 { 200.0 } else { l }).max(1.0).min(500.0) as usize;
    let entries = ids
        .iter()
        .skip(off)
        .take(lim)
        .map(|id| Value::Obj(Obj::new().with("id", id.as_str()).with("d", djb2(&entity_line(id, ents.get(id), only, false)))))
        .collect();
    (ids.len(), entries)
}

pub fn snapshot_at(ms: f64) -> String {
    let iso = crate::logging::iso_time(if ms.is_finite() { ms } else { 0.0 });
    iso[..16].replace('T', " ")
}

pub fn snapshot_list(session: &Session) -> Vec<Value> {
    session
        .snapshots
        .iter()
        .map(|s| {
            let created = s.get("createdAt").as_f64().unwrap_or(f64::NAN);
            Value::Obj(
                Obj::new()
                    .with("id", s.get("id").as_str().unwrap_or(""))
                    .with("revision", s.get("revision").clone())
                    .with("createdAt", s.get("createdAt").clone())
                    .with("at", snapshot_at(created))
                    .with("label", s.get("label").clone())
                    .with("digest", s.get("digest").clone())
                    .with("by", s.get("by").as_str().unwrap_or(""))
                    .with("byName", s.get("byName").as_str().unwrap_or("")),
            )
        })
        .collect()
}

pub fn lineage_ops(session: &Session, name: &str, up_to: Option<i64>) -> Vec<Value> {
    lineage_refs(session, name, up_to.unwrap_or(i64::MAX), 0).into_iter().cloned().collect()
}

/// The ops that make a branch: its parent's lineage up to the fork point, then its own. Past 40
/// levels of parents (or a parent loop in a damaged meta) it falls back to main.
pub fn lineage_refs<'a>(session: &'a Session, name: &str, limit: i64, d: usize) -> Vec<&'a Value> {
    lineage_among(session, &|| session.ops.iter(), name, limit, d)
}

/// lineage_refs over a part of the log (`ops`, in revision order).
fn lineage_among<'a, I: Iterator<Item = &'a Value>>(session: &'a Session, ops: &impl Fn() -> I, name: &str, limit: i64, d: usize) -> Vec<&'a Value> {
    if name == MAIN || d > 40 {
        return ops().filter(|o| is_main_op(o) && rev_of(o) <= limit).collect();
    }
    let Some(br) = session.branches.get(name) else { return vec![] };
    let parent = if !br.parent.is_empty() && br.parent != name { br.parent.as_str() } else { MAIN };
    let parent = if session.branches.contains(parent) { parent } else { MAIN };
    let mut up = lineage_among(session, ops, parent, br.base.min(limit), d + 1);
    up.extend(ops().filter(|o| o.get("branch").as_str() == Some(name) && rev_of(o) <= limit));
    up
}

/// None when `rev` is older than what main still holds (compacted away), or the branch is unknown.
pub fn fold_to_revision(session: &Session, rev: i64, branch: Option<&str>) -> Option<Value> {
    let name = branch.filter(|b| !b.is_empty()).unwrap_or(MAIN);
    if name != MAIN {
        session.branches.get(name)?;
        return Some(fold_ops(lineage_refs(session, name, rev, 0), 0));
    }
    let base = session.snapshot.as_ref().filter(|s| rev_of(s) <= rev);
    let from = base.map(rev_of).unwrap_or(session.compacted_before);
    if rev < from {
        return None;
    }
    let mut state = match base {
        Some(b) => as_state(b.get("state")),
        None => empty_state(),
    };
    let floor = base.map(rev_of).unwrap_or(0);
    let mut f = Fold::default();
    for op in &session.ops {
        let r = rev_of(op);
        if r > floor && r <= rev && is_main_op(op) {
            f.apply(&mut state, op);
        }
    }
    f.finish(&mut state);
    Some(state)
}

pub fn validate_snapshot(snap: &Value, head: i64) -> Option<&'static str> {
    if !snap.is_object_like() {
        return Some("snapshot-not-an-object");
    }
    let r = snap.get("revision");
    if !r.is_int() || r.as_f64().unwrap_or(-1.0) < 0.0 {
        return Some("snapshot-bad-revision");
    }
    if r.as_int().unwrap_or(0) > head {
        return Some("snapshot-revision-ahead-of-head");
    }
    if !snap.get("state").is_object_like() {
        return Some("snapshot-bad-state");
    }
    None
}

const WP_STAMP_MAX_LOG: usize = 50000;

/// The order of one route as its ops go by, by the same rules as the fold's.
#[derive(Default)]
struct Ranks {
    num: HashMap<String, u32>,
    order: Vec<u32>,
}

impl Ranks {
    fn put(&mut self, id: &str, want: Option<f64>) {
        let next = self.num.len() as u32;
        let n = match self.num.get(id) {
            Some(n) => *n,
            None => *self.num.entry(id.to_string()).or_insert(next),
        };
        if let Some(i) = self.order.iter().position(|x| *x == n) {
            self.order.remove(i);
        }
        let at = want.filter(|w| w.fract() == 0.0 && *w >= 0.0 && (*w as usize) < self.order.len()).map(|w| w as usize);
        self.order.insert(at.unwrap_or(self.order.len()), n);
    }

    fn rank_of(&self, id: &str) -> Option<usize> {
        let n = self.num.get(id)?;
        self.order.iter().position(|x| x == n)
    }

    fn take(&mut self, t: &str, id: &str, p: &Value, group: &str) {
        let want = p.get("wpIndex").as_f64();
        match t {
            "entity.create" if p.get("kind").as_str() == Some("Waypoint") && p.get("group").as_str() == Some(group) => self.put(id, want),
            // Made again as something else, or on another route: it is off this one, as in the fold.
            "entity.delete" | "entity.create" => {
                if let Some(i) = self.rank_of(id) {
                    self.order.remove(i);
                }
            }
            "entity.transform" if want.map(|w| w.fract() == 0.0 && w >= 0.0).unwrap_or(false) && self.rank_of(id).is_some() => self.put(id, want),
            _ => {}
        }
    }
}

/// What an op does: its type, entity and payload, those of the inverse for an undo.
pub fn op_effect(o: &Value) -> (&str, &str, &Value) {
    let id = o.get("entityId").as_str().unwrap_or("");
    let iv = o.get("payload").get("inverse");
    let e = if o.get("type").as_str() == Some("undo.inverse") && iv.is_obj() { iv } else { o };
    (e.get("type").as_str().unwrap_or(""), id, e.get("payload"))
}

/// The authoritative route rank. Concurrent authors each send the position they saw, so before an
/// op is stored its `wpIndex` is replaced by the rank the fold gives the waypoint at that revision;
/// every client (own echo included) and every late joiner then applies the same rank. It refolds
/// the waypoints of one group from the log, so past WP_STAMP_MAX_LOG ops the op is left as sent.
pub fn stamp_waypoint_rank(session: &Session, op: &mut Value) {
    let Some(pl) = op.get("payload").as_obj().cloned() else { return };
    let wrapped = op.get("type").as_str() == Some("undo.inverse");
    let (eff_type, eff_pl) = if wrapped {
        let iv = pl.get("inverse").cloned().unwrap_or(Value::Null);
        if !iv.is_obj() || !iv.get("type").is_str() {
            return;
        }
        (iv.get("type").as_str().unwrap_or("").to_string(), iv.get("payload").as_obj().cloned().unwrap_or_default())
    } else {
        (op.get("type").as_str().unwrap_or("").to_string(), pl.clone())
    };
    let id = op.get("entityId").as_str().unwrap_or("").to_string();
    let is_create = eff_type == "entity.create" && eff_pl.get("kind").and_then(|v| v.as_str()) == Some("Waypoint") && eff_pl.get("group").map(|v| v.is_str()).unwrap_or(false);
    let is_move = eff_type == "entity.transform" && eff_pl.get("wpIndex").map(|v| v.is_num()).unwrap_or(false);
    if !is_create && !is_move {
        return;
    }
    let branch = branch_of(op).to_string();
    if branch != MAIN && !session.branches.contains(&branch) {
        return;
    }
    if session.ops.len() > WP_STAMP_MAX_LOG {
        return;
    }
    // The waypoint ops alone, found by the index. A compacted import (admin.rs) can move a waypoint
    // only its snapshot knows, and a log index_op did not see whole has no index to trust: the whole
    // log then.
    let indexed = session.compacted_before == 0 && session.op_ids.len() == session.ops.len();
    let wps: Vec<&Value> = if indexed { session.wp_at.iter().map(|i| &session.ops[*i]).collect() } else { session.ops.iter().collect() };
    let log = lineage_among(session, &|| wps.iter().copied(), &branch, i64::MAX, 0);
    let mut group: Option<String> = if is_create { eff_pl.get("group").and_then(|g| g.as_str()).map(String::from) } else { None };
    if group.is_none() {
        for o in &log {
            let (t, oid, p) = op_effect(o);
            if t == "entity.create" && oid == id && p.get("kind").as_str() == Some("Waypoint") {
                if let Some(g) = p.get("group").as_str() {
                    group = Some(g.into());
                }
            }
        }
    }
    if group.is_none() && branch == MAIN {
        if let Some(se) = session.snapshot.as_ref().map(|s| s.get("state").get("entities").get(&id)) {
            if se.truthy() && !se.get("deleted").truthy() && se.get("kind").as_str() == Some("Waypoint") {
                if let Some(g) = se.get("group").as_str() {
                    group = Some(g.into());
                }
            }
        }
    }
    let Some(group) = group.filter(|g| json::js_len(g) <= 128) else { return };
    // Only the order is kept, not the waypoints: this runs over the log again for every op.
    let mut r = Ranks::default();
    let mut floor = 0;
    if branch == MAIN && session.compacted_before != 0 {
        if let Some(snap) = &session.snapshot {
            floor = rev_of(snap);
            for k in all_routes(snap.get("state").get("entities")).remove(&group).unwrap_or_default() {
                r.put(&k, None);
            }
        }
    }
    for o in log.into_iter().filter(|o| rev_of(o) > floor) {
        let (t, oid, p) = op_effect(o);
        r.take(t, oid, p, &group);
    }
    r.take(&eff_type, &id, &Value::Obj(eff_pl.clone()), &group);
    let Some(rank) = r.rank_of(&id) else { return };
    if wrapped {
        let mut iv = pl.get("inverse").and_then(|v| v.as_obj()).cloned().unwrap_or_default();
        let mut ip = eff_pl.clone();
        ip.set("wpIndex", rank.into());
        iv.set("payload", Value::Obj(ip));
        let mut np = pl.clone();
        np.set("inverse", Value::Obj(iv));
        op.set("payload", Value::Obj(np));
    } else {
        let mut np = pl.clone();
        np.set("wpIndex", rank.into());
        op.set("payload", Value::Obj(np));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The rules of a route as first written: read again from the state and numbered again on every
    /// op. Slow, and what every peer computes.
    fn plain_fold(st: &mut Value, op: &Value) {
        fn renumber(ents: &mut Obj, g: &str, put: Option<(&str, Option<f64>)>) {
            let mut r = all_routes(&Value::Obj(ents.clone())).remove(g).unwrap_or_default();
            r.retain(|k| Some(k.as_str()) != put.map(|p| p.0));
            if let Some((id, want)) = put {
                let at = want.filter(|w| *w >= 0.0 && w.fract() == 0.0 && (*w as usize) < r.len()).map(|w| w as usize).unwrap_or(r.len());
                r.insert(at, id.to_string());
            }
            for (i, k) in r.iter().enumerate() {
                ents.get_mut(k).unwrap().set("wpIndex", i);
            }
        }
        let (id, p) = (op.str_of("entityId").unwrap(), op.get("payload"));
        let want = p.get("wpIndex").as_f64();
        let st = st.as_obj_mut().unwrap();
        match op.str_of("type").unwrap() {
            "connection.add" => {
                let conns = st.get_mut("connections").unwrap().as_arr_mut().unwrap();
                if !conns.iter().any(|c| link_key(c) == link_key(p)) {
                    let mut c = p.clone();
                    c.set("rev", op.get("revision").clone());
                    conns.push(c);
                }
            }
            "connection.remove" => st.get_mut("connections").unwrap().as_arr_mut().unwrap().retain(|c| link_key(c) != link_key(p)),
            "mission.attribute" => {
                let (m, k) = (st.get_mut("mission").unwrap(), format!("S.{}", p.str_of("key").unwrap()));
                match p.get_opt("value") {
                    Some(v) => m.set(&k, v.clone()),
                    None => {
                        m.remove(&k);
                    }
                }
            }
            t => {
                let ents = st.get_mut("entities").unwrap().as_obj_mut().unwrap();
                let was = ents.get(id).cloned().unwrap_or(Value::Null);
                let g = was.str_of("group").map(String::from);
                let live = was.truthy() && !was.get("deleted").truthy();
                match t {
                    "entity.create" => {
                        let mut e = Obj::new().with("entityId", id).with("kind", p.get("kind").clone()).with("class", "").with("position", zero3()).with("rotation", zero3());
                        e.set("attrs", p.get_opt("attrs").cloned().unwrap_or_else(Value::obj));
                        e.set("deleted", false.into());
                        e.set("rev", op.get("revision").clone());
                        if let Some(g) = p.str_of("group") {
                            e.set("group", g.into());
                        }
                        ents.set(id, Value::Obj(e));
                        if let (Some("Waypoint"), Some(g)) = (p.str_of("kind"), p.str_of("group")) {
                            renumber(ents, g, Some((id, want)));
                        }
                    }
                    "entity.delete" if was.truthy() => {
                        let e = ents.get_mut(id).unwrap();
                        e.set("deleted", true);
                        e.set("rev", op.get("revision").clone());
                        if let (Some("Waypoint"), Some(g)) = (was.str_of("kind"), g) {
                            renumber(ents, &g, None);
                        }
                    }
                    "entity.delete" => ents.set(id, Value::Obj(Obj::new().with("entityId", id).with("deleted", true).with("rev", op.get("revision").clone()))),
                    "entity.attribute" if live => {
                        let e = ents.get_mut(id).unwrap();
                        if !e.has("attrs") {
                            e.set("attrs", Value::obj());
                        }
                        let a = e.as_obj_mut().unwrap().get_mut("attrs").unwrap();
                        match p.get_opt("value") {
                            Some(v) => a.set(p.str_of("key").unwrap(), v.clone()),
                            None => {
                                a.remove(p.str_of("key").unwrap());
                            }
                        }
                        e.set("rev", op.get("revision").clone());
                    }
                    "entity.transform" if live => {
                        ents.get_mut(id).unwrap().set("rev", op.get("revision").clone());
                        if let (Some("Waypoint"), Some(g), Some(_)) = (was.str_of("kind"), g, want.filter(|w| *w >= 0.0 && w.fract() == 0.0)) {
                            renumber(ents, &g, Some((id, want)));
                        }
                    }
                    _ => {}
                }
            }
        }
    }

    /// A fold that keeps its place gives the state the plain one gives, to the byte, wherever it
    /// starts; and the rank stamped on an op is the one the fold gives it.
    #[test]
    fn a_fold_of_many_ops_is_the_ops_one_by_one() {
        let mut x: u64 = 0;
        let mut rnd = move |n: u64| {
            x = x.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            (x >> 33) % n
        };
        for round in 0..150 {
            let mut plain = json::parse(r#"{"entities":{},"mission":{},"connections":[]}"#).unwrap();
            // Every other round starts from a version read from a file, ranks missing or repeated.
            if round % 2 == 1 {
                for i in 0..12 {
                    let mut e = json::parse(&format!(r#"{{"entityId":"e{i}","kind":"Waypoint","class":"Move","group":"g{}","deleted":false,"rev":{}}}"#, rnd(3), rnd(5))).unwrap();
                    if rnd(3) > 0 {
                        e.set("wpIndex", rnd(6) as i64);
                    }
                    plain.as_obj_mut().unwrap().get_mut("entities").unwrap().set(&format!("e{i}"), e);
                }
                let c = json::parse(r#"[{"connection":"Sync","from":"e0","to":"e1","rev":1},{"connection":"Sync","from":"e0","to":"e1","rev":2}]"#).unwrap();
                plain.set("connections", c);
            }
            let mut fast = plain.clone();
            let mut fold = Fold::default();
            let mut s = Session::new("s");
            for rev in 1..90 {
                let id = format!("e{}", rnd(18));
                let mut p = Obj::new();
                let t = match rnd(14) {
                    0..=3 => {
                        p.set("kind", if rnd(8) == 0 { "Object" } else { "Waypoint" }.into());
                        if rnd(9) > 0 {
                            p.set("group", format!("g{}", rnd(3)).into());
                        }
                        // Settings taken out before it was made again: the new ones stay.
                        if rnd(2) == 0 {
                            p.set("attrs", json::parse(&format!(r#"{{"k{}":7,"k{}":8}}"#, rnd(2), 2 + rnd(2))).unwrap());
                        }
                        "entity.create"
                    }
                    4 | 5 => "entity.delete",
                    6 | 7 => "entity.transform",
                    k @ 10..=13 => {
                        p.set("key", format!("k{}", rnd(4)).into());
                        if rnd(2) == 0 {
                            p.set("value", (rnd(9) as i64).into());
                        } else {
                            p.set("remove", true.into());
                        }
                        if k < 12 {
                            p.set("section", "S".into());
                            "mission.attribute"
                        } else {
                            "entity.attribute"
                        }
                    }
                    k => {
                        for (key, v) in [("connection", "Sync".to_string()), ("from", format!("e{}", rnd(3))), ("to", format!("e{}", rnd(3)))] {
                            p.set(key, v.into());
                        }
                        if k == 8 { "connection.add" } else { "connection.remove" }
                    }
                };
                if t.starts_with("entity.") && t != "entity.attribute" && rnd(4) > 0 {
                    p.set("wpIndex", Value::Num([0.0, 1.0, 2.0, 5.0, 40.0, -1.0, 1.5][rnd(7) as usize]));
                }
                let mut op = Value::Obj(Obj::new().with("revision", rev as i64).with("type", t).with("entityId", if t.starts_with("entity.") { id.as_str() } else { "connection" }).with("payload", p));
                if round % 2 == 0 {
                    let sent = op.clone();
                    stamp_waypoint_rank(&s, &mut op);
                    let mut after = plain.clone();
                    plain_fold(&mut after, &sent);
                    let e = after.get("entities").get(&id);
                    let asks = sent.get("payload").get("wpIndex").as_f64().map(|w| w >= 0.0 && w.fract() == 0.0).unwrap_or(false);
                    // A move that asks for no place keeps the waypoint's own, gap or not.
                    if op != sent && (asks || t == "entity.create") {
                        assert_eq!(op.get("payload").get("wpIndex"), e.get("wpIndex"), "round {round}, r{rev}: {}", json::stringify(&sent));
                    } else if t == "entity.create" && e.str_of("kind") == Some("Waypoint") && e.str_of("group").is_some() {
                        assert_eq!(sent.get("payload").get("wpIndex"), e.get("wpIndex"), "round {round}, r{rev}: not stamped");
                    }
                    s.ops.push(op.clone());
                }
                plain_fold(&mut plain, &op);
                fold.apply(&mut fast, &op);
                // Finished and taken up again now and then, as a version and the ops after it.
                if rnd(20) == 0 {
                    std::mem::take(&mut fold).finish(&mut fast);
                    assert_eq!(json::stringify(&fast), json::stringify(&plain), "round {round}, r{rev}");
                }
            }
            fold.finish(&mut fast);
            assert_eq!(json::stringify(&fast), json::stringify(&plain), "round {round}");
        }
    }
    #[test]
    fn milli_and_djb2() {
        assert_eq!(milli(1.0), "1000");
        assert_eq!(milli(-0.0001), "0");
        assert_eq!(milli(-1.5), "-1500");
        assert_eq!(milli(0.1), "100");
        assert_eq!(milli(1234.5678), "1234568");
        assert_eq!(djb2(""), "00001505");
        assert_eq!(snapshot_at(0.0), "1970-01-01 00:00");
    }

    /// Vector parts that are not plain numbers read as JavaScript's Number() reads them: the expected
    /// lines are server/src/snapshots.ts entityLine on the same entities.
    #[test]
    fn digest_lines_read_numbers_like_node() {
        let e = |p: &str| json::parse(&format!(r#"{{"kind":"Object","class":"B_Soldier_F","position":{p},"rotation":[0,0,0]}}"#)).unwrap();
        assert_eq!(entity_line("u1", &e(r#"["0x10"," 2 ",".5"]"#), None, false), "u1|Object|B_Soldier_F|16000,2000,500|0,0,0|");
        assert_eq!(entity_line("u1", &e(r#"["0x10"," 2 ",".5"]"#), None, false), entity_line("u1", &e("[16,2,0.5]"), None, false));
        assert_eq!(entity_line("u1", &e(r#"["infinity",0,0]"#), None, true), "u1|Object|B_Soldier_F|NaN,0,0|0,0,0|");
        assert_eq!(entity_line("u1", &e(r#"["0x10",[3],"1e1"]"#), None, true), "u1|Object|B_Soldier_F|16000,3000,10000|0,0,0|");
    }

    fn create(id: &str, rev: i64) -> Value {
        json::parse(&format!(
            r#"{{"operationId":"op_{id}","sessionId":"sess_dl_unit","revision":{rev},"entityId":"{id}","baseRevision":0,"type":"entity.create","payload":{{"kind":"Object","class":"B_Soldier_F","position":[{rev},0,0]}},"timestamp":0}}"#
        ))
        .unwrap()
    }

    /// A small fixed sequence, the same on every run.
    fn rnd(seed: &mut u64) -> usize {
        *seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        (*seed >> 33) as usize
    }

    /// Ranks read from the waypoint ops alone are those read from the whole log: two groups on two
    /// branches, with moves, deletes, undos of deletes, and other entities in between.
    #[test]
    fn waypoint_ranks_do_not_depend_on_the_index() {
        let mut s = Session::new("sess_wp_unit");
        s.branches.set("work", crate::session::Branch { name: "work".into(), parent: MAIN.into(), base: 150, ..Default::default() });
        let mut seed = 5;
        let (mut stamped, mut skipped) = (0, 0);
        for rev in 1..700i64 {
            let id = format!("w{}", rnd(&mut seed) % 24);
            let g = rnd(&mut seed) % 2;
            let at = rnd(&mut seed) % 14;
            let create = format!(r#"{{"kind":"Waypoint","class":"MOVE","group":"g{g}","wpIndex":{at},"position":[{rev},0,0]}}"#);
            let (id, t, payload) = match rnd(&mut seed) % 8 {
                0 | 1 => (id, "entity.create", create),
                2 => (id, "entity.delete", "{}".into()),
                3 => (id, "undo.inverse", format!(r#"{{"inverse":{{"type":"entity.create","payload":{create}}}}}"#)),
                4 => (format!("e{at}"), "entity.create", r#"{"kind":"Object","class":"B_Soldier_F"}"#.into()),
                5 => (format!("e{at}"), "entity.transform", r#"{"position":[1,2,3],"wpIndex":1}"#.into()),
                _ => (id, "entity.transform", format!(r#"{{"wpIndex":{at}}}"#)),
            };
            let branch = if rev > 150 && rnd(&mut seed) % 2 == 0 { r#","branch":"work""# } else { "" };
            let raw = json::parse(&format!(r#"{{"operationId":"op_{rev}","revision":{rev},"entityId":"{id}","type":"{t}","payload":{payload}{branch}}}"#)).unwrap();
            let (mut op, mut whole) = (raw.clone(), raw.clone());
            stamp_waypoint_rank(&s, &mut op);
            // The same with every op listed: the whole log is read.
            let known = std::mem::replace(&mut s.wp_at, (0..s.ops.len()).collect());
            stamp_waypoint_rank(&s, &mut whole);
            s.wp_at = known;
            assert_eq!(op.to_json(), whole.to_json(), "revision {rev}");
            stamped += (op.to_json() != raw.to_json()) as usize;
            crate::operations::index_op(&mut s, &op);
            s.ops.push(op);
            skipped = s.ops.len() - s.wp_at.len();
        }
        assert!(stamped > 20 && skipped > 100, "{stamped} ranks changed, {skipped} ops not looked at");
    }

    /// tests/data_loss_guards.test.ts autoGuards, on this side.
    #[test]
    fn auto_snapshot_guards_and_pruning() {
        let mut s = Session::new("sess_dl_unit");
        let t0 = 1_000_000.0;
        assert!(build_auto_snapshot(&mut s, 120000.0, t0).is_none(), "none before the seed");
        s.ops.push(create("e1", 1));
        s.revision = 1;
        let a1 = build_auto_snapshot(&mut s, 120000.0, t0).expect("first automatic snapshot");
        assert_eq!(a1.str_of("label"), Some("auto"));
        s.ops.push(create("e2", 2));
        s.revision = 2;
        assert!(build_auto_snapshot(&mut s, 120000.0, t0 + 60000.0).is_none(), "rate-limited");
        assert!(build_auto_snapshot(&mut s, 120000.0, t0 + 130000.0).is_some(), "changed state after the gap");
        assert!(build_auto_snapshot(&mut s, 120000.0, t0 + 400000.0).is_none(), "same digest as the previous one");
        for i in 0..12 {
            build_snapshot(&mut s, &format!("named {i}"), None);
        }
        for i in 0..11 {
            build_snapshot(&mut s, if i % 2 == 1 { "pre-restore" } else { "auto" }, None);
        }
        build_snapshot(&mut s, "pre-replace: Op Longshot", None);
        let named = s.snapshots.iter().filter(|x| !is_server_snapshot(label_of(x))).count();
        let server = s.snapshots.iter().filter(|x| is_server_snapshot(label_of(x))).count();
        assert_eq!(named, 12, "every named version kept");
        assert_eq!(server, 10, "server-made capped at 10");
        assert_eq!(s.snapshots.last().unwrap().str_of("label"), Some("pre-replace: Op Longshot"));
        assert!(!is_server_snapshot("manual") && !is_server_snapshot("admin") && is_server_snapshot(""));
        assert!(is_server_snapshot("test-start") && is_server_snapshot("test-autosave"));
        let st = json::parse(r#"{"entities":{"a":{"kind":"Object"},"b":{"kind":"Object","deleted":true}}}"#).unwrap();
        assert_eq!(live_count(&st), 1);
    }
}

pub fn rev_field(sn: &Value) -> i64 {
    sn.get("revision").as_f64().map(|x| x as i64).unwrap_or(0)
}
