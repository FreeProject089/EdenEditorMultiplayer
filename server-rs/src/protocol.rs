//! Protocol v1, the input side (port of protocol.ts): envelope and op validation, lobby settings,
//! join codes, roles and permissions, and the code gate. Every bound here is a hostile-input limit
//! and every refusal code goes out on the wire. The protocol suite runs on both servers, so a bound
//! or a code that drifts from Node's shows up there. v:1 never breaks (AGENTS.md 2): add, never
//! rename or remove.

use crate::json::{self, js_len, js_slice_to, Obj, Value};

pub const PROTOCOL_VERSION: i64 = 1;
pub use crate::version::EEM_VERSION;

/// The major of a version such as "0.7.0": the leading digits, which must be followed by a '.'.
/// None otherwise, which the join gate treats as incompatible.
pub fn eem_major(v: &Value) -> Option<i64> {
    let s = json::js_string(v);
    let d: String = s.chars().take_while(|c| c.is_ascii_digit()).collect();
    if d.is_empty() || s[d.len()..].chars().next() != Some('.') {
        return None;
    }
    d.parse().ok()
}

pub const CLIENT_KINDS: &[&str] = &[
    "session.create", "session.join", "session.leave", "session.list", "session.close",
    "op.submit", "sync.request", "snapshot.request", "session.export", "session.import", "prefs.offer",
    "snapshot.create", "snapshot.list", "snapshot.restore", "sync.verify",
    "presence.update", "live.update", "ping.add", "lock.request", "lock.release", "ping",
    "sync.digests", "sync.entities", "sync.full", "mission.replace",
    "lobby.update", "lobby.settings", "lobby.role", "lobby.kick", "lobby.unban", "ui.open", "client.join",
    "test.propose", "test.vote", "test.start", "test.return",
    "diff.get", "session.revert", "snapshot.diff",
    "branch.create", "branch.list", "branch.switch", "branch.delete", "branch.merge",
    "ui.query", "diag.unsynced",
    "mfile.mission", "mfile.put", "mfile.del", "mfile.get", "mfile.resolve", "mfile.list",
    "project.ready", "project.handoff", "project.took", "replica.pull", "replica.meta.get", "replica.blob.get",
    "commit.create", "commit.list", "commit.get", "commit.diff", "commit.checkout", "checkpoint.list",
    "project.hello", "object.put", "object.get", "project.push",
    // 0.7.0: a host pass for the console (consoleh.rs).
    "console.pass",
    // 0.7.0: the session's allow-list (access.rs).
    "allow.get", "allow.add", "allow.remove", "allow.invite", "allow.revoke",
    // 0.7.1: whether this server knows a seat, asked before the resume token is sent (seat.rs).
    "seat.prove",
];

/// Largest WebSocket message accepted from a client.
pub const MAX_FRAME_BYTES: usize = 1024 * 1024;
/// Largest HTTP request body. Ops are capped far below this.
pub const MAX_HTTP_BODY_BYTES: usize = 256 * 1024;
/// One op, serialised. Sized so a full modded loadout or an arsenal box list fits in one `a.` op.
pub const MAX_OP_JSON: usize = 96 * 1024;
pub const MAX_ID_LEN: usize = 64;
pub const MAX_KEY_LEN: usize = 128;
pub const MAX_ATTRS: usize = 160;
/// Server-to-client frames longer than this are fragmented for clients that advertised `frag`.
pub const FRAG_THRESHOLD: usize = 7000;
/// Hard ceiling; the server default is 128 (EEM_MAX_PLAYERS).
pub const MAX_PLAYERS_PER_SESSION: i64 = 256;
pub const MAX_MSG_NEST: usize = 32;

/// Parses a client message. Valid JSON nested past the parser's bound is something Node parses
/// and then refuses in the envelope ('too-deep' for an object root, 'not-an-object' otherwise); a
/// stand-in nested just past MAX_MSG_NEST takes that same path. Only a reqId inside it is lost.
/// Most values in one frame or request body, and most keys in one of its objects. A 1 MiB frame of
/// real ops is far below both (an entity is dozens of bytes per value); text built only to make
/// the parser and the allocator work is refused as `bad-json` before anything handles it.
pub const MAX_WIRE_NODES: usize = 262_144;
pub const MAX_WIRE_KEYS: usize = 32_768;

pub fn parse_wire(text: &str) -> Result<Value, json::ParseError> {
    // Runs on a connection's reader thread (and for an HTTP body) before any lock: a parser bug
    // must cost one bad message, never the thread that releases the connection's slot.
    match std::panic::catch_unwind(|| parse_wire_inner(text)) {
        Ok(r) => r,
        Err(_) => {
            crate::logging::warn("wire.parse_panic", json::Obj::new().with("bytes", text.len() as f64));
            Err(json::ParseError::Syntax)
        }
    }
}

fn parse_wire_inner(text: &str) -> Result<Value, json::ParseError> {
    match json::parse_capped(text, json::MAX_DEPTH, MAX_WIRE_NODES, MAX_WIRE_KEYS) {
        Err(json::ParseError::TooDeep) if text.trim_start().starts_with('{') => {
            let n = MAX_MSG_NEST + 1;
            let deep = json::parse_depth(&("[".repeat(n) + &"]".repeat(n)), n + 1).unwrap_or(Value::Null);
            Ok(Value::Obj(json::Obj::new().with("v", 1).with("deep", deep)))
        }
        Err(json::ParseError::TooDeep) => Ok(Value::Null),
        r => r,
    }
}

pub const OP_TYPES: [&str; 9] = [
    "entity.create", "entity.delete", "entity.transform", "entity.attribute", "entity.type",
    "connection.add", "connection.remove", "mission.attribute", "undo.inverse",
];

pub const ROLES: [&str; 4] = ["host", "admin", "editor", "viewer"];
pub const PERM_KEYS: [&str; 6] = ["edit", "undo", "save", "restore", "test", "lock"];

/// What a client with role EDITOR may do. Host and admin may always, a viewer never submits ops.
/// `restore` starts on (since 0.7.1): the server saves a version before every restore, so one can be
/// taken back, and the host or an admin can switch it off. `test` covers proposing a test, starting
/// one stays with host and admin.
pub fn default_permissions() -> Obj {
    Obj::new().with("edit", true).with("undo", true).with("save", true).with("restore", true).with("test", true).with("lock", true)
}

/// Written beside the stored permissions. A meta file without it comes from a server whose default
/// was `restore: false` and which had no screen to change it (Session::apply_meta).
pub const PERMISSIONS_V: i64 = 2;

pub fn op_permission(t: &str) -> &'static str {
    if t == "undo.inverse" {
        "undo"
    } else {
        "edit"
    }
}

