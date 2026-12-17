//! Mission files (docs/dev/protocol.md "Mission files"): the files of the saved mission folder shared
//! between members. Never mission.sqm: Eden rewrites it on every save and its content travels as ops.
//! Pure logic plus a content-addressed blob directory; mfh.rs wires it to the `mfile.*` frames.
//!   - path rules (mirrored byte for byte by the extension, vectors in tests/mfile_paths.json)
//!   - a line-based three-way merge (diff3) with git conflict markers
//!   - per-branch file tables with bounded per-path history, fork points, merge, restore, revert
//!
//! Functions that store a blob return `io::Result`: where the Node server threw, the error comes back
//! with the tables in the same partially updated state the exception left them in.

use crate::crypto::sha256_hex;
use crate::json::{js_cmp, js_len, js_number, js_slice_to, js_sort, js_space, js_string_or_empty, Obj, Value};
use crate::omap::OMap;
use std::collections::HashSet;
use std::io;
use std::path::PathBuf;

pub const MFILE_MAX_BYTES: usize = 8 * 1024 * 1024; // one file
pub const MFILE_MAX_FILES: usize = 512; // live files per branch table
pub const MFILE_MAX_TOTAL: usize = 64 * 1024 * 1024; // live bytes per branch table
pub const MFILE_CHUNK: usize = 128 * 1024; // raw bytes per transfer chunk
pub const MFILE_HISTORY: usize = 20; // versions kept per path
pub const MFILE_TOMBSTONES: usize = 64; // deleted entries listed in a manifest
pub const MFILE_STORE_MAX: u64 = 256 * 1024 * 1024; // blob directory, history included
pub const MERGE_MAX_BYTES: usize = 1024 * 1024; // larger texts are merged as binary
pub const MERGE_MAX_LINES: usize = 20000;
// DP budget for the changed middle of two texts: 4 M u32 cells is 16 MB, whatever a hostile pair
// of files looks like. Past it the middle stays unmatched (see match_lines).
const LCS_MAX_CELLS: usize = 4 * 1000 * 1000;

const CODE_EXTS: [&str; 10] = ["sqf", "sqs", "fsm", "ext", "hpp", "h", "cpp", "inc", "cfg", "sqfc"];
const TEXT_EXTS: [&str; 5] = ["xml", "txt", "csv", "json", "html"];
const MEDIA_EXTS: [&str; 8] = ["paa", "jpg", "jpeg", "png", "ogg", "wss", "wav", "rtm"];
const EXCLUDED_EXTS: [&str; 3] = ["sqm", "bak", "biedi"];

/// The one .sqm EEM syncs: a complete member's mission.sqm, copied by the extension into a folder
/// Eden never loads. Whole file, never merged, last writer wins, no conflict copy.
pub const REFERENCE_KEY: &str = "eem_reference/mission_reference.sqm";

#[derive(Clone, Debug, PartialEq)]
pub struct PathOk {
    pub path: String,
    pub key: String,
    pub ext: String,
    pub code: bool,
    pub mergeable: bool,
    pub reference: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct PathBad {
    pub error: &'static str,
    pub detail: String,
}

fn bad(error: &'static str, detail: impl Into<String>) -> Result<PathOk, PathBad> {
    Err(PathBad { error, detail: detail.into() })
}

/// Windows device names: a file called so is the device, whatever its extension. COM0/LPT0 and
/// the superscript digits (COM¹) are devices too on current Windows, and so are CONIN$/CONOUT$.
/// Trailing spaces before the extension are ignored by Windows ("nul .txt" is NUL).
fn reserved(stem: &str) -> bool {
    let s = stem.trim_end_matches(' ').to_lowercase();
    if matches!(s.as_str(), "con" | "prn" | "aux" | "nul" | "conin$" | "conout$" | "clock$") {
        return true;
    }
    let Some(rest) = s.strip_prefix("com").or_else(|| s.strip_prefix("lpt")) else { return false };
    let mut c = rest.chars();
    matches!((c.next(), c.next()), (Some('0'..='9' | '¹' | '²' | '³'), None))
}

/// `validatePath(p)` for a value of any type (a non-string is the `empty` error, as in Node).
pub fn validate_path_value(p: &Value) -> Result<PathOk, PathBad> {
    match p.as_str() {
        Some(s) => validate_path(s),
        None => bad("mfile-bad-path", "empty"),
    }
}

/// The path rules. Same order and same codes as mfValidatePath in extension/eem_extension.cpp.
pub fn validate_path(p: &str) -> Result<PathOk, PathBad> {
    if p.is_empty() {
        return bad("mfile-bad-path", "empty");
    }
    if js_len(p) > 200 {
        return bad("mfile-bad-path", "longer than 200");
    }
    if p.contains('\\') {
        return bad("mfile-bad-path", "backslash");
    }
    if p.starts_with('/') {
        return bad("mfile-bad-path", "absolute");
    }
    let segs: Vec<&str> = p.split('/').collect();
    if segs.len() > 8 {
        return bad("mfile-bad-path", "more than 8 segments");
    }
    for s in &segs {
        if s.is_empty() {
            return bad("mfile-bad-path", "empty segment");
        }
        if !s.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b' ' | b'_' | b'.' | b'-')) {
            return bad("mfile-bad-path", "character outside [A-Za-z0-9 _.-]");
        }
        let b = s.as_bytes();
        if b[0] == b'.' || b[0] == b' ' {
            return bad("mfile-bad-path", "segment starts with . or space");
        }
        let last = b[b.len() - 1];
        if last == b'.' || last == b' ' {
            return bad("mfile-bad-path", "segment ends with . or space");
        }
        if reserved(s.split('.').next().unwrap_or("")) {
            return bad("mfile-bad-path", "reserved device name");
        }
    }
    let name = segs[segs.len() - 1];
    let dot = match name.rfind('.') {
        Some(d) if d > 0 => d,
        _ => return bad("mfile-bad-ext", "no extension"),
    };
    let ext = name[dot + 1..].to_ascii_lowercase();
    let lower = p.to_ascii_lowercase();
    if lower == REFERENCE_KEY {
        return Ok(PathOk { path: p.into(), key: REFERENCE_KEY.into(), ext, code: false, mergeable: false, reference: true });
    }
    if EXCLUDED_EXTS.contains(&ext.as_str()) {
        return bad("mfile-excluded", format!("*.{} is never synced (Eden owns it)", ext));
    }
    let code = CODE_EXTS.contains(&ext.as_str());
    let text = TEXT_EXTS.contains(&ext.as_str());
    if !code && !text && !MEDIA_EXTS.contains(&ext.as_str()) {
        return bad("mfile-bad-ext", format!(".{} is not a mission file type EEM syncs", ext));
    }
    let mergeable = (code && ext != "sqfc") || text;
    Ok(PathOk { path: p.into(), key: lower, ext, code, mergeable, reference: false })
}

pub fn sha256(buf: &[u8]) -> String {
    sha256_hex(buf)
}

fn is_sha(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}

/// `v.replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)`.
pub(crate) fn clean_line(v: &str, max: usize) -> String {
    let mut out = String::with_capacity(v.len());
    let mut in_space = false;
    for c in v.chars() {
        let c = if (c as u32) < 0x20 || c as u32 == 0x7f { ' ' } else { c };
        if js_space(c) {
            if !in_space {
                out.push(' ');
            }
            in_space = true;
        } else {
            out.push(c);
            in_space = false;
        }
    }
    js_slice_to(out.trim_matches(' '), max).to_string()
}

/// `Number(x) || 0`.
fn num_or_zero(v: Option<&Value>) -> f64 {
    let n = js_number(v);
    if n.is_nan() || n == 0.0 {
        0.0
    } else {
        n
    }
}

/// `Number.isInteger(x) ? x : 0` (an integer beyond i64 saturates).
fn int_or_zero(v: Option<&Value>) -> i64 {
    match v {
        Some(x) if x.is_int() => x.as_f64().unwrap_or(0.0) as i64,
        _ => 0,
    }
}

pub struct Lines<'a> {
    pub lines: Vec<&'a str>,
    pub eol: &'static str,
    pub trailing: bool,
}

pub fn split_lines(t: &str) -> Lines<'_> {
    let eol = if t.contains("\r\n") { "\r\n" } else { "\n" };
    if t.is_empty() {
        return Lines { lines: vec![], eol, trailing: false };
    }
    let trailing = t.ends_with('\n');
    let mut lines: Vec<&str> = t.split('\n').map(|l| l.strip_suffix('\r').unwrap_or(l)).collect();
    if trailing {
        lines.pop();
    }
    Lines { lines, eol, trailing }
}

/// For every line of `a`, the index of the line of `b` it is matched with in a longest common
/// subsequence, or -1. Common prefix and suffix are matched first; the changed middle is solved by
/// DP only when it fits LCS_MAX_CELLS, else it stays unmatched (which can only produce a conflict,
/// never a wrong clean merge).
fn match_lines(a: &[&str], b: &[&str]) -> Vec<i64> {
    let mut m = vec![-1i64; a.len()];
    let mut pre = 0;
    while pre < a.len() && pre < b.len() && a[pre] == b[pre] {
        m[pre] = pre as i64;
        pre += 1;
    }
    let mut suf = 0;
    while suf < a.len() - pre && suf < b.len() - pre && a[a.len() - 1 - suf] == b[b.len() - 1 - suf] {
        m[a.len() - 1 - suf] = (b.len() - 1 - suf) as i64;
        suf += 1;
    }
    let n = a.len() - pre - suf;
    let k = b.len() - pre - suf;
    if n == 0 || k == 0 || (n + 1) * (k + 1) > LCS_MAX_CELLS {
        return m;
    }
    let w = k + 1;
    let mut dp = vec![0u32; (n + 1) * w];
    for i in (0..n).rev() {
        for j in (0..k).rev() {
            dp[i * w + j] = if a[pre + i] == b[pre + j] { dp[(i + 1) * w + j + 1] + 1 } else { dp[(i + 1) * w + j].max(dp[i * w + j + 1]) };
        }
    }
    let (mut i, mut j) = (0, 0);
    while i < n && j < k {
        if a[pre + i] == b[pre + j] {
            m[pre + i] = (pre + j) as i64;
            i += 1;
            j += 1;
        } else if dp[(i + 1) * w + j] >= dp[i * w + j + 1] {
            i += 1;
        } else {
            j += 1;
        }
    }
    m
}

#[derive(Clone, Debug, PartialEq)]
pub struct MergeResult {
    pub text: String,
    pub conflicts: usize,
}

/// Line-based diff3. `ours` is the server's current version, `theirs` the incoming one.
/// union=true resolves every conflicting hunk as ours-then-theirs, without markers.
pub fn merge3(base: &str, ours: &str, theirs: &str, label_ours: &str, label_theirs: &str, union: bool) -> MergeResult {
    let bl = split_lines(base);
    let ol = split_lines(ours);
    let tl = split_lines(theirs);
    let (b, o, t) = (&bl.lines, &ol.lines, &tl.lines);
    let mo = match_lines(b, o);
    let mt = match_lines(b, t);
    let mut out: Vec<String> = Vec::new();
    let mut conflicts = 0;
    let (mut i, mut j, mut k) = (0usize, 0usize, 0usize);
    let nb = b.len();
    loop {
        let mut ii = i;
        while ii < nb && !(mo[ii] >= j as i64 && mt[ii] >= k as i64) {
            ii += 1;
        }
        let jj = if ii < nb { mo[ii] as usize } else { o.len() };
        let kk = if ii < nb { mt[ii] as usize } else { t.len() };
        if ii == i && jj == j && kk == k {
            if ii >= nb {
                break;
            }
            out.push(o[j].to_string());
            i += 1;
            j += 1;
            k += 1;
            continue;
        }
        let (bs, os, ts) = (&b[i..ii], &o[j..jj], &t[k..kk]);
        let push = |out: &mut Vec<String>, s: &[&str]| out.extend(s.iter().map(|x| x.to_string()));
        if os == bs {
            push(&mut out, ts);
        } else if ts == bs || os == ts {
            push(&mut out, os);
        } else if union {
            push(&mut out, os);
            push(&mut out, ts);
        } else {
            conflicts += 1;
            out.push(format!("<<<<<<< {}", label_ours));
            push(&mut out, os);
            out.push("=======".into());
            push(&mut out, ts);
            out.push(format!(">>>>>>> {}", label_theirs));
        }
        i = ii;
        j = jj;
        k = kk;
    }
    // Line endings follow the server version (or the incoming one when the server side is empty); a
    // trailing newline follows the side that changed it.
    let eol = if !o.is_empty() || t.is_empty() { ol.eol } else { tl.eol };
    let trailing = if ol.trailing == bl.trailing { tl.trailing } else { ol.trailing };
    if out.is_empty() {
        return MergeResult { text: String::new(), conflicts };
    }
    let mut text = out.join(eol);
    if trailing {
        text.push_str(eol);
    }
    MergeResult { text, conflicts }
}

