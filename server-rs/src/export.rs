//! Export the authoritative state of a session as a download.
//!
//! Two shapes, both built from the SAME fold the server already trusts
//! (snapshots::fold_to_revision), never from anything a client sent about itself:
//!   json  a self-describing document: meta, live entities, mission attributes.
//!   sqm   an .sqm-LIKE text (class Mission / Entities / ItemN). It is meant to be
//!         read, diffed and archived, and it follows the layout of an Eden
//!         mission.sqm, but it is NOT promised to open in Eden unchanged: only a
//!         real Eden save is. The file says so in its first lines.
//!
//! Bounded: at most MAX_ENTITIES entities and MAX_BYTES of output. Over a bound
//! the export is refused with `too-large` rather than silently cut. Secrets never enter it.
//! Code is NOT stripped here. The one caller, `/admin/api/export` in admin.rs, refuses a join-code
//! reader of a code-off session whose data holds code (`code-withheld`) before it gets this far;
//! the admin token gets the data as stored. A new caller must make the same check.
//! The outputs are pinned to the Node generator's bytes (`matches_the_node_reference`).

use crate::json::{self, js_sort, js_string, num_to_string, Obj, Value};
use crate::limits::now_ms;
use crate::logging::iso_time;
use crate::session::{Session, MAIN};
use crate::snapshots::fold_to_revision;

pub const MAX_ENTITIES: usize = 20000;
pub const MAX_BYTES: usize = 8 * 1024 * 1024;

#[derive(Clone, Debug, PartialEq)]
pub struct ExportOk {
    pub content_type: &'static str,
    pub filename: String,
    pub body: String,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ExportErr {
    pub error: &'static str,
    pub message: String,
}

fn safe_name(s: &str) -> String {
    let mut t = String::new();
    let mut run = false;
    for c in s.chars() {
        if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
            t.push(c);
            run = false;
        } else {
            if !run {
                t.push('_');
            }
            run = true;
        }
    }
    let t: String = t.trim_matches('_').chars().take(48).collect();
    if t.is_empty() {
        "session".into()
    } else {
        t
    }
}

/// SQM string literal: quotes are DOUBLED, there is no backslash escape.
fn q_str(s: &str) -> String {
    let mut o = String::with_capacity(s.len() + 2);
    o.push('"');
    let mut nl = false;
    for c in s.chars() {
        if c == '\r' || c == '\n' {
            if !nl {
                o.push(' ');
            }
            nl = true;
            continue;
        }
        nl = false;
        if c == '"' {
            o.push_str("\"\"");
        } else {
            o.push(c);
        }
    }
    o.push('"');
    o
}

/// `q(v)` of a value: `String(v)`, '' for null or undefined.
fn q(v: Option<&Value>) -> String {
    match v {
        None | Some(Value::Null) => q_str(""),
        Some(x) => q_str(&js_string(x)),
    }
}

/// `Math.round` (ties toward +Infinity).
fn js_round(x: f64) -> f64 {
    let f = x.floor();
    if x - f >= 0.5 {
        f + 1.0
    } else {
        f
    }
}

fn num_f(n: f64) -> String {
    if n.is_finite() {
        num_to_string(js_round(n * 1000.0) / 1000.0)
    } else {
        "0".into()
    }
}

fn num(v: &Value) -> String {
    match v {
        Value::Num(n) => num_f(*n),
        _ => "0".into(),
    }
}

/// `arr[i]` of a JavaScript value (undefined on anything that is not an array).
fn idx(v: &Value, i: usize) -> Value {
    v.as_arr().and_then(|a| a.get(i)).cloned().unwrap_or(Value::Null)
}

/// `(d || 0) * Math.PI / 180`, formatted.
fn rad(d: &Value) -> String {
    let n = if d.truthy() { crate::json::js_number(Some(d)) } else { 0.0 };
    num_f((n * std::f64::consts::PI) / 180.0)
}