/// Generated join codes leave out 0, O, 1, I and L, which look alike. valid_code still takes any
/// `[A-Z2-9]{4,8}`, as Node does.
pub const CODE_ALPHABET: &str = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

pub fn is_client_kind(k: &str) -> bool {
    !k.is_empty() && CLIENT_KINDS.contains(&k)
}
pub fn is_op_type(t: &str) -> bool {
    OP_TYPES.contains(&t)
}

/// JS String.prototype.trim: Unicode white space plus line terminators and BOM.
pub fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

pub fn is_ctrl(c: char) -> bool {
    (c as u32) < 0x20 || c as u32 == 0x7f
}

pub fn has_ctrl(s: &str) -> bool {
    s.chars().any(is_ctrl)
}

pub fn session_id_ok(s: &str) -> bool {
    !s.is_empty() && s.len() <= 64 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

pub fn branch_ok(s: &str) -> bool {
    let b = s.as_bytes();
    !b.is_empty() && b.len() <= 40 && b[0].is_ascii_alphanumeric() && b.iter().all(|c| c.is_ascii_alphanumeric() || *c == b'.' || *c == b'_' || *c == b'-')
}

pub fn normalize_code(code: &Value) -> String {
    match code.as_str() {
        Some(s) => js_trim(s).to_uppercase(),
        None => String::new(),
    }
}

pub fn valid_code(code: &Value) -> bool {
    let c = normalize_code(code);
    (4..=8).contains(&c.len()) && c.bytes().all(|b| b.is_ascii_uppercase() || (b'2'..=b'9').contains(&b))
}

pub fn valid_role(r: &Value) -> bool {
    r.as_str().map(|s| ROLES.contains(&s)).unwrap_or(false)
}

/// A closed set, refused rather than coerced: a typo must not quietly turn a private lobby public.
pub fn valid_visibility(v: &Value) -> bool {
    matches!(v.as_str(), Some("public") | Some("private"))
}

/// Control characters become spaces, white-space runs collapse, then trim and cap (UTF-16 units).
/// Display strings end up in an Arma dialog with no wrapping, so an unbounded one breaks the layout.
pub fn clean_text(v: &Value, max: usize) -> Option<String> {
    let s = v.as_str()?;
    let mut t = String::new();
    let mut ws = false;
    for c in s.chars() {
        let c = if is_ctrl(c) { ' ' } else { c };
        if c.is_whitespace() || c == '\u{feff}' {
            if !ws {
                t.push(' ');
            }
            ws = true;
        } else {
            t.push(c);
            ws = false;
        }
    }
    let t = js_trim(&t);
    if t.is_empty() {
        return None;
    }
    Some(js_slice_to(t, max).to_string())
}

fn strip_ctrl(s: &str) -> String {
    s.chars().filter(|c| !is_ctrl(*c)).collect()
}

/// Bohemia's base game and DLC. Every install ships their data (ownership only limits use in
/// play), so none of it is ever "missing": 0.5.0 told Jets owners that "jets" was missing.
/// Creator DLC (gm, vn, csla, ws, spe, ef, rf) is a separate download and stays out of this list.
const OFFICIAL_DLC: [&str; 18] = [
    "a3", "arma3", "arma 3", "curator", "kart", "heli", "mark", "expansion", "jets", "argo", "orange", "tacops", "tank",
    "enoch", "contact", "aow", "dlcbundle", "dlcbundle2",
];

pub fn mod_key(name: &str) -> String {
    js_trim(name).trim_start_matches('@').to_lowercase()
}

pub fn is_official_dlc(name: &str) -> bool {
    OFFICIAL_DLC.contains(&mod_key(name).as_str())
}

pub fn sanitize_settings(input: &Value) -> Obj {
    let mut out = Obj::new();
    let Some(i) = input.as_obj() else { return out };
    if let Some(p) = i.get("password").and_then(|v| v.as_str()) {
        if js_len(p) <= 128 {
            out.set("password", p.into());
        }
    }
    if let Some(m) = i.get("map").and_then(|v| v.as_str()) {
        out.set("map", js_slice_to(js_trim(&strip_ctrl(m)), 64).into());
    }
    // Clamped, not dropped: dropping silently left the session at its default size.
    if let Some(mp) = i.get("maxPlayers") {
        if mp.is_int() && mp.as_f64().unwrap_or(0.0) >= 1.0 {
            out.set("maxPlayers", Value::Num(mp.as_f64().unwrap().min(MAX_PLAYERS_PER_SESSION as f64)));
        }
    }
    if let Some(p) = i.get("permissions").and_then(|v| v.as_obj()) {
        let mut perms = Obj::new();
        for k in PERM_KEYS {
            if let Some(b) = p.get(k).and_then(|v| v.as_bool()) {
                perms.set(k, b.into());
            }
        }
        out.set("permissions", Value::Obj(perms));
    }
    if let Some(w) = i.get("world").and_then(|v| v.as_str()) {
        let w = js_slice_to(js_trim(&strip_ctrl(w)), 64).to_string();
        // 'empty' is Arma's no-terrain launch flag, not a terrain: recording it would make every
        // joiner fail the terrain check.
        let w = if w.to_lowercase() == "empty" { String::new() } else { w };
        out.set("world", w.clone().into());
        if !out.contains("map") {
            out.set("map", w.into());
        }
    }
    // Two shapes come in, the client's manifest `{name, version, workshopId}` and the content form
    // `{mod, classes}`, and leave as one row carrying both spellings.
    if let Some(arr) = i.get("requiredMods").and_then(|v| v.as_arr()) {
        let mut rm = Vec::new();
        for m in arr.iter().take(128) {
            let Some(mm) = m.as_obj() else { continue };
            let raw = match mm.get("name").and_then(|v| v.as_str()) {
                Some(n) if !n.is_empty() => n.to_string(),
                _ => mm.get("mod").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            };
            let nm = js_trim(&strip_ctrl(&raw)).to_string();
            let l = js_len(&nm);
            if l == 0 || l > 128 || is_official_dlc(&nm) {
                continue;
            }
            let classes = match mm.get("classes") {
                Some(Value::Num(n)) if n.fract() == 0.0 && *n >= 0.0 => n.min(1000000.0),
                _ => 0.0,
            };
            rm.push(Value::Obj(
                Obj::new()
                    .with("name", nm.clone())
                    .with("mod", nm)
                    .with("version", mm.get("version").and_then(|v| v.as_str()).map(|s| js_slice_to(s, 32)).unwrap_or(""))
                    .with("workshopId", mm.get("workshopId").and_then(|v| v.as_str()).map(|s| js_slice_to(s, 32)).unwrap_or(""))
                    .with("classes", Value::Num(classes)),
            ));
        }
        out.set("requiredMods", Value::Arr(rm));
    }
    for k in ["enforceMods", "strictLocks", "allowInit", "locked", "allowList"] {
        if let Some(b) = i.get(k).and_then(|v| v.as_bool()) {
            out.set(k, b.into());
        }
    }
    if let Some(v) = i.get("compatCode").and_then(|v| v.as_str()) {
        if valid_compat_code(v) {
            out.set("compatCode", v.into());
        }
    }
    if let Some(v) = i.get("visibility") {
        if valid_visibility(v) {
            out.set("visibility", v.clone());
        }
    }
    if let Some(t) = i.get("title").and_then(|v| clean_text(v, 64)) {
        out.set("title", t.into());
    }
    if let Some(t) = i.get("topic").and_then(|v| clean_text(v, 96)) {
        out.set("topic", t.into());
    }
    out
}

pub fn sanitize_mod_list(input: &Value) -> Vec<Value> {
    let Some(a) = input.as_arr() else { return vec![] };
    a.iter()
        .filter(|m| m.str_of("name").map(|n| !n.is_empty() && js_len(n) <= 128).unwrap_or(false))
        .take(512)
        .map(|m| {
            Value::Obj(
                Obj::new()
                    .with("name", m.str_of("name").unwrap_or(""))
                    .with("version", m.str_of("version").map(|s| js_slice_to(s, 32)).unwrap_or("")),
            )
        })
        .collect()
}

const RESERVED_WIN: [&str; 22] = [
    "con", "prn", "aux", "nul", "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8", "com9", "lpt1", "lpt2",
    "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9",
];

/// The mission folder name every member saves under when the host has no saved mission yet
/// (docs/dev/protocol.md, "Mission file name"). Same algorithm as addon fn_missionSlug.sqf, and
/// both are held to tests/fixtures/mission_slug.json: change one and that fixture tells you.
pub fn mission_slug(title: &Value) -> String {
    let src = title.as_str().unwrap_or("");
    let mut s = String::new();
    for ch in src.chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' || ch == '-' {
            s.push(ch);
        } else if ch == ' ' || ch == '.' {
            s.push('_');
        }
    }
    fn trim(v: &str) -> String {
        let mut c = String::new();
        for ch in v.chars() {
            if ch == '_' && c.ends_with('_') {
                continue;
            }
            c.push(ch);
        }
        c.trim_start_matches(['_', '-']).trim_end_matches(['_', '-']).to_string()
    }
    let mut s = trim(&s);
    s = trim(&s.chars().take(40).collect::<String>());
    if s.is_empty() {
        s = "eem_mission".into();
    }
    if RESERVED_WIN.contains(&s.to_lowercase().as_str()) {
        s.push_str("_mission");
    }
    s
}