fn is_line_end(c: char) -> bool {
    matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}')
}

/// Markers are looked for line-anchored (JavaScript `/m`: a line also ends at a lone CR, U+2028 and
/// U+2029), and only on a file that is already flagged conflicted.
pub fn has_conflict_markers(text: &str) -> bool {
    let mut starts = vec![0usize];
    for (i, c) in text.char_indices() {
        if is_line_end(c) {
            starts.push(i + c.len_utf8());
        }
    }
    let open = starts.iter().any(|&s| text[s..].starts_with("<<<<<<< "));
    let sep = starts.iter().any(|&s| text[s..].starts_with("=======") && text[s + 7..].chars().next().map(is_line_end).unwrap_or(true));
    let close = starts.iter().any(|&s| text[s..].starts_with(">>>>>>> "));
    open && sep && close
}

/// UTF-8 text without NUL, within the merge budget.
pub fn as_text(buf: Option<&[u8]>) -> Option<&str> {
    let buf = buf?;
    if buf.len() > MERGE_MAX_BYTES || buf.contains(&0) {
        return None;
    }
    let s = std::str::from_utf8(buf).ok()?;
    let lines = 1 + s.bytes().filter(|b| *b == b'\n').count();
    if lines > MERGE_MAX_LINES {
        None
    } else {
        Some(s)
    }
}

/// One-line author label for a conflict marker: no control characters, bounded.
pub fn marker_label(v: &str, fallback: &str) -> String {
    let s = clean_line(v, 40);
    if s.is_empty() {
        fallback.to_string()
    } else {
        s
    }
}

/// `dir/name.ext` -> `dir/name.conflict-<who>-<rev>.ext`, always a valid path.
pub fn sibling_path(p: &str, who: &str, rev: i64) -> String {
    let (dir, name) = match p.rfind('/') {
        Some(s) => (&p[..s + 1], &p[s + 1..]),
        None => ("", p),
    };
    let (stem, ext) = match name.rfind('.') {
        Some(d) => (&name[..d], &name[d + 1..]),
        // `name.slice(0, -1)` and `name.slice(0)`: only reachable with an unvalidated path.
        None => (js_slice_to(name, js_len(name).saturating_sub(1)), name),
    };
    let short: String = who.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-').collect();
    let short = if short.is_empty() { "peer".to_string() } else { short[..short.len().min(16)].to_string() };
    let mut cand = format!("{}{}.conflict-{}-{}.{}", dir, stem, short, rev, ext);
    if js_len(&cand) > 200 {
        cand = format!("{}conflict-{}.{}", dir, rev, ext);
    }
    if validate_path(&cand).is_ok() {
        cand
    } else {
        format!("conflict-{}.{}", rev, ext)
    }
}

/// Blobs named by their sha256. Writes are not fsynced: a blob torn by a power cut fails its hash
/// in `get`, is moved aside and reads as missing, which every caller already handles.
pub struct BlobStore {
    pub dir: PathBuf,
    /// A project's `objects/` store (`aa/rest`), shared with trees and tables: never collected here.
    pub split: bool,
}

impl BlobStore {
    pub fn new(dir: impl Into<PathBuf>) -> BlobStore {
        BlobStore { dir: dir.into(), split: false }
    }
    pub fn objects(dir: impl Into<PathBuf>) -> BlobStore {
        BlobStore { dir: dir.into(), split: true }
    }
    pub fn file(&self, sha: &str) -> PathBuf {
        if self.split && sha.len() > 2 {
            return self.dir.join(&sha[..2]).join(&sha[2..]);
        }
        self.dir.join(sha)
    }
    pub fn has(&self, sha: &str) -> bool {
        is_sha(sha) && std::fs::metadata(self.file(sha)).map(|m| m.is_file()).unwrap_or(false)
    }
    pub fn get(&self, sha: &str) -> Option<Vec<u8>> {
        if !is_sha(sha) {
            return None;
        }
        let f = self.file(sha);
        let b = std::fs::read(&f).ok()?;
        if sha256(&b) != sha {
            crate::store::quarantine(&f, &b, "blob", None);
            let _ = std::fs::remove_file(&f);
            return None;
        }
        Some(b)
    }
    /// Atomic write, idempotent. Returns the sha.
    pub fn put(&self, buf: &[u8]) -> io::Result<String> {
        let sha = sha256(buf);
        if self.has(&sha) {
            return Ok(sha);
        }
        let f = self.file(&sha);
        std::fs::create_dir_all(f.parent().unwrap_or(&self.dir))?;
        let tmp = PathBuf::from(format!("{}.tmp-{}", f.display(), std::process::id()));
        std::fs::write(&tmp, buf)?;
        std::fs::rename(&tmp, self.file(&sha))?;
        Ok(sha)
    }
    /// Delete every blob not in `keep`; returns the bytes still stored. Any file whose name is not
    /// a sha goes too (a `put` temp file left by a crash, say), so never point a plain store at a
    /// folder that holds anything else. A project's `objects/` store is skipped and reports 0.
    pub fn gc(&self, keep: &HashSet<String>) -> u64 {
        if self.split {
            return 0;
        }
        let Ok(rd) = std::fs::read_dir(&self.dir) else { return 0 };
        let mut bytes = 0;
        for ent in rd.flatten() {
            let n = ent.file_name().to_string_lossy().to_string();
            let f = ent.path();
            if !is_sha(&n) || !keep.contains(&n) {
                let _ = std::fs::remove_file(&f);
                continue;
            }
            if let Ok(m) = std::fs::metadata(&f) {
                bytes += m.len();
            }
        }
        bytes
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct MfVersion {
    pub rev: i64,
    pub sha256: String,
    pub size: f64,
    /// sha of the version this one replaced ('' = none).
    pub parent: String,
    pub by: String,
    pub by_name: String,
    pub at: f64,
    /// Op revision of the session when it was written (session.revert maps op revisions to files).
    pub op_rev: i64,
    pub deleted: bool,
}

/// The two sides of a conflict, kept until it is resolved. '' = that side deleted the file.
#[derive(Clone, Debug, PartialEq)]
pub struct MfConflict {
    pub base: String,
    pub ours: String,
    pub theirs: String,
    pub ours_by: String,
    pub theirs_by: String,
    /// Binary conflict: key of the `.conflict-<who>-<rev>` sibling entry.
    pub sibling: Option<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct MfEntry {
    pub path: String,
    /// Lower-cased path: one entry per path, case-insensitively.
    pub key: String,
    pub sha256: String,
    pub size: f64,
    pub rev: i64,
    pub by: String,
    pub by_name: String,
    pub at: f64,
    pub deleted: bool,
    pub code: bool,
    pub mergeable: bool,
    pub conflicted: bool,
    pub conflict_with: Vec<String>,
    /// For a binary conflict sibling: the path it is a conflicting version of.
    pub conflict_of: String,
    pub conflict: Option<MfConflict>,
    pub history: Vec<MfVersion>,
    pub created_op_rev: i64,
}

#[derive(Clone, Debug, Default)]
pub struct MfTable {
    pub files: OMap<MfEntry>,
    /// key -> sha of the parent's live files when the branch was created (merge base).
    pub fork: Option<OMap<String>>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct MfMission {
    pub name: String,
    pub world: String,
}

/// TS `MFileSession`.
#[derive(Clone, Debug)]
pub struct MfSession {
    /// The Eden mission folder `<name>.<world>` the files belong to (set by the host).
    pub mission: Option<MfMission>,
    /// File revision counter, independent of op revisions. One counter for every branch table,
    /// so revs from two branches compare: the reference copy's "newer side wins" relies on it.
    pub rev: i64,
    /// One table per branch.
    pub tables: OMap<MfTable>,
}

#[cfg(test)]
impl MfSession {
    pub fn to_json(&self) -> Value {
        to_json(self)
    }
    pub fn from_json(raw: &Value) -> MfSession {
        from_json(raw)
    }
}

/// TS `{ id, name, opRev }`.
#[derive(Clone, Debug)]
pub struct Actor {
    pub id: String,
    pub name: String,
    pub op_rev: i64,
}

#[cfg(test)]
thread_local! {
    static TEST_NOW: std::cell::Cell<Option<f64>> = const { std::cell::Cell::new(None) };
}

fn clock() -> f64 {
    #[cfg(test)]
    {
        if let Some(n) = TEST_NOW.with(|c| c.get()) {
            return n;
        }
    }
    crate::limits::now_ms()
}

pub fn new_session() -> MfSession {
    let mut tables = OMap::new();
    tables.set("main", MfTable::default());
    MfSession { mission: None, rev: 0, tables }
}

pub fn table_of<'a>(ms: &'a mut MfSession, branch: &str) -> &'a mut MfTable {
    if !ms.tables.contains(branch) {
        ms.tables.set(branch, MfTable::default());
    }
    ms.tables.get_mut(branch).unwrap()
}

/// The file counter and one table, borrowed together.
fn parts<'a>(ms: &'a mut MfSession, branch: &str) -> (&'a mut i64, &'a mut MfTable) {
    table_of(ms, branch);
    let MfSession { rev, tables, .. } = ms;
    (rev, tables.get_mut(branch).unwrap())
}

fn live_stats(t: &MfTable, except_key: &str) -> (usize, f64) {
    let (mut files, mut bytes) = (0, 0.0);
    for e in t.files.values() {
        if e.deleted || e.key == except_key {
            continue;
        }
        files += 1;
        bytes += e.size;
    }
    (files, bytes)
}

/// A path may not be both a file and a folder.
fn collides(t: &MfTable, key: &str) -> Option<String> {
    for e in t.files.values() {
        if e.deleted || e.key == key {
            continue;
        }
        if key.starts_with(&format!("{}/", e.key)) || e.key.starts_with(&format!("{}/", key)) {
            return Some(e.path.clone());
        }
    }
    None
}

/// Write a new version of an entry (or a tombstone when sha is ''). Stamps a fresh rev. Returns the key.
fn new_version(rev: &mut i64, t: &mut MfTable, p: &PathOk, sha: &str, size: f64, who: &Actor, now: f64) -> String {
    *rev = rev.saturating_add(1);
    if !t.files.contains(&p.key) {
        t.files.set(
            &p.key,
            MfEntry {
                path: p.path.clone(),
                key: p.key.clone(),
                sha256: String::new(),
                size: 0.0,
                rev: 0,
                by: String::new(),
                by_name: String::new(),
                at: 0.0,
                deleted: true,
                code: p.code,
                mergeable: p.mergeable,
                conflicted: false,
                conflict_with: vec![],
                conflict_of: String::new(),
                conflict: None,
                history: vec![],
                created_op_rev: who.op_rev,
            },
        );
    }
    let e = t.files.get_mut(&p.key).unwrap();
    let size = if sha.is_empty() { 0.0 } else { size };
    e.history.push(MfVersion {
        rev: *rev,
        sha256: sha.into(),
        size,
        parent: e.sha256.clone(),
        by: who.id.clone(),
        by_name: who.name.clone(),
        at: now,
        op_rev: who.op_rev,
        deleted: sha.is_empty(),
    });
    while e.history.len() > MFILE_HISTORY {
        e.history.remove(0);
    }
    e.path = p.path.clone();
    e.sha256 = sha.into();
    e.size = size;
    e.rev = *rev;
    e.by = who.id.clone();
    e.by_name = who.name.clone();
    e.at = now;
    e.deleted = sha.is_empty();
    p.key.clone()
}

fn bump_flags(rev: &mut i64, e: &mut MfEntry) {
    *rev = rev.saturating_add(1);
    e.rev = *rev;
}

fn clear_conflict(e: &mut MfEntry) {
    e.conflicted = false;
    e.conflict_with = vec![];
    e.conflict = None;
}

/// TS `CommitResult`; `changed` holds the entries as they are when the call returns.
#[derive(Clone, Debug, Default)]
pub struct CommitResult {
    pub ok: bool,
    pub error: Option<String>,
    pub detail: Option<String>,
    pub changed: Vec<MfEntry>,
    pub rev: Option<i64>,
    pub sha256: Option<String>,
    pub merged: Option<bool>,
    pub conflicted: Option<bool>,
}

fn refuse(error: &str, detail: &str) -> CommitResult {
    CommitResult { ok: false, error: Some(error.into()), detail: Some(detail.into()), ..Default::default() }
}

fn entries(t: &MfTable, keys: &[String]) -> Vec<MfEntry> {
    keys.iter().filter_map(|k| t.files.get(k).cloned()).collect()
}

fn check_caps(t: &MfTable, key: &str, add_size: f64) -> Option<(&'static str, String)> {
    if add_size > MFILE_MAX_BYTES as f64 {
        return Some(("mfile-too-large", format!("a file is at most {} bytes", MFILE_MAX_BYTES)));
    }
    let (files, bytes) = live_stats(t, key);
    if files + 1 > MFILE_MAX_FILES {
        return Some(("mfile-too-many", format!("at most {} files", MFILE_MAX_FILES)));
    }
    if bytes + add_size > MFILE_MAX_TOTAL as f64 {
        return Some(("mfile-quota", format!("at most {} bytes of files per branch", MFILE_MAX_TOTAL)));
    }
    None
}

pub struct PutReq<'a> {
    pub path: &'a str,
    pub data: &'a [u8],
    pub base_sha: &'a str,
    pub allow_code: bool,
}

