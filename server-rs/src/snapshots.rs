//! The fold: ops into a mission state, the one model every other part reads (branches, versions,
//! trees, diffs). Also the 0.6 version ring, the convergence digest and the authoritative waypoint
//! rank. A port of server/src/snapshots.ts; the digest must also match what SQF computes in Eden,
//! so read the digest notes below before touching a number format.

use crate::json::{self, js_sort, Obj, Value};
use crate::limits::now_ms;
use crate::protocol::forbidden_key;
use crate::session::{branch_of, rev_of, Session, MAIN};
use std::cmp::Ordering;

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

fn num_or_nan(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

fn route_cmp(a: &Value, b: &Value) -> Ordering {
    let d = num_or_nan(a.get("wpIndex")) - num_or_nan(b.get("wpIndex"));
    let d = if d != 0.0 && !d.is_nan() { d } else { num_or_nan(a.get("rev")) - num_or_nan(b.get("rev")) };
    if d.is_nan() || d == 0.0 {
        Ordering::Equal
    } else if d < 0.0 {
        Ordering::Less
    } else {
        Ordering::Greater
    }
}

fn route_ids(ents: &Obj, group: &str, skip: Option<&str>) -> Vec<String> {
    let mut route: Vec<(String, Value)> = Vec::new();
    for (k, e) in ents.iter() {
        if e.is_obj() && !e.get("deleted").truthy() && e.get("kind").as_str() == Some("Waypoint") && e.get("group").as_str() == Some(group) && Some(k.as_str()) != skip {
            route.push((k.clone(), e.clone()));
        }
    }
    route.sort_by(|a, b| route_cmp(&a.1, &b.1));
    route.into_iter().map(|(k, _)| k).collect()
}

fn place_waypoint(ents: &mut Obj, id: &str, group: &str, want: Option<&Value>) {
    let mut route = route_ids(ents, group, Some(id));
    let at = match want {
        Some(Value::Num(n)) if n.fract() == 0.0 && *n >= 0.0 && (*n as usize) < route.len() => *n as usize,
        _ => route.len(),
    };
    route.insert(at, id.to_string());
    for (i, k) in route.iter().enumerate() {
        if let Some(e) = ents.get_mut(k) {
            e.set("wpIndex", i);
        }
    }
}

fn renumber_route(ents: &mut Obj, group: &str) {
    let route = route_ids(ents, group, None);
    for (i, k) in route.iter().enumerate() {
        if let Some(e) = ents.get_mut(k) {
            e.set("wpIndex", i);
        }
    }
}

fn payload_obj(op: &Value) -> Obj {
    op.get("payload").as_obj().cloned().unwrap_or_default()
}

pub fn apply_op(state: &mut Value, op: &Value) {
    apply_op_mode(state, op, false)
}

/// `legacy`: the fold as it was before 0.5.0, where `entity.type` left `class` alone. Only
/// digest_legacy_ops uses it, to check an archive's headDigest written by an older server.
fn apply_op_mode(state: &mut Value, op: &Value, legacy: bool) {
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
            ents.set(&id, Value::Obj(e));
            if wp {
                if let Some(g) = group {
                    place_waypoint(ents, &id, &g, p.get("wpIndex"));
                }
            }
        }
        "entity.delete" => {
            let ents = state.as_obj_mut().unwrap().get_mut("entities").unwrap().as_obj_mut().unwrap();
            match ents.get_mut(&id) {
                Some(e) if e.truthy() => {
                    e.set("deleted", true);
                    e.set("rev", rev);
                    if e.get("kind").as_str() == Some("Waypoint") {
                        if let Some(g) = e.get("group").as_str().map(String::from) {
                            renumber_route(ents, &g);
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
                        place_waypoint(ents, &id, &g, p.get("wpIndex"));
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
            if p.get("remove").and_then(|v| v.as_bool()) == Some(true) {
                attrs.remove(k);
            } else {
                match p.get("value") {
                    Some(v) => attrs.set(k, v.clone()),
                    None => attrs.set(k, Value::Null),
                }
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
            let same = |c: &Value| c.get("connection") == &pv("connection") && c.get("from") == &pv("from") && c.get("to") == &pv("to");
            if !conns.iter().any(same) {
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
            conns.retain(|c| !(c.get("connection") == &pv("connection") && c.get("from") == &pv("from") && c.get("to") == &pv("to")));
        }
        "mission.attribute" => {
            let key = format!("{}.{}", pv("section").as_str().unwrap_or("Scenario"), js_text(p.get("key")));
            let mission = state.as_obj_mut().unwrap().get_mut("mission").unwrap();
            match p.get("value") {
                Some(v) => mission.set(&key, v.clone()),
                None => {
                    mission.remove(&key);
                }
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
                    apply_op_mode(state, &Value::Obj(o), legacy);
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
    for op in ops {
        if rev_of(op) > from {
            apply_op(&mut st, op);
        }
    }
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

/// The connections as the digest sees them: each `type|from|to` line with its three parts, in the
/// digest's order. canonical_state and the heal's link pages both read this, so a link the whole
/// digest counts is always one a heal can see.
pub fn link_rows(state: &Value) -> Vec<(String, [String; 3])> {
    let mut c: Vec<(String, [String; 3])> = state
        .get("connections")
        .as_arr()
        .map(|a| {
            a.iter()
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
    let ents = state.get("entities");
    let mut ids: Vec<String> = ents.as_obj().map(|o| o.key_list()).unwrap_or_default();
    js_sort(&mut ids);
    let parts: Vec<String> = ids.iter().filter(|id| in_digest(ents.get(id))).map(|id| entity_line(id, ents.get(id), only, false)).collect();
    format!("{}#{}", parts.join(";"), conn_lines(state).join(";"))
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
    for op in ops {
        if rev_of(op) > 0 {
            apply_op_mode(&mut st, op, true);
        }
    }
    let ents = st.get("entities");
    let mut ids: Vec<String> = ents.as_obj().map(|o| o.key_list()).unwrap_or_default();
    js_sort(&mut ids);
    let parts: Vec<String> = ids
        .iter()
        .filter(|id| ents.get(id).truthy() && !ents.get(id).get("deleted").truthy())
        .map(|id| entity_line(id, ents.get(id), None, true))
        .collect();
    djb2(&format!("{}#{}", parts.join(";"), conn_lines(&st).join(";")))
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
    if name == MAIN || d > 40 {
        return session.ops.iter().filter(|o| is_main_op(o) && rev_of(o) <= limit).collect();
    }
    let Some(br) = session.branches.get(name) else { return vec![] };
    let parent = if !br.parent.is_empty() && br.parent != name { br.parent.as_str() } else { MAIN };
    let parent = if session.branches.contains(parent) { parent } else { MAIN };
    let mut up = lineage_refs(session, parent, br.base.min(limit), d + 1);
    up.extend(session.ops.iter().filter(|o| o.get("branch").as_str() == Some(name) && rev_of(o) <= limit));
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
    for op in &session.ops {
        let r = rev_of(op);
        if r > floor && r <= rev && is_main_op(op) {
            apply_op(&mut state, op);
        }
    }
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
    let log = lineage_refs(session, &branch, i64::MAX, 0);
    fn unwrap(o: &Value) -> (String, String, Obj) {
        let id = o.get("entityId").as_str().unwrap_or("").to_string();
        if o.get("type").as_str() == Some("undo.inverse") {
            if let Some(iv) = o.get("payload").get("inverse").as_obj() {
                return (
                    iv.get("type").and_then(|t| t.as_str()).unwrap_or("").to_string(),
                    id,
                    iv.get("payload").and_then(|p| p.as_obj()).cloned().unwrap_or_default(),
                );
            }
        }
        (o.get("type").as_str().unwrap_or("").to_string(), id, o.get("payload").as_obj().cloned().unwrap_or_default())
    }
    let mut group: Option<String> = if is_create { eff_pl.get("group").and_then(|g| g.as_str()).map(String::from) } else { None };
    if group.is_none() {
        for o in &log {
            let (t, oid, p) = unwrap(o);
            if t == "entity.create" && oid == id && p.get("kind").and_then(|v| v.as_str()) == Some("Waypoint") {
                if let Some(g) = p.get("group").and_then(|v| v.as_str()) {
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
    let Some(group) = group else { return };
    let mut st = empty_state();
    let mut ids = std::collections::HashSet::new();
    let mut floor = 0;
    if branch == MAIN && session.compacted_before != 0 {
        if let Some(snap) = &session.snapshot {
            floor = rev_of(snap);
            if let Some(be) = snap.get("state").get("entities").as_obj() {
                let ents = st.as_obj_mut().unwrap().get_mut("entities").unwrap().as_obj_mut().unwrap();
                for (k, e) in be.iter() {
                    if e.truthy() && !e.get("deleted").truthy() && e.get("kind").as_str() == Some("Waypoint") && e.get("group").as_str() == Some(group.as_str()) {
                        ents.set(k, e.clone());
                        ids.insert(k.clone());
                    }
                }
            }
        }
    }
    for o in &log {
        if rev_of(o) <= floor {
            continue;
        }
        let (t, oid, p) = unwrap(o);
        if t == "entity.create" && p.get("kind").and_then(|v| v.as_str()) == Some("Waypoint") && p.get("group").and_then(|v| v.as_str()) == Some(group.as_str()) {
            ids.insert(oid);
            apply_op(&mut st, o);
        } else if (t == "entity.delete" || t == "entity.transform") && ids.contains(&oid) {
            apply_op(&mut st, o);
        }
    }
    apply_op(&mut st, op);
    let e = st.get("entities").get(&id);
    if !e.truthy() || e.get("deleted").truthy() || !e.get("wpIndex").is_num() {
        return;
    }
    let rank = e.get("wpIndex").clone();
    if wrapped {
        let mut iv = pl.get("inverse").and_then(|v| v.as_obj()).cloned().unwrap_or_default();
        let mut ip = eff_pl.clone();
        ip.set("wpIndex", rank);
        iv.set("payload", Value::Obj(ip));
        let mut np = pl.clone();
        np.set("inverse", Value::Obj(iv));
        op.set("payload", Value::Obj(np));
    } else {
        let mut np = pl.clone();
        np.set("wpIndex", rank);
        op.set("payload", Value::Obj(np));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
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
