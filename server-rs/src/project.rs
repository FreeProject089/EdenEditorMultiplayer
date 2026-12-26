//! Projects (docs/PROJECTS.md): canonical JSON, hash chains, content-addressed objects, trees,
//! the commit DAG with its best common ancestors, the key-level three-way merge, and the project
//! folder on disk (`<data>/projects/<projectId>/`). Pure logic and file access; the server wires it
//! (`projh.rs`). The op log itself (`log.jsonl`) is written by `store.rs` like any session log.

use crate::crypto::{hex, sha256};
use crate::json::{self, Obj, Value};
use crate::omap::OMap;
use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};
use std::io::Write;
use std::path::{Path, PathBuf};

// The limits of docs/PROJECTS.md section 14, with the error a member gets past each one. Every
// replica holds the same history, so a project that grows without bound grows on every member's disk.
/// Commits per project, checkpoints excluded (`commit-quota`).
pub const MAX_COMMITS: usize = 5000;
/// Checkpoints per branch; a ring, the oldest goes.
pub const MAX_CHECKPOINTS: usize = 20;
/// Commits in one push (`push-too-large`).
pub const MAX_PUSH: usize = 200;
/// One tree object (`object-too-large`).
pub const MAX_TREE_BYTES: usize = 24 * 1024 * 1024;
/// All objects of a project (`object-quota`).
pub const MAX_OBJECT_BYTES_TOTAL: u64 = 1024 * 1024 * 1024;
/// Raw bytes per `replica.page`; one longer line is sent as a page of its own.
pub const PAGE_RAW: usize = 128 * 1024;
/// Chunk size of `object.data` and `replica.meta` parts.
pub const CHUNK: usize = 256 * 1024;
/// Personal branches per member (`too-many-branches`).
pub const MAX_PERSONAL: usize = 4;
/// Commit message length in characters; longer is cut, not refused.
pub const MESSAGE_MAX: usize = 200;

/// JavaScript compares strings by UTF-16 unit, not by code point, and the two orders differ above
/// U+FFFF. Every id and chain the Node server and the replicas compute depends on this order.
fn utf16_cmp(a: &str, b: &str) -> Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}

/// Canonical JSON: keys sorted by UTF-16 code unit, no whitespace, leaves as `JSON.stringify`.
pub fn cjson(v: &Value) -> String {
    let mut out = String::new();
    cjson_into(v, &mut out);
    out
}

fn cjson_into(v: &Value, out: &mut String) {
    match v {
        Value::Arr(a) => {
            out.push('[');
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                cjson_into(x, out);
            }
            out.push(']');
        }
        Value::Obj(o) => {
            let mut keys: Vec<&String> = o.keys().collect();
            keys.sort_by(|a, b| utf16_cmp(a, b));
            out.push('{');
            for (i, k) in keys.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                out.push_str(&json::quote(k));
                out.push(':');
                cjson_into(o.get(k).unwrap(), out);
            }
            out.push('}');
        }
        other => out.push_str(&json::stringify(other)),
    }
}

pub fn sha_hex(b: &[u8]) -> String {
    hex(&sha256(b))
}