pub struct DelReq<'a> {
    pub path: &'a str,
    pub base_sha: &'a str,
    pub allow_code: bool,
}

pub struct ResolveReq<'a> {
    pub path: &'a str,
    pub choice: &'a str,
    pub allow_code: bool,
}

/// Whether the bytes of a reference copy count as code: a text mission.sqm with code in it, or
/// anything that does not read as text (a binarized mission.sqm, whose fields cannot be checked).
pub fn sqm_bytes_code(b: &[u8]) -> bool {
    match std::str::from_utf8(b) {
        Ok(t) => t.contains('\0') || sqm_has_code(t),
        Err(_) => true,
    }
}

/// A reference copy a code-off session must not take or hand out: the blob `sha` holds code, or
/// is not there to be read.
fn ref_blocked(p: &PathOk, blobs: &BlobStore, sha: &str, allow_code: bool) -> bool {
    p.reference && !allow_code && !sha.is_empty() && blobs.get(sha).map(|b| sqm_bytes_code(&b)).unwrap_or(true)
}

/// Whether a mission.sqm text holds code: an `<execute` expression anywhere, or a non-empty
/// `key="...";` entry whose key is code (init, trigger and waypoint statements, anything
/// protocol::is_code_key names). A condition left at its default (`this`, `true`) is not code.
/// Eden's custom attributes come as `property="name"; expression="...";` and a `value=` further
/// down: the expression is the attribute's own config code, written into every mission, so it
/// is not counted; the value is, when the property's name is code.
pub fn sqm_has_code(text: &str) -> bool {
    if text.to_ascii_lowercase().contains("<execute") {
        return true;
    }
    let mut property_is_code = false;
    for line in text.lines() {
        let l = line.trim();
        let Some((k, rest)) = l.split_once('=') else { continue };
        let k = k.trim();
        if k.is_empty() || !k.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_') {
            continue;
        }
        let val = rest.trim().trim_end_matches(';').trim();
        let Some(val) = val.strip_prefix('"').and_then(|v| v.strip_suffix('"')) else { continue };
        let val = val.trim();
        let low = k.to_ascii_lowercase();
        match low.as_str() {
            "property" => {
                property_is_code = crate::protocol::is_code_key(val);
                continue;
            }
            "expression" => continue,
            "value" => {
                if property_is_code && !val.is_empty() {
                    return true;
                }
                continue;
            }
            _ => {}
        }
        if val.is_empty() {
            continue;
        }
        let statement = matches!(low.as_str(), "init" | "expactiv" | "expdesactiv" | "onactivation" | "ondeactivation");
        let condition = low == "expcond" && !matches!(val.to_ascii_lowercase().as_str(), "this" | "true");
        if statement || condition || (crate::protocol::is_code_key(k) && !crate::protocol::vanilla_load_text(k)) {
            return true;
        }
    }
    false
}

fn gate(path: &str, allow_code: bool) -> Result<PathOk, CommitResult> {
    let v = validate_path(path).map_err(|b| refuse(b.error, &b.detail))?;
    if v.code && !allow_code {
        return Err(refuse("mfile-code-off", "code files need the session setting allowInit"));
    }
    Ok(v)
}

/// Commit an uploaded file. Git semantics: fast-forward when the client's base is current, else a
/// three-way merge (text) or a conflict sibling (binary).
pub fn commit_put(ms: &mut MfSession, blobs: &BlobStore, branch: &str, req: &PutReq, who: &Actor) -> io::Result<CommitResult> {
    let v = match gate(req.path, req.allow_code) {
        Ok(v) => v,
        Err(r) => return Ok(r),
    };
    // The reference copy is a whole mission.sqm: no client loads it, but the docs tell people to
    // recover from it by hand, and it holds every init line of the scene. A code-off session
    // takes no code by that road either.
    if v.reference && !req.allow_code && sqm_bytes_code(req.data) {
        return Ok(refuse("code-disabled", "this mission.sqm holds code and the session does not take code (allowInit off)"));
    }
    let now = clock();
    let (rev, t) = parts(ms, branch);
    let data = req.data;
    let dlen = data.len() as f64;
    if let Some((e, d)) = check_caps(t, &v.key, dlen) {
        return Ok(refuse(e, &d));
    }
    if let Some(col) = collides(t, &v.key) {
        return Ok(refuse("mfile-bad-path", &format!("file/folder collision with {}", col)));
    }
    let sha = blobs.put(data)?;
    let cur = t.files.get(&v.key).cloned();
    let cur_sha = match &cur {
        Some(c) if !c.deleted => c.sha256.clone(),
        _ => String::new(),
    };
    let base = if is_sha(req.base_sha) { req.base_sha.to_string() } else { String::new() };
    let markers = || v.mergeable && has_conflict_markers(&String::from_utf8_lossy(data));
    // Same content: nothing new, except that a flagged file without markers is now resolved.
    if let Some(c) = &cur {
        if sha == cur_sha {
            if c.conflicted && !markers() {
                let e = t.files.get_mut(&v.key).unwrap();
                clear_conflict(e);
                bump_flags(rev, e);
                return Ok(CommitResult { ok: true, changed: vec![e.clone()], rev: Some(e.rev), sha256: Some(sha), ..Default::default() });
            }
            return Ok(CommitResult { ok: true, rev: Some(c.rev), sha256: Some(sha), ..Default::default() });
        }
    }
    if v.reference || base == cur_sha || (cur.is_none() && !base.is_empty()) {
        // Fast-forward. The reference copy always is one (the last complete writer wins), and an
        // unknown base on a path the server never had is an add.
        let was_conflicted = cur.as_ref().map(|c| c.conflicted).unwrap_or(false);
        let k = new_version(rev, t, &v, &sha, dlen, who, now);
        let e = t.files.get_mut(&k).unwrap();
        // The reference copy is code when its content is (a mission.sqm with init lines): the
        // flag makes every code-off gate after this one (download, object.get, replica) hold it.
        if v.reference {
            e.code = sqm_bytes_code(data);
        }
        if was_conflicted && !markers() {
            clear_conflict(e);
        }
        return Ok(CommitResult { ok: true, changed: vec![e.clone()], rev: Some(e.rev), sha256: Some(sha), conflicted: Some(e.conflicted), ..Default::default() });
    }
    // Diverged (the entry exists: a path the server never had was a fast-forward above).
    let cur = cur.unwrap();
    if cur_sha.is_empty() {
        // deleted on the server after the client's base: delete vs modify, the modification wins, flagged.
        let by0 = cur.by_name.clone();
        let k = new_version(rev, t, &v, &sha, dlen, who, now);
        let e = t.files.get_mut(&k).unwrap();
        e.conflicted = true;
        e.conflict_with = vec![by0.clone(), who.name.clone()];
        e.conflict = Some(MfConflict { base, ours: String::new(), theirs: sha.clone(), ours_by: by0, theirs_by: who.name.clone(), sibling: None });
        return Ok(CommitResult { ok: true, changed: vec![e.clone()], rev: Some(e.rev), sha256: Some(sha), conflicted: Some(true), ..Default::default() });
    }
    let ours_buf = if v.mergeable { blobs.get(&cur_sha) } else { None };
    let base_buf = if base.is_empty() { Some(Vec::new()) } else { blobs.get(&base) };
    let texts = if v.mergeable { (as_text(ours_buf.as_deref()), as_text(Some(data)), as_text(Some(base_buf.as_deref().unwrap_or(&[])))) } else { (None, None, None) };
    if let (Some(ot), Some(tt), Some(bt)) = texts {
        let r = merge3(bt, ot, tt, &marker_label(&cur.by_name, "server"), &marker_label(&who.name, "incoming"), false);
        if r.text.len() > MFILE_MAX_BYTES {
            return Ok(refuse("mfile-too-large", "the merged file is too large"));
        }
        // The caps were checked against the incoming bytes; the merged file holds both sides (and
        // markers), so the branch quota is checked again on what is actually stored.
        if let Some((e, d)) = check_caps(t, &v.key, r.text.len() as f64) {
            return Ok(refuse(e, &d));
        }
        let out_sha = blobs.put(r.text.as_bytes())?;
        let by0 = cur.by_name.clone();
        let k = new_version(rev, t, &v, &out_sha, r.text.len() as f64, who, now);
        let e = t.files.get_mut(&k).unwrap();
        if r.conflicts > 0 {
            e.conflicted = true;
            e.conflict_with = vec![by0.clone(), who.name.clone()];
            e.conflict = Some(MfConflict { base, ours: cur_sha, theirs: sha, ours_by: by0, theirs_by: who.name.clone(), sibling: None });
        } else if e.conflicted && !has_conflict_markers(&r.text) {
            clear_conflict(e);
        }
        return Ok(CommitResult {
            ok: true,
            changed: vec![e.clone()],
            rev: Some(e.rev),
            sha256: Some(out_sha),
            merged: Some(r.conflicts == 0),
            conflicted: Some(r.conflicts > 0),
            ..Default::default()
        });
    }
    // Binary (or too large to merge): keep the server version, store the incoming one beside it.
    let sib = match validate_path(&sibling_path(&v.path, &who.name, rev.saturating_add(1))) {
        Ok(s) => s,
        Err(_) => return Ok(refuse("mfile-bad-path", "no room for a conflict copy")),
    };
    if let Some((e, d)) = check_caps(t, &sib.key, dlen) {
        return Ok(refuse(e, &d));
    }
    let sk = new_version(rev, t, &sib, &sha, dlen, who, now);
    {
        let s = t.files.get_mut(&sk).unwrap();
        s.conflicted = true;
        s.conflict_of = v.path.clone();
        s.conflict_with = vec![cur.by_name.clone(), who.name.clone()];
    }
    let c = t.files.get_mut(&v.key).unwrap();
    c.conflicted = true;
    c.conflict_with = vec![c.by_name.clone(), who.name.clone()];
    c.conflict = Some(MfConflict { base, ours: cur_sha.clone(), theirs: sha, ours_by: c.by_name.clone(), theirs_by: who.name.clone(), sibling: Some(sib.key.clone()) });
    bump_flags(rev, c);
    let crev = c.rev;
    Ok(CommitResult { ok: true, changed: entries(t, &[v.key.clone(), sk]), rev: Some(crev), sha256: Some(cur_sha), conflicted: Some(true), ..Default::default() })
}

pub fn commit_del(ms: &mut MfSession, branch: &str, req: &DelReq, who: &Actor) -> CommitResult {
    let v = match gate(req.path, req.allow_code) {
        Ok(v) => v,
        Err(r) => return r,
    };
    let now = clock();
    let (rev, t) = parts(ms, branch);
    let Some(cur) = t.files.get(&v.key).cloned() else { return CommitResult { ok: true, rev: Some(0), ..Default::default() } };
    if cur.deleted {
        return CommitResult { ok: true, rev: Some(cur.rev), ..Default::default() };
    }
    let base = req.base_sha;
    if cur.sha256 == base && !cur.conflicted {
        let k = new_version(rev, t, &v, "", 0.0, who, now);
        let e = t.files.get(&k).unwrap();
        return CommitResult { ok: true, changed: vec![e.clone()], rev: Some(e.rev), ..Default::default() };
    }
    // modify (on the server) vs delete (incoming): the modification stays, flagged.
    let c = t.files.get_mut(&v.key).unwrap();
    c.conflicted = true;
    c.conflict_with = vec![c.by_name.clone(), who.name.clone()];
    c.conflict = Some(MfConflict { base: base.into(), ours: c.sha256.clone(), theirs: String::new(), ours_by: c.by_name.clone(), theirs_by: who.name.clone(), sibling: None });
    bump_flags(rev, c);
    CommitResult { ok: true, changed: vec![c.clone()], rev: Some(c.rev), conflicted: Some(true), ..Default::default() }
}