/// `v || fallback`.
fn or<'a>(v: &'a Value, fallback: &'a Value) -> &'a Value {
    if v.truthy() {
        v
    } else {
        fallback
    }
}

fn zero3() -> Value {
    Value::Arr(vec![Value::Num(0.0), Value::Num(0.0), Value::Num(0.0)])
}

fn live_entities(state: &Value) -> Vec<(String, &Value)> {
    let ents = state.get("entities");
    let mut ids = ents.as_obj().map(|o| o.key_list()).unwrap_or_default();
    js_sort(&mut ids);
    ids.into_iter()
        .filter_map(|id| {
            let e = ents.get(&id);
            let live = e.truthy() && !e.get("deleted").truthy() && matches!(e.get("class").as_str(), Some(c) if !c.is_empty());
            if live {
                Some((id, e))
            } else {
                None
            }
        })
        .collect()
}

/// Only keys that are valid config identifiers reach the sqm text: anything else would break the
/// `key=value;` line. The json export keeps every key.
fn attr_key_ok(k: &str) -> bool {
    let b = k.as_bytes();
    !b.is_empty() && (b[0].is_ascii_alphabetic() || b[0] == b'_') && b.iter().all(|c| c.is_ascii_alphanumeric() || *c == b'_')
}

fn to_sqm(meta: &Value, ents: &[(String, &Value)]) -> String {
    let mut l: Vec<String> = Vec::new();
    let t = |k: &str| crate::snapshots::js_text(meta.get_opt(k));
    l.push("// EEM export (sqm-like). Authoritative server state, not an Eden save: open the real mission in Eden to keep editing.".into());
    l.push(format!("// session={} branch={} revision={}", t("sessionId"), t("branch"), t("revision")));
    l.push("version=54;".into());
    l.push("class EEMExport".into());
    l.push("{".into());
    l.push(format!("\tsessionId={};", q(meta.get_opt("sessionId"))));
    l.push(format!("\tbranch={};", q(meta.get_opt("branch"))));
    l.push(format!("\trevision={};", t("revision")));
    l.push(format!("\texportedAt={};", q(meta.get_opt("exportedAt"))));
    l.push("};".into());
    l.push("class Mission".into());
    l.push("{".into());
    l.push("\tclass Entities".into());
    l.push("\t{".into());
    l.push(format!("\t\titems={};", ents.len()));
    let z3 = zero3();
    let object = Value::from("Object");
    let empty = Value::obj();
    for (i, (id, e)) in ents.iter().enumerate() {
        let p = or(e.get("position"), &z3);
        let r = or(e.get("rotation"), &z3);
        l.push(format!("\t\tclass Item{}", i));
        l.push("\t\t{".into());
        l.push(format!("\t\t\tdataType={};", q(Some(or(e.get("kind"), &object)))));
        l.push("\t\t\tclass PositionInfo".into());
        l.push("\t\t\t{".into());
        // .sqm order is [x, height, y]; Eden attributes are [x, y, height].
        l.push(format!("\t\t\t\tposition[]={{{},{},{}}};", num(&idx(p, 0)), num(&idx(p, 2)), num(&idx(p, 1))));
        l.push(format!("\t\t\t\tangles[]={{{},{},{}}};", rad(&idx(r, 0)), rad(&idx(r, 2)), rad(&idx(r, 1))));
        l.push("\t\t\t};".into());
        l.push(format!("\t\t\teemId={};", q_str(id)));
        l.push(format!("\t\t\ttype={};", q(e.get_opt("class"))));
        let attrs = or(e.get("attrs"), &empty);
        let mut keys: Vec<String> = match attrs {
            Value::Obj(o) => o.key_list(),
            Value::Arr(a) => (0..a.len()).map(|i| i.to_string()).collect(),
            Value::Str(s) => (0..json::js_len(s)).map(|i| i.to_string()).collect(),
            _ => vec![],
        };
        js_sort(&mut keys);
        keys.retain(|k| attr_key_ok(k));
        if !keys.is_empty() {
            l.push("\t\t\tclass Attributes".into());
            l.push("\t\t\t{".into());
            for k in &keys {
                let v = attrs.get(k);
                let line = match v {
                    Value::Str(s) => q_str(s),
                    Value::Num(n) if n.is_finite() => num_f(*n),
                    Value::Bool(b) => (if *b { "1" } else { "0" }).to_string(),
                    _ => q_str(&json::stringify(v)),
                };
                l.push(format!("\t\t\t\t{}={};", k, line));
            }
            l.push("\t\t\t};".into());
        }
        l.push("\t\t};".into());
    }
    l.push("\t};".into());
    l.push("};".into());
    l.join("\n") + "\n"
}

