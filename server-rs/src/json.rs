//! JSON with the semantics of JavaScript's `JSON.parse` / `JSON.stringify`, so files and frames are
//! byte-identical to the Node server's: object keys keep insertion order (array-index keys first,
//! ascending), numbers are f64 written as `Number.prototype.toString` writes them, a duplicate key
//! keeps its first position and its last value.
//!
//! This file is compiled a second time into eem-common for the desktop app (eem-common/src/lib.rs,
//! `#[path]`), so the app and the server read the same bytes the same way, and a third time into
//! the integration tests (server-rs/tests/common/mod.rs), which read answers with it. It must not name any
//! `crate::` module, and its doc comments carry no code blocks: eem-common would run them as doctests.
//!
//! Everything a peer sends goes through `parse`, so the nesting bound below is what stands between
//! a frame of 30000 opening brackets (the test below) and a stack overflow.

use std::cmp::Ordering;
use std::collections::HashMap;
use std::fmt::Write as _;

#[derive(Clone, Debug, PartialEq, Default)]
pub enum Value {
    #[default]
    Null,
    Bool(bool),
    Num(f64),
    Str(String),
    Arr(Vec<Value>),
    Obj(Obj),
}

/// Objects at or above this many keys keep a hash index. A stored op has 12 to 15 keys and there are
/// tens of thousands of them: looking through those is no slower than hashing, and an index on each
/// one costs memory.
const INDEX_AT: usize = 24;

// Test builds count the entries an object moves or re-indexes (`work`), per thread, so a test can
// judge the cost of a parse by what it did rather than by the wall clock of a loaded machine.
#[cfg(test)]
thread_local! {
    static WORK: std::cell::Cell<u64> = const { std::cell::Cell::new(0) };
}
#[cfg(test)]
fn work(n: usize) {
    WORK.with(|w| w.set(w.get() + n as u64));
}
#[cfg(not(test))]
#[inline(always)]
fn work(_n: usize) {}

#[derive(Clone, Debug, Default)]
pub struct Obj {
    entries: Vec<(String, Value)>,
    index: Option<HashMap<String, usize>>,
}

impl PartialEq for Obj {
    fn eq(&self, other: &Self) -> bool {
        self.entries == other.entries
    }
}

/// A canonical array index as JavaScript defines it ("0", "17"; not "01", not 2^32-1 or above).
pub fn array_index(k: &str) -> Option<u32> {
    let b = k.as_bytes();
    if b.is_empty() || b.len() > 10 || (b.len() > 1 && b[0] == b'0') || !b.iter().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let n: u64 = k.parse().ok()?;
    if n >= 4294967295 { None } else { Some(n as u32) }
}

impl Obj {
    pub fn new() -> Obj {
        Obj { entries: Vec::new(), index: None }
    }
    pub fn len(&self) -> usize {
        self.entries.len()
    }
    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
    fn rebuild(&mut self) {
        work(self.entries.len());
        if self.entries.len() >= INDEX_AT {
            let mut m = HashMap::with_capacity(self.entries.len());
            for (i, (k, _)) in self.entries.iter().enumerate() {
                m.insert(k.clone(), i);
            }
            self.index = Some(m);
        } else {
            self.index = None;
        }
    }
    fn pos(&self, k: &str) -> Option<usize> {
        match &self.index {
            Some(m) => m.get(k).copied(),
            None => self.entries.iter().position(|(x, _)| x == k),
        }
    }
    pub fn get(&self, k: &str) -> Option<&Value> {
        self.pos(k).map(|i| &self.entries[i].1)
    }
    pub fn get_mut(&mut self, k: &str) -> Option<&mut Value> {
        match self.pos(k) {
            Some(i) => Some(&mut self.entries[i].1),
            None => None,
        }
    }
    pub fn contains(&self, k: &str) -> bool {
        self.pos(k).is_some()
    }
    /// An object from its members in text order, as `JSON.parse` builds it: array-index keys first,
    /// ascending, the others in order; a duplicate keeps its first place and its last value. One
    /// sort, so a frame of 100000 keys in descending order costs n log n, not the n squared of
    /// `set` one key at a time (each out-of-order index key shifted and re-indexed everything after
    /// it, under the state lock).
    pub fn from_members(members: Vec<(String, Value)>) -> Obj {
        let mut entries: Vec<(String, Value)> = Vec::with_capacity(members.len());
        if members.len() < INDEX_AT {
            for (k, v) in members {
                work(entries.len());
                match entries.iter().position(|(x, _)| *x == k) {
                    Some(i) => entries[i].1 = v,
                    None => entries.push((k, v)),
                }
            }
        } else {
            let mut seen: HashMap<String, usize> = HashMap::with_capacity(members.len());
            for (k, v) in members {
                match seen.get(&k) {
                    Some(&i) => entries[i].1 = v,
                    None => {
                        seen.insert(k.clone(), entries.len());
                        entries.push((k, v));
                    }
                }
            }
        }
        // Stable: the non-index keys keep their order behind the index keys.
        work(entries.len());
        entries.sort_by_cached_key(|(k, _)| match array_index(k) {
            Some(n) => (0u8, n),
            None => (1, 0),
        });
        let mut o = Obj { entries, index: None };
        o.rebuild();
        o
    }
    /// JavaScript property assignment: an existing key keeps its place.
    pub fn set(&mut self, k: &str, v: Value) {
        if let Some(i) = self.pos(k) {
            self.entries[i].1 = v;
            return;
        }
        if let Some(n) = array_index(k) {
            // Array-index keys are a sorted prefix, so the place is a binary search away.
            let at = self.entries.partition_point(|(x, _)| array_index(x).map(|m| m < n).unwrap_or(false));
            if at < self.entries.len() {
                work(self.entries.len() - at);
                self.entries.insert(at, (k.to_string(), v));
                match &mut self.index {
                    // Moved in place: a rebuild clones every key, and a file whose ids are numbers
                    // in descending order paid that on each op (8000 ids: 3 s).
                    Some(m) => {
                        m.values_mut().filter(|i| **i >= at).for_each(|i| *i += 1);
                        m.insert(k.to_string(), at);
                    }
                    None => self.rebuild(),
                }
                return;
            }
        }
        self.entries.push((k.to_string(), v));
        if let Some(m) = &mut self.index {
            m.insert(k.to_string(), self.entries.len() - 1);
        } else if self.entries.len() >= INDEX_AT {
            self.rebuild();
        }
    }
    pub fn remove(&mut self, k: &str) -> Option<Value> {
        let i = self.pos(k)?;
        work(self.entries.len() - i);
        let (_, v) = self.entries.remove(i);
        if self.entries.len() < INDEX_AT {
            self.index = None;
        } else if let Some(m) = &mut self.index {
            m.remove(k);
            m.values_mut().filter(|x| **x > i).for_each(|x| *x -= 1);
        }
        Some(v)
    }
    /// `remove` for many keys at once, in one pass.
    pub fn remove_all(&mut self, keys: &std::collections::HashSet<String>) {
        work(self.entries.len());
        self.entries.retain(|(k, _)| !keys.contains(k));
        self.rebuild();
    }
    pub fn keys(&self) -> impl Iterator<Item = &String> {
        self.entries.iter().map(|(k, _)| k)
    }
    pub fn iter(&self) -> impl Iterator<Item = (&String, &Value)> {
        self.entries.iter().map(|(k, v)| (k, v))
    }
    pub fn iter_mut(&mut self) -> impl Iterator<Item = (&String, &mut Value)> {
        self.entries.iter_mut().map(|(k, v)| (&*k, v))
    }
    pub fn values(&self) -> impl Iterator<Item = &Value> {
        self.entries.iter().map(|(_, v)| v)
    }
    pub fn key_list(&self) -> Vec<String> {
        self.entries.iter().map(|(k, _)| k.clone()).collect()
    }
    /// `Object.assign(this, other)`.
    pub fn assign(&mut self, other: &Obj) {
        for (k, v) in other.iter() {
            self.set(k, v.clone());
        }
    }
    pub fn with(mut self, k: &str, v: impl Into<Value>) -> Obj {
        self.set(k, v.into());
        self
    }
    /// Set only when `v` is Some (an `undefined` field is absent from the JSON).
    pub fn with_opt(mut self, k: &str, v: Option<Value>) -> Obj {
        if let Some(v) = v {
            self.set(k, v);
        }
        self
    }
}

