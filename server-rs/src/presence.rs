//! Presence: ephemeral per-client state, throttled, never persisted (port of presence.ts).
//! Every bound here is a security limit: a presence frame is relayed to every peer.

use crate::json::{js_number, js_string, stringify, Obj, Value};
use crate::palette::{hex_to_rgb, peer_palette, round3, PEER_PALETTE};
use crate::protocol::{clean_text, js_trim};
use crate::session::Session;

// Clients send at most 4 Hz, only on change. A faster update is coalesced, not
// dropped (dropping would lose the last position of a player who stops).
pub const FANOUT_INTERVAL_MS: f64 = 500.0;
pub const MAX_SELECTION: usize = 64;
pub const MAX_NAME: usize = 32;
pub const MAX_LIVE_ITEMS: usize = 32;

/// The picker palette as `[r,g,b]` triples (`PEER_COLORS` in the TS), computed once.
pub fn peer_colors() -> &'static [[f64; 3]] {
    static COLORS: std::sync::OnceLock<Vec<[f64; 3]>> = std::sync::OnceLock::new();
    COLORS.get_or_init(peer_palette)
}

// JavaScript number semantics, shared with activity.rs (`Number()` itself is json::js_number).
// They must round like V8: the expected values in the tests below were taken from Node.

/// `Math.round`: ties go toward +Infinity.
pub(crate) fn js_round(x: f64) -> f64 {
    if !x.is_finite() {
        return x;
    }
    let f = x.floor();
    if x - f >= 0.5 {
        f + 1.0
    } else {
        f
    }
}

/// V8's `Math.hypot` (scaled, Kahan-compensated), so the camera bounds cut at the same place.
fn js_hypot(v: &[f64]) -> f64 {
    let mut max = 0.0f64;
    for x in v {
        let a = x.abs();
        if a.is_infinite() {
            return f64::INFINITY;
        }
        if a.is_nan() {
            return f64::NAN;
        }
        if a > max {
            max = a;
        }
    }
    if max == 0.0 {
        return 0.0;
    }
    let mut sum = 0.0f64;
    let mut comp = 0.0f64;
    for x in v {
        let n = x.abs() / max;
        let summand = n * n - comp;
        let pre = sum + summand;
        comp = (pre - sum) - summand;
        sum = pre;
    }
    sum.sqrt() * max
}

fn num_arr(v: &[f64]) -> Value {
    Value::Arr(v.iter().map(|x| Value::Num(*x)).collect())
}

fn is_hex_body(s: &[u8]) -> bool {
    s.iter().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(c))
}

/// Validate a client-chosen marker colour: any "#rrggbb", or three finite numbers in 0..1.
/// The 0.02 tolerance (SQF rounding, HSV round trips) is clamped rather than rejected.
pub fn sanitize_color(input: &Value) -> Option<[f64; 3]> {
    let owned;
    let arr: &Vec<Value> = match input {
        Value::Str(s) => {
            let hex = js_trim(s).to_lowercase();
            let b = hex.as_bytes();
            if !(b.len() == 7 && b[0] == b'#' && is_hex_body(&b[1..])) {
                return None;
            }
            let rgb = hex_to_rgb(&hex)?;
            owned = rgb.iter().map(|x| Value::Num(*x)).collect::<Vec<_>>();
            &owned
        }
        Value::Arr(a) => a,
        _ => return None,
    };
    if arr.len() != 3 {
        return None;
    }
    let n: Vec<f64> = arr.iter().map(|x| js_number(Some(x))).collect();
    if !n.iter().all(|x| x.is_finite() && *x >= -0.02 && *x <= 1.02) {
        return None;
    }
    // Snap to a whole 8-bit step so every peer draws the same colour.
    let q = |x: f64| js_round(x.max(0.0).min(1.0) * 255.0) / 255.0;
    Some([q(n[0]), q(n[1]), q(n[2])])
}

/// A colour as '#rrggbb' or '#rrggbbaa' (lower case), or None. A legacy `[r,g,b]` triple in 0..1
/// is accepted and converted.
pub fn sanitize_hex_color(input: &Value) -> Option<String> {
    if let Value::Str(s) = input {
        let hex = js_trim(s).to_lowercase();
        let b = hex.as_bytes();
        let ok = (b.len() == 7 || b.len() == 9) && b[0] == b'#' && is_hex_body(&b[1..]);
        return if ok { Some(hex) } else { None };
    }
    let rgb = sanitize_color(input)?;
    let mut s = String::from("#");
    for n in rgb {
        s.push_str(&format!("{:02x}", js_round(n * 255.0) as u32));
    }
    Some(s)
}