/// Required mods the client lacks, compared without case and without a leading '@'. Official DLC
/// is never missing.
pub fn missing_mods(required: &[Value], client: &[Value]) -> Vec<Value> {
    let have: Vec<String> = client.iter().map(|m| mod_key(m.str_of("name").unwrap_or(""))).collect();
    required
        .iter()
        .filter(|r| {
            let n = r.str_of("name").unwrap_or("");
            !is_official_dlc(n) && !have.contains(&mod_key(n))
        })
        .cloned()
        .collect()
}

/// True when the value nests at most `max` levels. Iterative on purpose: a hostile 30000-deep
/// array is measured without recursing, which is the whole point of measuring it.
pub fn json_nest_ok(root: &Value, max: usize) -> bool {
    let mut stack: Vec<(&Value, usize)> = vec![(root, 1)];
    if !(root.is_arr() || root.is_obj()) {
        return true;
    }
    while let Some((v, d)) = stack.pop() {
        if d > max {
            return false;
        }
        match v {
            Value::Arr(a) => stack.extend(a.iter().filter(|x| x.is_arr() || x.is_obj()).map(|x| (x, d + 1))),
            Value::Obj(o) => stack.extend(o.values().filter(|x| x.is_arr() || x.is_obj()).map(|x| (x, d + 1))),
            _ => {}
        }
    }
    true
}

pub fn validate_envelope(msg: &Value) -> Option<&'static str> {
    if !msg.is_obj() {
        return Some("not-an-object");
    }
    if !json_nest_ok(msg, MAX_MSG_NEST) {
        return Some("too-deep");
    }
    if msg.get("v").as_f64() != Some(PROTOCOL_VERSION as f64) {
        return Some("version-mismatch");
    }
    match msg.get("kind").as_str() {
        Some(k) if !k.is_empty() => {
            if is_client_kind(k) {
                None
            } else {
                Some("unknown-kind")
            }
        }
        _ => Some("missing-kind"),
    }
}

// Names that would hit Object.prototype in the Node server: an entity map keyed by `toString`
// resolved to an inherited function and got attributes written onto it. Rust maps
// have no prototype, but both servers must refuse the same ops.
pub const FORBIDDEN_KEYS: [&str; 3] = ["__proto__", "constructor", "prototype"];
const OBJECT_PROTO_NAMES: [&str; 12] = [
    "__proto__", "constructor", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "toLocaleString", "toString",
    "valueOf", "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__",
];

pub fn forbidden_key(k: &str) -> bool {
    FORBIDDEN_KEYS.contains(&k)
}

pub fn in_object_prototype(k: &str) -> bool {
    OBJECT_PROTO_NAMES.contains(&k)
}

fn bounded_string(x: Option<&Value>, max: usize) -> bool {
    matches!(x, Some(Value::Str(s)) if js_len(s) <= max)
}

fn finite(v: &Value) -> bool {
    matches!(v, Value::Num(n) if n.is_finite())
}

fn is_vec3(x: &Value) -> bool {
    matches!(x, Value::Arr(a) if a.len() == 3 && a.iter().all(finite))
}

/// Values come from a parser, so they are acyclic; the cap is what stops a deep chain
/// overflowing a recursive fold later.
fn depth_ok(v: &Value, left: i64) -> bool {
    match v {
        Value::Arr(a) => left > 0 && a.iter().all(|x| depth_ok(x, left - 1)),
        Value::Obj(o) => left > 0 && o.iter().all(|(k, x)| !forbidden_key(k) && depth_ok(x, left - 1)),
        _ => true,
    }
}

fn opt_string(p: &Obj, k: &str, max: usize) -> bool {
    p.get(k).is_none() || bounded_string(p.get(k), max)
}