impl From<bool> for Value {
    fn from(b: bool) -> Value {
        Value::Bool(b)
    }
}
impl From<f64> for Value {
    fn from(n: f64) -> Value {
        Value::Num(n)
    }
}
impl From<i64> for Value {
    fn from(n: i64) -> Value {
        Value::Num(n as f64)
    }
}
impl From<u64> for Value {
    fn from(n: u64) -> Value {
        Value::Num(n as f64)
    }
}
impl From<i32> for Value {
    fn from(n: i32) -> Value {
        Value::Num(n as f64)
    }
}
impl From<u32> for Value {
    fn from(n: u32) -> Value {
        Value::Num(n as f64)
    }
}
impl From<usize> for Value {
    fn from(n: usize) -> Value {
        Value::Num(n as f64)
    }
}
impl From<&str> for Value {
    fn from(s: &str) -> Value {
        Value::Str(s.to_string())
    }
}
impl From<String> for Value {
    fn from(s: String) -> Value {
        Value::Str(s)
    }
}
impl From<&String> for Value {
    fn from(s: &String) -> Value {
        Value::Str(s.clone())
    }
}
impl From<Obj> for Value {
    fn from(o: Obj) -> Value {
        Value::Obj(o)
    }
}
impl From<Vec<Value>> for Value {
    fn from(a: Vec<Value>) -> Value {
        Value::Arr(a)
    }
}
impl<T: Into<Value>> From<Option<T>> for Value {
    fn from(o: Option<T>) -> Value {
        match o {
            Some(v) => v.into(),
            None => Value::Null,
        }
    }
}

static NULL: Value = Value::Null;

impl Value {
    pub fn obj() -> Value {
        Value::Obj(Obj::new())
    }
    pub fn is_obj(&self) -> bool {
        matches!(self, Value::Obj(_))
    }
    pub fn is_arr(&self) -> bool {
        matches!(self, Value::Arr(_))
    }
    pub fn is_str(&self) -> bool {
        matches!(self, Value::Str(_))
    }
    pub fn is_num(&self) -> bool {
        matches!(self, Value::Num(_))
    }
    pub fn is_bool(&self) -> bool {
        matches!(self, Value::Bool(_))
    }
    pub fn as_obj(&self) -> Option<&Obj> {
        match self {
            Value::Obj(o) => Some(o),
            _ => None,
        }
    }
    pub fn as_obj_mut(&mut self) -> Option<&mut Obj> {
        match self {
            Value::Obj(o) => Some(o),
            _ => None,
        }
    }
    pub fn as_arr(&self) -> Option<&Vec<Value>> {
        match self {
            Value::Arr(a) => Some(a),
            _ => None,
        }
    }
    pub fn as_arr_mut(&mut self) -> Option<&mut Vec<Value>> {
        match self {
            Value::Arr(a) => Some(a),
            _ => None,
        }
    }
    pub fn as_str(&self) -> Option<&str> {
        match self {
            Value::Str(s) => Some(s),
            _ => None,
        }
    }
    pub fn as_f64(&self) -> Option<f64> {
        match self {
            Value::Num(n) => Some(*n),
            _ => None,
        }
    }
    pub fn as_bool(&self) -> Option<bool> {
        match self {
            Value::Bool(b) => Some(*b),
            _ => None,
        }
    }
    /// `Number.isInteger(v)` and in i64 range.
    pub fn as_int(&self) -> Option<i64> {
        match self {
            Value::Num(n) if n.is_finite() && n.fract() == 0.0 && n.abs() < 9.2e18 => Some(*n as i64),
            _ => None,
        }
    }
    pub fn is_int(&self) -> bool {
        matches!(self, Value::Num(n) if n.is_finite() && n.fract() == 0.0)
    }
    /// Property read: `undefined` (absent) is Null here; use `has` to tell them apart.
    pub fn get(&self, k: &str) -> &Value {
        match self {
            Value::Obj(o) => o.get(k).unwrap_or(&NULL),
            _ => &NULL,
        }
    }
    pub fn get_opt(&self, k: &str) -> Option<&Value> {
        match self {
            Value::Obj(o) => o.get(k),
            _ => None,
        }
    }
    pub fn has(&self, k: &str) -> bool {
        self.get_opt(k).is_some()
    }
    pub fn str_of(&self, k: &str) -> Option<&str> {
        self.get(k).as_str()
    }
    pub fn set(&mut self, k: &str, v: impl Into<Value>) {
        if let Value::Obj(o) = self {
            o.set(k, v.into());
        }
    }
    pub fn remove(&mut self, k: &str) -> Option<Value> {
        match self {
            Value::Obj(o) => o.remove(k),
            _ => None,
        }
    }
    /// JavaScript truthiness.
    pub fn truthy(&self) -> bool {
        match self {
            Value::Null => false,
            Value::Bool(b) => *b,
            Value::Num(n) => *n != 0.0 && !n.is_nan(),
            Value::Str(s) => !s.is_empty(),
            _ => true,
        }
    }
    /// `typeof v === 'object' && v !== null` (arrays included).
    pub fn is_object_like(&self) -> bool {
        matches!(self, Value::Obj(_) | Value::Arr(_))
    }
    #[cfg(test)]
    pub fn to_json(&self) -> String {
        stringify(self)
    }
}