/// `parseInt(s, 16)`: leading hex digits, NaN when there are none.
fn parse_int_hex(s: &str) -> f64 {
    let t = js_trim(s);
    let t = t.strip_prefix("0x").or_else(|| t.strip_prefix("0X")).unwrap_or(t);
    let mut acc = 0.0f64;
    let mut any = false;
    for c in t.chars() {
        match c.to_digit(16) {
            Some(d) => {
                acc = acc * 16.0 + d as f64;
                any = true;
            }
            None => break,
        }
    }
    if any {
        acc
    } else {
        f64::NAN
    }
}

/// `#rrggbb[aa]` -> `[r,g,b,a]` in 0..1 (what SQF draws with). A bad alpha comes out NaN
/// (serialised as null), exactly as Node's parseInt does; the test pins it.
pub fn hex_to_rgba(hex: &str) -> [f64; 4] {
    let rgb = hex_to_rgb(&crate::json::js_slice(hex, 0, 7)).unwrap_or([1.0, 1.0, 1.0]);
    let a = if crate::json::js_len(hex) == 9 { round3(parse_int_hex(&crate::json::js_slice(hex, 7, 9)) / 255.0) } else { 1.0 };
    [rgb[0], rgb[1], rgb[2], a]
}

/// A stable colour for a client that never chose one, so two peers do not both draw as the
/// same default (djb2 over UTF-16 code units, 32-bit).
pub fn default_color(client_id: &str) -> &'static str {
    let mut h: u32 = 5381;
    for u in client_id.encode_utf16() {
        h = h.wrapping_mul(33).wrapping_add(u as u32);
    }
    PEER_PALETTE[h as usize % PEER_PALETTE.len()]
}

fn nonempty(s: &Option<String>) -> Option<&str> {
    s.as_deref().filter(|c| !c.is_empty())
}

/// The colour a client is known by: its chosen one, else its presence colour, else a stable default.
pub fn client_color(session: &Session, client_id: &str) -> String {
    if let Some(c) = session.clients.get(client_id).and_then(|c| nonempty(&c.color)) {
        return c.to_string();
    }
    if let Some(p) = session.presence.get(client_id) {
        if p.get("color").truthy() {
            return js_string(p.get("color"));
        }
    }
    default_color(client_id).to_string()
}

fn finite_vec(v: &Value, n: usize) -> Option<Vec<f64>> {
    let a = v.as_arr()?;
    if a.len() != n {
        return None;
    }
    a.iter().map(|x| x.as_f64().filter(|f| f.is_finite())).collect()
}

fn in_bounds(v: &[f64]) -> bool {
    v.iter().all(|x| x.abs() <= 100000.0)
}

/// Camera: `[[x,y,z],[dx,dy,dz]]`. Older addons send `[[x,y,z], heading]` (a number), still
/// accepted. Anything else is Null (dropped, not relayed).
pub fn sanitize_camera(v: &Value) -> Value {
    let Some(a) = v.as_arr() else { return Value::Null };
    if a.len() != 2 {
        return Value::Null;
    }
    let Some(p) = finite_vec(&a[0], 3) else { return Value::Null };
    if !in_bounds(&p) {
        return Value::Null;
    }
    if let Some(d) = finite_vec(&a[1], 3) {
        let h = js_hypot(&d);
        if h > 0.001 && h < 1000.0 {
            return Value::Arr(vec![num_arr(&p), num_arr(&d)]);
        }
    }
    if let Some(n) = a[1].as_f64() {
        if n.is_finite() {
            return Value::Arr(vec![num_arr(&p), Value::Num(n)]);
        }
    }
    Value::Null
}

/// `^[A-Za-z0-9_.:-]{1,64}$`
fn entity_ok(s: &str) -> bool {
    !s.is_empty() && s.len() <= 64 && s.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b':' | b'-'))
}

/// Editing: one entity uuid, or ''.
pub fn sanitize_editing(v: &Value) -> String {
    match v.as_str() {
        Some(s) if entity_ok(s) => s.to_string(),
        _ => String::new(),
    }
}