/// `pick` of resolveConflict: take a stored version (a missing blob changes nothing).
fn pick(rev: &mut i64, t: &mut MfTable, v: &PathOk, sha: &str, blobs: &BlobStore, who: &Actor, now: f64) {
    let buf = if sha.is_empty() { None } else { blobs.get(sha) };
    if !sha.is_empty() && buf.is_none() {
        return; // side lost (should not happen: conflict sides are kept by gc)
    }
    new_version(rev, t, v, sha, buf.map(|b| b.len()).unwrap_or(0) as f64, who, now);
}

/// git checkout --ours / --theirs / union, for a flagged file.
pub fn resolve_conflict(ms: &mut MfSession, blobs: &BlobStore, branch: &str, req: &ResolveReq, who: &Actor) -> io::Result<CommitResult> {
    let v = match gate(req.path, req.allow_code) {
        Ok(v) => v,
        Err(r) => return Ok(r),
    };
    let choice = req.choice;
    if choice != "ours" && choice != "theirs" && choice != "both" {
        return Ok(refuse("mfile-bad-choice", "ours, theirs or both"));
    }
    let now = clock();
    let (rev, t) = parts(ms, branch);
    let ekey = v.key.clone();
    let c = match t.files.get(&ekey) {
        Some(e) if e.conflicted => e.conflict.clone(),
        _ => return Ok(refuse("mfile-not-conflicted", req.path)),
    };
    let Some(c) = c else {
        let e = t.files.get_mut(&ekey).unwrap();
        clear_conflict(e);
        bump_flags(rev, e);
        return Ok(CommitResult { ok: true, changed: vec![e.clone()], rev: Some(e.rev), sha256: Some(e.sha256.clone()), ..Default::default() });
    };
    let mut changed: Vec<String> = Vec::new();
    let sib_key = c.sibling.clone().filter(|s| t.files.contains(s));
    if let Some(sk) = &sib_key {
        // binary conflict: ours = keep current, theirs = take the sibling, both = keep the two files
        let (sib_sha, sib_p) = {
            let s = t.files.get(sk).unwrap();
            (s.sha256.clone(), PathOk { path: s.path.clone(), key: s.key.clone(), ext: String::new(), code: s.code, mergeable: s.mergeable, reference: false })
        };
        if choice == "theirs" {
            pick(rev, t, &v, &sib_sha, blobs, who, now);
        }
        if choice != "both" {
            new_version(rev, t, &sib_p, "", 0.0, who, now);
        }
        let s = t.files.get_mut(sk).unwrap();
        clear_conflict(s);
        s.conflict_of.clear();
        if choice == "both" {
            bump_flags(rev, s);
        }
        changed.push(sk.clone());
    } else if choice == "both" && v.mergeable && !c.ours.is_empty() && !c.theirs.is_empty() {
        let bb = if c.base.is_empty() { Some(Vec::new()) } else { blobs.get(&c.base) };
        let ob = blobs.get(&c.ours);
        let tb = blobs.get(&c.theirs);
        let (Some(bt), Some(ot), Some(tt)) = (as_text(bb.as_deref()), as_text(ob.as_deref()), as_text(tb.as_deref())) else {
            return Ok(refuse("mfile-bad-choice", "both sides are not mergeable text"));
        };
        let r = merge3(bt, ot, tt, "", "", true);
        let sha = blobs.put(r.text.as_bytes())?;
        new_version(rev, t, &v, &sha, r.text.len() as f64, who, now);
    } else if choice == "theirs" || (choice == "both" && c.ours.is_empty()) {
        pick(rev, t, &v, &c.theirs, blobs, who, now);
    } else {
        pick(rev, t, &v, &c.ours, blobs, who, now);
    }
    if choice == "both" && sib_key.is_none() && (c.ours.is_empty() || c.theirs.is_empty()) {
        // both on delete/modify = keep the modified side (the one that is not a delete)
        let keep = if c.ours.is_empty() { &c.theirs } else { &c.ours };
        pick(rev, t, &v, keep, blobs, who, now);
    }
    let e = t.files.get_mut(&ekey).unwrap();
    clear_conflict(e);
    if !changed.contains(&ekey) {
        changed.insert(0, ekey.clone());
    }
    if e.rev != *rev {
        bump_flags(rev, e);
    }
    let (erev, esha) = (e.rev, e.sha256.clone());
    Ok(CommitResult { ok: true, changed: entries(t, &changed), rev: Some(erev), sha256: Some(esha), ..Default::default() })
}

/// branch.create: the child starts with the parent's files; that table is its fork point.
pub fn fork_table(ms: &mut MfSession, parent: &str, child: &str) {
    let p = table_of(ms, parent);
    let mut files = OMap::new();
    let mut fork = OMap::new();
    for (k, e) in p.files.iter() {
        files.set(k, e.clone());
        if !e.deleted {
            fork.set(k, e.sha256.clone());
        }
    }
    ms.tables.set(child, MfTable { files, fork: Some(fork) });
}

#[derive(Clone, Debug, Default)]
pub struct MergeOutcome {
    pub changed: Vec<MfEntry>,
    pub conflicts: Vec<String>,
    pub skipped: Vec<String>,
}

#[derive(Clone, Debug, Default)]
pub struct RestoreOutcome {
    pub changed: Vec<MfEntry>,
    pub skipped: Vec<String>,
}

/// branch.merge for files: three-way per path, base = the source's fork point.
pub fn merge_tables(ms: &mut MfSession, blobs: &BlobStore, from: &str, into: &str, who: &Actor, allow_code: bool) -> io::Result<MergeOutcome> {
    table_of(ms, from);
    table_of(ms, into);
    // The source is only read (when from == into nothing changes, every path is equal on both sides).
    let f = ms.tables.get(from).unwrap().clone();
    let base = f.fork.clone().unwrap_or_default();
    let now = clock();
    let (rev, it) = parts(ms, into);
    let mut seen = HashSet::new();
    let mut keys: Vec<String> = f.files.keys().chain(it.files.keys()).chain(base.keys()).filter(|k| seen.insert(k.to_string())).cloned().collect();
    js_sort(&mut keys);
    let mut out = MergeOutcome::default();
    let mut changed: Vec<String> = Vec::new();
    for key in keys {
        let fe = f.files.get(&key);
        let ie = it.files.get(&key).cloned();
        let Some(rf) = fe.or(ie.as_ref()) else { continue };
        let ref_path = rf.path.clone();
        let Ok(v) = validate_path(&ref_path) else { continue };
        if v.code && !allow_code {
            out.skipped.push(ref_path);
            continue;
        }
        let b = base.get(&key).cloned().unwrap_or_default();
        let o = ie.as_ref().filter(|e| !e.deleted).map(|e| e.sha256.clone()).unwrap_or_default();
        let t = fe.filter(|e| !e.deleted).map(|e| e.sha256.clone()).unwrap_or_default();
        // b = fork point, o = target (ours), t = source (theirs). Same on both sides, or the source
        // did not touch it since the fork: the target stands. Only the source changed: take it.
        if t == o || t == b {
            continue;
        }
        if ref_blocked(&v, blobs, &t, allow_code) {
            out.skipped.push(ref_path);
            continue;
        }
        let name = fe.map(|e| e.by_name.clone()).filter(|s| !s.is_empty()).unwrap_or_else(|| who.name.clone());
        let actor = Actor { id: who.id.clone(), name: name.clone(), op_rev: who.op_rev };
        if o == b {
            let buf = if t.is_empty() { None } else { blobs.get(&t) };
            if !t.is_empty() && buf.is_none() {
                out.skipped.push(ref_path);
                continue;
            }
            let len = buf.map(|x| x.len()).unwrap_or(0) as f64;
            if !t.is_empty() && check_caps(it, &key, len).is_some() {
                out.skipped.push(ref_path);
                continue;
            }
            let k = new_version(rev, it, &v, &t, len, &actor, now);
            if let Some(fe) = fe.filter(|fe| fe.conflicted) {
                let e = it.files.get_mut(&k).unwrap();
                e.conflicted = true;
                e.conflict_with = fe.conflict_with.clone();
            }
            changed.push(k);
            continue;
        }
        // both sides changed since the fork. The reference copy is a whole file that is never a conflict
        // (a sibling would be an excluded .sqm name): the newer side wins, a deletion never does.
        if v.reference {
            if let Some(fe) = fe {
                if !t.is_empty() && (o.is_empty() || ie.is_none() || fe.rev > ie.as_ref().map(|e| e.rev).unwrap_or(0)) {
                    let Some(buf) = blobs.get(&t) else {
                        out.skipped.push(ref_path);
                        continue;
                    };
                    changed.push(new_version(rev, it, &v, &t, buf.len() as f64, &actor, now));
                }
            }
            continue;
        }
        if o.is_empty() || t.is_empty() {
            let keep = if o.is_empty() { &t } else { &o };
            let Some(buf) = blobs.get(keep) else {
                out.skipped.push(ref_path);
                continue;
            };
            let k = if o.is_empty() { new_version(rev, it, &v, &t, buf.len() as f64, &actor, now) } else { key.clone() };
            // `ie` is the entry object itself in Node: its byName is read after the write above.
            let ours_by = match (&ie, it.files.get(&key)) {
                (Some(_), Some(cur)) if !cur.by_name.is_empty() => cur.by_name.clone(),
                _ => into.to_string(),
            };
            let e = it.files.get_mut(&k).unwrap();
            e.conflicted = true;
            e.conflict_with = vec![ours_by.clone(), name.clone()];
            e.conflict = Some(MfConflict { base: b, ours: o.clone(), theirs: t, ours_by, theirs_by: name, sibling: None });
            if !o.is_empty() {
                bump_flags(rev, e);
            }
            out.conflicts.push(e.path.clone());
            changed.push(k);
            continue;
        }
        let ob = if v.mergeable { blobs.get(&o) } else { None };
        let tb = if v.mergeable { blobs.get(&t) } else { None };
        let bb = if !v.mergeable { None } else if b.is_empty() { Some(Vec::new()) } else { blobs.get(&b) };
        if let (Some(ot), Some(tt), Some(bt)) = (as_text(ob.as_deref()), as_text(tb.as_deref()), as_text(bb.as_deref())) {
            let r = merge3(bt, ot, tt, &marker_label(into, "ours"), &marker_label(from, "theirs"), false);
            let out_sha = blobs.put(r.text.as_bytes())?;
            let k = new_version(rev, it, &v, &out_sha, r.text.len() as f64, who, now);
            let e = it.files.get_mut(&k).unwrap();
            if r.conflicts > 0 {
                let ib = e.by_name.clone();
                e.conflicted = true;
                e.conflict_with = vec![ib.clone(), name.clone()];
                e.conflict = Some(MfConflict { base: b, ours: o, theirs: t, ours_by: ib, theirs_by: name, sibling: None });
                out.conflicts.push(e.path.clone());
            }
            changed.push(k);
        } else {
            let sp = validate_path(&sibling_path(&v.path, from, rev.saturating_add(1)));
            let tb = blobs.get(&t);
            let (Ok(sp), Some(tb)) = (sp, tb) else {
                out.skipped.push(ref_path);
                continue;
            };
            if check_caps(it, &sp.key, tb.len() as f64).is_some() {
                out.skipped.push(ref_path);
                continue;
            }
            let sk = new_version(rev, it, &sp, &t, tb.len() as f64, &actor, now);
            let ib = it.files.get(&key).map(|e| e.by_name.clone()).unwrap_or_default();
            {
                let s = it.files.get_mut(&sk).unwrap();
                s.conflicted = true;
                s.conflict_of = v.path.clone();
                s.conflict_with = vec![ib.clone(), name.clone()];
            }
            let ie2 = it.files.get_mut(&key).unwrap();
            ie2.conflicted = true;
            ie2.conflict_with = vec![ib.clone(), name.clone()];
            ie2.conflict = Some(MfConflict { base: b, ours: o, theirs: t, ours_by: ib, theirs_by: name, sibling: Some(sp.key.clone()) });
            bump_flags(rev, ie2);
            out.conflicts.push(ie2.path.clone());
            changed.push(key.clone());
            changed.push(sk);
        }
    }
    out.changed = entries(it, &changed);
    Ok(out)
}