/// `String(v)` for the values a handler meets.
pub fn js_string(v: &Value) -> String {
    match v {
        Value::Null => "null".into(),
        Value::Bool(b) => if *b { "true".into() } else { "false".into() },
        Value::Num(n) => num_to_string(*n),
        Value::Str(s) => s.clone(),
        Value::Arr(a) => a.iter().map(|x| match x { Value::Null => String::new(), _ => js_string(x) }).collect::<Vec<_>>().join(","),
        Value::Obj(_) => "[object Object]".into(),
    }
}

/// JavaScript `\s`, which is also what `String.prototype.trim` removes.
pub fn js_space(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}

/// JavaScript `Number(v)`; `None` is `undefined`. The only copy: the digest, the activity feed,
/// presence and the file tables all read numbers through it, so they cannot disagree on "0x10".
pub fn js_number(v: Option<&Value>) -> f64 {
    match v {
        None => f64::NAN,
        Some(Value::Null) => 0.0,
        Some(Value::Bool(b)) => {
            if *b {
                1.0
            } else {
                0.0
            }
        }
        Some(Value::Num(n)) => *n,
        Some(Value::Str(s)) => js_str_number(s),
        // An array goes through its string form: [] is 0, [5] is 5, [1,2] is NaN.
        Some(a @ Value::Arr(_)) => js_str_number(&js_string(a)),
        Some(Value::Obj(_)) => f64::NAN,
    }
}

/// ToNumber on a string (StringNumericLiteral). Rust's own parser is not used on its own: it takes
/// "inf", "infinity" and "nan", and JavaScript takes none of them.
pub fn js_str_number(s: &str) -> f64 {
    let t = s.trim_matches(js_space);
    if t.is_empty() {
        return 0.0;
    }
    let radix = |p: &str, r: u32| -> f64 {
        if p.is_empty() || !p.chars().all(|c| c.is_digit(r)) {
            return f64::NAN;
        }
        p.chars().fold(0.0, |acc, c| acc * r as f64 + c.to_digit(r).unwrap_or(0) as f64)
    };
    // 0x / 0o / 0b take no sign: "-0x10" is NaN.
    match t.get(..2).map(|x| x.to_ascii_lowercase()).as_deref() {
        Some("0x") => return radix(&t[2..], 16),
        Some("0o") => return radix(&t[2..], 8),
        Some("0b") => return radix(&t[2..], 2),
        _ => {}
    }
    let (sign, body) = match t.as_bytes()[0] {
        b'-' => (-1.0, &t[1..]),
        b'+' => (1.0, &t[1..]),
        _ => (1.0, t),
    };
    if body == "Infinity" {
        return sign * f64::INFINITY;
    }
    // StrDecimalLiteral: digits [. digits] | . digits, then an optional exponent.
    let b = body.as_bytes();
    let mut i = 0;
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
    }
    let int_digits = i;
    let mut frac_digits = 0;
    if i < b.len() && b[i] == b'.' {
        i += 1;
        let fs = i;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
        frac_digits = i - fs;
    }
    if int_digits == 0 && frac_digits == 0 {
        return f64::NAN;
    }
    if i < b.len() && (b[i] == b'e' || b[i] == b'E') {
        i += 1;
        if i < b.len() && (b[i] == b'+' || b[i] == b'-') {
            i += 1;
        }
        let es = i;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
        if i == es {
            return f64::NAN;
        }
    }
    if i != b.len() {
        return f64::NAN;
    }
    let norm = if body.starts_with('.') { format!("0{}", body) } else { body.to_string() };
    let norm = norm.replace(".e", ".0e").replace(".E", ".0E");
    let norm = if norm.ends_with('.') { format!("{}0", norm) } else { norm };
    sign * norm.parse::<f64>().unwrap_or(f64::NAN)
}