pub fn is_hex64(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

pub fn genesis(pid: &str) -> String {
    sha_hex(format!("eem-project-v2|{}", pid).as_bytes())
}

pub fn commits_genesis(pid: &str) -> String {
    sha_hex(format!("eem-commits-v2|{}", pid).as_bytes())
}

/// `line` must be the exact bytes of the stored line, newline excluded. Re-serialising the op first
/// can change a number or a key order, and then every later chain differs from the replicas'.
pub fn chain_next(prev: &str, line: &str) -> String {
    let mut s = String::with_capacity(prev.len() + 1 + line.len());
    s.push_str(prev);
    s.push('|');
    s.push_str(line);
    sha_hex(s.as_bytes())
}

pub fn commit_id(c: &Value) -> String {
    let mut o = c.as_obj().cloned().unwrap_or_default();
    o.remove("id");
    sha_hex(cjson(&Value::Obj(o)).as_bytes())
}

pub fn valid_project_id(s: &str) -> bool {
    s.len() == 20 && s.starts_with("prj_") && s[4..].bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

pub fn new_project_id() -> String {
    format!("prj_{}", crate::sys::random_hex(8))
}

fn zero3() -> Value {
    Value::Arr(vec![Value::Num(0.0), Value::Num(0.0), Value::Num(0.0)])
}

const OPT_STR: [&str; 5] = ["group", "mod", "objectType", "logicType", "waypointType"];
const OPT_NUM: [&str; 2] = ["wpIndex", "scale"];

/// A folded state as a tree (section 4): live entities only, no bookkeeping, sorted connections.
pub fn tree_of(state: &Value, world: &str) -> Value {
    let mut ents = Obj::new();
    if let Some(src) = state.get("entities").as_obj() {
        let mut ids: Vec<&String> = src.keys().collect();
        ids.sort_by(|a, b| utf16_cmp(a, b));
        for id in ids {
            let e = src.get(id).unwrap();
            if !e.is_obj() || e.get("deleted").truthy() {
                continue;
            }
            let mut t = Obj::new()
                .with("kind", e.get("kind").as_str().filter(|s| !s.is_empty()).unwrap_or("Object"))
                .with("class", e.get("class").as_str().unwrap_or(""))
                .with("position", if e.get("position").is_arr() { e.get("position").clone() } else { zero3() })
                .with("rotation", if e.get("rotation").is_arr() { e.get("rotation").clone() } else { zero3() })
                .with("attrs", e.get("attrs").as_obj().cloned().unwrap_or_default());
            for k in OPT_STR {
                if let Some(v) = e.get(k).as_str() {
                    t.set(k, v.into());
                }
            }
            for k in OPT_NUM {
                if e.get(k).is_num() {
                    t.set(k, e.get(k).clone());
                }
            }
            ents.set(id, Value::Obj(t));
        }
    }
    let mut conns: Vec<(String, Value)> = Vec::new();
    // Every version and checkpoint builds a tree, under the state lock: no walk per link.
    let mut seen = std::collections::HashSet::new();
    if let Some(cs) = state.get("connections").as_arr() {
        for c in cs {
            let parts: Vec<String> = ["connection", "from", "to"].iter().map(|k| json::js_string_or_empty(c.get(k))).collect();
            let key = parts.join("|");
            if !seen.insert(key.clone()) {
                continue;
            }
            conns.push((key, Value::Arr(parts.into_iter().map(Value::from).collect())));
        }
    }
    conns.sort_by(|a, b| utf16_cmp(&a.0, &b.0));
    Value::Obj(
        Obj::new()
            .with("v", 1)
            .with("world", world)
            .with("entities", ents)
            .with("connections", Value::Arr(conns.into_iter().map(|(_, v)| v).collect()))
            .with("mission", state.get("mission").as_obj().cloned().unwrap_or_default()),
    )
}

/// The folded-state form of a tree (for diffs and the ops that reach it).
pub fn state_of_tree(t: &Value) -> Value {
    let mut ents = Obj::new();
    if let Some(src) = t.get("entities").as_obj() {
        for (id, e) in src.iter() {
            let mut o = e.as_obj().cloned().unwrap_or_default();
            o.set("entityId", id.as_str().into());
            o.set("deleted", false.into());
            ents.set(id, Value::Obj(o));
        }
    }
    let mut conns = Vec::new();
    if let Some(cs) = t.get("connections").as_arr() {
        for c in cs {
            let a = c.as_arr().cloned().unwrap_or_default();
            let g = |i: usize| a.get(i).cloned().unwrap_or(Value::Null);
            conns.push(Value::Obj(Obj::new().with("connection", g(0)).with("from", g(1)).with("to", g(2))));
        }
    }
    let mut st = Obj::new().with("entities", ents).with("mission", t.get("mission").as_obj().cloned().unwrap_or_default());
    if !conns.is_empty() {
        st.set("connections", Value::Arr(conns));
    }
    Value::Obj(st)
}

pub fn empty_tree(world: &str) -> Value {
    tree_of(&crate::snapshots::empty_state(), world)
}

/// Shape check of a tree received from a member (push). A pushed tree is untrusted: it later becomes
/// a folded state and then ops, so ids are held to 128 UTF-16 units and kept off the forbidden
/// names (`__proto__` and friends), and vectors must be three finite numbers.
pub fn tree_ok(t: &Value) -> bool {
    if t.get("v").as_int() != Some(1) || !t.get("world").is_str() || !t.get("entities").is_obj() || !t.get("connections").is_arr() || !t.get("mission").is_obj() {
        return false;
    }
    for (id, e) in t.get("entities").as_obj().unwrap().iter() {
        if id.is_empty() || json::js_len(id) > 128 || crate::protocol::forbidden_key(id) || !e.is_obj() || !e.get("kind").is_str() || !e.get("class").is_str() || !e.get("attrs").is_obj() {
            return false;
        }
        for k in ["position", "rotation"] {
            match e.get(k).as_arr() {
                Some(a) if a.len() == 3 && a.iter().all(|n| n.as_f64().map(|x| x.is_finite()).unwrap_or(false)) => {}
                _ => return false,
            }
        }
    }
    t.get("connections").as_arr().unwrap().iter().all(|c| c.as_arr().map(|a| a.len() == 3 && a.iter().all(|x| x.is_str())).unwrap_or(false))
}

pub fn table_ok(t: &Value) -> bool {
    if t.get("v").as_int() != Some(1) || !t.get("files").is_obj() {
        return false;
    }
    t.get("files").as_obj().unwrap().iter().all(|(k, f)| {
        let p = f.get("path").as_str().unwrap_or("");
        !k.is_empty() && crate::mfiles::validate_path(p).is_ok() && f.get("sha256").as_str().map(is_hex64).unwrap_or(false) && f.get("size").is_num()
    })
}

#[derive(Clone, Debug, PartialEq)]
enum KeyInfo {
    Exist(String),
    Class(String),
    Field(String, String),
    Attr(String, String),
    Conn(Value),
    Mission(String),
}

impl KeyInfo {
    fn entity(&self) -> Option<&str> {
        match self {
            KeyInfo::Exist(i) | KeyInfo::Class(i) | KeyInfo::Field(i, _) | KeyInfo::Attr(i, _) => Some(i),
            _ => None,
        }
    }
}

const CLASS_FIELDS: [&str; 5] = ["kind", "class", "objectType", "logicType", "waypointType"];
const PLAIN_FIELDS: [&str; 6] = ["position", "rotation", "scale", "group", "wpIndex", "mod"];

type KeyMap = HashMap<String, (KeyInfo, Value, String)>;

fn put(m: &mut KeyMap, k: String, info: KeyInfo, v: Value) {
    let c = cjson(&v);
    m.insert(k, (info, v, c));
}

fn keys_of(t: &Value) -> KeyMap {
    let mut m = KeyMap::new();
    if let Some(ents) = t.get("entities").as_obj() {
        for (id, e) in ents.iter() {
            put(&mut m, format!("e:{}", id), KeyInfo::Exist(id.clone()), Value::from("live"));
            let cls = Value::Arr(CLASS_FIELDS.iter().map(|f| e.get_opt(f).cloned().unwrap_or(Value::Null)).collect());
            put(&mut m, format!("e:{}:class", id), KeyInfo::Class(id.clone()), cls);
            for f in PLAIN_FIELDS {
                if let Some(v) = e.get_opt(f) {
                    put(&mut m, format!("e:{}:{}", id, f), KeyInfo::Field(id.clone(), f.to_string()), v.clone());
                }
            }
            if let Some(a) = e.get("attrs").as_obj() {
                for (k, v) in a.iter() {
                    put(&mut m, format!("e:{}:a:{}", id, k), KeyInfo::Attr(id.clone(), k.clone()), v.clone());
                }
            }
        }
    }
    if let Some(cs) = t.get("connections").as_arr() {
        for c in cs {
            let parts: Vec<String> = c.as_arr().map(|a| a.iter().map(json::js_string_or_empty).collect()).unwrap_or_default();
            put(&mut m, format!("c:{}", parts.join("|")), KeyInfo::Conn(c.clone()), Value::from("present"));
        }
    }
    if let Some(ms) = t.get("mission").as_obj() {
        for (k, v) in ms.iter() {
            put(&mut m, format!("m:{}", k), KeyInfo::Mission(k.clone()), v.clone());
        }
    }
    m
}

#[derive(Default, Clone)]
pub struct Resolve3 {
    pub by_key: HashMap<String, String>,
    pub by_id: HashMap<String, String>,
    pub by_kind: HashMap<String, String>,
}

pub fn parse_resolve(v: &Value) -> Resolve3 {
    let mut r = Resolve3::default();
    for (f, out) in [("byKey", &mut r.by_key), ("byId", &mut r.by_id), ("byKind", &mut r.by_kind)] {
        let Some(m) = v.get(f).as_obj() else { continue };
        for (k, side) in m.iter().take(5000) {
            let l = json::js_len(k);
            if l == 0 || l > 300 {
                continue;
            }
            if let Some(s) = side.as_str().filter(|s| *s == "ours" || *s == "theirs") {
                out.insert(k.clone(), s.to_string());
            }
        }
    }
    r
}

pub struct TreeMerge {
    pub tree: Value,
    pub conflicts: Vec<Value>,
    pub unresolved: usize,
    pub dropped: Vec<Value>,
}

/// Distinct entities over three trees (the merge size cap).
pub fn merge_size(base: &Value, ours: &Value, theirs: &Value) -> usize {
    let mut ids: HashSet<&String> = HashSet::new();
    for t in [base, ours, theirs] {
        if let Some(o) = t.get("entities").as_obj() {
            ids.extend(o.keys());
        }
    }
    ids.len()
}

fn short_text(v: Option<&Value>) -> String {
    match v {
        None => "(absent)".into(),
        Some(Value::Str(s)) => json::js_slice_to(s, 40).to_string(),
        Some(v) => json::js_slice_to(&json::stringify(v), 40).to_string(),
    }
}

/// docs/PROJECTS.md 7.2. `strategy`: "fail" | "ours" | "theirs".
pub fn merge_trees(base: &Value, ours: &Value, theirs: &Value, strategy: &str, resolve: &Resolve3, world: &str) -> TreeMerge {
    let kb = keys_of(base);
    let ko = keys_of(ours);
    let kt = keys_of(theirs);
    let ent = |t: &Value, id: &str| t.get("entities").get(id).clone();
    let kind_of = |info: &KeyInfo| -> String {
        match info {
            KeyInfo::Mission(_) => "mission".into(),
            KeyInfo::Conn(_) => "connection".into(),
            _ => {
                let id = info.entity().unwrap_or("");
                for t in [ours, theirs, base] {
                    let e = ent(t, id);
                    if e.is_obj() {
                        return e.get("kind").as_str().unwrap_or("Object").to_string();
                    }
                }
                "Object".into()
            }
        }
    };
    let pick = |k: &str, info: &KeyInfo| -> String {
        if let Some(s) = resolve.by_key.get(k) {
            return s.clone();
        }
        let id = match info {
            KeyInfo::Mission(m) => format!("mission:{}", m),
            KeyInfo::Conn(_) => k[2..].to_string(),
            _ => info.entity().unwrap_or("").to_string(),
        };
        if let Some(s) = resolve.by_id.get(&id) {
            return s.clone();
        }
        if let Some(s) = resolve.by_kind.get(&kind_of(info)) {
            return s.clone();
        }
        strategy.to_string()
    };
    let mut out: KeyMap = KeyMap::new();
    let mut conflicts: Vec<Value> = Vec::new();
    let mut unresolved = 0usize;
    let row = |key: &str, info: &KeyInfo, b: Option<&Value>, o: Option<&Value>, t: Option<&Value>, res: &str| -> Value {
        let (kind, id, field) = match info {
            KeyInfo::Mission(m) => ("mission", m.clone(), String::new()),
            KeyInfo::Conn(_) => ("connection", key[2..].to_string(), String::new()),
            KeyInfo::Exist(i) => ("entity", i.clone(), String::new()),
            KeyInfo::Class(i) => ("entity", i.clone(), "class".to_string()),
            KeyInfo::Field(i, f) => ("entity", i.clone(), f.clone()),
            KeyInfo::Attr(i, a) => ("entity", i.clone(), format!("a:{}", a)),
        };
        let what = if field.is_empty() { id.clone() } else { format!("{} of {}", field, id) };
        let text = format!("{}: base {}, ours {}, theirs {} ({})", what, short_text(b), short_text(o), short_text(t), res);
        let mut r = Obj::new()
            .with("key", key)
            .with("kind", kind)
            .with("id", id.as_str())
            .with("field", field.as_str())
            .with("base", b.cloned().unwrap_or(Value::Null))
            .with("ours", o.cloned().unwrap_or(Value::Null))
            .with("theirs", t.cloned().unwrap_or(Value::Null))
            .with("resolution", res)
            .with("text", text);
        if kind == "entity" {
            r.set("ekind", kind_of(info).into());
        }
        Value::Obj(r)
    };
    // Existence first: delete against modify is one conflict on e:<id>.
    let mut ids: Vec<String> = Vec::new();
    {
        let mut seen = HashSet::new();
        for t in [base, ours, theirs] {
            if let Some(o) = t.get("entities").as_obj() {
                for k in o.keys() {
                    if seen.insert(k.clone()) {
                        ids.push(k.clone());
                    }
                }
            }
        }
    }
    ids.sort();
    // Each side's keys by entity, gathered once: looked up in the whole map per entity, a merge of
    // 3000 units took 14 s and was refused as too slow.
    fn by_entity(m: &KeyMap) -> HashMap<&str, Vec<(&String, &String)>> {
        let mut out: HashMap<&str, Vec<(&String, &String)>> = HashMap::new();
        for (k, (info, _, c)) in m.iter().filter(|(_, v)| !matches!(v.0, KeyInfo::Exist(_))) {
            if let Some(id) = info.entity() {
                out.entry(id).or_default().push((k, c));
            }
        }
        out.values_mut().for_each(|v| v.sort());
        out
    }
    let (eb, eo, et) = (by_entity(&kb), by_entity(&ko), by_entity(&kt));
    let mut settled: HashSet<String> = HashSet::new();
    for id in &ids {
        let ek = format!("e:{}", id);
        let (in_b, in_o, in_t) = (kb.contains_key(&ek), ko.contains_key(&ek), kt.contains_key(&ek));
        if !in_b {
            continue;
        }
        let id_s = id.as_str();
        let o_ch = eb.get(id_s) != eo.get(id_s);
        let t_ch = eb.get(id_s) != et.get(id_s);
        if (!in_o && in_t && t_ch) || (!in_t && in_o && o_ch) {
            let info = KeyInfo::Exist(id.clone());
            let side = pick(&ek, &info);
            let res = if side == "ours" || side == "theirs" { side.clone() } else { "unresolved".to_string() };
            if res == "unresolved" {
                unresolved += 1;
            }
            let (vb, vo, vt) = (ent(base, id), ent(ours, id), ent(theirs, id));
            let f = |e: &Value| if e.is_obj() { Some(e.clone()) } else { None };
            conflicts.push(row(&ek, &info, f(&vb).as_ref(), f(&vo).as_ref(), f(&vt).as_ref(), &res));
            let (src, keys) = if side == "theirs" { (&kt, &et) } else { (&ko, &eo) };
            for k in keys.get(id_s).into_iter().flatten().map(|x| x.0).chain([&ek]) {
                if let Some(v) = src.get(k) {
                    out.insert(k.clone(), v.clone());
                }
            }
            settled.insert(id.clone());
        } else if !in_o || !in_t {
            settled.insert(id.clone());
        }
    }
    let mut all: Vec<&String> = kb.keys().chain(ko.keys()).chain(kt.keys()).collect();
    all.sort();
    all.dedup();
    // The state of a bridged mod (Deformer's ground) is cut in chunks under one header: a header
    // from one side with chunks from the other is a state nobody ever had, so a set is one key,
    // named by its header, and comes whole from one side.
    let mut sets_done: HashSet<String> = HashSet::new();
    for k in all {
        let info = kb.get(k).or_else(|| ko.get(k)).or_else(|| kt.get(k)).map(|x| x.0.clone()).unwrap();
        if let Some(set) = k.strip_prefix("m:").and_then(crate::gitops::bridge_set) {
            if !sets_done.insert(set.to_string()) {
                continue;
            }
            let part = |m: &KeyMap| -> std::collections::BTreeMap<String, (KeyInfo, Value, String)> {
                m.iter().filter(|(x, _)| x.strip_prefix("m:").and_then(crate::gitops::bridge_set) == Some(set)).map(|(x, v)| (x.clone(), v.clone())).collect()
            };
            let (b, o, t) = (part(&kb), part(&ko), part(&kt));
            let same = |x: &std::collections::BTreeMap<String, (KeyInfo, Value, String)>, y: &std::collections::BTreeMap<String, (KeyInfo, Value, String)>| x.len() == y.len() && x.iter().all(|(k, v)| y.get(k).map(|w| w.2 == v.2).unwrap_or(false));
            let (o_ch, t_ch) = (!same(&b, &o), !same(&b, &t));
            let mut from_theirs = t_ch && !o_ch;
            if o_ch && t_ch && !same(&o, &t) {
                let hk = format!("m:{}|h", set);
                let hi = KeyInfo::Mission(format!("{}|h", set));
                let side = pick(&hk, &hi);
                let res = if side == "ours" || side == "theirs" { side.clone() } else { "unresolved".to_string() };
                if res == "unresolved" {
                    unresolved += 1;
                }
                conflicts.push(row(&hk, &hi, b.get(&hk).map(|x| &x.1), o.get(&hk).map(|x| &x.1), t.get(&hk).map(|x| &x.1), &res));
                from_theirs = side == "theirs";
            }
            out.extend(if from_theirs { t } else { o });
            continue;
        }
        // Settled entities: a contested deletion copied its side above, an uncontested one stays gone.
        if info.entity().map(|id| settled.contains(id)).unwrap_or(false) {
            continue;
        }
        let (b, o, t) = (kb.get(k), ko.get(k), kt.get(k));
        let cb = b.map(|x| x.2.as_str());
        let co = o.map(|x| x.2.as_str());
        let ct = t.map(|x| x.2.as_str());
        let (o_ch, t_ch) = (cb != co, cb != ct);
        let chosen = if o_ch && !t_ch {
            o
        } else if !o_ch && t_ch {
            t
        } else if !o_ch && !t_ch || co == ct {
            o
        } else {
            let side = pick(k, &info);
            let res = if side == "ours" || side == "theirs" { side.clone() } else { "unresolved".to_string() };
            if res == "unresolved" {
                unresolved += 1;
            }
            conflicts.push(row(k, &info, b.map(|x| &x.1), o.map(|x| &x.1), t.map(|x| &x.1), &res));
            if side == "theirs" {
                t
            } else {
                o
            }
        };
        if let Some(v) = chosen {
            out.insert(k.clone(), v.clone());
        }
    }
    // Rebuild the tree from the merged keys.
    let mut ents: Vec<(String, Obj)> = Vec::new();
    let mut idx: HashMap<String, usize> = HashMap::new();
    for (_, (info, _, _)) in out.iter() {
        if let KeyInfo::Exist(id) = info {
            idx.insert(id.clone(), ents.len());
            ents.push((id.clone(), Obj::new().with("attrs", Obj::new())));
        }
    }
    let mut conns: Vec<(String, Value)> = Vec::new();
    let mut mission = Obj::new();
    let mut keys: Vec<&String> = out.keys().collect();
    keys.sort();
    for k in keys {
        let (info, v, _) = out.get(k).unwrap();
        match info {
            KeyInfo::Exist(_) => {}
            KeyInfo::Class(id) => {
                if let Some(&i) = idx.get(id) {
                    let a = v.as_arr().cloned().unwrap_or_default();
                    for (j, f) in CLASS_FIELDS.iter().enumerate() {
                        if let Some(x) = a.get(j).filter(|x| !matches!(x, Value::Null)) {
                            ents[i].1.set(f, x.clone());
                        }
                    }
                }
            }
            KeyInfo::Field(id, f) => {
                if let Some(&i) = idx.get(id) {
                    ents[i].1.set(f, v.clone());
                }
            }
            KeyInfo::Attr(id, a) => {
                if let Some(&i) = idx.get(id) {
                    if let Some(Value::Obj(at)) = ents[i].1.get_mut("attrs") {
                        at.set(a, v.clone());
                    }
                }
            }
            KeyInfo::Conn(c) => conns.push((k[2..].to_string(), c.clone())),
            KeyInfo::Mission(m) => mission.set(m, v.clone()),
        }
    }
    let known: HashSet<&String> = [base, ours, theirs].iter().filter_map(|t| t.get("entities").as_obj()).flat_map(|o| o.keys()).collect();
    let mut dropped = Vec::new();
    conns.retain(|(_, c)| {
        let a = c.as_arr().cloned().unwrap_or_default();
        let gone = |i: usize| a.get(i).and_then(|x| x.as_str()).map(|s| known.contains(&s.to_string()) && !idx.contains_key(s)).unwrap_or(false);
        if gone(1) || gone(2) {
            dropped.push(c.clone());
            false
        } else {
            true
        }
    });
    conns.sort_by(|a, b| utf16_cmp(&a.0, &b.0));
    let mut eo = Obj::new();
    ents.sort_by(|a, b| utf16_cmp(&a.0, &b.0));
    for (id, mut e) in ents {
        for f in ["position", "rotation"] {
            if !e.contains(f) {
                e.set(f, zero3());
            }
        }
        if !e.contains("kind") {
            e.set("kind", "Object".into());
        }
        if !e.contains("class") {
            e.set("class", "".into());
        }
        eo.set(&id, Value::Obj(e));
    }
    conflicts.sort_by(|a, b| json::js_string(a.get("key")).cmp(&json::js_string(b.get("key"))));
    let tree = Value::Obj(
        Obj::new()
            .with("v", 1)
            .with("world", world)
            .with("entities", eo)
            .with("connections", Value::Arr(conns.into_iter().map(|(_, c)| c).collect()))
            .with("mission", mission),
    );
    TreeMerge { tree, conflicts, unresolved, dropped }
}

/// Code a code-off session must not show: conflict rows hold raw values, so they are filtered by key.
pub fn strip_conflict_code(rows: &mut [Value]) {
    for r in rows.iter_mut() {
        let key = r.get("key").as_str().unwrap_or("").to_string();
        let kind = r.get("kind").as_str().unwrap_or("").to_string();
        let field = r.get("field").as_str().unwrap_or("").to_string();
        let id = r.get("id").as_str().unwrap_or("").to_string();
        let mut hit = false;
        for side in ["base", "ours", "theirs"] {
            let v = r.get(side).clone();
            let code = if kind == "mission" || key.starts_with("m:") {
                let (sec, k) = id.split_once('.').map(|(a, b)| (Some(a), b)).unwrap_or((None, id.as_str()));
                crate::protocol::mission_attr_code(sec, k, &v)
            } else if let Some(a) = field.strip_prefix("a:") {
                crate::protocol::entity_attr_code(a, &v)
            } else {
                let mut c = v.clone();
                crate::protocol::strip_code(&mut c)
            };
            if code {
                hit = true;
                let mut c = v.clone();
                if c.is_obj() {
                    crate::protocol::strip_code(&mut c);
                    r.set(side, c);
                } else {
                    r.set(side, Value::Null);
                }
            }
        }
        if hit {
            r.set("codeWithheld", true);
            let t = format!("{}: code withheld", if field.is_empty() { id.clone() } else { format!("{} of {}", field, id) });
            r.set("text", t);
        }
    }
}

#[derive(Clone, Debug, Default)]
pub struct Ref {
    pub head: String,
    pub base: String,
    pub head_seq: i64,
    pub revision: i64,
    pub parent: String,
    pub owner: String,
    pub personal: bool,
    pub created_at: f64,
    pub by: String,
    pub merged: bool,
    pub world: String,
}

impl Ref {
    fn to_value(&self, name: &str) -> Value {
        Value::Obj(
            Obj::new()
                .with("name", name)
                .with("head", self.head.as_str())
                .with("base", self.base.as_str())
                .with("revision", self.revision)
                .with("parent", self.parent.as_str())
                .with("owner", self.owner.as_str())
                .with("personal", self.personal)
                .with("createdAt", self.created_at)
                .with("by", self.by.as_str())
                .with("merged", self.merged)
                .with("headSeq", self.head_seq)
                .with("world", self.world.as_str()),
        )
    }
    fn from_value(v: &Value) -> Ref {
        let s = |k: &str| v.get(k).as_str().unwrap_or("").to_string();
        Ref {
            head: s("head"),
            base: s("base"),
            head_seq: v.get("headSeq").as_int().unwrap_or(0),
            revision: v.get("revision").as_int().unwrap_or(0),
            parent: s("parent"),
            owner: s("owner"),
            personal: v.get("personal").truthy(),
            created_at: v.get("createdAt").as_f64().unwrap_or(0.0),
            by: s("by"),
            merged: v.get("merged").truthy(),
            world: s("world"),
        }
    }
}

pub struct Moving {
    pub epoch: i64,
    pub claimant: String,
}

/// An upload with no chunk for this long is dropped (section 14).
pub const UPLOAD_IDLE_MS: f64 = 60_000.0;
/// Bytes announced by the uploads in flight on one project, every member together: what one
/// project can hold in memory for `object.put`. Past it a new upload gets `upload-busy`.
pub const UPLOADS_MAX_BYTES: usize = 64 * 1024 * 1024;
/// The same, for one member across all its connections: one tree-sized upload at a time.
pub const UPLOADS_MAX_BYTES_MEMBER: usize = MAX_TREE_BYTES;

pub struct Upload {
    /// The member uploading (the per-member cap counts across its connections).
    pub by: String,
    pub sha: String,
    pub size: usize,
    pub n: i64,
    pub next: i64,
    pub data: Vec<u8>,
    pub at: f64,
}

pub struct Project {
    pub id: String,
    pub dir: PathBuf,
    pub session_id: String,
    pub created_at: f64,
    pub epoch: i64,
    pub claimant: String,
    pub claim_rank: i64,
    pub owner: String,
    /// Handed off or superseded: `{addrs, port, publicUrl?}` when the new address is known, else {}.
    pub moved: Option<Value>,
    pub genesis: String,
    pub cgenesis: String,
    pub commits: Vec<Value>,
    pub lines: Vec<String>,
    pub index: HashMap<String, usize>,
    pub cchains: Vec<String>,
    pub refs: OMap<Ref>,
    pub checkpoints: Vec<Value>,
    /// `chains[i]` is the chain after `ops[i]`, computed lazily from the session's ops.
    pub chains: Vec<String>,
    pub code_ops: usize,
    pub chained_upto: usize,
    pub commit_at: HashMap<String, f64>,
    pub get_bucket: HashMap<String, (f64, f64)>,
    pub auto_at: HashMap<String, f64>,
    pub moving: Option<Moving>,
    pub ready: OMap<Value>,
    pub pulled: HashMap<String, i64>,
    pub roster_seq: i64,
    pub roster_last: String,
    /// Every member a roster of this server named as a successor since it started, plus the
    /// saved list below. Only one of them may supersede it (section 10: "only a member that was a
    /// successor").
    pub successors_seen: HashSet<String>,
    /// The last roster's successors, in rank order, saved in project.json (`successors`). A
    /// member's copy carries it, so a server adopted from that copy starts out knowing who its
    /// predecessor listed, instead of nobody (which once meant taking any editor's claim).
    pub successors: Vec<String>,
    pub roster_at: f64,
    pub tick_at: f64,
    pub tick_due: bool,
    pub tick_last: String,
    pub pull_times: HashMap<u64, Vec<f64>>,
    pub uploads: HashMap<u64, Upload>,
    /// Bytes under objects/, counted once and then kept up to date, so the quota check of an
    /// upload does not walk the folder under the state lock. put_object adds; the collector's walk
    /// (sweep_objects) sets it again, which also takes in what reached objects/ another way
    /// (mission-file blobs through BlobStore): those count from the next collection on.
    pub obj_total: std::cell::Cell<Option<u64>>,
    /// The data folder's size for the `maxDataMb` cap (store::DiskUse): a new object adds to it.
    pub disk: Option<std::sync::Arc<crate::store::DiskUse>>,
    /// The last object served by `object.get`, verified, with its code verdict once known: a
    /// download asks for it chunk after chunk, and reading and hashing the whole object (24 MiB for
    /// a tree) for every 128 KiB chunk, under the state lock, stalled everyone else.
    pub served: std::cell::RefCell<Option<(String, std::sync::Arc<Vec<u8>>, Option<bool>)>>,
    /// Members whose `project.hello` named another claim: their pushes go to `recovered-*` branches.
    pub recovered: HashMap<String, String>,
    pub name: String,
    pub world: String,
}

fn write_atomic(file: &Path, bytes: &[u8]) -> std::io::Result<()> {
    crate::store::write_durable(file, bytes)
}

pub fn object_path(dir: &Path, hex: &str) -> PathBuf {
    dir.join("objects").join(&hex[..2]).join(&hex[2..])
}

impl Project {
    pub fn new(dir: PathBuf, id: &str, sid: &str, claimant: &str) -> Project {
        Project {
            id: id.to_string(),
            dir,
            session_id: sid.to_string(),
            created_at: crate::limits::now_ms(),
            epoch: 1,
            claimant: claimant.to_string(),
            claim_rank: 0,
            owner: claimant.to_string(),
            moved: None,
            genesis: genesis(id),
            cgenesis: commits_genesis(id),
            commits: Vec::new(),
            lines: Vec::new(),
            index: HashMap::new(),
            cchains: Vec::new(),
            refs: OMap::new(),
            checkpoints: Vec::new(),
            chains: Vec::new(),
            code_ops: 0,
            chained_upto: 0,
            commit_at: HashMap::new(),
            get_bucket: HashMap::new(),
            auto_at: HashMap::new(),
            moving: None,
            ready: OMap::new(),
            pulled: HashMap::new(),
            roster_seq: 0,
            roster_last: String::new(),
            successors_seen: HashSet::new(),
            successors: Vec::new(),
            roster_at: 0.0,
            tick_at: 0.0,
            tick_due: false,
            tick_last: String::new(),
            pull_times: HashMap::new(),
            uploads: HashMap::new(),
            obj_total: std::cell::Cell::new(None),
            disk: None,
            served: std::cell::RefCell::new(None),
            recovered: HashMap::new(),
            name: String::new(),
            world: String::new(),
        }
    }

    pub fn meta_value(&self, code: &str) -> Value {
        Value::Obj(
            Obj::new()
                .with("v", 1)
                .with("projectId", self.id.as_str())
                .with("sessionId", self.session_id.as_str())
                .with("code", code)
                .with("createdAt", self.created_at)
                .with("name", self.name.as_str())
                .with("world", self.world.as_str())
                .with("mission", self.name.as_str())
                .with("epoch", self.epoch)
                .with("claimant", self.claimant.as_str())
                .with("claimRank", self.claim_rank)
                .with("owner", self.owner.as_str())
                .with("successors", Value::Arr(self.successors.iter().map(|s| Value::from(s.as_str())).collect()))
                .with("moved", self.moved.clone().unwrap_or(Value::Null))
                .with("genesis", self.genesis.as_str())
                .with("commitsGenesis", self.cgenesis.as_str())
                .with("quotas", Obj::new().with("commits", MAX_COMMITS).with("checkpointsPerBranch", MAX_CHECKPOINTS).with("objectBytes", MAX_OBJECT_BYTES_TOTAL)),
        )
    }

    pub fn save_meta(&self, code: &str) {
        let _ = write_atomic(&self.dir.join("project.json"), json::stringify(&self.meta_value(code)).as_bytes());
    }

    pub fn refs_value(&self) -> Value {
        Value::Obj(Obj::new().with("v", 1).with("branches", Value::Arr(self.refs.iter().map(|(n, r)| r.to_value(n)).collect())))
    }

    pub fn save_refs(&self) {
        let _ = write_atomic(&self.dir.join("refs.json"), json::stringify(&self.refs_value()).as_bytes());
    }

    pub fn checkpoints_value(&self) -> Value {
        Value::Obj(Obj::new().with("v", 1).with("checkpoints", Value::Arr(self.checkpoints.clone())))
    }

    pub fn save_checkpoints(&self) {
        let _ = write_atomic(&self.dir.join("checkpoints.json"), json::stringify(&self.checkpoints_value()).as_bytes());
    }

    pub fn head_cchain(&self) -> String {
        self.cchains.last().cloned().unwrap_or_else(|| self.cgenesis.clone())
    }

    pub fn commit(&self, id: &str) -> Option<&Value> {
        self.index.get(id).map(|&i| &self.commits[i])
    }

    /// Appends a commit (with its id) to commits.jsonl and the chain. The line is `cjson` of the
    /// commit: a reader re-checks the id by hashing, so the bytes must be canonical.
    pub fn append_commit(&mut self, c: Value) -> std::io::Result<()> {
        let line = cjson(&c);
        let f = self.dir.join("commits.jsonl");
        std::fs::create_dir_all(&self.dir)?;
        let mut fh = std::fs::OpenOptions::new().create(true).append(true).open(&f)?;
        fh.write_all(format!("{}\n", line).as_bytes())?;
        let prev = self.head_cchain();
        self.cchains.push(chain_next(&prev, &line));
        let id = c.get("id").as_str().unwrap_or("").to_string();
        self.index.insert(id, self.commits.len());
        self.commits.push(c);
        self.lines.push(line);
        Ok(())
    }

    pub fn has_object(&self, hex: &str) -> bool {
        is_hex64(hex) && std::fs::metadata(object_path(&self.dir, hex)).map(|m| m.is_file()).unwrap_or(false)
    }

    /// `get_object` for a download in chunks: the same object again comes from memory, verified once.
    pub fn get_object_served(&self, hex: &str) -> Option<std::sync::Arc<Vec<u8>>> {
        if let Some((h, b, _)) = self.served.borrow().as_ref() {
            if h == hex {
                return Some(b.clone());
            }
        }
        let b = std::sync::Arc::new(self.get_object(hex)?);
        *self.served.borrow_mut() = Some((hex.to_string(), b.clone(), None));
        Some(b)
    }

    pub fn get_object(&self, hex: &str) -> Option<Vec<u8>> {
        if !is_hex64(hex) {
            return None;
        }
        let f = object_path(&self.dir, hex);
        let b = std::fs::read(&f).ok()?;
        if sha_hex(&b) != hex {
            // Bytes that do not hash are never served: kept aside, logged, read as missing. The
            // remove only matters when quarantine had to copy instead of rename.
            crate::store::quarantine(&f, &b, "object", None);
            let _ = std::fs::remove_file(&f);
            return None;
        }
        Some(b)
    }

    /// Content-addressed: an object already present is not written again, so a put never changes
    /// bytes someone else may be reading.
    pub fn put_object(&self, bytes: &[u8]) -> std::io::Result<String> {
        let h = sha_hex(bytes);
        if self.has_object(&h) {
            return Ok(h);
        }
        write_atomic(&object_path(&self.dir, &h), bytes)?;
        if let Some(d) = &self.disk {
            d.add(bytes.len() as u64);
        }
        // A new table can change what an object counts as (a blob named with a code path).
        self.served.borrow_mut().take();
        if let Some(t) = self.obj_total.get() {
            self.obj_total.set(Some(t + bytes.len() as u64));
        }
        Ok(h)
    }

    pub fn get_json(&self, hex: &str) -> Option<Value> {
        let b = self.get_object(hex)?;
        json::parse(std::str::from_utf8(&b).ok()?).ok()
    }

    pub fn ancestors(&self, id: &str) -> HashSet<String> {
        let mut out = HashSet::new();
        let mut stack = vec![id.to_string()];
        while let Some(x) = stack.pop() {
            if x.is_empty() || !out.insert(x.clone()) {
                continue;
            }
            if let Some(c) = self.commit(&x) {
                if let Some(ps) = c.get("parents").as_arr() {
                    for p in ps {
                        if let Some(s) = p.as_str() {
                            stack.push(s.to_string());
                        }
                    }
                }
            }
        }
        out
    }

    pub fn is_ancestor(&self, a: &str, of: &str) -> bool {
        if a.is_empty() {
            return true;
        }
        self.ancestors(of).contains(a)
    }

    pub fn generation(&self, id: &str, memo: &mut HashMap<String, i64>) -> i64 {
        if let Some(g) = memo.get(id) {
            return *g;
        }
        // Iterative: parents are always earlier in the file, so a pass in file order settles it.
        let Some(&end) = self.index.get(id) else { return 0 };
        for i in 0..=end {
            let c = &self.commits[i];
            let cid = c.get("id").as_str().unwrap_or("");
            if memo.contains_key(cid) {
                continue;
            }
            let ps = c.get("parents").as_arr().cloned().unwrap_or_default();
            let g = if ps.is_empty() { 0 } else { 1 + ps.iter().map(|p| memo.get(p.as_str().unwrap_or("")).copied().unwrap_or(0)).max().unwrap_or(0) };
            memo.insert(cid.to_string(), g);
        }
        memo.get(id).copied().unwrap_or(0)
    }

    /// docs/PROJECTS.md 7.1: the maximal common ancestors, generation descending then id ascending.
    /// Kind `none` (no shared commit; projh then uses the op-lineage fork tree when a branch started
    /// before any commit, and refuses otherwise unless forced), `commit` (one base) or `virtual`
    /// (several, criss-cross).
    pub fn merge_bases(&self, a: &str, b: &str) -> (&'static str, Vec<String>) {
        let aa = self.ancestors(a);
        let bb = self.ancestors(b);
        let common: Vec<String> = aa.intersection(&bb).cloned().collect();
        let anc: HashMap<&String, HashSet<String>> = common.iter().map(|c| (c, self.ancestors(c))).collect();
        let mut maximal: Vec<String> = common.iter().filter(|x| !common.iter().any(|y| y != *x && anc[y].contains(*x))).cloned().collect();
        let mut memo = HashMap::new();
        let gens: HashMap<String, i64> = maximal.iter().map(|x| (x.clone(), self.generation(x, &mut memo))).collect();
        maximal.sort_by(|x, y| gens[y].cmp(&gens[x]).then_with(|| x.cmp(y)));
        match maximal.len() {
            0 => ("none", maximal),
            1 => ("commit", maximal),
            _ => ("virtual", maximal),
        }
    }

    /// Commits reachable from `head`, newest first (file order descending).
    pub fn reachable(&self, head: &str) -> Vec<usize> {
        let set = self.ancestors(head);
        let mut v: Vec<usize> = set.iter().filter_map(|id| self.index.get(id).copied()).collect();
        v.sort_unstable_by(|a, b| b.cmp(a));
        v
    }

    /// Opens a project folder. `strict`: any defect is an error (adopt, loopback open); otherwise
    /// bad commit lines are dropped with their descendants and refs fall back (logged).
    pub fn load(dir: &Path, strict: bool) -> Result<Project, String> {
        let meta = match crate::store::load_object(&dir.join("project.json"), "project") {
            Some(m) => m,
            None if !strict => rebuilt_meta(dir).ok_or("project.json unreadable and no session.json to rebuild it")?,
            None => return Err("project.json: unreadable".into()),
        };
        let id = meta.str_of("projectId").unwrap_or("").to_string();
        if !valid_project_id(&id) {
            return Err("project.json: bad projectId".into());
        }
        let sid = meta.str_of("sessionId").unwrap_or("").to_string();
        let mut p = Project::new(dir.to_path_buf(), &id, &sid, meta.str_of("claimant").unwrap_or(""));
        p.created_at = meta.get("createdAt").as_f64().unwrap_or(p.created_at);
        p.epoch = meta.get("epoch").as_int().filter(|e| *e >= 1).unwrap_or(1);
        p.claim_rank = meta.get("claimRank").as_int().unwrap_or(0);
        p.owner = meta.str_of("owner").unwrap_or("").to_string();
        p.name = meta.str_of("name").unwrap_or("").to_string();
        p.world = meta.str_of("world").unwrap_or("").to_string();
        if meta.get("moved").is_obj() {
            p.moved = Some(meta.get("moved").clone());
        }
        // Absent before 0.7.0: such a server knows no successor until its first roster.
        p.successors = meta.get("successors").as_arr().map(|a| a.iter().filter_map(|v| v.as_str()).filter(|s| !s.is_empty() && s.len() <= 64).take(256).map(String::from).collect()).unwrap_or_default();
        p.successors_seen.extend(p.successors.iter().cloned());
        // Commits.
        let raw = std::fs::read(dir.join("commits.jsonl")).unwrap_or_default();
        let text = String::from_utf8_lossy(&raw).to_string();
        let mut dropped: HashSet<String> = HashSet::new();
        // The parents a dropped line named, so a ref that pointed at it can fall back to its
        // newest surviving ancestor (section 4).
        let mut dropped_parents: HashMap<String, Vec<String>> = HashMap::new();
        let mut rewrite = false;
        let mut lost = false;
        for line in text.split('\n') {
            if line.is_empty() {
                continue;
            }
            let c = match json::parse(line) {
                Ok(c) if c.is_obj() => c,
                _ => {
                    if strict {
                        return Err("commits.jsonl: unreadable line".into());
                    }
                    rewrite = true;
                    lost = true;
                    continue;
                }
            };
            let cid = c.str_of("id").unwrap_or("").to_string();
            let parents: Vec<String> = c.get("parents").as_arr().map(|a| a.iter().map(json::js_string_or_empty).collect()).unwrap_or_default();
            if p.index.contains_key(&cid) && commit_id(&c) == cid {
                // The same commit twice: the copy goes, the commit (and its descendants) stay.
                if strict {
                    return Err(format!("commits.jsonl: commit {} is listed twice", json::js_slice_to(&cid, 12)));
                }
                rewrite = true;
                continue;
            }
            let bad = commit_id(&c) != cid || parents.iter().any(|x| dropped.contains(x) || !p.index.contains_key(x));
            if bad {
                dropped_parents.insert(cid.clone(), parents.clone());
                if strict {
                    return Err(format!("commits.jsonl: commit {} does not hash or misses a parent", json::js_slice_to(&cid, 12)));
                }
                crate::logging::warn("project.commit_dropped", Obj::new().with("projectId", id.as_str()).with("commit", cid.as_str()));
                dropped.insert(cid);
                rewrite = true;
                lost = true;
                continue;
            }
            if cjson(&c) != line {
                if strict {
                    return Err("commits.jsonl: a line is not canonical".into());
                }
                rewrite = true;
            }
            let lc = cjson(&c);
            let prev = p.head_cchain();
            p.cchains.push(chain_next(&prev, &lc));
            p.index.insert(cid, p.commits.len());
            p.commits.push(c);
            p.lines.push(lc);
        }
        if rewrite && !raw.is_empty() {
            let f = dir.join("commits.jsonl");
            if lost {
                // Commits were dropped: kept aside, logged, shown in storeErrors.
                crate::store::quarantine(&f, &raw, "commits", Some(p.commits.len()));
            } else {
                let _ = std::fs::write(format!("{}.bad-{}", f.display(), crate::limits::now_ms() as u64), &raw);
            }
            let mut t = p.lines.join("\n");
            if !p.lines.is_empty() {
                t.push('\n');
            }
            let _ = write_atomic(&f, t.as_bytes());
        }
        // Refs. Damaged (non-strict): kept aside, each branch's ref rebuilt from its newest commit.
        let refs_file = dir.join("refs.json");
        let refs_v = if refs_file.exists() {
            match crate::store::load_object(&refs_file, "refs") {
                Some(v) => Some(v),
                None if strict => return Err("refs.json: unreadable".into()),
                None => {
                    let mut seen: Vec<String> = Vec::new();
                    let mut rows = Vec::new();
                    for c in p.commits.iter().rev() {
                        let b = c.str_of("branch").unwrap_or("").to_string();
                        if b.is_empty() || seen.contains(&b) {
                            continue;
                        }
                        seen.push(b.clone());
                        rows.push(Value::Obj(Obj::new().with("name", b.as_str()).with("head", c.get("id").clone()).with("base", c.get("id").clone())));
                    }
                    Some(Value::Obj(Obj::new().with("branches", Value::Arr(rows))))
                }
            }
        } else {
            None
        };
        if let Some(v) = refs_v {
            for b in v.get("branches").as_arr().cloned().unwrap_or_default() {
                let Some(name) = b.str_of("name") else { continue };
                let mut r = Ref::from_value(&b);
                if !r.head.is_empty() && !p.index.contains_key(&r.head) {
                    if strict {
                        return Err(format!("refs.json: {} points at an unknown commit", name));
                    }
                    // The newest surviving ancestor (section 4): up through the parents the dropped
                    // lines named, to the commits that survived. Only when the head's own line is
                    // gone without a trace (unreadable) is ancestry unknown; then the newest
                    // surviving commit made on a branch of that name stands in.
                    let mut seen: HashSet<String> = HashSet::new();
                    let mut todo = vec![r.head.clone()];
                    let mut best: Option<usize> = None;
                    let known = dropped_parents.contains_key(&r.head);
                    while let Some(id) = todo.pop() {
                        if !seen.insert(id.clone()) {
                            continue;
                        }
                        if let Some(&i) = p.index.get(&id) {
                            best = Some(best.map_or(i, |b| b.max(i)));
                        } else if let Some(ps) = dropped_parents.get(&id) {
                            todo.extend(ps.iter().cloned());
                        }
                    }
                    r.head = match best {
                        Some(i) => json::js_string_or_empty(p.commits[i].get("id")),
                        None if known => String::new(),
                        None => p.commits.iter().rev().find(|c| c.str_of("branch") == Some(name)).and_then(|c| c.str_of("id")).unwrap_or("").to_string(),
                    };
                    crate::logging::warn("project.ref_fell_back", Obj::new().with("projectId", id.as_str()).with("branch", name).with("head", r.head.as_str()));
                }
                p.refs.set(name, r);
            }
        }
        let cp_file = dir.join("checkpoints.json");
        if cp_file.exists() {
            match crate::store::load_object(&cp_file, "checkpoints") {
                Some(v) => p.checkpoints = v.get("checkpoints").as_arr().cloned().unwrap_or_default().into_iter().filter(|c| c.get("tree").as_str().map(is_hex64).unwrap_or(false)).collect(),
                None if strict => return Err("checkpoints.json: unreadable".into()),
                None => {}
            }
        }
        if strict {
            let mut want: Vec<String> = Vec::new();
            for c in &p.commits {
                want.push(json::js_string_or_empty(c.get("tree")));
                want.push(json::js_string_or_empty(c.get("files")));
            }
            for c in &p.checkpoints {
                want.push(json::js_string_or_empty(c.get("tree")));
                want.push(json::js_string_or_empty(c.get("files")));
            }
            want.sort();
            want.dedup();
            let mut blobs: Vec<String> = Vec::new();
            for h in &want {
                let b = p.get_object(h).ok_or_else(|| format!("object {} missing", json::js_slice_to(h, 12)))?;
                if sha_hex(&b) != *h {
                    return Err(format!("object {} does not hash", json::js_slice_to(h, 12)));
                }
                if let Ok(v) = json::parse(&String::from_utf8_lossy(&b)) {
                    if let Some(fs) = v.get("files").as_obj() {
                        if v.get("entities").is_obj() {
                            continue;
                        }
                        for f in fs.values() {
                            blobs.push(json::js_string_or_empty(f.get("sha256")));
                        }
                    }
                }
            }
            blobs.sort();
            blobs.dedup();
            for h in &blobs {
                let b = p.get_object(h).ok_or_else(|| format!("file blob {} missing", json::js_slice_to(h, 12)))?;
                if sha_hex(&b) != *h {
                    return Err(format!("file blob {} does not hash", json::js_slice_to(h, 12)));
                }
            }
        }
        Ok(p)
    }

    /// Brings the op chain up to date with the session's ops (lines are `stringify(op)`, as written).
    pub fn sync_chains(&mut self, ops: &[Value]) -> usize {
        let from = self.chains.len().min(ops.len());
        if ops.len() < self.chains.len() {
            self.chains.truncate(ops.len());
        }
        let mut prev = self.chains.last().cloned().unwrap_or_else(|| self.genesis.clone());
        for op in &ops[from..] {
            let line = json::stringify(op);
            prev = chain_next(&prev, &line);
            self.chains.push(prev.clone());
            let mut probe = op.clone();
            if crate::protocol::strip_code(&mut probe) {
                self.code_ops += 1;
            }
        }
        let n = ops.len() - from;
        self.chained_upto = ops.len();
        n
    }

    /// chain(r): the chain after the last op whose revision is <= r (genesis for 0).
    pub fn chain_at(&self, ops: &[Value], rev: i64) -> Option<String> {
        if rev == 0 {
            return Some(self.genesis.clone());
        }
        let i = crate::operations::first_after(ops, rev);
        if i == 0 || crate::session::rev_of(&ops[i - 1]) != rev {
            return None;
        }
        self.chains.get(i - 1).cloned()
    }

    pub fn head_chain(&self) -> String {
        self.chains.last().cloned().unwrap_or_else(|| self.genesis.clone())
    }

    /// Every object a commit, a checkpoint or `extra` needs; None when a file table cannot be read.
    pub fn referenced(&self, extra: &HashSet<String>) -> Option<HashSet<String>> {
        let mut keep: HashSet<String> = extra.clone();
        let mut tables: Vec<String> = Vec::new();
        for c in self.commits.iter().chain(self.checkpoints.iter()) {
            keep.insert(json::js_string_or_empty(c.get("tree")));
            let f = json::js_string_or_empty(c.get("files"));
            keep.insert(f.clone());
            tables.push(f);
        }
        tables.sort();
        tables.dedup();
        for t in tables {
            match self.get_json(&t) {
                Some(v) => {
                    if let Some(fs) = v.get("files").as_obj() {
                        for f in fs.values() {
                            keep.insert(json::js_string_or_empty(f.get("sha256")));
                        }
                    }
                }
                None => return None, // a table that does not read: what it names is unknown
            }
        }
        Some(keep)
    }

    /// Deletes objects nothing references, older than `min_age_ms`. The age is the grace for objects
    /// uploaded ahead of the push that will reference them (`object.put` comes before `project.push`).
    /// Returns how many files went.
    pub fn sweep_objects(&self, extra: &HashSet<String>, min_age_ms: f64) -> usize {
        // A table that does not read: collect nothing rather than guess.
        let Some(keep) = self.referenced(extra) else { return 0 };
        let mut n = 0;
        let mut kept = 0u64;
        let now = std::time::SystemTime::now();
        let Ok(rd) = std::fs::read_dir(self.dir.join("objects")) else { return 0 };
        for d in rd.flatten() {
            let pre = d.file_name().to_string_lossy().to_string();
            let Ok(rd2) = std::fs::read_dir(d.path()) else { continue };
            for f in rd2.flatten() {
                let name = format!("{}{}", pre, f.file_name().to_string_lossy());
                let md = f.metadata().ok();
                let len = md.as_ref().map(|m| m.len()).unwrap_or(0);
                if keep.contains(&name) {
                    kept += len;
                    continue;
                }
                let old = md.and_then(|m| m.modified().ok()).and_then(|t| now.duration_since(t).ok()).map(|d| d.as_millis() as f64 >= min_age_ms).unwrap_or(false);
                if old && std::fs::remove_file(f.path()).is_ok() {
                    n += 1;
                } else {
                    kept += len;
                }
            }
        }
        self.obj_total.set(Some(kept));
        n
    }

    /// Bytes under objects/: the running total (see `obj_total`), the folder walked only the first time.
    /// Something wrote to or swept objects/ behind put_object's back (the mission-file blob store,
    /// its garbage collection) or changed a file table: the running total is walked again on next
    /// use, and the cached code verdict goes, since a blob's code status depends on the names
    /// the tables give it.
    pub fn objects_changed(&self) {
        self.obj_total.set(None);
        self.served.borrow_mut().take();
    }

    pub fn object_bytes(&self) -> u64 {
        if let Some(t) = self.obj_total.get() {
            return t;
        }
        let t = self.walk_object_bytes();
        self.obj_total.set(Some(t));
        t
    }

    /// The folder walked: what the running total is checked against.
    pub fn walk_object_bytes(&self) -> u64 {
        let mut total = 0;
        let Ok(rd) = std::fs::read_dir(self.dir.join("objects")) else { return 0 };
        for d in rd.flatten() {
            if let Ok(rd2) = std::fs::read_dir(d.path()) {
                for f in rd2.flatten() {
                    total += f.metadata().map(|m| m.len()).unwrap_or(0);
                }
            }
        }
        total
    }
}

/// project.json rebuilt from the folder name and session.json (the original was quarantined).
fn rebuilt_meta(dir: &Path) -> Option<Value> {
    let id = dir.file_name()?.to_string_lossy().to_string();
    if !valid_project_id(&id) {
        return None;
    }
    let sm = json::parse(&std::fs::read_to_string(dir.join("session.json")).ok()?).ok()?;
    let sid = sm.str_of("sessionId")?.to_string();
    crate::logging::warn("project.meta_rebuilt", Obj::new().with("projectId", id.as_str()).with("sessionId", sid.as_str()));
    let host = sm.str_of("hostId").unwrap_or("").to_string();
    Some(Value::Obj(Obj::new().with("v", 1).with("projectId", id).with("sessionId", sid).with("epoch", 1).with("claimant", host.as_str()).with("owner", host.as_str())))
}

/// Every project folder under `<data>/projects`: (sessionId, projectId, dir, code).
pub fn scan(data: &Path) -> Vec<(String, String, PathBuf, String)> {
    let mut out = Vec::new();
    let Ok(rd) = std::fs::read_dir(data.join("projects")) else { return out };
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if !valid_project_id(&name) {
            continue;
        }
        let m = match std::fs::read_to_string(e.path().join("project.json")).ok().and_then(|r| json::parse(&r).ok()) {
            Some(m) => m,
            // Damaged project.json: still found by its session id (Project::load quarantines and rebuilds).
            None => match rebuilt_meta(&e.path()) {
                Some(m) => m,
                None => continue,
            },
        };
        if m.str_of("projectId") != Some(name.as_str()) {
            continue;
        }
        let sid = m.str_of("sessionId").unwrap_or("").to_string();
        if sid.is_empty() {
            continue;
        }
        let code = std::fs::read_to_string(e.path().join("session.json")).ok().and_then(|r| json::parse(&r).ok()).and_then(|v| v.str_of("code").map(String::from)).unwrap_or_else(|| m.str_of("code").unwrap_or("").to_string());
        out.push((sid, name, e.path(), code));
    }
    out
}

/// The adopt order of section 10 (EEM_ADOPT_*).
pub struct Adopt {
    pub epoch: i64,
    pub claimant: String,
    pub rank: i64,
    pub agreed: (i64, String),
}

impl Adopt {
    pub fn from_env(env: &std::collections::HashMap<String, String>) -> Result<Option<Adopt>, String> {
        let Some(e) = env.get("EEM_ADOPT_EPOCH") else { return Ok(None) };
        let epoch = e.trim().parse::<i64>().ok().filter(|e| *e >= 2).ok_or("EEM_ADOPT_EPOCH: an integer >= 2")?;
        let claimant = env.get("EEM_ADOPT_CLAIMANT").cloned().filter(|c| !c.is_empty() && c.len() <= 64).ok_or("EEM_ADOPT_CLAIMANT missing")?;
        let rank = env.get("EEM_ADOPT_RANK").and_then(|r| r.trim().parse::<i64>().ok()).filter(|r| *r >= 0).unwrap_or(0);
        let ag = env.get("EEM_ADOPT_AGREED").cloned().unwrap_or_default();
        let (r, c) = ag.split_once(':').ok_or("EEM_ADOPT_AGREED: <revision>:<chain>")?;
        let r = r.parse::<i64>().ok().filter(|r| *r >= 0).ok_or("EEM_ADOPT_AGREED: bad revision")?;
        if !is_hex64(c) {
            return Err("EEM_ADOPT_AGREED: bad chain".into());
        }
        Ok(Some(Adopt { epoch, claimant, rank, agreed: (r, c.to_string()) }))
    }
}

/// Opening a copy as a server (loopback or adopt, section 9): every chain, commit id, ref and object
/// is checked; a copy that fails is never served. With an adopt order the log is cut at the agreed
/// point (lines past it go to `offline/`) and the claim is written.
pub fn verify_copy(dir: &Path, adopt: Option<&Adopt>) -> Result<(), String> {
    let p = Project::load(dir, true)?;
    let raw = std::fs::read(dir.join("log.jsonl")).unwrap_or_default();
    let mut raw = raw;
    // Restarting its own replica (loopback, no adopt), a server may find the last append cut by a
    // crash: a final line with no newline that does not parse. It is kept aside and cut off, as the
    // normal load does; an adopted copy stays strict.
    if adopt.is_none() && !raw.is_empty() && raw.last() != Some(&b'\n') {
        let cut = raw.iter().rposition(|b| *b == b'\n').map(|i| i + 1).unwrap_or(0);
        if json::parse(&String::from_utf8_lossy(&raw[cut..])).is_err() {
            let off = dir.join("offline");
            let _ = std::fs::create_dir_all(&off);
            let _ = std::fs::write(off.join(format!("torn-{}.jsonl", crate::limits::now_ms() as u64)), &raw[cut..]);
            raw.truncate(cut);
            write_atomic(&dir.join("log.jsonl"), &raw).map_err(|e| e.to_string())?;
            crate::logging::error("project.log_torn_tail", Obj::new().with("dir", dir.display().to_string()).with("keptAside", "offline/torn-*.jsonl"));
        }
    }
    let text = String::from_utf8(raw).map_err(|_| "log.jsonl: not UTF-8".to_string())?;
    let mut prev = p.genesis.clone();
    let mut at: HashMap<i64, String> = HashMap::new();
    let mut lines: Vec<&str> = Vec::new();
    let mut last_rev = 0;
    for line in text.split('\n').filter(|l| !l.is_empty()) {
        let op = json::parse(line).map_err(|_| "log.jsonl: unreadable line".to_string())?;
        if json::stringify(&op) != line {
            return Err("log.jsonl: a line is not canonical".into());
        }
        let r = op.get("revision").as_int().ok_or("log.jsonl: a line without revision")?;
        if r <= last_rev {
            return Err("log.jsonl: revisions out of order".into());
        }
        last_rev = r;
        prev = chain_next(&prev, line);
        at.insert(r, prev.clone());
        lines.push(line);
    }
    for c in &p.commits {
        let r = c.get("revision").as_int().unwrap_or(0);
        let ch = c.str_of("chain").unwrap_or("");
        if r > 0 && !ch.is_empty() && at.get(&r).map(|x| x.as_str()) != Some(ch) {
            return Err(format!("log.jsonl does not reproduce commit {} (revision {})", js_slice(c.str_of("id").unwrap_or("")), r));
        }
    }
    let Some(a) = adopt else { return Ok(()) };
    let agreed_chain = if a.agreed.0 == 0 { p.genesis.clone() } else { at.get(&a.agreed.0).cloned().ok_or("EEM_ADOPT_AGREED: revision not in the copy")? };
    if agreed_chain != a.agreed.1 {
        return Err("EEM_ADOPT_AGREED: the copy's chain differs".into());
    }
    let keep: Vec<&str> = lines.iter().copied().filter(|l| json::parse(l).ok().and_then(|o| o.get("revision").as_int()).unwrap_or(0) <= a.agreed.0).collect();
    if keep.len() < lines.len() {
        let extra: Vec<&str> = lines[keep.len()..].to_vec();
        let off = dir.join("offline");
        let _ = std::fs::create_dir_all(&off);
        let _ = std::fs::write(off.join(format!("log-{}.jsonl", crate::limits::now_ms() as u64)), extra.iter().map(|l| format!("{}\n", l)).collect::<String>());
        write_atomic(&dir.join("log.jsonl"), keep.iter().map(|l| format!("{}\n", l)).collect::<String>().as_bytes()).map_err(|e| e.to_string())?;
    }
    // The claim.
    let meta_raw = std::fs::read_to_string(dir.join("project.json")).map_err(|e| e.to_string())?;
    let mut meta = json::parse(&meta_raw).map_err(|_| "project.json: not JSON".to_string())?;
    meta.set("epoch", a.epoch);
    meta.set("claimant", a.claimant.as_str());
    meta.set("claimRank", a.rank);
    meta.set("moved", Value::Null);
    write_atomic(&dir.join("project.json"), json::stringify(&meta).as_bytes()).map_err(|e| e.to_string())?;
    let sraw = std::fs::read_to_string(dir.join("session.json")).map_err(|e| format!("session.json: {}", e))?;
    let mut sm = json::parse(&sraw).map_err(|_| "session.json: not JSON".to_string())?;
    let old_host = sm.str_of("hostId").unwrap_or("").to_string();
    if let Some(Value::Arr(cs)) = sm.as_obj_mut().and_then(|o| o.get_mut("clients")) {
        for c in cs.iter_mut() {
            let id = c.str_of("clientId").unwrap_or("").to_string();
            if id == a.claimant {
                c.set("role", "host");
            } else if id == old_host || c.str_of("role") == Some("host") {
                c.set("role", "admin");
            }
        }
    }
    sm.set("hostId", a.claimant.as_str());
    write_atomic(&dir.join("session.json"), json::stringify(&sm).as_bytes()).map_err(|e| e.to_string())?;
    Ok(())
}

fn js_slice(s: &str) -> &str {
    json::js_slice_to(s, 12)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vectors() -> Value {
        let raw = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../tests/fixtures/projects_vectors.json")).unwrap();
        json::parse(&raw).unwrap()
    }

    /// A download in chunks reads and verifies the object once, not once per chunk; a new object
    /// written to the project drops the copy (and a damaged file is then refused as before).
    #[test]
    fn object_get_verifies_once() {
        let dir = std::env::temp_dir().join(format!("eem-prj-served-{}", crate::sys::random_hex(6)));
        std::fs::create_dir_all(&dir).unwrap();
        let p = Project::new(dir.clone(), "prj_0123456789abcdef", "s", "c");
        let h = p.put_object(b"a tree, say").unwrap();
        assert_eq!(p.get_object_served(&h).as_deref().map(|b| b.as_slice()), Some(&b"a tree, say"[..]));
        std::fs::write(object_path(&dir, &h), b"damaged on disk").unwrap();
        assert!(p.get_object_served(&h).is_some(), "the next chunk comes from memory: the file is not read again");
        p.put_object(b"another object").unwrap();
        assert!(p.get_object_served(&h).is_none(), "read again after a write, and refused: it no longer hashes");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A merge looks at each entity's own keys. It went through every key of the mission per entity,
    /// and 3000 units blocked the server for 14 s to be refused. Eight times the units may cost
    /// up to twenty-five times as much here: it was over fifty.
    #[test]
    fn a_merge_grows_with_the_mission_not_its_square() {
        let tree = |n: usize, x: usize| {
            let ents: Vec<String> = (0..n)
                .filter(|i| x != 2 || i % 10 != 0)
                .map(|i| format!(r#""u{i}":{{"kind":"Object","class":"B_Soldier_F","position":[{},0,0],"rotation":[0,0,0],"attrs":{{"name":"n{i}"}}}}"#, if i % 5 == 0 { x * 7 + i } else { i }))
                .collect();
            tree_of(&json::parse(&format!(r#"{{"entities":{{{}}},"connections":[],"mission":{{}}}}"#, ents.join(","))).unwrap(), "Altis")
        };
        let run = |n: usize| {
            let (b, o, t) = (tree(n, 0), tree(n, 1), tree(n, 2));
            let best = (0..3)
                .map(|_| {
                    let t0 = std::time::Instant::now();
                    let m = merge_trees(&b, &o, &t, "theirs", &Resolve3::default(), "Altis");
                    let took = t0.elapsed().as_secs_f64();
                    assert_eq!(m.unresolved, 0);
                    // Moved here, deleted there: one conflict each, and theirs wins.
                    assert_eq!(m.conflicts.iter().filter(|c| c.str_of("field") == Some("")).count(), n / 10);
                    assert_eq!(m.tree.get("entities").as_obj().unwrap().len(), n - n / 10);
                    took
                })
                .fold(f64::MAX, f64::min);
            best
        };
        let (small, big) = (run(200), run(1600));
        assert!(big < small * 25.0, "200 units {small:.4} s, 1600 units {big:.4} s");
    }

    /// Deleted on one side and changed on the other, both ways round, under each strategy and with one
    /// entity decided by name: the tree, the conflicts and the dropped links are byte for byte what
    /// the merge of 0.7.0 gave before its keys were grouped by entity (hashes taken from it).
    #[test]
    fn a_contested_delete_merges_as_before() {
        let tree = |side: usize| {
            let ents: Vec<String> = (0..60)
                .filter(|i| !(side == 1 && i % 7 == 0) && !(side == 2 && i % 5 == 0))
                .map(|i| {
                    let x = if side != 0 && i % 3 == 0 { side * 100 + i } else { i };
                    let extra = if side != 0 && i % 4 == 0 { format!(r#","s{side}":{i}"#) } else { String::new() };
                    format!(r#""u{i}":{{"kind":"Object","class":"B_Soldier_F","position":[{x},0,0],"rotation":[0,0,0],"attrs":{{"name":"n{x}"{extra}}}}}"#)
                })
                .collect();
            let links: Vec<String> = (1..60).map(|i| format!(r#"{{"connection":"Sync","from":"u{i}","to":"u{}"}}"#, (i * (side + 1)) % 60)).collect();
            tree_of(&json::parse(&format!(r#"{{"entities":{{{}}},"connections":[{}],"mission":{{}}}}"#, ents.join(","), links.join(","))).unwrap(), "Altis")
        };
        let (b, o, t) = (tree(0), tree(1), tree(2));
        let mut named = Resolve3::default();
        named.by_id.insert("u21".into(), "theirs".into());
        named.by_id.insert("u15".into(), "ours".into());
        let mut open = 0;
        let got: Vec<String> = [("ours", Resolve3::default()), ("theirs", Resolve3::default()), ("ask", Resolve3::default()), ("ask", named)]
            .iter()
            .map(|(s, r)| {
                let m = merge_trees(&b, &o, &t, s, r, "Altis");
                open = open.max(m.unresolved);
                let all = format!("{}|{}|{}|{}", m.tree.to_json(), Value::Arr(m.conflicts).to_json(), m.unresolved, Value::Arr(m.dropped).to_json());
                crate::crypto::sha256_hex(all.as_bytes())[..16].to_string()
            })
            .collect();
        assert!(open > 10, "{open} left open");
        assert!(got[2] != got[3], "the named ones count");
        assert_eq!(got, ["2c6a047be505c7fe", "4ff00ceae2c7a7cc", "410ab386b9ab2496", "8f7535bcf7700f4a"]);
    }

    /// Mission-file blobs land in objects/ through the blob store, not put_object: after
    /// objects_changed (mf_save calls it) the running total counts them, as the folder does.
    #[test]
    fn mission_file_blobs_count_in_the_object_total() {
        let dir = std::env::temp_dir().join(format!("eem-prj-total-{}", crate::sys::random_hex(6)));
        std::fs::create_dir_all(&dir).unwrap();
        let p = Project::new(dir.clone(), "prj_0123456789abcdef", "s", "c");
        p.put_object(b"a tree, say").unwrap();
        assert_eq!(p.object_bytes(), p.walk_object_bytes());
        crate::mfiles::BlobStore::objects(dir.join("objects")).put(&[7u8; 5000]).unwrap();
        p.objects_changed();
        assert_eq!(p.object_bytes(), p.walk_object_bytes());
        assert!(p.object_bytes() >= 5000);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A ref whose head was dropped on load falls back to the newest surviving ancestor of that
    /// head (section 4), not to the newest commit that merely carries the branch's name: here a
    /// later "feat" (deleted and made again) is not an ancestor and must not be taken. A commit
    /// listed twice drops only the copy, not its descendants.
    #[test]
    fn a_dropped_head_falls_back_to_its_surviving_ancestor() {
        let dir = std::env::temp_dir().join(format!("eem-prj-fallback-{}", crate::sys::random_hex(6)));
        std::fs::create_dir_all(&dir).unwrap();
        let pid = "prj_0123456789abcdef";
        let mk = |n: u32, branch: &str, parents: &[&str]| -> Value {
            let mut c = Obj::new()
                .with("v", 1)
                .with("project", pid)
                .with("branch", branch)
                .with("message", format!("c{n}").as_str())
                .with("parents", Value::Arr(parents.iter().map(|p| Value::from(*p)).collect()));
            let id = commit_id(&Value::Obj(c.clone()));
            c.set("id", id.into());
            Value::Obj(c)
        };
        let c1 = mk(1, "main", &[]);
        let id = |c: &Value| c.str_of("id").unwrap().to_string();
        let c2 = mk(2, "feat", &[&id(&c1)]);
        let c3 = mk(3, "feat", &[&id(&c2)]);
        let c4 = mk(4, "feat", &[&id(&c1)]);
        // c3 damaged: its id no longer hashes. c2 is listed twice.
        let mut bad = c3.clone();
        bad.as_obj_mut().unwrap().set("message", "tampered".into());
        let lines = [cjson(&c1), cjson(&c2), cjson(&c2), cjson(&bad), cjson(&c4)].join("\n") + "\n";
        std::fs::write(dir.join("commits.jsonl"), lines).unwrap();
        std::fs::write(dir.join("project.json"), format!(r#"{{"v":1,"projectId":"{pid}","sessionId":"s1"}}"#)).unwrap();
        std::fs::write(dir.join("refs.json"), format!(r#"{{"v":1,"branches":[{{"name":"feat","head":"{}"}},{{"name":"main","head":"{}"}}]}}"#, id(&c3), id(&c1))).unwrap();
        let p = Project::load(&dir, false).unwrap();
        assert_eq!(p.commits.len(), 3, "c1, c2 and c4 survive");
        assert_eq!(p.refs.get("feat").map(|r| r.head.clone()), Some(id(&c2)), "c2, the parent of the dropped c3; c4 is newer but not an ancestor");
        assert_eq!(p.refs.get("main").map(|r| r.head.clone()), Some(id(&c1)));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn reproduces_the_spec_vectors() {
        let v = vectors();
        let pid = v.str_of("projectId").unwrap();
        assert_eq!(genesis(pid), v.str_of("genesis").unwrap());
        assert_eq!(commits_genesis(pid), v.str_of("commitsGenesis").unwrap());
        let lines: Vec<String> = v.get("lines").as_arr().unwrap().iter().map(|l| l.as_str().unwrap().to_string()).collect();
        let c1 = chain_next(&genesis(pid), &lines[0]);
        assert_eq!(c1, v.get("chain").as_arr().unwrap()[0].as_str().unwrap());
        assert_eq!(chain_next(&c1, &lines[1]), v.get("chain").as_arr().unwrap()[1].as_str().unwrap());
        // The op lines are what the server writes: stringify of the parsed op.
        for l in &lines {
            assert_eq!(&json::stringify(&json::parse(l).unwrap()), l);
        }
        assert_eq!(cjson(v.get("tree")), v.str_of("treeCjson").unwrap());
        assert_eq!(sha_hex(cjson(v.get("tree")).as_bytes()), v.str_of("treeId").unwrap());
        assert_eq!(sha_hex(cjson(v.get("files")).as_bytes()), v.str_of("filesId").unwrap());
        assert_eq!(commit_id(v.get("commit")), v.str_of("commitId").unwrap());
        // A tree built from the folded state of the two op lines plus the rest equals the vector's
        // entity u1 position: the tree builder keeps vectors and drops bookkeeping.
        let mut st = crate::snapshots::empty_state();
        for l in &lines {
            crate::snapshots::apply_op(&mut st, &json::parse(l).unwrap());
        }
        let t = tree_of(&st, "Altis");
        assert_eq!(cjson(t.get("entities").get("u1").get("position")), "[1.5,2,0]");
        assert!(t.get("entities").get("u1").get_opt("rev").is_none());
        // Round trip tree -> state -> tree.
        assert_eq!(cjson(&tree_of(&state_of_tree(v.get("tree")), "Altis")), v.str_of("treeCjson").unwrap());
    }

    #[test]
    fn base_selection_matches_the_vectors() {
        let v = vectors();
        for d in v.get("dags").as_arr().unwrap() {
            let mut p = Project::new(PathBuf::from("."), "prj_0123456789abcdef", "s", "c");
            for c in d.get("commits").as_arr().unwrap() {
                let id = c.str_of("id").unwrap().to_string();
                p.index.insert(id, p.commits.len());
                p.commits.push(c.clone());
            }
            let (kind, cands) = p.merge_bases(d.str_of("a").unwrap(), d.str_of("b").unwrap());
            let want = d.get("want");
            assert_eq!(kind, want.str_of("kind").unwrap(), "{}", d.str_of("name").unwrap());
            let wc: Vec<String> = want.get("candidates").as_arr().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect();
            assert_eq!(cands, wc, "{}", d.str_of("name").unwrap());
        }
    }

    #[test]
    fn key_merge_matches_the_vectors() {
        let v = vectors();
        for m in v.get("merges").as_arr().unwrap() {
            let r = merge_trees(m.get("base"), m.get("ours"), m.get("theirs"), m.str_of("strategy").unwrap(), &Resolve3::default(), "Altis");
            let got: Vec<String> = r.conflicts.iter().map(|c| c.str_of("key").unwrap().to_string()).collect();
            let want: Vec<String> = m.get("conflicts").as_arr().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect();
            assert_eq!(got, want, "{}", m.str_of("name").unwrap());
        }
        let sa = v.get("merges").as_arr().unwrap().iter().find(|m| m.str_of("name") == Some("same-attr")).unwrap().clone();
        let mut res = Resolve3::default();
        res.by_key.insert("e:u:a:name".into(), "theirs".into());
        res.by_id.insert("u".into(), "ours".into());
        let r = merge_trees(sa.get("base"), sa.get("ours"), sa.get("theirs"), "fail", &res, "Altis");
        assert_eq!(r.conflicts[0].str_of("resolution"), Some("theirs"));
        assert_eq!(r.tree.get("entities").get("u").get("attrs").get("name").as_str(), Some("c"));
        let dm = v.get("merges").as_arr().unwrap().iter().find(|m| m.str_of("name") == Some("delete-modify")).unwrap().clone();
        let ours = merge_trees(dm.get("base"), dm.get("ours"), dm.get("theirs"), "ours", &Resolve3::default(), "Altis");
        assert!(!ours.tree.get("entities").has("u"));
        let theirs = merge_trees(dm.get("base"), dm.get("ours"), dm.get("theirs"), "theirs", &Resolve3::default(), "Altis");
        assert_eq!(cjson(theirs.tree.get("entities").get("u").get("position")), "[4,10,0]");
    }
}