/// {key: {path, sha256}} of the live files of a branch (what a snapshot records).
pub fn table_files(ms: &mut MfSession, branch: &str) -> Value {
    let mut out = Obj::new();
    for e in table_of(ms, branch).files.values() {
        if !e.deleted {
            out.set(&e.key, Value::Obj(Obj::new().with("path", e.path.as_str()).with("sha256", e.sha256.as_str())));
        }
    }
    Value::Obj(out)
}

/// `Object.keys(v)` for an object or an array.
fn own_keys(v: &Value) -> Vec<String> {
    match v {
        Value::Obj(o) => o.key_list(),
        Value::Arr(a) => (0..a.len()).map(|i| i.to_string()).collect(),
        _ => vec![],
    }
}

fn own_prop<'a>(v: &'a Value, k: &str) -> Option<&'a Value> {
    match v {
        Value::Obj(o) => o.get(k),
        Value::Arr(a) => crate::json::array_index(k).and_then(|i| a.get(i as usize)),
        _ => None,
    }
}

/// Bring a branch's files to a recorded table (snapshot restore). Missing blobs are skipped.
pub fn restore_table(ms: &mut MfSession, blobs: &BlobStore, branch: &str, want: &Value, who: &Actor, allow_code: bool) -> RestoreOutcome {
    let now = clock();
    let (rev, t) = parts(ms, branch);
    let mut seen = HashSet::new();
    let mut keys: Vec<String> = t.files.key_list().into_iter().chain(own_keys(want)).filter(|k| seen.insert(k.clone())).collect();
    js_sort(&mut keys);
    let mut out = RestoreOutcome::default();
    let mut changed = Vec::new();
    for key in keys {
        let e = t.files.get(&key).cloned();
        let w = own_prop(want, &key).filter(|w| w.truthy());
        let p = match (w, &e) {
            (Some(w), _) => validate_path_value(w.get("path")),
            (None, Some(e)) => validate_path(&e.path),
            (None, None) => validate_path(""),
        };
        let Ok(p) = p else { continue };
        if p.code && !allow_code {
            out.skipped.push(p.path);
            continue;
        }
        let cur_sha = e.as_ref().filter(|e| !e.deleted).map(|e| e.sha256.clone()).unwrap_or_default();
        let want_sha = w.and_then(|w| w.get("sha256").as_str()).unwrap_or("").to_string();
        if cur_sha == want_sha {
            continue;
        }
        if ref_blocked(&p, blobs, &want_sha, allow_code) {
            out.skipped.push(p.path);
            continue;
        }
        let buf = if want_sha.is_empty() { None } else { blobs.get(&want_sha) };
        if !want_sha.is_empty() && buf.is_none() {
            out.skipped.push(p.path);
            continue;
        }
        let k = new_version(rev, t, &p, &want_sha, buf.map(|b| b.len()).unwrap_or(0) as f64, who, now);
        clear_conflict(t.files.get_mut(&k).unwrap());
        changed.push(k);
    }
    out.changed = entries(t, &changed);
    out
}

/// session.revert { to }: each file back to its latest version at or before op revision `to`.
pub fn revert_table(ms: &mut MfSession, blobs: &BlobStore, branch: &str, to: i64, who: &Actor, allow_code: bool) -> RestoreOutcome {
    let now = clock();
    let (rev, t) = parts(ms, branch);
    let mut out = RestoreOutcome::default();
    let mut changed = Vec::new();
    for key in t.files.key_list() {
        let e = t.files.get(&key).unwrap().clone();
        let Ok(p) = validate_path(&e.path) else { continue };
        let target = e.history.iter().rev().find(|h| h.op_rev <= to);
        let want_sha = match target {
            Some(h) => {
                if h.deleted {
                    String::new()
                } else {
                    h.sha256.clone()
                }
            }
            // Created after `to`: the revert deletes it.
            None if e.created_op_rev > to => String::new(),
            // Older than `to`, but its version at `to` was trimmed from the history (20 kept, fewer
            // after gc_store): reported as skipped rather than guessed.
            None => {
                if e.history.first().map(|h| h.op_rev > to).unwrap_or(false) {
                    out.skipped.push(e.path.clone());
                }
                continue;
            }
        };
        let cur_sha = if e.deleted { String::new() } else { e.sha256.clone() };
        if cur_sha == want_sha {
            continue;
        }
        if (p.code && !allow_code) || ref_blocked(&p, blobs, &want_sha, allow_code) {
            out.skipped.push(e.path.clone());
            continue;
        }
        let buf = if want_sha.is_empty() { None } else { blobs.get(&want_sha) };
        if !want_sha.is_empty() && buf.is_none() {
            out.skipped.push(e.path.clone());
            continue;
        }
        let k = new_version(rev, t, &p, &want_sha, buf.map(|b| b.len()).unwrap_or(0) as f64, who, now);
        clear_conflict(t.files.get_mut(&k).unwrap());
        changed.push(k);
    }
    out.changed = entries(t, &changed);
    out
}

fn str_arr(v: &[String]) -> Value {
    Value::Arr(v.iter().map(|s| Value::from(s.as_str())).collect())
}

/// Wire form of an entry.
pub fn entry_wire(e: &MfEntry) -> Value {
    let mut o = Obj::new()
        .with("path", e.path.as_str())
        .with("sha256", e.sha256.as_str())
        .with("size", e.size)
        .with("rev", e.rev)
        .with("by", e.by.as_str())
        .with("byName", e.by_name.as_str())
        .with("at", e.at)
        .with("code", e.code)
        .with("mergeable", e.mergeable);
    if e.deleted {
        o.set("deleted", true.into());
    }
    if e.conflicted {
        o.set("conflicted", true.into());
        o.set("conflictWith", str_arr(&e.conflict_with));
    }
    if !e.conflict_of.is_empty() {
        o.set("conflictOf", e.conflict_of.as_str().into());
    }
    Value::Obj(o)
}

pub fn manifest_files(ms: &mut MfSession, branch: &str) -> Vec<Value> {
    let t = table_of(ms, branch);
    let mut live: Vec<&MfEntry> = Vec::new();
    let mut dead: Vec<&MfEntry> = Vec::new();
    for e in t.files.values() {
        if e.deleted {
            dead.push(e);
        } else {
            live.push(e);
        }
    }
    dead.sort_by_key(|e| std::cmp::Reverse(e.rev));
    live.extend(dead.into_iter().take(MFILE_TOMBSTONES));
    live.sort_by(|a, b| js_cmp(&a.key, &b.key));
    live.into_iter().map(entry_wire).collect()
}

/// Every blob still needed: live, history, conflict sides, fork points, plus `extra` (snapshots).
pub fn referenced(ms: &MfSession, extra: &[String]) -> HashSet<String> {
    let mut keep = HashSet::new();
    let mut add = |s: &str| {
        if !s.is_empty() {
            keep.insert(s.to_string());
        }
    };
    for t in ms.tables.values() {
        for e in t.files.values() {
            add(&e.sha256);
            for h in &e.history {
                add(&h.sha256);
            }
            if let Some(c) = &e.conflict {
                add(&c.base);
                add(&c.ours);
                add(&c.theirs);
            }
        }
        if let Some(f) = &t.fork {
            for s in f.values() {
                add(s);
            }
        }
    }
    for s in extra {
        add(s);
    }
    keep
}

/// Trim histories (oldest first) until the blob directory is under MFILE_STORE_MAX: 15 versions per
/// path, then 10, then 5, and there it stops. So the cap is a target, not a promise: live files,
/// the last 5 versions and pinned snapshots are never dropped to meet it. On a project's `objects/`
/// store `gc` reports 0 and nothing is trimmed; the project's object collection does that job.
pub fn gc_store(ms: &mut MfSession, blobs: &BlobStore, extra: &[String]) -> u64 {
    let mut bytes = blobs.gc(&referenced(ms, extra));
    let mut keep = MFILE_HISTORY as i64 - 5;
    while bytes > MFILE_STORE_MAX && keep >= 1 {
        for t in ms.tables.values_mut() {
            for e in t.files.values_mut() {
                while e.history.len() as i64 > keep {
                    e.history.remove(0);
                }
            }
        }
        bytes = blobs.gc(&referenced(ms, extra));
        keep -= 5;
    }
    bytes
}

fn version_json(h: &MfVersion) -> Value {
    let o = Obj::new()
        .with("rev", h.rev)
        .with("sha256", h.sha256.as_str())
        .with("size", h.size)
        .with("parent", h.parent.as_str())
        .with("by", h.by.as_str())
        .with("byName", h.by_name.as_str())
        .with("at", h.at)
        .with("opRev", h.op_rev);
    Value::Obj(if h.deleted { o.with("deleted", true) } else { o })
}

fn conflict_json(c: &MfConflict) -> Value {
    let o = Obj::new()
        .with("base", c.base.as_str())
        .with("ours", c.ours.as_str())
        .with("theirs", c.theirs.as_str())
        .with("oursBy", c.ours_by.as_str())
        .with("theirsBy", c.theirs_by.as_str());
    Value::Obj(match &c.sibling {
        Some(s) => o.with("sibling", s.as_str()),
        None => o,
    })
}

/// The stored form of an entry (index.json).
pub fn entry_json(e: &MfEntry) -> Value {
    Value::Obj(
        Obj::new()
            .with("path", e.path.as_str())
            .with("key", e.key.as_str())
            .with("sha256", e.sha256.as_str())
            .with("size", e.size)
            .with("rev", e.rev)
            .with("by", e.by.as_str())
            .with("byName", e.by_name.as_str())
            .with("at", e.at)
            .with("deleted", e.deleted)
            .with("code", e.code)
            .with("mergeable", e.mergeable)
            .with("conflicted", e.conflicted)
            .with("conflictWith", str_arr(&e.conflict_with))
            .with("conflictOf", e.conflict_of.as_str())
            .with("conflict", e.conflict.as_ref().map(conflict_json).unwrap_or(Value::Null))
            .with("history", Value::Arr(e.history.iter().map(version_json).collect()))
            .with("createdOpRev", e.created_op_rev),
    )
}

/// The stored form, `mfiles/index.json` (`v:1`). Its bytes are pinned against Node's (`mfIndex`):
/// field order matters.
pub fn to_json(ms: &MfSession) -> Value {
    let mut tables = Obj::new();
    for (name, t) in ms.tables.iter() {
        let fork = match &t.fork {
            Some(f) => {
                let mut o = Obj::new();
                for (k, s) in f.iter() {
                    o.set(k, s.as_str().into());
                }
                Value::Obj(o)
            }
            None => Value::Null,
        };
        tables.set(name, Value::Obj(Obj::new().with("fork", fork).with("files", Value::Arr(t.files.values().map(entry_json).collect()))));
    }
    let mission = match &ms.mission {
        Some(m) => Value::Obj(Obj::new().with("name", m.name.as_str()).with("world", m.world.as_str())),
        None => Value::Null,
    };
    Value::Obj(Obj::new().with("v", 1).with("mission", mission).with("rev", ms.rev).with("tables", tables))
}

fn ok_sha(s: &Value, allow_empty: bool) -> bool {
    match s.as_str() {
        Some(s) => is_sha(s) || (allow_empty && s.is_empty()),
        None => false,
    }
}

/// `String(v || '').slice(0, n)`.
fn text_of(v: &Value, n: usize) -> String {
    js_slice_to(&js_string_or_empty(v), n).to_string()
}