/// ECMAScript `Number::toString` in radix 10, the form JSON.stringify writes: 1e21 and up and
/// below 1e-6 switch to exponent form (`1e+21`, `1e-7`).
pub fn num_to_string(x: f64) -> String {
    if x.is_nan() {
        return "NaN".into();
    }
    if x == 0.0 {
        return "0".into();
    }
    if x.is_infinite() {
        return if x > 0.0 { "Infinity".into() } else { "-Infinity".into() };
    }
    let mut out = String::new();
    let mut v = x;
    if v < 0.0 {
        out.push('-');
        v = -v;
    }
    // Shortest round-trip digits and exponent, from Rust's exponent formatting.
    let e = format!("{:e}", v);
    let (mant, exp) = e.split_once('e').unwrap_or((&e, "0"));
    let exp: i32 = exp.parse().unwrap_or(0);
    let digits: String = mant.chars().filter(|c| *c != '.').collect();
    let k = digits.len() as i32;
    let n = exp + 1;
    if k <= n && n <= 21 {
        out.push_str(&digits);
        for _ in 0..(n - k) {
            out.push('0');
        }
    } else if 0 < n && n <= 21 {
        out.push_str(&digits[..n as usize]);
        out.push('.');
        out.push_str(&digits[n as usize..]);
    } else if -6 < n && n <= 0 {
        out.push_str("0.");
        for _ in 0..(-n) {
            out.push('0');
        }
        out.push_str(&digits);
    } else {
        out.push_str(&digits[..1]);
        if k > 1 {
            out.push('.');
            out.push_str(&digits[1..]);
        }
        out.push('e');
        let e1 = n - 1;
        out.push(if e1 >= 0 { '+' } else { '-' });
        let _ = write!(out, "{}", e1.abs());
    }
    out
}

/// `Number.prototype.toFixed(f)` for |x| < 1e21 (exact decimal value, ties away from zero).
pub fn to_fixed(x: f64, f: usize) -> String {
    if x.is_nan() {
        return "NaN".into();
    }
    if x.abs() >= 1e21 {
        return num_to_string(x);
    }
    let neg = x < 0.0;
    let v = x.abs();
    // The exact decimal expansion of an f64 has at most 1074 fraction digits.
    let exact = format!("{:.1100}", v);
    let (ip, fp) = exact.split_once('.').unwrap_or((&exact, ""));
    let mut digits: Vec<u8> = ip.bytes().chain(fp.bytes().take(f)).map(|b| b - b'0').collect();
    let rest = &fp.as_bytes()[f.min(fp.len())..];
    let round_up = match rest.first() {
        Some(&d) if d > b'5' => true,
        Some(&d) if d == b'5' => true,
        _ => false,
    };
    if round_up {
        let mut i = digits.len();
        loop {
            if i == 0 {
                digits.insert(0, 1);
                break;
            }
            i -= 1;
            if digits[i] == 9 {
                digits[i] = 0;
            } else {
                digits[i] += 1;
                break;
            }
        }
    }
    let int_len = digits.len() - f;
    let mut s = String::new();
    let all_zero = digits.iter().all(|d| *d == 0);
    if neg && !(all_zero && x == 0.0) {
        s.push('-');
    }
    for d in &digits[..int_len] {
        s.push((b'0' + d) as char);
    }
    if f > 0 {
        s.push('.');
        for d in &digits[int_len..] {
            s.push((b'0' + d) as char);
        }
    }
    s
}

pub fn stringify(v: &Value) -> String {
    let mut s = String::new();
    write_value(&mut s, v);
    s
}

pub fn quote(s: &str) -> String {
    let mut o = String::with_capacity(s.len() + 2);
    write_str(&mut o, s);
    o
}

fn write_str(o: &mut String, s: &str) {
    o.push('"');
    let mut start = 0;
    let b = s.as_bytes();
    for (i, &c) in b.iter().enumerate() {
        let esc: Option<&str> = match c {
            b'"' => Some("\\\""),
            b'\\' => Some("\\\\"),
            b'\n' => Some("\\n"),
            b'\r' => Some("\\r"),
            b'\t' => Some("\\t"),
            0x08 => Some("\\b"),
            0x0c => Some("\\f"),
            _ => None,
        };
        if esc.is_some() || c < 0x20 {
            o.push_str(&s[start..i]);
            match esc {
                Some(e) => o.push_str(e),
                None => {
                    let _ = write!(o, "\\u{:04x}", c);
                }
            }
            start = i + 1;
        }
    }
    o.push_str(&s[start..]);
    o.push('"');
}

fn write_value(o: &mut String, v: &Value) {
    match v {
        Value::Null => o.push_str("null"),
        Value::Bool(b) => o.push_str(if *b { "true" } else { "false" }),
        Value::Num(n) => {
            if n.is_finite() {
                o.push_str(&num_to_string(*n))
            } else {
                o.push_str("null")
            }
        }
        Value::Str(s) => write_str(o, s),
        Value::Arr(a) => {
            o.push('[');
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    o.push(',');
                }
                write_value(o, x);
            }
            o.push(']');
        }
        Value::Obj(m) => {
            o.push('{');
            for (i, (k, x)) in m.entries.iter().enumerate() {
                if i > 0 {
                    o.push(',');
                }
                write_str(o, k);
                o.push(':');
                write_value(o, x);
            }
            o.push('}');
        }
    }
}

/// `JSON.stringify(v, null, 2)`.
pub fn stringify_pretty(v: &Value) -> String {
    let mut s = String::new();
    pretty(&mut s, v, 0);
    s
}

fn pretty(o: &mut String, v: &Value, ind: usize) {
    match v {
        Value::Arr(a) if !a.is_empty() => {
            o.push_str("[\n");
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    o.push_str(",\n");
                }
                o.push_str(&" ".repeat(ind + 2));
                pretty(o, x, ind + 2);
            }
            o.push('\n');
            o.push_str(&" ".repeat(ind));
            o.push(']');
        }
        Value::Obj(m) if !m.is_empty() => {
            o.push_str("{\n");
            for (i, (k, x)) in m.entries.iter().enumerate() {
                if i > 0 {
                    o.push_str(",\n");
                }
                o.push_str(&" ".repeat(ind + 2));
                write_str(o, k);
                o.push_str(": ");
                pretty(o, x, ind + 2);
            }
            o.push('\n');
            o.push_str(&" ".repeat(ind));
            o.push('}');
        }
        _ => write_value(o, v),
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum ParseError {
    /// Not JSON (what JSON.parse throws on).
    Syntax,
    /// Valid JSON nested deeper than the parser's limit (nothing was built for it).
    TooDeep,
    /// More values in the document, or keys in one object, than `parse_capped` allows.
    TooBig,
}