/// `JSON.stringify(v, null, 1)`.
pub fn stringify_indent1(v: &Value) -> String {
    fn go(o: &mut String, v: &Value, ind: usize) {
        match v {
            Value::Arr(a) if !a.is_empty() => {
                o.push_str("[\n");
                for (i, x) in a.iter().enumerate() {
                    if i > 0 {
                        o.push_str(",\n");
                    }
                    o.push_str(&" ".repeat(ind + 1));
                    go(o, x, ind + 1);
                }
                o.push('\n');
                o.push_str(&" ".repeat(ind));
                o.push(']');
            }
            Value::Obj(m) if !m.is_empty() => {
                o.push_str("{\n");
                for (i, (k, x)) in m.iter().enumerate() {
                    if i > 0 {
                        o.push_str(",\n");
                    }
                    o.push_str(&" ".repeat(ind + 1));
                    o.push_str(&json::quote(k));
                    o.push_str(": ");
                    go(o, x, ind + 1);
                }
                o.push('\n');
                o.push_str(&" ".repeat(ind));
                o.push('}');
            }
            _ => o.push_str(&json::stringify(v)),
        }
    }
    let mut s = String::new();
    go(&mut s, v, 0);
    s
}

/// Build one export. `format` is 'json' or 'sqm' ('' is json); `branch` defaults to main.
pub fn export_session(session: &Session, format: &str, branch: Option<&str>) -> Result<ExportOk, ExportErr> {
    export_session_at(session, format, branch, now_ms())
}

/// `export_session` with the export time given (milliseconds since the epoch).
pub fn export_session_at(session: &Session, format: &str, branch: Option<&str>, now: f64) -> Result<ExportOk, ExportErr> {
    let sqm = match format {
        "sqm" => true,
        "json" | "" => false,
        _ => return Err(ExportErr { error: "bad-format", message: "format must be json or sqm".into() }),
    };
    let br = branch.filter(|b| !b.is_empty()).unwrap_or(MAIN);
    let Some(state) = fold_to_revision(session, session.revision, Some(br)) else {
        return Err(ExportErr { error: "unknown-branch", message: "no such branch, or history compacted past it".into() });
    };
    let ents = live_entities(&state);
    if ents.len() > MAX_ENTITIES {
        return Err(ExportErr { error: "too-large", message: format!("more than {} entities", MAX_ENTITIES) });
    }
    let meta = Value::Obj(
        Obj::new()
            .with("sessionId", session.session_id.as_str())
            .with("branch", br)
            .with("revision", session.revision)
            .with("exportedAt", iso_time(now))
            .with("entities", ents.len()),
    );
    let body = if sqm {
        to_sqm(&meta, &ents)
    } else {
        let z3 = zero3();
        let object = Value::from("Object");
        let empty = Value::obj();
        let list: Vec<Value> = ents
            .iter()
            .map(|(id, e)| {
                Value::Obj(
                    Obj::new()
                        .with("entityId", id.as_str())
                        .with("kind", or(e.get("kind"), &object).clone())
                        .with_opt("class", e.get_opt("class").cloned())
                        .with("position", or(e.get("position"), &z3).clone())
                        .with("rotation", or(e.get("rotation"), &z3).clone())
                        .with("attrs", or(e.get("attrs"), &empty).clone()),
                )
            })
            .collect();
        let doc = Obj::new()
            .with("v", 1)
            .with("kind", "eem.export")
            .with("meta", meta.clone())
            .with("entities", Value::Arr(list))
            .with("mission", or(state.get("mission"), &empty).clone());
        stringify_indent1(&Value::Obj(doc))
    };
    if body.len() > MAX_BYTES {
        return Err(ExportErr { error: "too-large", message: format!("export exceeds {} bytes", MAX_BYTES) });
    }
    let stem = format!("EEM_{}_{}_r{}", safe_name(&session.session_id), safe_name(br), session.revision);
    Ok(ExportOk {
        content_type: if sqm { "text/plain; charset=utf-8" } else { "application/json; charset=utf-8" },
        filename: format!("{}{}", stem, if sqm { ".sqm.txt" } else { ".json" }),
        body,
    })
}