/// Untrusted file: every entry is re-validated; a bad one is dropped, never trusted. `code` and
/// `mergeable` are recomputed from the path, never read, so a doctored index cannot slip a `.sqf`
/// past `allowInit`. At most 64 tables (the branch cap) and 4096 entries each are read.
pub fn from_json(raw: &Value) -> MfSession {
    let mut ms = new_session();
    if !raw.is_object_like() {
        return ms;
    }
    let m = raw.get("mission");
    if m.truthy() {
        if let (Some(n), Some(w)) = (m.get("name").as_str(), m.get("world").as_str()) {
            ms.mission = Some(MfMission { name: js_slice_to(n, 120).into(), world: js_slice_to(w, 64).into() });
        }
    }
    let r = raw.get("rev");
    if r.is_int() && r.as_f64().unwrap_or(-1.0) >= 0.0 {
        ms.rev = r.as_f64().unwrap_or(0.0) as i64;
    }
    let tables = raw.get("tables");
    if tables.is_object_like() {
        for name in own_keys(tables).into_iter().take(64) {
            if !crate::protocol::branch_ok(&name) {
                continue;
            }
            let Some(rt) = own_prop(tables, &name) else { continue };
            if !rt.truthy() {
                continue;
            }
            let Some(files) = rt.get("files").as_arr() else { continue };
            let mut t = MfTable::default();
            let rf = rt.get("fork");
            if rf.truthy() && rf.is_object_like() {
                let mut fork = OMap::new();
                for k in own_keys(rf).into_iter().take(4096) {
                    if let Some(s) = own_prop(rf, &k) {
                        if ok_sha(s, false) && validate_path(&k).is_ok() {
                            fork.set(&k, s.as_str().unwrap_or("").to_string());
                        }
                    }
                }
                t.fork = Some(fork);
            }
            for fe in files.iter().take(4096) {
                if !fe.is_object_like() {
                    continue;
                }
                let Ok(v) = validate_path_value(fe.get("path")) else { continue };
                if !ok_sha(fe.get("sha256"), true) {
                    continue;
                }
                let sha = fe.get("sha256").as_str().unwrap_or("").to_string();
                let mut hist: Vec<MfVersion> = match fe.get("history").as_arr() {
                    Some(a) => a
                        .iter()
                        .filter(|h| h.truthy() && h.get("rev").is_int() && ok_sha(h.get("sha256"), true))
                        .map(|h| MfVersion {
                            rev: int_or_zero(h.get_opt("rev")),
                            sha256: h.get("sha256").as_str().unwrap_or("").into(),
                            size: num_or_zero(h.get_opt("size")),
                            parent: if ok_sha(h.get("parent"), true) { h.get("parent").as_str().unwrap_or("").into() } else { String::new() },
                            by: text_of(h.get("by"), 64),
                            by_name: text_of(h.get("byName"), 48),
                            at: num_or_zero(h.get_opt("at")),
                            op_rev: int_or_zero(h.get_opt("opRev")),
                            deleted: h.get("deleted").truthy(),
                        })
                        .collect(),
                    None => vec![],
                };
                if hist.len() > MFILE_HISTORY {
                    hist.drain(..hist.len() - MFILE_HISTORY);
                }
                let c = fe.get("conflict");
                let conflict = if c.truthy() && c.is_object_like() && ok_sha(c.get("base"), true) && ok_sha(c.get("ours"), true) && ok_sha(c.get("theirs"), true) {
                    let sibling = match c.get("sibling").as_str() {
                        Some(s) if validate_path(s).is_ok() => Some(s.to_lowercase()),
                        _ => None,
                    };
                    Some(MfConflict {
                        base: c.get("base").as_str().unwrap_or("").into(),
                        ours: c.get("ours").as_str().unwrap_or("").into(),
                        theirs: c.get("theirs").as_str().unwrap_or("").into(),
                        ours_by: text_of(c.get("oursBy"), 48),
                        theirs_by: text_of(c.get("theirsBy"), 48),
                        sibling,
                    })
                } else {
                    None
                };
                let conflict_with = match fe.get("conflictWith").as_arr() {
                    Some(a) => a.iter().filter_map(|x| x.as_str()).take(4).map(|x| js_slice_to(x, 48).to_string()).collect(),
                    None => vec![],
                };
                let conflict_of = match fe.get("conflictOf").as_str() {
                    Some(s) if validate_path(s).is_ok() => s.to_string(),
                    _ => String::new(),
                };
                t.files.set(
                    &v.key,
                    MfEntry {
                        path: v.path.clone(),
                        key: v.key.clone(),
                        deleted: fe.get("deleted").truthy() || sha.is_empty(),
                        sha256: sha,
                        size: num_or_zero(fe.get_opt("size")),
                        rev: int_or_zero(fe.get_opt("rev")),
                        by: text_of(fe.get("by"), 64),
                        by_name: text_of(fe.get("byName"), 48),
                        at: num_or_zero(fe.get_opt("at")),
                        // The reference copy's flag comes from its content (commit_put), so the
                        // stored one is kept; every other path's comes from the path.
                        code: v.code || (v.reference && fe.get("code").truthy()),
                        mergeable: v.mergeable,
                        conflicted: fe.get("conflicted").truthy(),
                        conflict_with,
                        conflict_of,
                        conflict,
                        history: hist,
                        created_op_rev: int_or_zero(fe.get_opt("createdOpRev")),
                    },
                );
            }
            ms.tables.set(&name, t);
        }
    }
    if !ms.tables.contains("main") {
        ms.tables.set("main", MfTable::default());
    }
    ms
}