/// Nesting limit of `parse`, used for files, HTTP bodies and frames alike. The parser recurses once
/// per level, so without it a hostile body could overflow the thread's stack. Frames get a tighter
/// rule later: protocol.rs refuses an envelope nested past `MAX_MSG_NEST` (32), as Node does.
pub const MAX_DEPTH: usize = 256;

pub fn parse(s: &str) -> Result<Value, ParseError> {
    parse_depth(s, MAX_DEPTH)
}

pub fn parse_depth(s: &str, max_depth: usize) -> Result<Value, ParseError> {
    parse_capped(s, max_depth, usize::MAX, usize::MAX)
}

/// `parse_depth` with two more limits, for text from the network (frames, request bodies):
/// at most `max_nodes` values in the whole document and `max_keys` members in any one object.
/// Files the server wrote itself are read with `parse`, which has neither: a big project must
/// still load.
pub fn parse_capped(s: &str, max_depth: usize, max_nodes: usize, max_keys: usize) -> Result<Value, ParseError> {
    let mut p = Parser { b: s.as_bytes(), s, i: 0, max: max_depth, nodes: 0, max_nodes, max_keys };
    p.ws();
    let v = p.value(1);
    let v = match v {
        Ok(v) => v,
        Err(ParseError::TooDeep) => {
            // Node parses any depth, so a too-deep text that is not even JSON must still answer
            // Syntax, as JSON.parse would. The whole text is scanned once, iteratively, building nothing.
            return if scan_valid(s) { Err(ParseError::TooDeep) } else { Err(ParseError::Syntax) };
        }
        Err(e) => return Err(e),
    };
    p.ws();
    if p.i != p.b.len() {
        return Err(ParseError::Syntax);
    }
    Ok(v)
}

struct Parser<'a> {
    b: &'a [u8],
    s: &'a str,
    i: usize,
    max: usize,
    nodes: usize,
    max_nodes: usize,
    max_keys: usize,
}

impl<'a> Parser<'a> {
    fn ws(&mut self) {
        while self.i < self.b.len() && matches!(self.b[self.i], b' ' | b'\t' | b'\n' | b'\r') {
            self.i += 1;
        }
    }
    fn value(&mut self, depth: usize) -> Result<Value, ParseError> {
        if self.i >= self.b.len() {
            return Err(ParseError::Syntax);
        }
        self.nodes += 1;
        if self.nodes > self.max_nodes {
            return Err(ParseError::TooBig);
        }
        match self.b[self.i] {
            b'{' => {
                if depth > self.max {
                    return Err(ParseError::TooDeep);
                }
                self.i += 1;
                let mut members: Vec<(String, Value)> = Vec::new();
                self.ws();
                if self.peek() == Some(b'}') {
                    self.i += 1;
                    return Ok(Value::Obj(Obj::new()));
                }
                loop {
                    self.ws();
                    if self.peek() != Some(b'"') {
                        return Err(ParseError::Syntax);
                    }
                    let k = self.string()?;
                    self.ws();
                    if self.peek() != Some(b':') {
                        return Err(ParseError::Syntax);
                    }
                    self.i += 1;
                    self.ws();
                    let v = self.value(depth + 1)?;
                    members.push((k, v));
                    if members.len() > self.max_keys {
                        return Err(ParseError::TooBig);
                    }
                    self.ws();
                    match self.peek() {
                        Some(b',') => {
                            self.i += 1;
                        }
                        Some(b'}') => {
                            self.i += 1;
                            return Ok(Value::Obj(Obj::from_members(members)));
                        }
                        _ => return Err(ParseError::Syntax),
                    }
                }
            }
            b'[' => {
                if depth > self.max {
                    return Err(ParseError::TooDeep);
                }
                self.i += 1;
                let mut a = Vec::new();
                self.ws();
                if self.peek() == Some(b']') {
                    self.i += 1;
                    return Ok(Value::Arr(a));
                }
                loop {
                    self.ws();
                    a.push(self.value(depth + 1)?);
                    self.ws();
                    match self.peek() {
                        Some(b',') => {
                            self.i += 1;
                        }
                        Some(b']') => {
                            self.i += 1;
                            return Ok(Value::Arr(a));
                        }
                        _ => return Err(ParseError::Syntax),
                    }
                }
            }
            b'"' => Ok(Value::Str(self.string()?)),
            b't' => self.lit("true", Value::Bool(true)),
            b'f' => self.lit("false", Value::Bool(false)),
            b'n' => self.lit("null", Value::Null),
            b'-' | b'0'..=b'9' => self.number(),
            _ => Err(ParseError::Syntax),
        }
    }
    fn peek(&self) -> Option<u8> {
        self.b.get(self.i).copied()
    }
    fn lit(&mut self, w: &str, v: Value) -> Result<Value, ParseError> {
        if self.b[self.i..].starts_with(w.as_bytes()) {
            self.i += w.len();
            Ok(v)
        } else {
            Err(ParseError::Syntax)
        }
    }
    fn number(&mut self) -> Result<Value, ParseError> {
        let st = self.i;
        if self.peek() == Some(b'-') {
            self.i += 1;
        }
        match self.peek() {
            Some(b'0') => {
                self.i += 1;
            }
            Some(b'1'..=b'9') => {
                while matches!(self.peek(), Some(b'0'..=b'9')) {
                    self.i += 1;
                }
            }
            _ => return Err(ParseError::Syntax),
        }
        if self.peek() == Some(b'.') {
            self.i += 1;
            if !matches!(self.peek(), Some(b'0'..=b'9')) {
                return Err(ParseError::Syntax);
            }
            while matches!(self.peek(), Some(b'0'..=b'9')) {
                self.i += 1;
            }
        }
        if matches!(self.peek(), Some(b'e') | Some(b'E')) {
            self.i += 1;
            if matches!(self.peek(), Some(b'+') | Some(b'-')) {
                self.i += 1;
            }
            if !matches!(self.peek(), Some(b'0'..=b'9')) {
                return Err(ParseError::Syntax);
            }
            while matches!(self.peek(), Some(b'0'..=b'9')) {
                self.i += 1;
            }
        }
        let t = &self.s[st..self.i];
        t.parse::<f64>().map(Value::Num).map_err(|_| ParseError::Syntax)
    }
    fn hex4(&mut self) -> Result<u32, ParseError> {
        if self.i + 4 > self.b.len() {
            return Err(ParseError::Syntax);
        }
        // Bytes first: `\u00€` puts a multi-byte character inside the four, and slicing the str
        // there would panic (and take the connection's reader thread with it).
        let h = &self.b[self.i..self.i + 4];
        if !h.iter().all(|c| c.is_ascii_hexdigit()) {
            return Err(ParseError::Syntax);
        }
        self.i += 4;
        Ok(h.iter().fold(0u32, |n, c| n * 16 + (*c as char).to_digit(16).unwrap_or(0)))
    }
    fn string(&mut self) -> Result<String, ParseError> {
        self.i += 1;
        let mut out = String::new();
        let mut run = self.i;
        loop {
            let c = match self.peek() {
                Some(c) => c,
                None => return Err(ParseError::Syntax),
            };
            if c == b'"' {
                out.push_str(&self.s[run..self.i]);
                self.i += 1;
                return Ok(out);
            }
            if c < 0x20 {
                return Err(ParseError::Syntax);
            }
            if c == b'\\' {
                out.push_str(&self.s[run..self.i]);
                self.i += 1;
                let e = self.peek().ok_or(ParseError::Syntax)?;
                self.i += 1;
                match e {
                    b'"' => out.push('"'),
                    b'\\' => out.push('\\'),
                    b'/' => out.push('/'),
                    b'b' => out.push('\u{8}'),
                    b'f' => out.push('\u{c}'),
                    b'n' => out.push('\n'),
                    b'r' => out.push('\r'),
                    b't' => out.push('\t'),
                    b'u' => {
                        let hi = self.hex4()?;
                        if (0xd800..0xdc00).contains(&hi) {
                            // A pair stays one character; a lone surrogate cannot live in UTF-8.
                            if self.b[self.i..].starts_with(b"\\u") {
                                let save = self.i;
                                self.i += 2;
                                let lo = self.hex4()?;
                                if (0xdc00..0xe000).contains(&lo) {
                                    let cp = 0x10000 + ((hi - 0xd800) << 10) + (lo - 0xdc00);
                                    out.push(char::from_u32(cp).unwrap_or('\u{fffd}'));
                                } else {
                                    out.push('\u{fffd}');
                                    self.i = save;
                                }
                            } else {
                                out.push('\u{fffd}');
                            }
                        } else if (0xdc00..0xe000).contains(&hi) {
                            out.push('\u{fffd}');
                        } else {
                            out.push(char::from_u32(hi).unwrap_or('\u{fffd}'));
                        }
                    }
                    _ => return Err(ParseError::Syntax),
                }
                run = self.i;
                continue;
            }
            self.i += 1;
        }
    }
}