/// One live edit frame's items: `[{entityId, pos, rot}]`. Invalid items are dropped, at most
/// MAX_LIVE_ITEMS are kept (and at most twice that many are looked at), positions/rotations
/// must be finite and bounded.
pub fn sanitize_live_items(v: &Value) -> Vec<Value> {
    let Some(a) = v.as_arr() else { return vec![] };
    let mut out = Vec::new();
    let cap = a.len().min(MAX_LIVE_ITEMS * 2);
    for it in a.iter().take(cap) {
        if out.len() >= MAX_LIVE_ITEMS {
            break;
        }
        // Arrays are `typeof 'object'` in the TS but have no entityId, so they fail below anyway.
        let Value::Obj(o) = it else { continue };
        let id = sanitize_editing(o.get("entityId").unwrap_or(&Value::Null));
        if id.is_empty() {
            continue;
        }
        let Some(pos) = o.get("pos").and_then(|p| finite_vec(p, 3)) else { continue };
        if !in_bounds(&pos) {
            continue;
        }
        let mut rot = vec![0.0, 0.0, 0.0];
        // `rot !== undefined`: an explicit null drops the item.
        if let Some(r) = o.get("rot") {
            match finite_vec(r, 3) {
                Some(r) if in_bounds(&r) => rot = r,
                _ => continue,
            }
        }
        out.push(Value::Obj(Obj::new().with("entityId", id).with("pos", num_arr(&pos)).with("rot", num_arr(&rot))));
    }
    out
}

/// Distinct valid entity ids, at most MAX_SELECTION.
pub fn sanitize_selection(v: &Value) -> Vec<String> {
    let Some(a) = v.as_arr() else { return vec![] };
    let mut out: Vec<String> = Vec::new();
    for x in a {
        if out.len() >= MAX_SELECTION {
            break;
        }
        let Some(s) = x.as_str() else { continue };
        if !entity_ok(s) || out.iter().any(|y| y == s) {
            continue;
        }
        out.push(s.to_string());
    }
    out
}

/// Result of `update_presence` (the TS `{status, changed, identity}`).
#[derive(Clone, Debug, PartialEq)]
pub struct PresenceUpdate {
    /// "ok" or "unchanged".
    pub status: &'static str,
    /// False when nothing that peers see differs from before (relay only on change).
    pub changed: bool,
    /// The client record's colour changed (persisted by the caller).
    pub identity: bool,
}

#[cfg(test)]
impl PresenceUpdate {
    pub fn to_value(&self) -> Value {
        Value::Obj(Obj::new().with("status", self.status).with("changed", self.changed).with("identity", self.identity))
    }
}