fn ident_ok(s: &str, max: usize) -> bool {
    !s.is_empty() && s.len() <= max && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

// Extension attributes: the Eden attributes of groups, waypoints, markers and triggers travel as
// entity attributes keyed "x." + name. The value is a bounded scalar or a flat list of at most 8
// scalars, so no nested object ever reaches the folded state or another client.
fn ext_scalar(x: &Value) -> bool {
    match x {
        Value::Bool(_) => true,
        Value::Num(n) => n.is_finite() && n.abs() < 1e9,
        Value::Str(s) => js_len(s) <= 20000,
        _ => false,
    }
}

fn ext_value_ok(v: &Value) -> bool {
    match v {
        Value::Arr(a) => a.len() <= 8 && a.iter().all(|x| ext_scalar(x) && x.as_str().map(|s| js_len(s) <= 200).unwrap_or(true)),
        _ => ext_scalar(v),
    }
}

/// Generic Eden attributes, keyed "a." + the Eden name, vanilla or modded: plain data only, arrays
/// nested at most 7 deep with at most 6000 values. Anything else is `op-bad-attrs`.
fn gen_value_ok(v: &Value) -> bool {
    fn walk(x: &Value, depth: usize, nodes: &mut usize) -> bool {
        *nodes += 1;
        if *nodes > 6000 || depth > 7 {
            return false;
        }
        match x {
            Value::Bool(_) => true,
            Value::Num(n) => n.is_finite() && n.abs() < 1e12,
            Value::Str(s) => js_len(s) <= 20000,
            Value::Arr(a) => a.iter().all(|e| walk(e, depth + 1, nodes)),
            _ => false,
        }
    }
    let mut n = 0;
    walk(v, 0, &mut n)
}

pub fn gen_key_ok(k: &str) -> bool {
    k.strip_prefix("a.").map(|r| ident_ok(r, 64)).unwrap_or(false)
}

fn attr_key_ok(k: &str) -> bool {
    if let Some(r) = k.strip_prefix("x.") {
        return ident_ok(r, 48);
    }
    if k.starts_with("a.") {
        return gen_key_ok(k);
    }
    true
}

fn attr_value_ok(k: &str, v: Option<&Value>) -> bool {
    let null = Value::Null;
    let v = v.unwrap_or(&null);
    if k.starts_with("x.") {
        return ext_value_ok(v);
    }
    if k.starts_with("a.") {
        return gen_value_ok(v);
    }
    true
}

// The code gate. Attributes whose value is SQF are accepted only while the session's `allowInit`
// is on. Clients enforce the same rule; this is the server's own check, so a modified client
// cannot push code into a session that forbids it. Only a non-empty string can carry code, so a
// number or a boolean under a code-like name passes.
const CODE_TOKENS: [&str; 8] = ["init", "condition", "statement", "statements", "script", "scripts", "expression", "code"];
/// Event words: a word that starts with one is code ("oneachframe", "onloadmission").
const CODE_EVENTS: [&str; 7] = ["onplace", "oncreate", "onload", "ontimer", "oneach", "onactivation", "ondeactivation"];

fn code_word(w: &str) -> bool {
    CODE_TOKENS.contains(&w) || CODE_EVENTS.iter().any(|e| w.starts_with(e))
}

pub fn is_code_key(key: &str) -> bool {
    let name = key.strip_prefix("x.").or_else(|| key.strip_prefix("a.")).unwrap_or(key);
    let low = name.to_lowercase();
    if low == "onactivation" || low == "ondeactivation" {
        return true;
    }
    // 3den Enhanced's event handler attributes are code editors with no code word in the name
    // (ENH_EventHandlers_Killed, ENH_MissionEventHandlers_EachFrame). The addon finds them by
    // their control in the game's config (fn_missionAttrList); the server has no config, so they
    // are named here.
    if low.starts_with("enh_eventhandlers_") || low.starts_with("enh_missioneventhandlers_") {
        return true;
    }
    // CBA modules compile these attributes as SQF.
    if low.starts_with("cba_module") && ["_attackposition", "_defendposition", "_patrolposition", "_timeout", "_executablecode"].iter().any(|t| low.ends_with(t)) {
        return true;
    }
    // Words, so "unitInit" and "Module_Code" match while "description" (which merely contains
    // "script") and "activationType" do not. The event names are listed as one word ("onload")
    // but camelCase writes them as two ("onLoad" is "on" + "load"): an "on" is also tried glued
    // to the word after it. Before that glue, a.onLoad and Scenario.onLoad went through a session
    // with allowInit off. (A glued "on" + "init" is caught by "init" alone anyway.)
    let words = code_words(name);
    words.iter().enumerate().any(|(i, w)| code_word(w) || (w == "on" && words.get(i + 1).map(|n| code_word(&format!("on{n}"))).unwrap_or(false)))
}

/// The lowercase words of an attribute name, the way the code gate reads them (docs/dev/protocol.md,
/// "The code gate"; the game's fn_isCodeKey.sqf cuts the same way). Anything that is not an ASCII
/// letter separates words (`_`, `.`, digits). Inside a run of letters a word starts at an
/// uppercase letter after a lowercase one ("unitInit"), and at an uppercase letter between an
/// uppercase one and a lowercase one ("ENHOnLoad" is ENH, On, Load).
pub fn code_words(name: &str) -> Vec<String> {
    let c: Vec<char> = name.chars().collect();
    let mut out = Vec::new();
    let mut cur = String::new();
    for i in 0..c.len() {
        let ch = c[i];
        if !ch.is_ascii_alphabetic() {
            if !cur.is_empty() {
                out.push(std::mem::take(&mut cur));
            }
            continue;
        }
        if ch.is_ascii_uppercase() && i > 0 {
            let p = c[i - 1];
            let next_low = c.get(i + 1).map(|n| n.is_ascii_lowercase()).unwrap_or(false);
            if p.is_ascii_lowercase() || (p.is_ascii_uppercase() && next_low) {
                if !cur.is_empty() {
                    out.push(std::mem::take(&mut cur));
                }
            }
        }
        cur.push(ch.to_ascii_lowercase());
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

fn code_value(v: &Value) -> bool {
    match v {
        Value::Str(s) => !s.is_empty(),
        Value::Arr(a) => a.iter().any(code_value),
        _ => false,
    }
}

/// A diary `<execute` link runs SQF when clicked, whatever attribute holds it.
fn holds_execute(v: &Value) -> bool {
    match v {
        Value::Str(s) => s.to_lowercase().contains("<execute"),
        Value::Arr(a) => a.iter().any(holds_execute),
        Value::Obj(o) => o.values().any(holds_execute),
        _ => false,
    }
}

/// 3den Enhanced attributes whose value is compiled, whatever its type.
fn compiles_entity_attr(key: &str) -> bool {
    let name = key.strip_prefix("x.").or_else(|| key.strip_prefix("a.")).unwrap_or(key);
    name.eq_ignore_ascii_case("ENH_HoldAction")
}

fn compiles_mission_attr(section: Option<&str>, key: &str) -> bool {
    let full = match section.filter(|s| !s.is_empty()) {
        Some(s) => format!("{}.{}", s, key),
        None => key.to_string(),
    }
    .to_lowercase();
    full == "scenario.enh_airdrop" || full == "scenario.enh_spr"
}

pub(crate) fn entity_attr_code(k: &str, v: &Value) -> bool {
    (is_code_key(k) && code_value(v)) || holds_execute(v) || (compiles_entity_attr(k) && !matches!(v, Value::Null))
}

/// Arma's own loading-screen texts (Eden's Scenario > OnLoadMission, description.ext's
/// onLoadName / onLoadIntro, the same keys in mission.sqm's ScenarioData): text shown to players,
/// never compiled. Only where the server knows it is that vanilla key (a Scenario mission
/// attribute, a mission.sqm line); `a.onLoadMission` on an entity is a mod's and stays code.
pub fn vanilla_load_text(k: &str) -> bool {
    matches!(k.to_ascii_lowercase().as_str(), "onloadmission" | "onloadname" | "onloadintro")
}

pub(crate) fn mission_attr_code(section: Option<&str>, k: &str, v: &Value) -> bool {
    let text = section.map(|s| s.eq_ignore_ascii_case("scenario")).unwrap_or(false) && vanilla_load_text(k);
    (is_code_key(k) && !text && code_value(v)) || holds_execute(v) || (compiles_mission_attr(section, k) && !matches!(v, Value::Null))
}

/// Frames that carry entity or mission content; with allowInit off their code is withheld.
pub const CODE_VIEW_KINDS: [&str; 12] = [
    "op.broadcast", "session.state", "branch.state", "snapshot.state", "sync.full.state", "sync.entities.page", "diff.state",
    "snapshot.diffState", "branch.mergePreview", "mission.replaced", "commit.data", "commit.diffState",
];

/// What a member of a code-off session is shown: code attributes and mission values removed,
/// an attribute op that sets code turned into a removal. The stored data is not touched.
pub fn strip_code(v: &mut Value) -> bool {
    let mut changed = false;
    match v {
        Value::Obj(o) => {
            let is_op = o.get("type").map(|t| t.is_str()).unwrap_or(false) && o.get("payload").map(|p| p.is_obj()).unwrap_or(false);
            if is_op {
                changed |= strip_op_code(o);
            }
            if let Some(Value::Obj(a)) = o.get_mut("attrs") {
                let bad: Vec<String> = a.iter().filter(|(k, v)| entity_attr_code(k, v)).map(|(k, _)| k.clone()).collect();
                for k in &bad {
                    a.remove(k);
                }
                changed |= !bad.is_empty();
            }
            if let Some(Value::Obj(m)) = o.get_mut("mission") {
                let bad: Vec<String> = m
                    .iter()
                    .filter(|(k, v)| {
                        let (sec, key) = k.split_once('.').map(|(a, b)| (Some(a), b)).unwrap_or((None, k.as_str()));
                        mission_attr_code(sec, key, v)
                    })
                    .map(|(k, _)| k.clone())
                    .collect();
                for k in &bad {
                    m.remove(k);
                }
                changed |= !bad.is_empty();
            }
            // A diff's mission rows (`{ key: "Section.key", before?, after? }`): the row stays, so
            // the member sees that the key changed, without the code on either side.
            if let Some(Value::Arr(rows)) = o.get_mut("mission") {
                for r in rows.iter_mut() {
                    let Value::Obj(row) = r else { continue };
                    let Some(k) = row.get("key").and_then(|k| k.as_str()).map(String::from) else { continue };
                    let (sec, key) = k.split_once('.').map(|(a, b)| (Some(a), b)).unwrap_or((None, k.as_str()));
                    for side in ["before", "after"] {
                        if row.get(side).map(|v| mission_attr_code(sec, key, v)).unwrap_or(false) {
                            row.remove(side);
                            changed = true;
                        }
                    }
                }
            }
            // A diff's field rows (`changes: [{ field: "attrs.init", before, after }]`): same rule.
            if let Some(Value::Arr(rows)) = o.get_mut("changes") {
                for r in rows.iter_mut() {
                    let Value::Obj(row) = r else { continue };
                    let Some(k) = row.get("field").and_then(|f| f.as_str()).and_then(|f| f.strip_prefix("attrs.")).map(String::from) else { continue };
                    for side in ["before", "after"] {
                        if row.get(side).map(|v| entity_attr_code(&k, v)).unwrap_or(false) {
                            row.remove(side);
                            changed = true;
                        }
                    }
                }
            }
            for (_, c) in o.iter_mut() {
                changed |= strip_code(c);
            }
        }
        Value::Arr(a) => {
            for c in a.iter_mut() {
                changed |= strip_code(c);
            }
        }
        _ => {}
    }
    changed
}

fn strip_op_code(o: &mut crate::json::Obj) -> bool {
    let t = o.get("type").and_then(|t| t.as_str()).unwrap_or("").to_string();
    let Some(Value::Obj(q)) = o.get_mut("payload") else { return false };
    let hit = match t.as_str() {
        "entity.attribute" => {
            let rm = q.get("remove").and_then(|v| v.as_bool()) == Some(true);
            match (q.get("key").and_then(|v| v.as_str()), q.get("value")) {
                (Some(k), Some(v)) if !rm && entity_attr_code(k, v) => {
                    q.remove("value");
                    q.set("remove", true.into());
                    true
                }
                _ => false,
            }
        }
        "mission.attribute" => match (q.get("key").and_then(|v| v.as_str()), q.get("value")) {
            (Some(k), Some(v)) if mission_attr_code(q.get("section").and_then(|s| s.as_str()), k, v) => {
                q.remove("value");
                true
            }
            _ => false,
        },
        _ => false,
    };
    if hit {
        o.set("codeWithheld", true.into());
    }
    hit
}

/// True when the op writes SQF into the mission, looking inside an undo's inverse too.
pub fn op_carries_code(op: &Value) -> bool {
    let Some(q) = op.get("payload").as_obj() else { return false };
    match op.get("type").as_str() {
        Some("entity.create") => match q.get("attrs").and_then(|a| a.as_obj()) {
            Some(a) => a.iter().any(|(k, v)| entity_attr_code(k, v)),
            None => false,
        },
        Some("entity.attribute") => {
            let rm = q.get("remove").and_then(|v| v.as_bool()) == Some(true);
            match (q.get("key").and_then(|v| v.as_str()), q.get("value")) {
                (Some(k), Some(v)) => !rm && entity_attr_code(k, v),
                _ => false,
            }
        }
        Some("mission.attribute") => match (q.get("key").and_then(|v| v.as_str()), q.get("value")) {
            (Some(k), Some(v)) => mission_attr_code(q.get("section").and_then(|s| s.as_str()), k, v),
            _ => false,
        },
        Some("undo.inverse") => match q.get("inverse") {
            Some(i) if i.is_obj() => op_carries_code(i),
            _ => false,
        },
        _ => false,
    }
}

fn wp_index_ok(v: Option<&Value>) -> bool {
    match v {
        None => true,
        Some(Value::Num(n)) => n.fract() == 0.0 && *n >= 0.0 && *n <= 9999.0,
        _ => false,
    }
}

/// Per-type payload check; an error code or None. `inner` is true for the op an undo.inverse
/// wraps, which may not itself be an undo.inverse: that is what bounds the recursion.
pub fn validate_payload(t: &str, payload: Option<&Value>, inner: bool) -> Option<&'static str> {
    let empty = Value::obj();
    let payload = payload.unwrap_or(&empty);
    // A delete's payload is always {}, but it is relayed, so it is bounded anyway.
    if t == "entity.delete" {
        return match payload {
            Value::Arr(a) => (!(a.len() <= 16 && depth_ok(payload, 4))).then_some("op-bad-payload"),
            Value::Obj(o) => (!(o.len() <= 16 && depth_ok(payload, 4))).then_some("op-bad-payload"),
            _ => Some("op-bad-payload"),
        };
    }
    let Some(p) = payload.as_obj() else { return Some("op-bad-payload") };
    if !depth_ok(payload, 12) {
        return Some("op-bad-payload");
    }
    let ctrl_str = |k: &str, max: usize| -> bool {
        match p.get(k) {
            None => true,
            Some(v) => bounded_string(Some(v), max) && !has_ctrl(v.as_str().unwrap_or("")),
        }
    };
    match t {
        "entity.create" => {
            if !opt_string(p, "kind", 32) || !opt_string(p, "class", MAX_KEY_LEN) {
                return Some("op-bad-payload");
            }
            // `mod` is relayed to peers who may not have it, so it is bounded and free of control
            // characters. A fractional, huge or negative wpIndex is refused, never clamped.
            if !ctrl_str("mod", 64) || !ctrl_str("group", 128) || !wp_index_ok(p.get("wpIndex")) {
                return Some("op-bad-payload");
            }
            if p.get("position").map(|v| !is_vec3(v)).unwrap_or(false) {
                return Some("op-bad-position");
            }
            if p.get("rotation").map(|v| !is_vec3(v)).unwrap_or(false) {
                return Some("op-bad-rotation");
            }
            if let Some(a) = p.get("attrs") {
                let Some(a) = a.as_obj() else { return Some("op-bad-attrs") };
                if a.len() > MAX_ATTRS {
                    return Some("op-bad-attrs");
                }
                for (k, v) in a.iter() {
                    let l = js_len(k);
                    if l == 0 || l > MAX_KEY_LEN || forbidden_key(k) || !attr_key_ok(k) || !attr_value_ok(k, Some(v)) {
                        return Some("op-bad-attrs");
                    }
                }
            }
            None
        }
        "entity.transform" => {
            if p.get("position").map(|v| !is_vec3(v)).unwrap_or(false) {
                return Some("op-bad-position");
            }
            if p.get("rotation").map(|v| !is_vec3(v)).unwrap_or(false) {
                return Some("op-bad-rotation");
            }
            if p.get("scale").map(|v| !finite(v)).unwrap_or(false) || !wp_index_ok(p.get("wpIndex")) {
                return Some("op-bad-payload");
            }
            None
        }
        "entity.attribute" => {
            let key = match p.get("key") {
                Some(Value::Str(k)) if js_len(k) <= MAX_KEY_LEN && !k.is_empty() && !forbidden_key(k) => k.clone(),
                _ => return Some("op-bad-attrs"),
            };
            if p.get("remove").map(|v| !v.is_bool()).unwrap_or(false) {
                return Some("op-bad-payload");
            }
            if !attr_key_ok(&key) {
                return Some("op-bad-attrs");
            }
            let rm = p.get("remove").and_then(|v| v.as_bool()) == Some(true);
            if !rm && (key.starts_with("x.") || key.starts_with("a.")) {
                match p.get("value") {
                    None => return Some("op-bad-attrs"),
                    Some(v) => {
                        if !attr_value_ok(&key, Some(v)) {
                            return Some("op-bad-attrs");
                        }
                    }
                }
            }
            None
        }
        "entity.type" => {
            let mut named = false;
            for k in ["objectType", "logicType", "waypointType"] {
                match p.get(k) {
                    None | Some(Value::Null) => {}
                    Some(Value::Num(_)) => named = true,
                    Some(v) => {
                        if !bounded_string(Some(v), MAX_KEY_LEN) {
                            return Some("op-bad-payload");
                        }
                        named = true;
                    }
                }
            }
            // A type change that names no type would be a silent no-op.
            if !named {
                return Some("op-bad-payload");
            }
            None
        }
        "connection.add" | "connection.remove" => {
            for k in ["connection", "from", "to"] {
                match p.get(k) {
                    Some(Value::Str(s)) if !s.is_empty() && js_len(s) <= MAX_KEY_LEN => {}
                    _ => return Some("op-bad-payload"),
                }
            }
            // A link to itself is never an Eden connection.
            if p.get("from") == p.get("to") {
                return Some("op-bad-payload");
            }
            None
        }
        "mission.attribute" => {
            if p.get("section").is_some() && !bounded_string(p.get("section"), 64) {
                return Some("op-bad-payload");
            }
            match p.get("key") {
                Some(Value::Str(k)) if js_len(k) <= MAX_KEY_LEN && !k.is_empty() && !forbidden_key(k) => {}
                _ => return Some("op-bad-attrs"),
            }
            match p.get("value") {
                None | Some(Value::Null) => None,
                Some(v @ Value::Arr(_)) => (!gen_value_ok(v)).then_some("op-bad-payload"),
                Some(Value::Bool(_)) => None,
                Some(Value::Num(n)) => (!n.is_finite()).then_some("op-bad-payload"),
                Some(Value::Str(s)) => (js_len(s) > 20000).then_some("op-bad-payload"),
                _ => Some("op-bad-payload"),
            }
        }
        "undo.inverse" => {
            if inner {
                return Some("op-bad-payload");
            }
            if p.get("undoes").is_some() && !bounded_string(p.get("undoes"), MAX_ID_LEN) {
                return Some("op-bad-payload");
            }
            let Some(inv) = p.get("inverse").and_then(|v| v.as_obj()) else { return Some("op-bad-inverse") };
            match inv.get("type").and_then(|v| v.as_str()) {
                Some(t) if is_op_type(t) && t != "undo.inverse" => {
                    if inv.get("entityId").is_some() && !bounded_string(inv.get("entityId"), MAX_ID_LEN) {
                        return Some("op-bad-inverse");
                    }
                    validate_payload(t, inv.get("payload"), true)
                }
                _ => Some("op-bad-inverse"),
            }
        }
        _ => Some("op-unknown-type"),
    }
}

/// Validates a client op frame; the refusal code, or None. Run before anything is stamped.
pub fn validate_op(op: &Value) -> Option<String> {
    let Some(o) = op.as_obj() else { return Some("op-not-an-object".into()) };
    for f in ["operationId", "clientId", "sessionId", "type", "entityId"] {
        match o.get(f) {
            Some(Value::Str(s)) if !s.is_empty() => {
                if js_len(s) > MAX_ID_LEN {
                    return Some(format!("op-too-long-{}", f));
                }
            }
            _ => return Some(format!("op-missing-{}", f)),
        }
    }
    let eid = op.str_of("entityId").unwrap_or("");
    if forbidden_key(eid) || in_object_prototype(eid) {
        return Some("op-bad-entityId".into());
    }
    let t = op.str_of("type").unwrap_or("");
    if !is_op_type(t) {
        return Some("op-unknown-type".into());
    }
    if let Some(r) = o.get("revision") {
        if r.as_f64() != Some(0.0) {
            return Some("op-revision-must-be-0".into());
        }
    }
    if let Some(p) = o.get("payload") {
        if !p.is_obj() && !p.is_arr() {
            return Some("op-bad-payload".into());
        }
    }
    if let Some(b) = o.get("baseRevision") {
        if !b.is_int() || b.as_f64().unwrap_or(-1.0) < 0.0 {
            return Some("op-bad-baseRevision".into());
        }
    }
    if let Some(b) = o.get("branch") {
        if !b.as_str().map(branch_ok).unwrap_or(false) {
            return Some("op-bad-branch".into());
        }
    }
    // Every op one user action produced shares a batch tag, so undo can invert the whole action.
    // Opaque to the server, which only bounds and relays it.
    if let Some(b) = o.get("batch") {
        match b.as_str() {
            Some(s) if !s.is_empty() && js_len(s) <= MAX_ID_LEN && !has_ctrl(s) => {}
            _ => return Some("op-bad-batch".into()),
        }
    }
    if !matches!(o.get("timestamp"), Some(Value::Num(n)) if n.is_finite()) {
        return Some("op-missing-timestamp".into());
    }
    if let Some(bad) = validate_payload(t, o.get("payload"), false) {
        return Some(bad.into());
    }
    // The inverse acts on the entity the wrapper names, nothing else.
    if t == "undo.inverse" {
        let inv = op.get("payload").get("inverse");
        if let Some(e) = inv.get_opt("entityId") {
            if e.as_str() != Some(eid) {
                return Some("op-bad-inverse".into());
            }
        }
    }
    if js_len(&json::stringify(op)) > MAX_OP_JSON {
        return Some("op-too-large".into());
    }
    None
}

pub fn valid_compat_code(v: &str) -> bool {
    v == "off" || v == "reviewed" || v == "all"
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slugs_match_fixture() {
        let raw = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../tests/fixtures/mission_slug.json")).unwrap();
        let v = json::parse(&raw).unwrap();
        let cases = v.get("cases").as_arr().cloned().or_else(|| v.as_arr().cloned()).unwrap();
        assert!(!cases.is_empty());
        for c in cases {
            let input = if c.is_arr() { c.as_arr().unwrap()[0].clone() } else { c.get("in").clone() };
            let want = if c.is_arr() { c.as_arr().unwrap()[1].clone() } else { c.get("out").clone() };
            assert_eq!(Value::Str(mission_slug(&input)), want, "{:?}", input);
        }
    }

    #[test]
    fn deep_wire_messages_answer_like_node() {
        let deep = "[".repeat(30000) + &"]".repeat(30000);
        let m = parse_wire(&format!("{{\"v\":1,\"kind\":\"ping\",\"x\":{}}}", deep)).unwrap();
        assert_eq!(validate_envelope(&m), Some("too-deep"));
        assert_eq!(validate_envelope(&parse_wire(&deep).unwrap()), Some("not-an-object"));
        assert!(parse_wire(&format!("{{\"x\":{}", deep)).is_err());
    }

    #[test]
    fn execute_links_and_compiled_3den_enhanced_attributes_are_code() {
        let op = |t: &str, p: &str| json::parse(&format!(r#"{{"type":"{t}","payload":{p}}}"#)).unwrap();
        assert!(op_carries_code(&op("entity.attribute", r#"{"key":"description","value":"see <EXECUTE expression='x'>here</execute>"}"#)));
        assert!(op_carries_code(&op("entity.attribute", r#"{"key":"a.notes","value":[1,["deep <execute expression=''>"]]}"#)));
        assert!(op_carries_code(&op("entity.create", r#"{"attrs":{"a.briefing":"<execute expression='hint 1'>go</execute>"}}"#)));
        assert!(op_carries_code(&op("mission.attribute", r#"{"section":"Intel","key":"briefingName","value":"<execute expression='1'>"}"#)));
        assert!(op_carries_code(&op("entity.attribute", r#"{"key":"a.enh_holdaction","value":[true,"",0]}"#)));
        assert!(op_carries_code(&op("entity.create", r#"{"attrs":{"a.ENH_HoldAction":false}}"#)));
        assert!(op_carries_code(&op("mission.attribute", r#"{"section":"scenario","key":"ENH_Airdrop","value":1}"#)));
        // Code editors without a code word in the name (3den Enhanced event handlers).
        assert!(op_carries_code(&op("mission.attribute", r#"{"section":"Scenario","key":"ENH_MissionEventHandlers_EachFrame","value":"hint 1"}"#)));
        assert!(is_code_key("x.ENH_EventHandlers_Killed") && !is_code_key("x.ENH_EventHandlersNote"));
        assert!(op_carries_code(&op("mission.attribute", r#"{"section":"Scenario","key":"enh_spr","value":[0,1]}"#)));
        assert!(op_carries_code(&op("mission.attribute", r#"{"section":"EEMCompat","key":"cba-settings|k|ace_x","value":"[1, {<EXECUTE expression='x'>}]"}"#)));
        assert!(op_carries_code(&op("entity.attribute", r#"{"key":"a.CBA_ModuleAttack_attackPosition","value":"getPos player"}"#)));
        assert!(!op_carries_code(&op("mission.attribute", r#"{"section":"EEMCompat","key":"cba-settings|k|ace_x","value":"[1, true]"}"#)));
        assert!(!op_carries_code(&op("entity.attribute", r#"{"key":"description","value":"execute the plan"}"#)));
        assert!(!op_carries_code(&op("entity.attribute", r#"{"key":"a.ENH_HoldAction","remove":true,"value":1}"#)));
        assert!(!op_carries_code(&op("mission.attribute", r#"{"section":"Intel","key":"ENH_Airdrop","value":1}"#)));
        assert!(!op_carries_code(&op("mission.attribute", r#"{"section":"Scenario","key":"ENH_SPR","value":null}"#)));
    }

    #[test]
    fn code_keys() {
        assert!(is_code_key("init") && is_code_key("unitInit") && is_code_key("Module_Code") && is_code_key("x.onActivation"));
        assert!(!is_code_key("description") && !is_code_key("activationType"));
        for k in ["CBA_ModuleAttack_attackPosition", "a.cba_moduledefend_DEFENDPOSITION", "x.CBA_ModulePatrol_patrolPosition", "CBA_ModuleAttack_timeout", "CBA_ModuleX_executableCode"] {
            assert!(is_code_key(k), "{k}");
        }
        assert!(!is_code_key("timeout") && !is_code_key("Module_timeout") && !is_code_key("CBA_ModuleAttack_attackRadius"));
    }

    /// The shared fixture the game's fn_isCodeKey.sqf is held to as well. The event names written
    /// in camelCase (a.onLoad, a.onEachFrame, Scenario.onLoad) once went through as plain text.
    #[test]
    fn code_keys_match_fixture() {
        let raw = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../tests/fixtures/code_keys.json")).unwrap();
        let v = json::parse(&raw).unwrap();
        let cases = v.get("cases").as_arr().cloned().unwrap();
        assert!(cases.len() >= 30);
        let wrong: Vec<String> = cases
            .iter()
            .filter_map(|c| {
                let a = c.as_arr().unwrap();
                let (name, want) = (a[0].as_str().unwrap().to_string(), matches!(a[1], Value::Bool(true)));
                (is_code_key(&name) != want).then(|| format!("{name} should be {want}"))
            })
            .collect();
        assert!(wrong.is_empty(), "{wrong:?}");
        // The same names as ops of a session with allowInit off: code is code wherever it rides.
        let attr = |k: &str| json::parse(&format!(r#"{{"type":"entity.attribute","payload":{{"key":"{k}","value":"hint 1"}}}}"#)).unwrap();
        let mission = |k: &str| json::parse(&format!(r#"{{"type":"mission.attribute","payload":{{"section":"Scenario","key":"{k}","value":"hint 1"}}}}"#)).unwrap();
        for k in ["a.onLoad", "x.onCreate", "a.onPlace", "a.onTimer", "a.onEachFrame", "a.ENH_onLoad"] {
            assert!(op_carries_code(&attr(k)), "{k}");
        }
        assert!(op_carries_code(&mission("onLoad")));
        assert!(!op_carries_code(&mission("OnLoadMission")), "the loading screen text is text");
        assert!(op_carries_code(&attr("a.onLoadMission")), "on an entity it is a mod's, and code");
        assert!(!crate::mfiles::sqm_has_code("class ScenarioData\n{\n\tonLoadMission=\"Welcome\";\n\tonLoadName=\"Op\";\n};\n"));
        assert!(crate::mfiles::sqm_has_code("class X\n{\n\tonLoad=\"hint 1\";\n};\n"));
    }

    /// No input makes the wire parser panic: random bytes, and every escape cut or bent in the
    /// ways that once sliced a str inside a character (`"\u00€"` killed the reader thread).
    #[test]
    fn wire_parser_never_panics() {
        let mut seed = 0x9e37_79b9_7f4a_7c15u64;
        let mut next = move || {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            seed
        };
        let pieces: [&str; 22] = [
            "{", "}", "[", "]", "\"", "\\", "\\u", "\\u00", "\\ud800", "\\udc00", "\\ud83d\\u", "€", "é", "😀", ":", ",", "0", "-1e9", "true", "nul", "\"x\"", " ",
        ];
        let check = |t: &str| {
            let r = std::panic::catch_unwind(|| {
                let _ = parse_wire_inner(t);
                let _ = json::parse(t);
            });
            assert!(r.is_ok(), "panic on {t:?}");
        };
        for t in [r#"{"x":"\u00€"}"#, r#"{"x":"\u€"}"#, r#"{"x":"\ud800\u00é"}"#, r#"["\u0"#, r#"{"\u12😀":1}"#, "\"\\ud83d\\ude0", "\"\\", "\"\\u"] {
            check(t);
        }
        // A quarter start deeper than MAX_DEPTH, so the too-deep path's validity scan (scan_valid)
        // reads the same bent escapes.
        let deep = "[".repeat(json::MAX_DEPTH + 40);
        for t in [r#"{"x":"\u00€"}"#, r#"["\u€"]"#, "\"\\u12"] {
            check(&format!("{deep}{t}"));
            check(&format!("{{\"a\":{deep}{t}"));
        }
        for k in 0..40000 {
            let n = (next() % 24) as usize;
            let mut t = if k % 4 == 0 { deep.clone() } else { String::new() };
            for _ in 0..n {
                t.push_str(pieces[(next() % pieces.len() as u64) as usize]);
            }
            check(&t);
        }
        for _ in 0..20000 {
            let n = (next() % 48) as usize;
            let bytes: Vec<u8> = (0..n).map(|_| (next() & 0xff) as u8).collect();
            check(&String::from_utf8_lossy(&bytes));
        }
    }

    #[test]
    fn ops() {
        let ok = json::parse(r#"{"operationId":"o","clientId":"c","sessionId":"s","type":"entity.create","entityId":"e","timestamp":1,"payload":{"position":[1,2,3],"attrs":{"x.a":[1,"b"],"a.b":[[1]]}}}"#).unwrap();
        assert_eq!(validate_op(&ok), None);
        let bad = json::parse(r#"{"operationId":"o","clientId":"c","sessionId":"s","type":"entity.create","entityId":"toString","timestamp":1}"#).unwrap();
        assert_eq!(validate_op(&bad).as_deref(), Some("op-bad-entityId"));
        let deep = json::parse(r#"{"v":1,"kind":"ping","a":[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[1]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]}"#).unwrap();
        assert_eq!(validate_envelope(&deep), Some("too-deep"));
    }
}