/// Is `s` valid JSON? Iterative: no recursion and no allocation per level beyond one byte.
fn scan_valid(s: &str) -> bool {
    let b = s.as_bytes();
    let mut i = 0;
    // Container stack: b'{' or b'['. Expectation state machine.
    let mut stack: Vec<u8> = Vec::new();
    #[derive(PartialEq)]
    enum St {
        Value,
        AfterValue,
        Key,
        Colon,
    }
    let mut st = St::Value;
    let ws = |i: &mut usize| {
        while *i < b.len() && matches!(b[*i], b' ' | b'\t' | b'\n' | b'\r') {
            *i += 1;
        }
    };
    loop {
        ws(&mut i);
        match st {
            St::Value => {
                if i >= b.len() {
                    return false;
                }
                match b[i] {
                    b'{' => {
                        stack.push(b'{');
                        i += 1;
                        ws(&mut i);
                        if i < b.len() && b[i] == b'}' {
                            i += 1;
                            stack.pop();
                            st = St::AfterValue;
                        } else {
                            st = St::Key;
                        }
                    }
                    b'[' => {
                        stack.push(b'[');
                        i += 1;
                        ws(&mut i);
                        if i < b.len() && b[i] == b']' {
                            i += 1;
                            stack.pop();
                            st = St::AfterValue;
                        } else {
                            st = St::Value;
                        }
                    }
                    _ => {
                        let mut p = Parser { b, s, i, max: 0, nodes: 0, max_nodes: usize::MAX, max_keys: usize::MAX };
                        let ok = match b[i] {
                            b'"' => p.string().is_ok(),
                            b't' => p.lit("true", Value::Null).is_ok(),
                            b'f' => p.lit("false", Value::Null).is_ok(),
                            b'n' => p.lit("null", Value::Null).is_ok(),
                            b'-' | b'0'..=b'9' => p.number().is_ok(),
                            _ => false,
                        };
                        if !ok {
                            return false;
                        }
                        i = p.i;
                        st = St::AfterValue;
                    }
                }
            }
            St::Key => {
                if i >= b.len() || b[i] != b'"' {
                    return false;
                }
                let mut p = Parser { b, s, i, max: 0, nodes: 0, max_nodes: usize::MAX, max_keys: usize::MAX };
                if p.string().is_err() {
                    return false;
                }
                i = p.i;
                st = St::Colon;
            }
            St::Colon => {
                if i >= b.len() || b[i] != b':' {
                    return false;
                }
                i += 1;
                st = St::Value;
            }
            St::AfterValue => {
                let top = match stack.last() {
                    None => {
                        return i == b.len();
                    }
                    Some(t) => *t,
                };
                if i >= b.len() {
                    return false;
                }
                match (top, b[i]) {
                    (b'{', b',') => {
                        i += 1;
                        st = St::Key;
                    }
                    (b'[', b',') => {
                        i += 1;
                        st = St::Value;
                    }
                    (b'{', b'}') | (b'[', b']') => {
                        i += 1;
                        stack.pop();
                        st = St::AfterValue;
                    }
                    _ => return false,
                }
            }
        }
    }
}