pub fn valid_mission_name(name: &Value, world: &Value) -> bool {
    let (Some(n), Some(w)) = (name.as_str(), world.as_str()) else { return false };
    let len = js_len(n);
    (1..=120).contains(&len)
        && !n.chars().any(|c| (c as u32) < 0x20 || c as u32 == 0x7f || matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
        && n.trim_matches(js_space) == n
        && !n.ends_with('.')
        && !w.is_empty()
        && w.len() <= 64
        && w.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::json::{parse, stringify};

    pub(crate) const NOW: f64 = 1750000000000.0;

    /// tests/mfile_paths.json (the vectors shared with the extension), inlined.
    const PATH_VECTORS: &str = r#"{"valid":["init.sqf","initServer.sqf","initPlayerLocal.sqf","description.ext","stringtable.xml","scripts/fn_spawn.sqf","scripts/sub dir/my file.sqf","functions/a/b/c/d/e/f/g.hpp","images/loading.paa","images/Intro.JPG","sounds/radio_01.ogg","music/theme.wss","data/table.csv","briefing.html","readme.txt","config.json","anim/move.rtm","compiled.sqfc","fsm/ai.fsm","a-b_c.d.sqf","CONSOLE.sqf","auxiliary.sqf","eem_reference/mission_reference.sqm","EEM_Reference/Mission_Reference.SQM"],"invalid":[["","mfile-bad-path"],["../init.sqf","mfile-bad-path"],["scripts/../../x.sqf","mfile-bad-path"],["..","mfile-bad-path"],["/init.sqf","mfile-bad-path"],["\\init.sqf","mfile-bad-path"],["scripts\\a.sqf","mfile-bad-path"],["C:/Windows/x.sqf","mfile-bad-path"],["C:init.sqf","mfile-bad-path"],["//server/share/x.sqf","mfile-bad-path"],["\\\\server\\share\\x.sqf","mfile-bad-path"],["a:b.sqf","mfile-bad-path"],["scripts//a.sqf","mfile-bad-path"],["scripts/","mfile-bad-path"],["./init.sqf","mfile-bad-path"],[".eem-backup/init.sqf","mfile-bad-path"],[".git/config.txt","mfile-bad-path"],["scripts/.hidden.sqf","mfile-bad-path"],["init.sqf.","mfile-bad-path"],["init.sqf ","mfile-bad-path"],[" init.sqf","mfile-bad-path"],["scripts. /a.sqf","mfile-bad-path"],["CON.sqf","mfile-bad-path"],["con","mfile-bad-path"],["nul.txt","mfile-bad-path"],["aux/a.sqf","mfile-bad-path"],["com1.paa","mfile-bad-path"],["LPT9.xml","mfile-bad-path"],["prn.tar.txt","mfile-bad-path"],["a/b/c/d/e/f/g/h/i.sqf","mfile-bad-path"],["a*.sqf","mfile-bad-path"],["a?.sqf","mfile-bad-path"],["a\"b.sqf","mfile-bad-path"],["a<b>.sqf","mfile-bad-path"],["a|b.sqf","mfile-bad-path"],["café.sqf","mfile-bad-path"],["tab\there.sqf","mfile-bad-path"],["nl\nhere.sqf","mfile-bad-path"],["init.sqf\u0000.txt","mfile-bad-path"],["mission.sqm","mfile-excluded"],["MISSION.SQM","mfile-excluded"],["sub/other.sqm","mfile-excluded"],["eem_reference/other.sqm","mfile-excluded"],["mission_reference.sqm","mfile-excluded"],["x/eem_reference/mission_reference.sqm","mfile-excluded"],["mission.sqm.bak","mfile-excluded"],["mission.biedi","mfile-excluded"],["evil.dll","mfile-bad-ext"],["evil.exe","mfile-bad-ext"],["evil.bat","mfile-bad-ext"],["evil.cmd","mfile-bad-ext"],["evil.ps1","mfile-bad-ext"],["evil.vbs","mfile-bad-ext"],["evil.js","mfile-bad-ext"],["model.p3d","mfile-bad-ext"],["init.sqf.exe","mfile-bad-ext"],["noext","mfile-bad-ext"],["scripts/noext","mfile-bad-ext"]]}"#;

    /// An index.json a hostile or broken server left behind.
    pub(crate) const HOSTILE_INDEX: &str = r#"{"v":1,"mission":{"name":"Operation Very Long Name That Keeps Going And Going And Going Until It Passes The One Hundred And Twenty Character Limit For Sure","world":"Altis"},"rev":"7","tables":{"2":{"fork":{"A.sqf":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","b.sqf":"nothex","../c.sqf":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"},"files":[{"path":"x.txt","sha256":"","size":"12","rev":3.5,"by":42,"byName":{"a":1},"at":"0x10","deleted":0,"conflicted":1,"conflictWith":["a",5,"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","c","d","e"],"conflictOf":"../x","conflict":{"base":"","ours":"","theirs":"","oursBy":null,"theirsBy":"T","sibling":"SIB.paa"},"history":[{"rev":1,"sha256":"","size":true,"parent":"zz","by":"u","at":" 1e3 ","opRev":2.5,"deleted":"yes"},{"rev":"2","sha256":""},null,{"rev":4,"sha256":"bad"}],"createdOpRev":-4}]},"main":{"fork":[],"files":[{"path":"Init.SQF","sha256":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","size":"Infinity","rev":2,"at":"1_000","history":[]},{"path":"init.sqf","sha256":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc","size":[7],"rev":5,"at":".5e1"},{"path":"../evil.sqf","sha256":""},{"path":"mission.sqm","sha256":""},{"path":"CON.txt","sha256":""},"str",[1,2]]},"bad name":{"files":[]},"__proto__":{"files":[]},"feat":{"files":"no"},"feat2":null}}"#;

    pub(crate) struct TempDir(pub PathBuf);
    impl TempDir {
        pub(crate) fn new(tag: &str) -> TempDir {
            TempDir(std::env::temp_dir().join(format!("eem-{}-{}", tag, crate::sys::random_hex(6))))
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn who(id: &str, name: &str, op_rev: i64) -> Actor {
        Actor { id: id.into(), name: name.into(), op_rev }
    }

    fn res_json(label: &str, r: &CommitResult) -> String {
        let o = Obj::new()
            .with("ok", r.ok)
            .with_opt("error", r.error.clone().map(Value::from))
            .with_opt("detail", r.detail.clone().map(Value::from))
            .with("changed", Value::Arr(r.changed.iter().map(entry_wire).collect()))
            .with_opt("rev", r.rev.map(Value::from))
            .with_opt("sha256", r.sha256.clone().map(Value::from))
            .with_opt("merged", r.merged.map(Value::from))
            .with_opt("conflicted", r.conflicted.map(Value::from));
        format!("{} {}", label, stringify(&Value::Obj(o)))
    }

    fn outcome_json(changed: &[MfEntry], conflicts: Option<&[String]>, skipped: &[String]) -> String {
        let s = |v: &[String]| Value::Arr(v.iter().map(|x| Value::from(x.as_str())).collect());
        let o = Obj::new()
            .with("changed", Value::Arr(changed.iter().map(entry_wire).collect()))
            .with_opt("conflicts", conflicts.map(s))
            .with("skipped", s(skipped));
        stringify(&Value::Obj(o))
    }

    fn s(t: &str) -> String {
        sha256(t.as_bytes())
    }

    /// The scenario of the Node reference generator, step for step. Returns (name, output) pairs.
    pub(crate) fn scenario() -> Vec<(&'static str, String)> {
        TEST_NOW.with(|c| c.set(Some(NOW)));
        let dir = TempDir::new("mfref");
        let blobs = BlobStore::new(dir.0.join("blobs"));
        let mut ms = new_session();
        let a1 = who("c1", "Alice", 1);
        let b2 = who("c2", "Bob \u{7} the\nbuilder", 2);
        let c3 = who("c3", "", 3);
        let mut trace: Vec<String> = Vec::new();
        let put = |ms: &mut MfSession, label: &str, branch: &str, p: &str, text: &str, base: &str, w: &Actor, allow_code: bool| {
            let r = commit_put(ms, &blobs, branch, &PutReq { path: p, data: text.as_bytes(), base_sha: base, allow_code }, w).unwrap();
            res_json(label, &r)
        };
        trace.push(put(&mut ms, "p1", "main", "Scripts/Init.sqf", "a\nb\nc\n", "", &a1, true));
        trace.push(put(&mut ms, "p2", "main", "scripts/init.sqf", "A\nb\nc\n", &s("a\nb\nc\n"), &a1, true));
        trace.push(put(&mut ms, "p3", "main", "scripts/init.sqf", "a\nb\nC\n", &s("a\nb\nc\n"), &b2, true));
        trace.push(put(&mut ms, "p4", "main", "scripts/init.sqf", "a\nX\nc\n", &s("a\nb\nc\n"), &b2, true));
        trace.push(put(&mut ms, "p5", "main", "img/a.paa", "PAA-1", "", &a1, true));
        trace.push(put(&mut ms, "p6", "main", "img/a.paa", "PAA-2", &s("PAA-1"), &a1, true));
        trace.push(put(&mut ms, "p7", "main", "img/a.paa", "PAA-3", &s("PAA-1"), &b2, true));
        trace.push(put(&mut ms, "p8", "main", "readme.txt", "hello\r\nworld\r\n", "", &a1, true));
        trace.push(res_json("d1", &commit_del(&mut ms, "main", &DelReq { path: "readme.txt", base_sha: &s("hello\r\nworld\r\n"), allow_code: true }, &a1)));
        trace.push(put(&mut ms, "p9", "main", "d1.txt", "v1", "", &a1, true));
        trace.push(put(&mut ms, "p10", "main", "d1.txt", "v2", &s("v1"), &a1, true));
        trace.push(res_json("d2", &commit_del(&mut ms, "main", &DelReq { path: "d1.txt", base_sha: &s("v1"), allow_code: true }, &b2)));
        trace.push(put(&mut ms, "p11", "main", "mission.sqm", "x", "", &a1, true));
        trace.push(put(&mut ms, "p12", "main", "../x.sqf", "x", "", &a1, true));
        trace.push(put(&mut ms, "p13", "main", "code.sqf", "x", "", &a1, false));
        trace.push(put(&mut ms, "p14", "main", "scripts/init.sqf/deeper.sqf", "x", "", &a1, true));
        fork_table(&mut ms, "main", "2");
        trace.push(put(&mut ms, "p15", "2", "notes.txt", "n1\n", "", &c3, true));
        trace.push(put(&mut ms, "p16", "2", "data/t.csv", "a,b\n1,2\n", "", &c3, true));
        trace.push(put(&mut ms, "p17", "main", "data/t.csv", "a,b\n1,3\n", "", &a1, true));
        trace.push(put(&mut ms, "p18", "2", "EEM_Reference/Mission_Reference.SQM", "ref-2", "", &c3, true));
        trace.push(put(&mut ms, "p19", "main", "eem_reference/mission_reference.sqm", "ref-main", "", &a1, true));
        let mr = merge_tables(&mut ms, &blobs, "2", "main", &a1, true).unwrap();
        trace.push(format!("merge {}", outcome_json(&mr.changed, Some(&mr.conflicts), &mr.skipped)));
        let resolve = |ms: &mut MfSession, label: &str, p: &str, choice: &str| {
            res_json(label, &resolve_conflict(ms, &blobs, "main", &ResolveReq { path: p, choice, allow_code: true }, &a1).unwrap())
        };
        trace.push(resolve(&mut ms, "r1", "img/a.paa", "theirs"));
        trace.push(resolve(&mut ms, "r2", "d1.txt", "both"));
        trace.push(resolve(&mut ms, "r3", "scripts/init.sqf", "both"));
        trace.push(resolve(&mut ms, "r4", "data/t.csv", "ours"));
        trace.push(resolve(&mut ms, "r5", "notes.txt", "nope"));
        trace.push(format!("manifest {}", stringify(&Value::Arr(manifest_files(&mut ms, "main")))));
        let tf = table_files(&mut ms, "main");
        trace.push(format!("files {}", stringify(&tf)));
        let rv = revert_table(&mut ms, &blobs, "main", 1, &who("c1", "Alice", 9), true);
        trace.push(format!("revert {}", outcome_json(&rv.changed, None, &rv.skipped)));
        let rs = restore_table(&mut ms, &blobs, "main", &tf, &who("c1", "Alice", 10), false);
        trace.push(format!("restore {}", outcome_json(&rs.changed, None, &rs.skipped)));
        let rs2 = restore_table(&mut ms, &blobs, "main", &tf, &who("c1", "Alice", 11), true);
        trace.push(format!("restore2 {}", outcome_json(&rs2.changed, None, &rs2.skipped)));
        trace.push(put(&mut ms, "q1", "main", "c.txt", "c1", "", &a1, true));
        trace.push(put(&mut ms, "q2", "main", "e.txt", "e1", "", &a1, true));
        trace.push(put(&mut ms, "q3", "main", "n.txt", "n1", "", &a1, true));
        trace.push(put(&mut ms, "q4", "main", "img/b.paa", "B1", "", &a1, true));
        fork_table(&mut ms, "main", "x3");
        trace.push(put(&mut ms, "q5", "main", "n.txt", "n-main", &s("n1"), &a1, true));
        trace.push(res_json("q6", &commit_del(&mut ms, "x3", &DelReq { path: "n.txt", base_sha: &s("n1"), allow_code: true }, &c3)));
        trace.push(res_json("q7", &commit_del(&mut ms, "main", &DelReq { path: "e.txt", base_sha: &s("e1"), allow_code: true }, &a1)));
        trace.push(put(&mut ms, "q8", "x3", "e.txt", "e-x3", &s("e1"), &c3, true));
        trace.push(put(&mut ms, "q9", "main", "img/b.paa", "B-main", &s("B1"), &a1, true));
        trace.push(put(&mut ms, "q10", "x3", "img/b.paa", "B-x3", &s("B1"), &c3, true));
        trace.push(put(&mut ms, "q11", "x3", "c.txt", "c2", &s("c1"), &c3, true));
        trace.push(res_json("q12", &commit_del(&mut ms, "x3", &DelReq { path: "c.txt", base_sha: &s("c1"), allow_code: true }, &b2)));
        trace.push(put(&mut ms, "q13", "main", "readme.txt", "again", &s("hello\r\nworld\r\n"), &b2, true));
        let mr2 = merge_tables(&mut ms, &blobs, "x3", "main", &b2, true).unwrap();
        trace.push(format!("merge2 {}", outcome_json(&mr2.changed, Some(&mr2.conflicts), &mr2.skipped)));
        ms.mission = Some(MfMission { name: "Op".into(), world: "Altis".into() });
        trace.push(format!("gc {}", gc_store(&mut ms, &blobs, &[])));
        let index = stringify(&to_json(&ms));
        let round = stringify(&to_json(&from_json(&parse(&index).unwrap())));
        let hostile = stringify(&to_json(&from_json(&parse(HOSTILE_INDEX).unwrap())));
        let mv = |r: MergeResult| Value::Obj(Obj::new().with("text", r.text).with("conflicts", r.conflicts));
        let merges = Value::Arr(vec![
            mv(merge3("a\nb\nc\n", "A\nb\nc\n", "a\nb\nC\n", "Alice", "Bob", false)),
            mv(merge3("a\nb\nc\n", "a\nB1\nc\n", "a\nB2\nc\n", "Al  ice\u{7}", "Bob", false)),
            mv(merge3("", "x\r\ny\r\n", "x\r\nz\r\n", "o", "t", false)),
            mv(merge3("a\nb", "a\nb\n", "A\nb", "o", "t", false)),
            mv(merge3("1\n2\n3\n4\n5\n6\n", "1\n2\nx\n4\n5\n6\n", "1\n2\n3\n4\ny\n6\n7\n", "o", "t", true)),
        ]);
        let strs = |v: Vec<String>| stringify(&Value::Arr(v.into_iter().map(Value::from).collect()));
        let bools = |v: Vec<bool>| stringify(&Value::Arr(v.into_iter().map(Value::from).collect()));
        let labels = strs(vec![marker_label("  a\u{85}b\u{feff}c\u{2028}d\t\te  ", "f"), marker_label("", "fb"), marker_label(&"x".repeat(50), "f")]);
        let sibs = strs(vec![sibling_path("dir/name.sqf", "Bob the/Builder!", 12), sibling_path("a.paa", "", 3), sibling_path(&format!("d/{}.paa", "x".repeat(180)), "someone", 99)]);
        let marks = bools(["<<<<<<< a\r=======\r>>>>>>> b", "<<<<<<< a\u{2028}=======x\n>>>>>>> b", "x\n<<<<<<< a\n=======\u{2029}>>>>>>> b\n", "<<<<<<<a\n=======\n>>>>>>> b"].iter().map(|t| has_conflict_markers(t)).collect());
        let x121 = "x".repeat(121);
        let names: Vec<(Value, &str)> = vec![
            ("Op".into(), "Altis"),
            (" Op".into(), "Altis"),
            ("Op.".into(), "Altis"),
            ("O:p".into(), "Altis"),
            ("Op".into(), "Al tis"),
            (x121.as_str().into(), "A"),
            ("Op\u{feff}".into(), "A"),
            ("Op\u{85}".into(), "A"),
            (5.into(), "A"),
            ("Op".into(), ""),
        ];
        let mnames = bools(names.iter().map(|(n, w)| valid_mission_name(n, &Value::from(*w))).collect());
        TEST_NOW.with(|c| c.set(None));
        vec![
            ("mfTrace", trace.join("\n")),
            ("mfIndex", index),
            ("mfIndexRoundTrip", round),
            ("mfHostile", hostile),
            ("mergeVec", stringify(&merges)),
            ("labels", labels),
            ("siblings", sibs),
            ("markers", marks),
            ("missionNames", mnames),
        ]
    }

    /// sha256 of each output of the Node reference generator (server/src/mfiles.ts, Date.now pinned).
    const PINNED: [(&str, &str); 9] = [
        ("mfTrace", "f946deb96f60c7ad15886cd16c13c0aed85d8210482e1ca284b5f94762348537"),
        ("mfIndex", "95c6e3ea584b3a81c352666589270082b952df4a99646e84c690fd9c5d2ed7aa"),
        ("mfIndexRoundTrip", "95c6e3ea584b3a81c352666589270082b952df4a99646e84c690fd9c5d2ed7aa"),
        ("mfHostile", "07ca4232e9357d879517e1305dad74c81efc73ff66ac8883f22418988cf2b3bc"),
        ("mergeVec", "6d959f3e5a8a07ce80e338ac8d3d5e8c6c22c5c488d896fb807ba195a8a24605"),
        ("labels", "73b440fb47dd1bdc97bb66e93872811673f686e4be742c0c712d7fd4fe8f2193"),
        ("siblings", "3e3281c7f76bd4ca3a7da7a65dae8e3e4be638b38c76b00a805a9221566eaf7b"),
        ("markers", "9554bae5dc952cf1b6ef07cd670fe536cc0b529cb07d3ebbb65b1f351ba0df00"),
        ("missionNames", "6cd7d4ef034544d4ca29c2ae4d1dde39dc81f7f67de4ac6fa4a8eea23202eeef"),
    ];

    #[test]
    fn matches_the_node_reference() {
        for (name, got) in scenario() {
            let want = PINNED.iter().find(|(n, _)| *n == name).map(|(_, h)| *h).unwrap();
            assert_eq!(sha256(got.as_bytes()), want, "{name}: {got}");
        }
    }

    /// The mergeVec cases with their merged text spelled out (the pinned hash only says "as Node").
    #[test]
    fn three_way_text_merges_are_what_the_rules_say() {
        let m = |b: &str, o: &str, t: &str, lo: &str, lt: &str, union: bool| {
            let r = merge3(b, o, t, lo, lt, union);
            (r.text, r.conflicts)
        };
        // Different lines changed on each side: both changes, no conflict.
        assert_eq!(m("a\nb\nc\n", "A\nb\nc\n", "a\nb\nC\n", "Alice", "Bob", false), ("A\nb\nC\n".to_string(), 0));
        // The same line changed two ways: one conflict block between the untouched lines, labels as given
        // (callers clean them with marker_label).
        assert_eq!(m("a\nb\nc\n", "a\nB1\nc\n", "a\nB2\nc\n", "Al  ice\u{7}", "Bob", false), ("a\n<<<<<<< Al  ice\u{7}\nB1\n=======\nB2\n>>>>>>> Bob\nc\n".to_string(), 1));
        // Both sides created the file differently: the whole file is the conflict, CRLF kept.
        assert_eq!(m("", "x\r\ny\r\n", "x\r\nz\r\n", "o", "t", false), ("<<<<<<< o\r\nx\r\ny\r\n=======\r\nx\r\nz\r\n>>>>>>> t\r\n".to_string(), 1));
        // Ours only added the final newline, theirs changed the first line: both kept.
        assert_eq!(m("a\nb", "a\nb\n", "A\nb", "o", "t", false), ("A\nb\n".to_string(), 0));
        // Union: ours' edit, theirs' edit and theirs' added line all land.
        assert_eq!(m("1\n2\n3\n4\n5\n6\n", "1\n2\nx\n4\n5\n6\n", "1\n2\n3\n4\ny\n6\n7\n", "o", "t", true), ("1\n2\nx\n4\ny\n6\n7\n".to_string(), 0));
    }

    #[test]
    fn every_windows_device_name_is_refused() {
        // COM0 and LPT0 went through: a file by that name is a device on current Windows.
        for p in ["COM0.sqf", "lpt0.txt", "com0", "scripts/Lpt0.hpp", "nul .txt", "con  .sqf", "COM9.paa"] {
            assert_eq!(validate_path(p).map(|_| ()).map_err(|b| b.error), Err("mfile-bad-path"), "{p}");
        }
        for name in ["conin$", "CONOUT$", "clock$", "COM¹", "lpt³"] {
            assert!(reserved(name), "{name}");
        }
        for p in ["com10.sqf", "lpt.txt", "comX.sqf", "console.sqf", "nulls.sqf", "computer.sqf"] {
            assert!(validate_path(p).is_ok(), "{p}");
        }
    }

    #[test]
    fn path_vectors_shared_with_the_extension() {
        let v = parse(PATH_VECTORS).unwrap();
        for p in v.get("valid").as_arr().unwrap() {
            assert!(validate_path_value(p).is_ok(), "refused {p:?}");
        }
        for c in v.get("invalid").as_arr().unwrap() {
            let c = c.as_arr().unwrap();
            let r = validate_path_value(&c[0]);
            assert_eq!(r.err().map(|b| b.error), c[1].as_str(), "{:?}", c[0]);
        }
        let long200 = format!("{}.sqf", "a".repeat(196));
        assert!(validate_path(&long200).is_ok());
        assert_eq!(validate_path(&format!("{}x", long200)).unwrap_err().detail, "longer than 200");
        assert_eq!(validate_path_value(&Value::from(42)).unwrap_err().detail, "empty");
        let k = validate_path("Scripts/Init.SQF").unwrap();
        assert_eq!((k.key.as_str(), k.code, k.mergeable), ("scripts/init.sqf", true, true));
        let r = validate_path("EEM_Reference/Mission_Reference.SQM").unwrap();
        assert!(r.reference && !r.code && !r.mergeable && r.key == REFERENCE_KEY);
    }

    /// A code-off session refuses a reference copy whose mission.sqm holds code; one without code,
    /// or any copy while code is on, goes in as before.
    #[test]
    fn reference_sqm_code_off_refused() {
        TEST_NOW.with(|c| c.set(Some(NOW)));
        let dir = TempDir::new("mfrefcode");
        let blobs = BlobStore::new(dir.0.join("blobs"));
        let mut ms = new_session();
        let a = who("c1", "A", 1);
        let put = |ms: &mut MfSession, data: &str, allow_code: bool| commit_put(ms, &blobs, "main", &PutReq { path: REFERENCE_KEY, data: data.as_bytes(), base_sha: "", allow_code }, &a).unwrap();
        let plain = "class Mission\n{\n\tclass Item0\n\t{\n\t\tclass Attributes\n\t\t{\n\t\t\tname=\"box\";\n\t\t\tinit=\"\";\n\t\t};\n\t\texpCond=\"this\";\n\t};\n};\n";
        let coded = plain.replace("init=\"\";", "init=\"hint 'x'\";");
        let r = put(&mut ms, &coded, false);
        assert_eq!(r.error.as_deref(), Some("code-disabled"), "{:?}", r.detail);
        assert!(put(&mut ms, plain, false).ok, "no code: stored");
        assert!(put(&mut ms, &coded, true).ok, "code on: stored");
        for (t, want) in [("expActiv=\"deleteVehicle x\";", true), ("expCond=\"true\";", false), ("description=\"see <execute expression='1'>\";", true), ("text=\"init the radio\";", false)] {
            assert_eq!(sqm_has_code(t), want, "{t}");
        }
        // What Eden writes for a custom attribute: the expression is config code in every mission,
        // the value is the user's, and code only when the property is.
        let attr = |prop: &str, value: &str| format!("class CustomAttributes\n{{\n\tclass Attribute0\n\t{{\n\t\tproperty=\"{prop}\";\n\t\texpression=\"_this setVariable ['x',_value];\";\n\t\tclass Value\n\t\t{{\n\t\t\tclass data\n\t\t\t{{\n\t\t\t\tclass type\n\t\t\t\t{{\n\t\t\t\t\ttype[]=\n\t\t\t\t\t{{\n\t\t\t\t\t\t\"STRING\"\n\t\t\t\t\t}};\n\t\t\t\t}};\n\t\t\t\tvalue=\"{value}\";\n\t\t\t}};\n\t\t}};\n\t}};\n\tnAttributes=1;\n}};\n");
        assert!(!sqm_has_code(&attr("speaker", "male01gre")), "an ordinary attribute");
        assert!(sqm_has_code(&attr("ENH_unitInit", "hint 'x'")), "a code attribute's value");
        assert!(!sqm_has_code(&attr("ENH_unitInit", "")), "an empty one");
        // A binarized mission.sqm cannot be read: code-off takes it as code.
        assert!(sqm_bytes_code(b"\0raP\x01\x00\x00\x00"));
        assert!(!sqm_bytes_code(plain.as_bytes()));
    }

    #[test]
    fn hostile_writes_are_refused() {
        TEST_NOW.with(|c| c.set(Some(NOW)));
        let dir = TempDir::new("mfhostile");
        let blobs = BlobStore::new(dir.0.join("blobs"));
        let mut ms = new_session();
        let a = who("c1", "A", 1);
        let put = |ms: &mut MfSession, p: &str, data: &[u8]| commit_put(ms, &blobs, "main", &PutReq { path: p, data, base_sha: "", allow_code: true }, &a).unwrap();
        for p in ["../../etc/passwd.txt", "C:/x.txt", "/abs.txt", "a\\b.txt", "nul.txt", "x/.git/h.txt"] {
            assert_eq!(put(&mut ms, p, b"x").error.as_deref(), Some("mfile-bad-path"), "{p}");
        }
        let big = vec![b'a'; MFILE_MAX_BYTES + 1];
        let r = put(&mut ms, "big.txt", &big);
        assert_eq!((r.error.as_deref(), r.detail.as_deref()), (Some("mfile-too-large"), Some("a file is at most 8388608 bytes")));
        assert!(put(&mut ms, "ok.paa", &vec![0u8; MFILE_MAX_BYTES]).ok);
        // Junk base64 still decodes to bytes (Node's lenient decoder): binary content, stored as is.
        let junk = crate::crypto::base64_decode_lenient("!!@@##not base64**==");
        let r = put(&mut ms, "junk.paa", &junk);
        assert!(r.ok && r.sha256.as_deref() == Some(sha256(&junk).as_str()));
        // The blob store never reads or writes outside its directory, whatever the key.
        for bad in ["../../x", "..", "", "ABCDEF0000000000000000000000000000000000000000000000000000000000", "/etc/passwd"] {
            assert!(!blobs.has(bad) && blobs.get(bad).is_none(), "{bad}");
        }
        let sha = blobs.put(b"keep").unwrap();
        std::fs::write(dir.0.join("blobs").join("stray.tmp"), b"x").unwrap();
        let bytes = blobs.gc(&HashSet::from([sha.clone()]));
        assert_eq!(bytes, 4);
        assert!(blobs.has(&sha) && !dir.0.join("blobs").join("stray.tmp").exists());
        TEST_NOW.with(|c| c.set(None));
    }

    #[test]
    fn index_round_trip_and_hostile_index() {
        let (_, index) = scenario().into_iter().find(|(n, _)| *n == "mfIndex").unwrap();
        let ms = MfSession::from_json(&parse(&index).unwrap());
        assert_eq!(stringify(&ms.to_json()), index);
        for raw in ["null", "[]", "5", "\"x\"", "{\"tables\":[]}", "{\"tables\":{\"main\":{\"files\":[{\"path\":\"../../x.sqf\",\"sha256\":\"\"}]}}}"] {
            let ms = from_json(&parse(raw).unwrap());
            assert_eq!(stringify(&to_json(&ms)), r#"{"v":1,"mission":null,"rev":0,"tables":{"main":{"fork":null,"files":[]}}}"#, "{raw}");
        }
        let h = from_json(&parse(HOSTILE_INDEX).unwrap());
        assert_eq!(h.tables.key_list(), vec!["main", "2"]);
        assert!(h.tables.get("main").unwrap().files.get("../evil.sqf").is_none());
    }

    /// The branch quota holds after a text merge too: the incoming bytes passed the check, the
    /// merged file (both sides plus markers) is larger and must pass it again: against the
    /// per-file cap only, a branch could end past 64 MiB.
    #[test]
    fn a_merged_text_still_fits_the_branch_quota() {
        TEST_NOW.with(|c| c.set(Some(NOW)));
        let dir = TempDir::new("mfquota");
        let blobs = BlobStore::new(dir.0.join("blobs"));
        let mut ms = new_session();
        let a = who("c1", "A", 1);
        let (kib, mib) = (1024, 1024 * 1024);
        // Under MERGE_MAX_BYTES each, so they merge as text (a conflict: both sides kept).
        let ours = vec![b'o'; 900 * kib];
        let theirs = vec![b't'; 900 * kib];
        let r = commit_put(&mut ms, &blobs, "main", &PutReq { path: "notes.txt", data: &ours, base_sha: "", allow_code: true }, &a).unwrap();
        assert!(r.ok, "{r:?}");
        // 63 MiB of other live files (one entry stands for them: only sizes count).
        let t = table_of(&mut ms, "main");
        let mut fill = t.files.get("notes.txt").unwrap().clone();
        (fill.path, fill.key, fill.size) = ("fill.paa".into(), "fill.paa".into(), (63 * mib) as f64);
        t.files.set("fill.paa", fill);
        // 63 MiB + 900 KiB passes the check on the way in; the merged file is about 1.8 MiB.
        let r = commit_put(&mut ms, &blobs, "main", &PutReq { path: "notes.txt", data: &theirs, base_sha: "", allow_code: true }, &a).unwrap();
        assert_eq!((r.ok, r.error.as_deref(), r.detail.as_deref()), (false, Some("mfile-quota"), Some("at most 67108864 bytes of files per branch")));
        let (_, bytes) = live_stats(table_of(&mut ms, "main"), "");
        assert_eq!(bytes, (63 * mib + 900 * kib) as f64, "nothing written");
        // With room for it, the same merge goes through.
        table_of(&mut ms, "main").files.get_mut("fill.paa").unwrap().size = (60 * mib) as f64;
        let r = commit_put(&mut ms, &blobs, "main", &PutReq { path: "notes.txt", data: &theirs, base_sha: "", allow_code: true }, &a).unwrap();
        assert!(r.ok && r.conflicted == Some(true), "{r:?}");
        TEST_NOW.with(|c| c.set(None));
    }

    #[test]
    fn huge_rev_in_an_index_does_not_overflow() {
        let dir = TempDir::new("mfrev");
        let blobs = BlobStore::new(dir.0.join("blobs"));
        let mut ms = from_json(&parse(r#"{"rev":1e300,"tables":{"main":{"files":[{"path":"a.paa","sha256":"","rev":1e300}]}}}"#).unwrap());
        assert_eq!(ms.rev, i64::MAX);
        let a = who("c1", "A", 1);
        let r = commit_put(&mut ms, &blobs, "main", &PutReq { path: "a.paa", data: b"x", base_sha: "", allow_code: true }, &a).unwrap();
        assert!(r.ok && r.rev == Some(i64::MAX));
        let r = commit_put(&mut ms, &blobs, "main", &PutReq { path: "a.paa", data: b"y", base_sha: "", allow_code: true }, &a).unwrap();
        assert!(r.ok && r.conflicted == Some(true) && ms.rev == i64::MAX);
    }
}