#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::archive::tests::{fixture_session, NOW};

    fn as_json(r: &ExportOk) -> String {
        json::stringify(&Value::Obj(Obj::new().with("contentType", r.content_type).with("filename", r.filename.as_str()).with("body", r.body.as_str())))
    }

    pub(crate) fn scenario() -> Vec<(&'static str, String)> {
        let s = fixture_session();
        let errs: Vec<Value> = [export_session_at(&s, "xml", Some(""), NOW), export_session_at(&s, "json", Some("nope"), NOW)]
            .into_iter()
            .map(|r| Value::from(r.map(|_| "ok".to_string()).unwrap_or_else(|e| format!("{}: {}", e.error, e.message))))
            .collect();
        vec![
            ("exportJson", as_json(&export_session_at(&s, "json", Some(""), NOW).unwrap())),
            ("exportSqm", as_json(&export_session_at(&s, "sqm", Some("main"), NOW).unwrap())),
            ("exportFeat", as_json(&export_session_at(&s, "json", Some("feat"), NOW).unwrap())),
            ("exportErrors", json::stringify(&Value::Arr(errs))),
        ]
    }

    /// sha256 of each output of the Node reference generator (server/src/export.ts, exportedAt pinned).
    const PINNED: [(&str, &str); 4] = [("exportJson", "27f87844961a8e8e4ba61c3d9a6b76d2724f54a5a467ae91165a871d60b9e1cd"), ("exportSqm", "56db19e3302bf554897d625efd8a041a69be1688cb6cd8dccf3f88c9d376cbeb"), ("exportFeat", "c71745ef3f9359304b332c580bff3b61e4e86e1923d892f71e3f66d366fe9bff"), ("exportErrors", "0375ab058ff6570825274f843d72fafd40c4b7cfa440521fe6827dbcce6d294b")];

    #[test]
    fn matches_the_node_reference() {
        for (name, got) in scenario() {
            let want = PINNED.iter().find(|(n, _)| *n == name).map(|(_, h)| *h).unwrap();
            assert_eq!(crate::crypto::sha256_hex(got.as_bytes()), want, "{name}: {got}");
        }
    }

    #[test]
    fn sqm_text_quotes_and_rounds() {
        let s = fixture_session();
        let r = export_session_at(&s, "sqm", None, NOW).unwrap();
        assert_eq!(r.filename, "EEM_Sess_ion_1_main_r6.sqm.txt");
        assert!(r.body.contains("\t\t\ttype=\"Land_\"\"Box\"\"\";\n"));
        assert!(r.body.contains("\t\t\t\t_ok=\"line1 line2 \"\"q\"\"\";\n"));
        assert!(r.body.contains("\t\t\t\tposition[]={1.235,0.002,0};\n"));
        assert_eq!(js_round(-0.5), 0.0);
        assert_eq!(js_round(2.5), 3.0);
        assert_eq!(js_round(0.49999999999999994), 0.0);
        assert_eq!(num_f(-0.0005), "0");
        assert_eq!(safe_name("__a//b__"), "a_b");
        assert_eq!(safe_name("///"), "session");
    }
}