/// Update presence for `client_id` from a presence.update frame. Every field is sanitised; a
/// field the client did not send keeps its previous value. The stored entry is a JSON object
/// `{clientId, selection, camera, editing, color, rgb, colorIndex, updatedAt}`.
pub fn update_presence(session: &mut Session, client_id: &str, presence: &Value, now: Option<f64>) -> PresenceUpdate {
    let now = now.unwrap_or_else(crate::limits::now_ms);
    let prev = session.presence.get(client_id).cloned();
    let fresh = prev.is_none();
    // `undefined` (absent) vs value: None is undefined.
    let prev_field = |k: &str| prev.as_ref().and_then(|p| p.get_opt(k).cloned());

    let hex_in = match presence.get_opt("color") {
        None => None,
        Some(c) => sanitize_hex_color(c),
    };
    let rec_color = session.clients.get(client_id).and_then(|c| nonempty(&c.color).map(String::from));
    let color: String = match &hex_in {
        Some(h) => h.clone(),
        None => match rec_color {
            Some(c) => c,
            None => match prev_field("color").filter(|c| c.truthy()) {
                Some(c) => js_string(&c),
                None => default_color(client_id).to_string(),
            },
        },
    };
    let camera: Option<Value> = match presence.get_opt("camera") {
        None => {
            if prev.is_some() {
                prev_field("camera")
            } else {
                Some(Value::Null)
            }
        }
        Some(c) => Some(sanitize_camera(c)),
    };
    let selection: Option<Value> = match presence.get_opt("selection") {
        None => {
            if prev.is_some() {
                prev_field("selection")
            } else {
                Some(Value::Arr(vec![]))
            }
        }
        Some(s) => Some(Value::Arr(sanitize_selection(s).into_iter().map(Value::Str).collect())),
    };
    let editing: Option<Value> = match presence.get_opt("editing") {
        None => {
            if prev.is_some() {
                prev_field("editing")
            } else {
                Some(Value::Str(String::new()))
            }
        }
        Some(e) => Some(Value::Str(sanitize_editing(e))),
    };
    let rgba = hex_to_rgba(&color);

    let key = |cam: Option<Value>, sel: Option<Value>, ed: Option<Value>, col: Option<Value>| {
        stringify(&Value::Arr(vec![cam.unwrap_or(Value::Null), sel.unwrap_or(Value::Null), ed.unwrap_or(Value::Null), col.unwrap_or(Value::Null)]))
    };
    let before = if prev.is_some() { key(prev_field("camera"), prev_field("selection"), prev_field("editing"), prev_field("color")) } else { String::new() };
    let q = hex_to_rgb(&crate::json::js_slice(&color, 0, 7)).unwrap_or([0.0, 0.0, 0.0]);
    let color_index = peer_colors()
        .iter()
        .position(|p| (p[0] - q[0]).abs() < 0.006 && (p[1] - q[1]).abs() < 0.006 && (p[2] - q[2]).abs() < 0.006)
        .map(|i| i as f64)
        .unwrap_or(-1.0);
    let entry = Obj::new()
        .with("clientId", client_id)
        .with_opt("selection", selection.clone())
        .with_opt("camera", camera.clone())
        .with_opt("editing", editing.clone())
        .with("color", color.as_str())
        .with("rgb", num_arr(&rgba))
        .with("colorIndex", color_index)
        .with("updatedAt", now);
    session.presence.set(client_id, Value::Obj(entry));
    let mut identity = false;
    if let (Some(h), Some(rec)) = (&hex_in, session.clients.get_mut(client_id)) {
        if rec.color.as_deref() != Some(h.as_str()) {
            rec.color = Some(h.clone());
            identity = true;
        }
    }
    let after = key(camera, selection, editing, Some(Value::Str(color)));
    let changed = fresh || before != after;
    PresenceUpdate { status: if changed { "ok" } else { "unchanged" }, changed, identity }
}

/// A presence.state client list: the sanitised entry, then identity from the client record
/// (`Object.assign({}, entry, {name, role, color, branch})`, so `color` keeps its place).
pub fn presence_list(session: &Session) -> Vec<Value> {
    session
        .presence
        .values()
        .map(|p| {
            let mut o = p.as_obj().cloned().unwrap_or_default();
            // Entries are written only by update_presence, so clientId is a string.
            let id = js_string(p.get("clientId"));
            let c = session.clients.get(&id);
            o.set("name", match c {
                Some(c) => Value::from(c.name.as_str()),
                None => p.get("clientId").clone(),
            });
            o.set("role", Value::from(c.map(|c| c.role.as_str()).unwrap_or("editor")));
            let color = match c.and_then(|c| nonempty(&c.color)) {
                Some(col) => Value::from(col),
                None if p.get("color").truthy() => p.get("color").clone(),
                None => Value::from(default_color(&id)),
            };
            o.set("color", color);
            // Which line of work this member is on: from the client record branch.switch writes,
            // never from a presence frame.
            o.set("branch", Value::from(c.map(|c| c.branch.as_str()).filter(|b| !b.is_empty()).unwrap_or("main")));
            Value::Obj(o)
        })
        .collect()
}