// JavaScript counts and sorts strings in UTF-16 code units, Rust in bytes. Lengths, cuts and sort
// orders that the Node server applies to names and ids go through these, or an emoji makes the two
// servers disagree.

/// `s.length`.
pub fn js_len(s: &str) -> usize {
    if s.is_ascii() {
        return s.len();
    }
    s.chars().map(|c| c.len_utf16()).sum()
}

/// `s.slice(0, n)` by UTF-16 units; a cut inside a surrogate pair drops the whole character.
pub fn js_slice_to(s: &str, n: usize) -> &str {
    if s.is_ascii() {
        return &s[..n.min(s.len())];
    }
    let mut units = 0;
    for (i, c) in s.char_indices() {
        let u = c.len_utf16();
        if units + u > n {
            return &s[..i];
        }
        units += u;
    }
    s
}

/// `s.slice(a, b)` by UTF-16 units (non-negative bounds).
pub fn js_slice(s: &str, a: usize, b: usize) -> String {
    if a >= b {
        return String::new();
    }
    let head = js_slice_to(s, a).len();
    js_slice_to(&s[head..], b - a).to_string()
}

/// JavaScript's default `Array.prototype.sort` order for strings (UTF-16 code units).
pub fn js_cmp(a: &str, b: &str) -> Ordering {
    if a.is_ascii() && b.is_ascii() {
        return a.cmp(b);
    }
    a.encode_utf16().cmp(b.encode_utf16())
}