/// Display names go through the same bound everywhere presence carries one.
pub fn presence_name(v: &Value) -> Option<String> {
    clean_text(v, MAX_NAME)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::json::parse;
    use crate::session::ClientRecord;

    fn j(s: &str) -> Value {
        parse(s).unwrap()
    }

    #[test]
    fn colours_like_node() {
        // Expected values from Node: p.sanitizeColor / p.sanitizeHexColor / p.hexToRgba / p.defaultColor.
        let sc = |s: &str| match sanitize_color(&j(s)) {
            Some(a) => stringify(&num_arr(&a)),
            None => "null".into(),
        };
        assert_eq!(sc("\" #A3BF35 \""), "[0.6392156862745098,0.7490196078431373,0.20784313725490197]");
        assert_eq!(sc("[0.5,1.02,-0.02]"), "[0.5019607843137255,1,0]");
        assert_eq!(sc("[0.5,1.03,0]"), "null");
        assert_eq!(sc("[null,null,null]"), "[0,0,0]");
        assert_eq!(sc("[\"0.5\",true,[1]]"), "[0.5019607843137255,1,1]");
        assert_eq!(sc("[1,1]"), "null");
        assert_eq!(sc("[1,1,1,1]"), "null");
        assert_eq!(sc("[{},0,0]"), "null");
        assert_eq!(sc("\"#a3bf35ff\""), "null");
        assert_eq!(sc("12"), "null");
        let hc = |s: &str| sanitize_hex_color(&j(s)).unwrap_or_else(|| "null".into());
        assert_eq!(hc("\" #A3BF35FF \""), "#a3bf35ff");
        assert_eq!(hc("\"#a3bf3\""), "null");
        assert_eq!(hc("\"#a3bf35f\""), "null");
        assert_eq!(hc("\"red\""), "null");
        assert_eq!(hc("[0.5,0.25,1]"), "#8040ff");
        assert_eq!(hc("[0.002,0.998,0.5]"), "#01fe80");
        assert_eq!(hc("[1e999,0,0]"), "null");
        assert_eq!(hc("null"), "null");
        let rgba = |s: &str| stringify(&num_arr(&hex_to_rgba(s)));
        assert_eq!(rgba("#a3bf3580"), "[0.639,0.749,0.208,0.502]");
        assert_eq!(rgba("#a3bf35"), "[0.639,0.749,0.208,1]");
        assert_eq!(rgba("#zzzzzz"), "[1,1,1,1]");
        assert_eq!(rgba("#a3bf35zz"), "[0.639,0.749,0.208,null]");
        assert_eq!(default_color("c1"), "#0b0f29");
        assert_eq!(default_color("alice"), "#290b1e");
        assert_eq!(default_color("é😀x"), "#290b1e");
        assert_eq!(default_color(""), "#174a52");
    }

    #[test]
    fn camera_selection_editing_like_node() {
        let cam = |s: &str| stringify(&sanitize_camera(&j(s)));
        assert_eq!(cam("[[1,2,3],[0,0,1]]"), "[[1,2,3],[0,0,1]]");
        assert_eq!(cam("[[1,2,3],90]"), "[[1,2,3],90]");
        assert_eq!(cam("[[1,2,3],[0,0,0]]"), "null");
        assert_eq!(cam("[[1,2,3],[0,0,1000]]"), "null");
        assert_eq!(cam("[[1,2,3],[0,0,999.9]]"), "[[1,2,3],[0,0,999.9]]");
        assert_eq!(cam("[[1,2,3],[0.0005773502691896258,0.0005773502691896258,0.0005773502691896258]]"), "null");
        assert_eq!(cam("[[1,2,3],[0.000577351,0.000577351,0.000577351]]"), "[[1,2,3],[0.000577351,0.000577351,0.000577351]]");
        assert_eq!(cam("[[100001,0,0],0]"), "null");
        assert_eq!(cam("[[100000,0,-100000],0]"), "[[100000,0,-100000],0]");
        assert_eq!(cam("[[1,2],0]"), "null");
        assert_eq!(cam("[[1,2,\"3\"],0]"), "null");
        assert_eq!(cam("[[1,2,3],\"9\"]"), "null");
        assert_eq!(cam("[[1,2,3],[0,0,1],5]"), "null");
        assert_eq!(cam("{}"), "null");
        assert_eq!(sanitize_editing(&j("\"ab:c.d-e_1\"")), "ab:c.d-e_1");
        assert_eq!(sanitize_editing(&j("\"a b\"")), "");
        assert_eq!(sanitize_editing(&j(&format!("\"{}\"", "a".repeat(65)))), "");
        assert_eq!(sanitize_editing(&j("\"a\\u0000\"")), "");
        assert_eq!(sanitize_editing(&j("\"é\"")), "");
        let many: Vec<String> = (0..100).map(|i| format!("\"e{i}\"")).collect();
        let sel = sanitize_selection(&j(&format!("[\"x\",\"x\",5,null,\"bad id\",{}]", many.join(","))));
        assert_eq!(sel.len(), 64);
        assert_eq!(sel[0], "x");
        assert_eq!(sel[1], "e0");
        assert_eq!(sel[63], "e62");
        assert!(sanitize_selection(&j("\"x\"")).is_empty());
    }

    #[test]
    fn live_items_like_node() {
        // JSON.stringify(p.sanitizeLiveItems([...])) from Node.
        let input = r#"[{"entityId":"a","pos":[1,2,3]},{"entityId":"b","pos":[1,2,3],"rot":[0,90,0]},{"entityId":"c","pos":[1,2,3],"rot":null},{"entityId":"d","pos":[1,2,100001]},{"entityId":"e e","pos":[1,2,3]},{"entityId":"f","pos":[1,2]},[1,2,3],null,7,{"entityId":"g","pos":[1,"2",3]},{"entityId":"h","pos":[0,0,0],"rot":[0,0,-100001]},{"entityId":"i","pos":[-100000,0,0.5],"rot":[1,2,3],"extra":1}]"#;
        assert_eq!(
            stringify(&Value::Arr(sanitize_live_items(&j(input)))),
            r#"[{"entityId":"a","pos":[1,2,3],"rot":[0,0,0]},{"entityId":"b","pos":[1,2,3],"rot":[0,90,0]},{"entityId":"i","pos":[-100000,0,0.5],"rot":[1,2,3]}]"#
        );
        // 40 good items: capped at 32.
        let good: Vec<String> = (0..40).map(|i| format!(r#"{{"entityId":"e{i}","pos":[{i},0,0]}}"#)).collect();
        assert_eq!(sanitize_live_items(&j(&format!("[{}]", good.join(",")))).len(), 32);
        // 64 bad items then good ones: only the first 64 are looked at.
        let mut mix: Vec<String> = (0..64).map(|_| "{}".to_string()).collect();
        mix.push(r#"{"entityId":"late","pos":[0,0,0]}"#.into());
        assert!(sanitize_live_items(&j(&format!("[{}]", mix.join(",")))).is_empty());
        assert!(sanitize_live_items(&j("{}")).is_empty());
    }

    #[test]
    fn update_presence_like_node() {
        // Same sequence run in Node on createSessionState('s') with a client record c1 {name:'Al', role:'editor', branch:'b1'}.
        let mut s = Session::new("s");
        s.clients.set("c1", ClientRecord { name: "Al".into(), role: "editor".into(), branch: "b1".into(), ..Default::default() });
        let r1 = update_presence(&mut s, "c1", &j(r#"{"camera":[[1,2,3],[0,0,1]],"selection":["x","x","y"],"editing":"x"}"#), Some(1000.0));
        assert_eq!(stringify(&r1.to_value()), r#"{"status":"ok","changed":true,"identity":false}"#);
        let r2 = update_presence(&mut s, "c1", &j(r#"{"selection":["x","y"]}"#), Some(2000.0));
        assert_eq!(stringify(&r2.to_value()), r#"{"status":"unchanged","changed":false,"identity":false}"#);
        let r3 = update_presence(&mut s, "c1", &j(r##"{"color":"#2E3BA3","camera":null}"##), Some(3000.0));
        assert_eq!(stringify(&r3.to_value()), r#"{"status":"ok","changed":true,"identity":true}"#);
        let r4 = update_presence(&mut s, "c2", &j(r#"{"color":[2,0,0],"selection":"x","editing":5}"#), Some(4000.0));
        assert_eq!(stringify(&r4.to_value()), r#"{"status":"ok","changed":true,"identity":false}"#);
        let r5 = update_presence(&mut s, "c2", &j(r##"{"color":"#12345678"}"##), Some(5000.0));
        assert_eq!(stringify(&r5.to_value()), r#"{"status":"ok","changed":true,"identity":false}"#);
        assert_eq!(s.clients.get("c1").unwrap().color.as_deref(), Some("#2e3ba3"));
        assert_eq!(stringify(&Value::Arr(presence_list(&s))), PRESENCE_LIST_NODE);
    }

    const PRESENCE_LIST_NODE: &str = r##"[{"clientId":"c1","selection":["x","y"],"camera":null,"editing":"x","color":"#2e3ba3","rgb":[0.18,0.231,0.639,1],"colorIndex":28,"updatedAt":3000,"name":"Al","role":"editor","branch":"b1"},{"clientId":"c2","selection":[],"camera":null,"editing":"","color":"#12345678","rgb":[0.071,0.204,0.337,0.471],"colorIndex":-1,"updatedAt":5000,"name":"c2","role":"editor","branch":"main"}]"##;

    #[test]
    fn names() {
        assert_eq!(presence_name(&j("\"  a\\u0001\\u0002b  \"")).as_deref(), Some("a b"));
        assert_eq!(presence_name(&j(&format!("\"{}\"", "x".repeat(40)))).map(|s| s.len()), Some(32));
        assert_eq!(presence_name(&j("\"   \"")), None);
        assert_eq!(presence_name(&j("5")), None);
    }
}