pub fn js_sort(v: &mut [String]) {
    v.sort_by(|a, b| js_cmp(a, b));
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rt(s: &str) -> String {
        stringify(&parse(s).unwrap())
    }

    #[test]
    fn numbers_like_javascript() {
        let cases: &[(f64, &str)] = &[
            (0.0, "0"), (-0.0, "0"), (1.0, "1"), (-1.5, "-1.5"), (0.1, "0.1"), (100.0, "100"),
            (1e21, "1e+21"), (1e20, "100000000000000000000"), (123456789012345680000.0, "123456789012345680000"),
            (1e-6, "0.000001"), (1e-7, "1e-7"), (1.5e-7, "1.5e-7"), (2f64.powi(53), "9007199254740992"),
            (0.30000000000000004, "0.30000000000000004"), (5e-324, "5e-324"), (1.7976931348623157e308, "1.7976931348623157e+308"),
            (123.456, "123.456"), (-1e-7, "-1e-7"), (1710000000000.0, "1710000000000"),
        ];
        for (x, want) in cases {
            assert_eq!(num_to_string(*x), *want, "{x}");
        }
    }

    #[test]
    fn number_of_a_value_like_javascript() {
        // Each expected value is what Node prints for String(Number(<src>)).
        let cases: &[(&str, &str)] = &[
            ("null", "0"), ("true", "1"), ("false", "0"), ("\"\"", "0"), ("\" 0.5 \"", "0.5"), ("\" 12 \"", "12"), ("\"0x1f\"", "31"),
            ("\"0X10\"", "16"), ("\"0b101\"", "5"), ("\"0o17\"", "15"), ("\"inf\"", "NaN"), ("\"infinity\"", "NaN"), ("\"nan\"", "NaN"),
            ("\"Infinity\"", "Infinity"), ("\"+Infinity\"", "Infinity"), ("\"-Infinity\"", "-Infinity"), ("\"1e3\"", "1000"), ("\".5\"", "0.5"),
            ("\".5e1\"", "5"), ("\"5.\"", "5"), ("\"1_0\"", "NaN"), ("\"-0x10\"", "NaN"), ("\"+0x10\"", "NaN"), ("\"0x\"", "NaN"), ("\".\"", "NaN"),
            ("\"1e\"", "NaN"), ("\"1e+\"", "NaN"), ("\"+1\"", "1"), ("\"\\u00a01\\t\"", "1"), ("[5]", "5"), ("[]", "0"), ("[1,2]", "NaN"),
            ("[[\"2\"]]", "2"), ("[null]", "0"), ("[\"7\"]", "7"), ("{}", "NaN"),
        ];
        for (src, want) in cases {
            assert_eq!(num_to_string(js_number(Some(&parse(src).unwrap()))), *want, "{src}");
        }
        assert!(js_number(None).is_nan());
        assert!(js_space('\u{feff}') && js_space('\u{3000}') && !js_space('\u{200b}'));
    }

    #[test]
    fn to_fixed_like_javascript() {
        assert_eq!(to_fixed(1.0005, 3), "1.000"); // 1.0005 is below the tie in binary
        assert_eq!(to_fixed(0.0625, 3), "0.063"); // an exact tie rounds away from zero
        assert_eq!(to_fixed(-0.0625, 3), "-0.063");
        assert_eq!(to_fixed(-0.0001, 3), "-0.000");
        assert_eq!(to_fixed(-0.0, 3), "0.000");
        assert_eq!(to_fixed(123.4567, 3), "123.457");
        assert_eq!(to_fixed(9.9996, 3), "10.000");
        assert_eq!(to_fixed(0.5, 0), "1");
        assert_eq!(to_fixed(1.45, 1), "1.4");
    }

    #[test]
    fn strings_like_javascript() {
        assert_eq!(quote("a\"b\\c\n\u{1}\u{1f}\u{7f}\u{2028}é😀"), "\"a\\\"b\\\\c\\n\\u0001\\u001f\u{7f}\u{2028}é😀\"");
        assert_eq!(rt(r#""\ud83d\ude00""#), "\"😀\"");
        assert_eq!(rt(r#""\ud800x""#), "\"\u{fffd}x\"");
        assert_eq!(rt(r#""\/""#), "\"/\"");
    }

    #[test]
    fn key_order_like_javascript() {
        assert_eq!(rt(r#"{"b":1,"2":0,"a":3,"1":4,"01":5}"#), r#"{"1":4,"2":0,"b":1,"a":3,"01":5}"#);
        assert_eq!(rt(r#"{"a":1,"b":2,"a":3}"#), r#"{"a":3,"b":2}"#);
        assert_eq!(rt(r#"{"4294967295":1,"4294967294":2}"#), r#"{"4294967294":2,"4294967295":1}"#);
        let mut o = Obj::new();
        for i in 0..40 {
            o.set(&format!("k{i}"), Value::from(i));
        }
        o.remove("k3");
        assert_eq!(o.get("k39"), Some(&Value::from(39)));
        assert_eq!(o.get("k3"), None);
        assert_eq!(o.len(), 39);
    }

    #[test]
    fn malformed_input() {
        for bad in ["", " ", "{", "[1,]", "{\"a\":}", "01", "1.", "-", "\"\\x\"", "\"a", "[1 2]", "{'a':1}", "nul", "1e", "\"\u{1}\"", "{\"a\" 1}", "[]]", "NaN", "Infinity", "+1", "\"\\u12\""] {
            assert_eq!(parse(bad), Err(ParseError::Syntax), "{bad:?}");
        }
        assert_eq!(parse(" [1, 2.5e3, -0, true, null, \"x\"] ").unwrap().to_json(), "[1,2500,0,true,null,\"x\"]");
    }

    #[test]
    fn deep_nesting_is_bounded() {
        let deep = "[".repeat(30000) + &"]".repeat(30000);
        assert_eq!(parse_depth(&deep, 32), Err(ParseError::TooDeep));
        let broken = "[".repeat(30000) + &"]".repeat(29999);
        assert_eq!(parse_depth(&broken, 32), Err(ParseError::Syntax));
        // The network caps: values in the document, keys in one object.
        assert_eq!(parse_capped("[1,2,3]", 32, 3, 10), Err(ParseError::TooBig));
        assert!(parse_capped("[1,2]", 32, 3, 10).is_ok());
        assert_eq!(parse_capped(r#"{"a":1,"b":2,"c":3}"#, 32, 100, 2), Err(ParseError::TooBig));
        assert!(parse_capped(r#"{"a":1,"b":2}"#, 32, 100, 2).is_ok());
        let objs = "{\"a\":".repeat(5000) + "1" + &"}".repeat(5000);
        assert_eq!(parse_depth(&objs, 32), Err(ParseError::TooDeep));
        let ok = "[".repeat(32) + &"]".repeat(32);
        assert!(parse_depth(&ok, 32).is_ok());
        let over = "[".repeat(33) + &"]".repeat(33);
        assert_eq!(parse_depth(&over, 32), Err(ParseError::TooDeep));
    }

    #[test]
    fn utf16_helpers() {
        assert_eq!(js_len("a😀é"), 4);
        assert_eq!(js_slice_to("a😀é", 2), "a");
        assert_eq!(js_slice_to("a😀é", 3), "a😀");
        assert_eq!(js_slice("abcdef", 2, 4), "cd");
        let mut v = vec!["\u{ffff}".to_string(), "😀".to_string(), "a".to_string()];
        js_sort(&mut v);
        assert_eq!(v, vec!["a", "😀", "\u{ffff}"]);
    }

    fn descending_keys(n: usize) -> String {
        let mut t = String::from("{");
        for i in (0..n).rev() {
            let _ = write!(t, "\"{i}\":0,\"k{i}\":1,");
        }
        t.push_str("\"0\":2}");
        t
    }

    /// Entries moved or re-indexed (Obj's `work` counter) on this thread while `f` runs.
    fn work_of<T>(f: impl FnOnce() -> T) -> (u64, T) {
        let before = WORK.with(|w| w.get());
        let v = f();
        (WORK.with(|w| w.get()) - before, v)
    }

    /// Numeric keys in descending order (a frame anyone can send) parse in n log n. Each one used
    /// to be inserted at the front with a full re-index: 4 times the keys took 16 times as long,
    /// and 100000 of them held the state lock for seconds.
    ///
    /// Judged by the work the objects did (entries shifted or re-indexed), not by the wall clock:
    /// the timing version (4x the keys within 8x the time) failed under load, beside servers
    /// busy with other tests. The count does not depend on the machine, and the control below
    /// shows it still catches the old way.
    #[test]
    fn json_numeric_keys_linear() {
        let small = descending_keys(25_000);
        let big = descending_keys(100_000);
        let (a, _) = work_of(|| parse(&small).unwrap());
        let (b, v) = work_of(|| parse(&big).unwrap());
        assert!(a > 0, "the counter sees a parse");
        assert!(b <= a * 4 + a / 4, "4x the keys did {b} units of work against {a}: not linear");
        // Control: the same keys put one at a time with `set`, the old way, are quadratic by this
        // count (each front insert shifts and re-indexes everything after it).
        let one_by_one = |n: usize| {
            work_of(|| {
                let mut o = Obj::new();
                for i in (0..n).rev() {
                    o.set(&i.to_string(), Value::Num(0.0));
                }
                o
            })
            .0
        };
        let (c, d) = (one_by_one(1_000), one_by_one(4_000));
        assert!(d > c * 12, "the control must be quadratic by the counter: {d} against {c}");
        // JSON.parse order: index keys ascending, then the others in text order; a duplicate keeps
        // its place and its last value.
        let o = v.as_obj().unwrap();
        assert_eq!(o.len(), 200_000);
        let keys: Vec<&String> = o.keys().take(3).collect();
        assert_eq!(keys, ["0", "1", "2"]);
        assert_eq!(o.keys().nth(100_000).map(|k| k.as_str()), Some("k99999"));
        assert_eq!(o.get("0"), Some(&Value::Num(2.0)));
        assert_eq!(stringify(&parse(r#"{"b":1,"2":0,"a":2,"1":0,"b":3}"#).unwrap()), r#"{"1":0,"2":0,"b":3,"a":2}"#);
    }
}

/// `String(v || '')`.
pub fn js_string_or_empty(v: &Value) -> String {
    if v.truthy() {
        js_string(v)
    } else {
        String::new()
    }
}
