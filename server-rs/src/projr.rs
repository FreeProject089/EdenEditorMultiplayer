//! Projects, part 2 (docs/PROJECTS.md sections 8-10, 13): replica streams and meta parts, objects,
//! project.hello and project.push, the roster and the handoff, and the per-project tick.

use crate::crypto::{base64, base64_decode_lenient};
use crate::json::{self, js_slice_to, Obj, Value};
use crate::limits::now_ms;
use crate::lobby::{can_do, role_of};
use crate::project::{self as pj, Moving, Upload};
use crate::server::{err_detail, err_frame, obj, Core, Task};
use crate::session::MAIN;
use std::collections::{HashMap, HashSet};

fn s_of(v: &Value) -> String {
    json::js_string_or_empty(v)
}

fn ipv4_ok(s: &str) -> bool {
    let parts: Vec<&str> = s.split('.').collect();
    parts.len() == 4 && parts.iter().all(|p| !p.is_empty() && p.len() <= 3 && p.bytes().all(|b| b.is_ascii_digit()) && p.parse::<u16>().map(|n| n <= 255).unwrap_or(false))
}

fn loopback_ip(s: &str) -> bool {
    s.starts_with("127.") || s == "0.0.0.0"
}

fn url_ok(s: &str) -> bool {
    (s.starts_with("http://") || s.starts_with("https://")) && s.len() <= 200 && !s.chars().any(|c| c.is_whitespace() || c.is_control())
}

/// A branch-name-safe piece of a member name or claimant.
fn name_part(s: &str) -> String {
    let t: String = s.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' }).collect();
    let t = js_slice_to(&t, 24).to_string();
    if t.is_empty() {
        "member".into()
    } else {
        t
    }
}

/// A tree (section 3) with a code attribute or a code mission value.
fn tree_has_code(v: &Value) -> bool {
    let ents = v.get("entities").as_obj().map(|o| o.values().any(|e| e.get("attrs").as_obj().map(|a| a.iter().any(|(k, x)| crate::protocol::entity_attr_code(k, x))).unwrap_or(false))).unwrap_or(false);
    ents || v.get("mission").as_obj().map(|m| {
        m.iter().any(|(k, x)| {
            let (sec, key) = k.split_once('.').map(|(a, b)| (Some(a), b)).unwrap_or((None, k.as_str()));
            crate::protocol::mission_attr_code(sec, key, x)
        })
    }).unwrap_or(false)
}

/// A file table naming a code file (`.sqf` and friends; an unreadable path counts as code).
fn table_has_code(v: &Value) -> bool {
    v.get("files").as_obj().map(|fs| fs.values().any(|f| crate::mfiles::validate_path(f.get("path").as_str().unwrap_or("")).map(|x| x.code).unwrap_or(true))).unwrap_or(false)
}

/// Whether uploaded bytes are a tree or a file table that carries code. A code-off session never
/// stores one (PROJECTS.md section 16): a plain blob cannot be judged until a table names it, and
/// stays withheld (`object_has_code`) until the collector takes it.
fn upload_has_code(bytes: &[u8]) -> bool {
    let Ok(v) = json::parse(&String::from_utf8_lossy(bytes)) else { return false };
    if v.get("entities").is_obj() {
        return tree_has_code(&v);
    }
    v.get("v").as_int() == Some(1) && v.get("files").is_obj() && table_has_code(&v)
}

/// Claim order (section 10): higher epoch is better; at equal epoch the lower rank.
pub fn claim_better(a: (i64, i64), b: (i64, i64)) -> bool {
    a.0 > b.0 || (a.0 == b.0 && a.1 < b.1)
}

impl Core {
    pub fn handle_project_more(&mut self, pid: u64, msg: &Value, kind: &str) {
        match kind {
            "replica.pull" => self.on_replica_pull(pid, msg),
            "replica.meta.get" => self.on_replica_meta(pid, msg),
            "replica.blob.get" => self.on_replica_blob(pid, msg),
            "object.get" => self.on_object_get(pid, msg),
            "object.put" => self.on_object_put(pid, msg),
            "project.hello" => self.on_project_hello(pid, msg),
            "project.push" => self.on_project_push(pid, msg),
            "project.ready" => self.on_project_ready(pid, msg),
            "project.handoff" => self.on_project_handoff(pid, msg),
            "project.took" => self.on_project_took(pid, msg),
            _ => self.send(pid, err_frame("unknown-kind")),
        }
    }

    pub fn code_off(&self, sid: &str) -> bool {
        self.sess(sid).map(|s| !s.settings.allow_init).unwrap_or(false)
    }

    /// Whether the stored data of a session holds code: an op that sets it, or a version state
    /// with a code attribute. Exports of a code-off session are refused when it does.
    /// The one rule for every export (wire `session.export`, `GET /v1/session/{id}/export`,
    /// `/admin/api/export`): a code-off session whose data holds code is exported only to the
    /// admin token, which reads stored data as it is. Everyone else (a member's token, a join-code
    /// reader) gets `code-withheld`; the host turns code sharing on to export it.
    pub fn export_withheld(&self, sid: &str, admin: bool) -> bool {
        !admin && self.code_off(sid) && self.stored_code(sid)
    }

    pub fn stored_code(&self, sid: &str) -> bool {
        let Some(s) = self.sess(sid) else { return false };
        if s.ops.iter().any(|o| crate::protocol::strip_code(&mut o.clone())) {
            return true;
        }
        s.snapshots.iter().any(|sn| sn.get("state").get("entities").as_obj().map(|es| es.values().any(|e| crate::protocol::strip_code(&mut e.clone()))).unwrap_or(false))
    }

    /// 8 pulls per second per connection (section 9). Past it the member gets `replica.wait`, not an
    /// error: a replica catching up is meant to slow down, not to fail.
    fn pull_rate_ok(&mut self, sid: &str, pid: u64) -> bool {
        let now = now_ms();
        let p = self.proj_mut(sid).unwrap();
        let v = p.pull_times.entry(pid).or_default();
        v.retain(|t| now - *t < 1000.0);
        if v.len() >= 8 {
            return false;
        }
        v.push(now);
        true
    }

    fn on_replica_pull(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.project_scoped(pid, msg) else { return };
        if !self.pull_rate_ok(&sid, pid) {
            return self.reply(pid, obj("replica.wait").with("sessionId", sid.as_str()).with("retryMs", 250));
        }
        let stream = msg.get("stream").as_str().unwrap_or("").to_string();
        let since = msg.get("since").as_int().filter(|n| *n >= 0);
        let chain = s_of(msg.get("chain"));
        let Some(since) = since else { return self.send(pid, err_detail("bad-args", "since")) };
        self.project_sync(&sid);
        let reset = |reason: &str, head: i64| obj("replica.reset").with("sessionId", sid.as_str()).with("stream", stream.as_str()).with("reason", reason).with("head", head);
        let (lines, from, to, prev, next, more, head): (Vec<String>, i64, i64, String, String, bool, i64) = match stream.as_str() {
            "ops" => {
                let s = self.sess(&sid).unwrap();
                let p = s.project.as_deref().unwrap();
                let head = s.ops.last().map(crate::session::rev_of).unwrap_or(0);
                if since > head {
                    return self.reply(pid, reset("unknown-rev", head));
                }
                let Some(at) = p.chain_at(&s.ops, since) else { return self.reply(pid, reset("unknown-rev", head)) };
                if at != chain {
                    return self.reply(pid, reset("chain-mismatch", head));
                }
                let until = msg.get("until").as_int().filter(|u| *u >= since).unwrap_or(i64::MAX);
                let start = crate::operations::first_after(&s.ops, since);
                let mut lines = Vec::new();
                let mut bytes = 0usize;
                let mut i = start;
                let mut to = since;
                while i < s.ops.len() {
                    let r = crate::session::rev_of(&s.ops[i]);
                    if r > until {
                        break;
                    }
                    let l = json::stringify(&s.ops[i]);
                    if !lines.is_empty() && bytes + l.len() + 1 > pj::PAGE_RAW {
                        break;
                    }
                    bytes += l.len() + 1;
                    lines.push(l);
                    to = r;
                    i += 1;
                }
                let more = i < s.ops.len() && crate::session::rev_of(&s.ops[i]) <= until;
                let next = if i == 0 { p.genesis.clone() } else { p.chains[i - 1].clone() };
                (lines, since, to, at, next, more, head)
            }
            "commits" => {
                let p = self.proj(&sid).unwrap();
                let n = p.commits.len() as i64;
                if since > n {
                    return self.reply(pid, reset("unknown-rev", n));
                }
                let at = if since == 0 { p.cgenesis.clone() } else { p.cchains[since as usize - 1].clone() };
                if at != chain {
                    return self.reply(pid, reset("chain-mismatch", n));
                }
                let mut lines = Vec::new();
                let mut bytes = 0usize;
                let mut i = since as usize;
                while i < p.lines.len() {
                    let l = &p.lines[i];
                    if !lines.is_empty() && bytes + l.len() + 1 > pj::PAGE_RAW {
                        break;
                    }
                    bytes += l.len() + 1;
                    lines.push(l.clone());
                    i += 1;
                }
                let next = if i == 0 { p.cgenesis.clone() } else { p.cchains[i - 1].clone() };
                (lines, since, i as i64, at, next, i < p.lines.len(), n)
            }
            _ => return self.send(pid, err_detail("bad-args", "stream")),
        };
        // A code-off session never delivers stored code: not as a frame, not as raw replica bytes.
        if self.code_off(&sid) && stream == "ops" {
            for l in &lines {
                let mut v = json::parse(l).unwrap_or(Value::Null);
                if crate::protocol::strip_code(&mut v) {
                    return self.send(pid, err_detail("code-withheld", "this session does not share code (allowInit off): the log holds code"));
                }
            }
        }
        if stream == "ops" {
            let p = self.proj_mut(&sid).unwrap();
            let cur = p.pulled.get(&me).copied().unwrap_or(0);
            p.pulled.insert(me.clone(), cur.max(to));
        }
        let mut raw = String::new();
        for l in &lines {
            raw.push_str(l);
            raw.push('\n');
        }
        let f = obj("replica.page")
            .with("sessionId", sid.as_str())
            .with("stream", stream.as_str())
            .with("from", from)
            .with("to", to)
            .with("count", lines.len())
            .with("prevChain", prev)
            .with("chain", next)
            .with("data", base64(raw.as_bytes()))
            .with("more", more)
            .with("head", head);
        self.reply(pid, f);
    }

    /// The bytes of a meta part (section 3 files as the server holds them now).
    fn meta_bytes(&mut self, sid: &str, part: &str, me: &str) -> Option<Vec<u8>> {
        let code = self.sess(sid)?.code.clone().unwrap_or_default();
        Some(match part {
            "project" => json::stringify(&self.proj(sid)?.meta_value(&code)).into_bytes(),
            "session" => {
                // A replica must be able to open as a server (loopback, adopt), so it gets the
                // password hash and every member's token hash, as the server's own file holds them
                // (docs/PROJECTS.md section 16, "Stolen replica"). creatorHash and each
                // member's seatKey never leave this server.
                // A viewer can never take the session over (claim_ok), so its copy does not need to
                // open as a server: it gets no password hash and no token hash but its own, which
                // keeps an offline guess at the password off every viewer's disk.
                let viewer = crate::lobby::role_of(self.sess(sid)?, Some(me)).map(|r| r != "host" && r != "admin" && r != "editor").unwrap_or(true);
                let privileged = crate::lobby::role_of(self.sess(sid)?, Some(me)).map(|r| r == "host" || r == "admin").unwrap_or(false);
                let mut m = self.sess(sid)?.meta();
                if let Some(o) = m.as_obj_mut() {
                    o.remove("creatorHash");
                    // Nor does what proves a seat at a new address (seat.rs): whoever holds it can
                    // pass for this server and be sent the member's token.
                    if let Some(Value::Arr(cs)) = o.get_mut("clients") {
                        for c in cs.iter_mut().filter_map(|c| c.as_obj_mut()) {
                            c.remove("seatKey");
                        }
                    }
                    // Who is let in, and who is kept out, is the host's and the admins' business:
                    // the allow-list (people and invite hashes) and the bans (with the addresses
                    // they hold) stay off everyone else's disk. An editor's copy that takes the
                    // session over therefore opens with no list and no bans: the host sets them
                    // again, rather than every editor carrying them around.
                    if let Some(Value::Arr(bs)) = o.get_mut("bans") {
                        for b in bs.iter_mut().filter_map(|b| b.as_obj_mut()) {
                            // What a ban remembers for this server alone: the code it retired, and
                            // which of the server's accounts made it.
                            b.remove("code");
                            b.remove("byAccount");
                            if matches!(b.get("byRole").and_then(|r| r.as_str()), Some("moderator" | "server-admin")) {
                                b.remove("byName");
                            }
                        }
                    }
                    if !privileged {
                        o.remove("allow");
                        o.remove("bans");
                        o.remove("creatorSpent");
                        // The person each slot proved links that slot to a people record: the
                        // host's and the admins' business too.
                        if let Some(Value::Arr(cs)) = o.get_mut("clients") {
                            for c in cs.iter_mut() {
                                if let Value::Obj(c) = c {
                                    c.remove("person");
                                }
                            }
                        }
                    }
                    if viewer {
                        if let Some(Value::Obj(st)) = o.get_mut("settings") {
                            st.set("password", Value::Null);
                        }
                        if let Some(Value::Arr(cs)) = o.get_mut("clients") {
                            for c in cs.iter_mut() {
                                if let Value::Obj(c) = c {
                                    if c.get("clientId").and_then(|v| v.as_str()) != Some(me) {
                                        c.set("tokenHash", Value::from(""));
                                    }
                                }
                            }
                        }
                    }
                }
                json::stringify(&m).into_bytes()
            }
            "refs" => json::stringify(&self.proj(sid)?.refs_value()).into_bytes(),
            "checkpoints" => json::stringify(&self.proj(sid)?.checkpoints_value()).into_bytes(),
            "mfiles" => {
                if self.mf_loaded(sid) {
                    self.mf_save(sid);
                }
                std::fs::read(self.file_log.mf_dir_for(sid).join("index.json")).unwrap_or_else(|_| b"{}".to_vec())
            }
            _ => return None,
        })
    }

    fn on_replica_meta(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.project_scoped(pid, msg) else { return };
        let part = s_of(msg.get("part"));
        let i = msg.get("i").as_int().unwrap_or(0).max(0) as usize;
        let Some(b) = self.meta_bytes(&sid, &part, &me) else { return self.send(pid, err_detail("bad-args", "part")) };
        let n = b.len().div_ceil(pj::CHUNK).max(1);
        if i >= n {
            return self.send(pid, err_detail("bad-args", "i"));
        }
        let chunk = &b[i * pj::CHUNK..((i + 1) * pj::CHUNK).min(b.len())];
        let f = obj("replica.meta").with("sessionId", sid.as_str()).with("part", part).with("sha256", pj::sha_hex(&b)).with("size", b.len()).with("i", i).with("n", n).with("data", base64(chunk));
        self.reply(pid, f);
    }

    /// Whether a mission-file table of this session names `hex`: a live file, its kept history, a
    /// conflict side or a fork point (mfiles::referenced), a version's file list, or the file table
    /// of a commit or checkpoint. Cheap places first; the commit tables are read only on a miss.
    fn blob_named(&mut self, sid: &str, hex: &str) -> bool {
        if self.mf_loaded(sid) || self.file_log.mf_dir_for(sid).exists() {
            if crate::mfiles::referenced(self.mf_of(sid), &[]).contains(hex) {
                return true;
            }
        }
        let mut snaps = HashSet::new();
        for sn in &self.sess(sid).unwrap().snapshots {
            collect_hex(sn.get("files"), &mut snaps);
        }
        if snaps.contains(hex) {
            return true;
        }
        let p = self.proj(sid).unwrap();
        let mut tables: Vec<String> = p.commits.iter().chain(p.checkpoints.iter()).map(|c| s_of(c.get("files"))).collect();
        tables.sort();
        tables.dedup();
        tables.iter().any(|t| p.get_json(t).map(|v| v.get("files").as_obj().map(|fs| fs.values().any(|f| f.get("sha256").as_str() == Some(hex))).unwrap_or(false)).unwrap_or(false))
    }

    /// `replica.blob.get { sha256, i }` (docs/dev/protocol.md "Projects"): a mission-file blob, in
    /// 128 KiB chunks, as `replica.blob { sha256, size, i, n, data }`. The blobs share the project's
    /// objects/ folder with trees and tables, so the sha must be one a file table names
    /// (`blob_named`): anything else, a tree or an upload waiting for its push included, is
    /// `blob-unknown`, the same answer as a sha that does not exist. In a code-off session a blob
    /// that a table gives a code path is `code-withheld`, as for object.get. Errors come as
    /// `replica.error { code }`, as the Node server sent them.
    fn on_replica_blob(&mut self, pid: u64, msg: &Value) {
        let Some((sid, _)) = self.project_scoped(pid, msg) else { return };
        // The same budget as replica.pull (8 a second per connection): a miss below reads every
        // commit's file table, so it must not be free to repeat.
        if !self.pull_rate_ok(&sid, pid) {
            return self.mf_send(pid, &Value::Obj(obj("replica.wait").with("sessionId", sid.as_str()).with("retryMs", 250)));
        }
        let hex = s_of(msg.get("sha256"));
        let refuse = |code: &str, detail: &str| Value::Obj(obj("replica.error").with("sessionId", sid.as_str()).with("code", code).with("detail", detail));
        if !pj::is_hex64(&hex) || !self.blob_named(&sid, &hex) {
            let f = refuse("blob-unknown", js_slice_to(&hex, 64));
            return self.mf_send(pid, &f);
        }
        // A blob comes in chunks: read and verified once (get_object_served), not once per chunk.
        let Some(b) = self.proj(&sid).unwrap().get_object_served(&hex) else {
            let f = refuse("blob-unknown", &hex);
            return self.mf_send(pid, &f);
        };
        if self.code_off(&sid) && self.object_has_code(&sid, &hex, &b) {
            let f = refuse("code-withheld", "this session does not share code (allowInit off)");
            return self.mf_send(pid, &f);
        }
        let chunk = crate::mfiles::MFILE_CHUNK;
        let n = b.len().div_ceil(chunk).max(1);
        let i = msg.get("i").as_int().unwrap_or(0);
        if i < 0 || i as usize >= n {
            let f = refuse("bad-chunk", &format!("i must be 0..{}", n - 1));
            return self.mf_send(pid, &f);
        }
        let i = i as usize;
        let part = &b[i * chunk..((i + 1) * chunk).min(b.len())];
        let f = Value::Obj(obj("replica.blob").with("sessionId", sid.as_str()).with("sha256", hex.as_str()).with("size", b.len()).with("i", i).with("n", n).with("data", base64(part)));
        self.mf_send(pid, &f);
    }

    /// Whether an object would show code to a member of a code-off session: a tree with a code
    /// attribute or mission value, or a file blob the mission-file table marks as code.
    fn object_has_code(&mut self, sid: &str, hex: &str, bytes: &[u8]) -> bool {
        if let Ok(v) = json::parse(&String::from_utf8_lossy(bytes)) {
            if v.get("entities").is_obj() {
                return tree_has_code(&v);
            }
            if v.get("v").as_int() == Some(1) && v.get("files").is_obj() {
                return false; // a file table: paths and hashes only
            }
        }
        // A file blob: code if any table that names it (live, any commit, any checkpoint) gives it a
        // code path; a blob no table names (an upload waiting for its push) is withheld as well.
        let mut named = false;
        if self.mf_loaded(sid) {
            let ms = self.mf_of(sid);
            for t in ms.tables.values() {
                for e in t.files.values().filter(|e| e.sha256 == hex) {
                    named = true;
                    if e.code || (e.key == crate::mfiles::REFERENCE_KEY && crate::mfiles::sqm_bytes_code(bytes)) {
                        return true;
                    }
                }
            }
        }
        let p = self.proj(sid).unwrap();
        let mut tables: Vec<String> = p.commits.iter().chain(p.checkpoints.iter()).map(|c| s_of(c.get("files"))).collect();
        tables.sort();
        tables.dedup();
        for t in tables {
            let Some(tv) = p.get_json(&t) else { continue };
            for f in tv.get("files").as_obj().map(|o| o.values().cloned().collect::<Vec<_>>()).unwrap_or_default() {
                if f.get("sha256").as_str() == Some(hex) {
                    named = true;
                    // The reference copy is code when its content is (mfiles::sqm_bytes_code).
                    if crate::mfiles::validate_path(f.get("path").as_str().unwrap_or("")).map(|x| x.code || (x.reference && crate::mfiles::sqm_bytes_code(bytes))).unwrap_or(true) {
                        return true;
                    }
                }
            }
        }
        !named
    }

    fn on_object_get(&mut self, pid: u64, msg: &Value) {
        let Some((sid, _)) = self.project_scoped(pid, msg) else { return };
        let hex = s_of(msg.get("sha256"));
        let i = msg.get("i").as_int().unwrap_or(0).max(0) as usize;
        let Some(b) = self.proj(&sid).unwrap().get_object_served(&hex) else { return self.send(pid, err_frame("unknown-object")) };
        if self.code_off(&sid) {
            let known = self.proj(&sid).unwrap().served.borrow().as_ref().and_then(|s| s.2);
            let code = match known {
                Some(c) => c,
                None => {
                    let c = self.object_has_code(&sid, &hex, &b);
                    if let Some(s) = self.proj(&sid).unwrap().served.borrow_mut().as_mut().filter(|s| s.0 == hex) {
                        s.2 = Some(c);
                    }
                    c
                }
            };
            if code {
                return self.send(pid, err_detail("code-withheld", "this session does not share code (allowInit off)"));
            }
        }
        let n = b.len().div_ceil(pj::CHUNK).max(1);
        if i >= n {
            return self.send(pid, err_detail("bad-args", "i"));
        }
        let chunk = &b[i * pj::CHUNK..((i + 1) * pj::CHUNK).min(b.len())];
        let f = obj("object.data").with("sessionId", sid.as_str()).with("sha256", hex).with("size", b.len()).with("i", i).with("n", n).with("data", base64(chunk));
        self.reply(pid, f);
    }

    /// One upload in flight per connection, buffered in memory until its last chunk: a new `i: 0`
    /// replaces the old one, and the bytes must hash to the announced sha256 before anything touches
    /// the disk. What sits in memory is bounded: the announced sizes of a project's uploads add up
    /// to UPLOADS_MAX_BYTES at most, a member's (all its connections) to UPLOADS_MAX_BYTES_MEMBER;
    /// an upload idle for `upload_idle_ms` is dropped by the sweep, and one whose connection leaves
    /// goes with it (`set_peer_session`).
    fn on_object_put(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.project_scoped(pid, msg) else { return };
        if !can_do(self.sess(&sid).unwrap(), Some(&me), "edit") {
            return self.send(pid, err_detail("push-denied", "uploading needs edit"));
        }
        let hex = s_of(msg.get("sha256"));
        let size = msg.get("size").as_int().unwrap_or(-1);
        let (i, n) = (msg.get("i").as_int().unwrap_or(-1), msg.get("n").as_int().unwrap_or(-1));
        if !pj::is_hex64(&hex) || size < 0 || n < 1 || i < 0 || i >= n || n as usize > pj::MAX_TREE_BYTES.div_ceil(pj::CHUNK) + 1 {
            return self.send(pid, err_detail("bad-args", "sha256, size, i, n"));
        }
        if size as usize > pj::MAX_TREE_BYTES {
            return self.send(pid, err_frame("object-too-large"));
        }
        if self.proj(&sid).unwrap().has_object(&hex) {
            self.proj_mut(&sid).unwrap().uploads.remove(&pid);
            return self.reply(pid, obj("object.ack").with("sessionId", sid.as_str()).with("sha256", hex).with("i", i).with("done", true));
        }
        let data = base64_decode_lenient(msg.get("data").as_str().unwrap_or(""));
        let now = now_ms();
        let p = self.proj_mut(&sid).unwrap();
        if i == 0 {
            p.uploads.remove(&pid);
            let idle = self.o.upload_idle_ms;
            let p = self.proj_mut(&sid).unwrap();
            p.uploads.retain(|_, u| now - u.at < idle);
            let all: usize = p.uploads.values().map(|u| u.size).sum();
            let mine: usize = p.uploads.values().filter(|u| u.by == me).map(|u| u.size).sum();
            if all + size as usize > pj::UPLOADS_MAX_BYTES || mine + size as usize > pj::UPLOADS_MAX_BYTES_MEMBER {
                return self.send(pid, err_detail("upload-busy", "too many uploads in flight: finish or wait for one"));
            }
            p.uploads.insert(pid, Upload { by: me.clone(), sha: hex.clone(), size: size as usize, n, next: 0, data: Vec::new(), at: now });
        }
        let p = self.proj_mut(&sid).unwrap();
        let ok = match p.uploads.get_mut(&pid) {
            Some(u) if u.sha == hex && u.next == i && u.n == n && u.data.len() + data.len() <= u.size => {
                u.data.extend_from_slice(&data);
                u.next += 1;
                u.at = now;
                true
            }
            _ => false,
        };
        if !ok {
            p.uploads.remove(&pid);
            return self.send(pid, err_detail("bad-object", "chunks out of order or past the size"));
        }
        if i + 1 < n {
            return self.reply(pid, obj("object.ack").with("sessionId", sid.as_str()).with("sha256", hex).with("i", i));
        }
        let u = p.uploads.remove(&pid).unwrap();
        if u.data.len() != u.size || pj::sha_hex(&u.data) != hex {
            return self.send(pid, err_detail("bad-object", "the bytes do not hash to sha256"));
        }
        if !self.sess(&sid).map(|s| s.settings.allow_init).unwrap_or(true) && upload_has_code(&u.data) {
            return self.send(pid, err_detail("code-disabled", "this session does not take code (allowInit off)"));
        }
        let p = self.proj_mut(&sid).unwrap();
        if p.object_bytes() + u.data.len() as u64 > pj::MAX_OBJECT_BYTES_TOTAL {
            return self.send(pid, err_frame("object-quota"));
        }
        if p.put_object(&u.data).is_err() {
            return self.send(pid, err_frame("internal"));
        }
        self.reply(pid, obj("object.ack").with("sessionId", sid.as_str()).with("sha256", hex).with("i", i).with("done", true));
    }

    fn on_project_hello(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.project_scoped(pid, msg) else { return };
        self.project_sync(&sid);
        let p = self.proj(&sid).unwrap();
        let want = s_of(msg.get("projectId"));
        if !want.is_empty() && want != p.id {
            return self.send(pid, err_detail("project-mismatch", &p.id));
        }
        // A member whose claim differs from this server's wrote on another server: its pushes are recovered.
        let (ep, cl, rk) = (msg.get("epoch").as_int(), s_of(msg.get("claimant")), msg.get("claimRank").as_int().unwrap_or(0));
        let other_claim = ep.map(|e| e != p.epoch || (!cl.is_empty() && cl != p.claimant) || rk != p.claim_rank).unwrap_or(false) && !cl.is_empty();
        let s = self.sess(&sid).unwrap();
        let head = s.ops.last().map(crate::session::rev_of).unwrap_or(0);
        let points = msg.get("points").as_arr().cloned().unwrap_or_default();
        let mut agreed: Option<(i64, String)> = None;
        for pt in points.iter().take(64) {
            let (Some(r), Some(c)) = (pt.get("revision").as_int(), pt.get("chain").as_str()) else { continue };
            if r < 0 || r > head {
                continue;
            }
            if p.chain_at(&s.ops, r).as_deref() == Some(c) {
                agreed = Some((r, c.to_string()));
                break;
            }
        }
        let Some((ar, ac)) = agreed else { return self.send(pid, err_detail("project-forked", "no point of your log is in this server's log")) };
        let mine = points.first().and_then(|x| x.get("revision").as_int()).unwrap_or(ar);
        let mut ask: Vec<String> = Vec::new();
        if let Some(h) = msg.get("heads").as_obj() {
            ask.extend(h.values().filter_map(|v| v.as_str().map(String::from)));
        }
        if let Some(h) = msg.get("have").as_arr() {
            ask.extend(h.iter().take(2000).filter_map(|v| v.as_str().map(String::from)));
        }
        let mut seen = HashSet::new();
        let missing: Vec<Value> = ask.into_iter().filter(|id| pj::is_hex64(id) && seen.insert(id.clone()) && !p.index.contains_key(id)).map(Value::from).collect();
        if other_claim {
            self.proj_mut(&sid).unwrap().recovered.insert(me.clone(), cl.clone());
        } else {
            self.proj_mut(&sid).unwrap().recovered.remove(&me);
        }
        let f = obj("project.welcome")
            .with("sessionId", sid.as_str())
            .with("agreed", Obj::new().with("revision", ar).with("chain", ac))
            .with("behind", head - ar)
            .with("ahead", (mine - ar).max(0))
            .with("missing", Value::Arr(missing));
        self.reply(pid, f);
    }

    /// One pushed commit, checked (section 8.4). Returns the commit as stored. Its id changes
    /// whenever author, kind or parents are rewritten, which is why `project.pushed` carries the
    /// old-to-new `ids` map. `author` is forced to the pusher, so nobody can push a commit in
    /// someone else's name; the recorded one survives as `origAuthor`.
    fn check_pushed(&self, sid: &str, c: &Value, map: &HashMap<String, String>, kind: &str, me: &str, name: &str) -> Result<Value, &'static str> {
        let p = self.proj(sid).unwrap();
        let o = c.as_obj().ok_or("bad-commit")?;
        let id = c.str_of("id").unwrap_or("");
        if !pj::is_hex64(id) || pj::commit_id(c) != id {
            return Err("bad-commit");
        }
        let str_ok = |k: &str, max: usize| o.get(k).and_then(|v| v.as_str()).map(|s| json::js_len(s) <= max).unwrap_or(false);
        let shape = c.get("v").as_int() == Some(1)
            && c.str_of("project") == Some(p.id.as_str())
            && c.get("tree").as_str().map(pj::is_hex64).unwrap_or(false)
            && c.get("files").as_str().map(pj::is_hex64).unwrap_or(false)
            && str_ok("world", 64)
            && str_ok("mission", 200)
            && str_ok("branch", 64)
            && str_ok("chain", 64)
            && str_ok("author", 64)
            && str_ok("authorName", 64)
            && str_ok("message", pj::MESSAGE_MAX)
            && str_ok("kind", 16)
            && c.get("revision").as_int().map(|r| r >= 0).unwrap_or(false)
            && c.get("time").as_f64().map(|t| t.is_finite()).unwrap_or(false)
            && c.get("parents").as_arr().map(|a| a.len() <= 16 && a.iter().all(|x| x.as_str().map(pj::is_hex64).unwrap_or(false))).unwrap_or(false)
            && o.keys().all(|k| ["v", "project", "parents", "tree", "files", "world", "mission", "branch", "revision", "chain", "author", "authorName", "message", "kind", "time", "id", "origAuthor"].contains(&k.as_str()));
        if !shape {
            return Err("bad-commit");
        }
        let mut parents = Vec::new();
        for x in c.get("parents").as_arr().unwrap() {
            let x = x.as_str().unwrap();
            let m = map.get(x).cloned().unwrap_or_else(|| x.to_string());
            if !p.index.contains_key(&m) {
                return Err("unknown-commit");
            }
            parents.push(Value::from(m));
        }
        let (tid, fid) = (s_of(c.get("tree")), s_of(c.get("files")));
        let tree = p.get_object(&tid).ok_or("unknown-object")?;
        let table = p.get_object(&fid).ok_or("unknown-object")?;
        let tree = json::parse(&String::from_utf8_lossy(&tree)).map_err(|_| "bad-object")?;
        let table = json::parse(&String::from_utf8_lossy(&table)).map_err(|_| "bad-object")?;
        if !pj::tree_ok(&tree) || !pj::table_ok(&table) || tree.str_of("world") != c.str_of("world") {
            return Err("bad-object");
        }
        // Section 16: a code-off session takes no code from a replica, in the tree or as code files.
        if self.code_off(sid) && (tree_has_code(&tree) || table_has_code(&table)) {
            return Err("code-disabled");
        }
        for f in table.get("files").as_obj().unwrap().values() {
            if !p.has_object(&s_of(f.get("sha256"))) {
                return Err("unknown-object");
            }
            // The reference mission.sqm is judged by its content: init lines in it are code.
            if self.code_off(sid) && crate::mfiles::validate_path(f.get("path").as_str().unwrap_or("")).map(|x| x.reference).unwrap_or(false) {
                if p.get_object(&s_of(f.get("sha256"))).map(|b| crate::mfiles::sqm_bytes_code(&b)).unwrap_or(true) {
                    return Err("code-disabled");
                }
            }
        }
        let mut out = o.clone();
        out.remove("id");
        let orig = s_of(c.get("author"));
        if orig != me && !out.contains("origAuthor") {
            out.set("origAuthor", orig.into());
        }
        out.set("author", me.into());
        out.set("authorName", name.into());
        out.set("kind", kind.into());
        out.set("parents", Value::Arr(parents));
        out.set("revision", 0.into());
        out.set("chain", "".into());
        let nid = pj::commit_id(&Value::Obj(out.clone()));
        out.set("id", nid.into());
        Ok(Value::Obj(out))
    }

    fn unique_branch(&self, sid: &str, want: &str) -> String {
        let s = self.sess(sid).unwrap();
        let base = js_slice_to(want, 56).to_string();
        let mut name = base.clone();
        let mut k = 2;
        while s.branches.contains(&name) || s.deleted_branches.contains(&name) {
            name = format!("{}-{}", base, k);
            k += 1;
        }
        name
    }

    fn on_project_push(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.project_scoped(pid, msg) else { return };
        if !can_do(self.sess(&sid).unwrap(), Some(&me), "edit") {
            return self.send(pid, err_detail("push-denied", "pushing needs edit"));
        }
        let commits = msg.get("commits").as_arr().cloned().unwrap_or_default();
        if commits.is_empty() {
            return self.send(pid, err_detail("bad-args", "commits"));
        }
        if commits.len() > pj::MAX_PUSH {
            return self.send(pid, err_detail("push-too-large", &format!("at most {} commits per push", pj::MAX_PUSH)));
        }
        let branch = s_of(msg.get("branch"));
        if branch != MAIN && !crate::gitops::valid_branch_name(msg.get("branch")) {
            return self.send(pid, err_detail("bad-branch-name", &branch));
        }
        let name = self.sess(&sid).unwrap().clients.get(&me).map(|c| c.name.clone()).unwrap_or_default();
        let recovered = self.proj(&sid).unwrap().recovered.get(&me).cloned();
        let kind = if recovered.is_some() { "recovered" } else { "offline" };
        // Check everything first: nothing is stored when one commit is refused.
        let mut map: HashMap<String, String> = HashMap::new();
        let mut stored: Vec<Value> = Vec::new();
        let mut pending: HashMap<String, usize> = HashMap::new();
        for c in &commits {
            // Parents pushed earlier in this push count as present. Ugly on purpose: their ids are
            // put in the index with fake positions so check_pushed sees them, then taken out again.
            // check_pushed only asks contains_key; anything that indexed commits[] with one of
            // these positions would panic.
            let r = {
                let tmp_known: Vec<String> = stored.iter().map(|x| s_of(x.get("id"))).collect();
                let p = self.proj_mut(&sid).unwrap();
                let mut added = Vec::new();
                for (i, id) in tmp_known.iter().enumerate() {
                    if !p.index.contains_key(id) {
                        p.index.insert(id.clone(), usize::MAX - i);
                        added.push(id.clone());
                    }
                }
                let r = self.check_pushed(&sid, c, &map, kind, &me, &name);
                let p = self.proj_mut(&sid).unwrap();
                for id in added {
                    p.index.remove(&id);
                }
                r
            };
            match r {
                Ok(sc) => {
                    let nid = s_of(sc.get("id"));
                    map.insert(s_of(c.get("id")), nid.clone());
                    if !pending.contains_key(&nid) && self.proj(&sid).unwrap().commit(&nid).is_none() {
                        pending.insert(nid, stored.len());
                        stored.push(sc);
                    }
                }
                Err(code) => return self.send(pid, err_detail(code, js_slice_to(&s_of(c.get("id")), 12))),
            }
        }
        if self.proj(&sid).unwrap().commits.len() + stored.len() > pj::MAX_COMMITS {
            return self.send(pid, err_frame("commit-quota"));
        }
        for c in stored.iter() {
            if self.proj_mut(&sid).unwrap().append_commit(c.clone()).is_err() {
                return self.send(pid, err_frame("internal"));
            }
            let f = Value::Obj(obj("commit.new").with("sessionId", sid.as_str()).with("commit", c.clone()));
            self.broadcast(&sid, &f, None);
        }
        let last = map.get(&s_of(commits.last().unwrap().get("id"))).cloned().unwrap_or_default();
        // The ref (section 8.5).
        let s = self.sess(&sid).unwrap();
        let exists = s.branches.contains(&branch);
        let p = self.proj(&sid).unwrap();
        let head = p.refs.get(&branch).map(|r| r.head.clone()).unwrap_or_default();
        // A push never moves main and never moves a ref backwards (section 8.5): anything that is
        // not a clean fast-forward of a branch the pusher may write lands on a new personal branch.
        let ff_ok = recovered.is_none()
            && exists
            && branch != MAIN
            && self.may_write_branch(&sid, &me, &branch)
            && (head.is_empty() || p.is_ancestor(&head, &last))
            && !self.ops_since_head(&sid, &branch);
        let (target, created, ff) = if let Some(cl) = &recovered {
            (self.unique_branch(&sid, &format!("recovered-{}-{}", name_part(cl), branch)), true, false)
        } else if ff_ok {
            (branch.clone(), false, head != last)
        } else if !exists && !s.deleted_branches.contains(&branch) && branch != MAIN {
            (branch.clone(), true, false)
        } else {
            (self.unique_branch(&sid, &format!("offline-{}-{}", name_part(&name), branch)), true, false)
        };
        if created {
            if let Err(code) = self.branch_limits(&sid, &me, false) {
                return self.send(pid, err_frame(code));
            }
            if let Err(code) = self.branch_at_commit(&sid, &target, &last, &me, true) {
                return self.send(pid, err_frame(code));
            }
            self.send_branch_lists(&sid, None);
        } else if ff {
            let p = self.proj(&sid).unwrap();
            let c = p.commit(&last).cloned().unwrap();
            let tree = p.get_json(&s_of(c.get("tree"))).unwrap_or(Value::Null);
            let table = p.get_json(&s_of(c.get("files"))).unwrap_or(Value::Null);
            self.bring_branch_to(&sid, &target, &me, &tree, &table);
            let seq = self.sess(&sid).unwrap().branches.get(&target).map(|b| (b.seq, b.head)).unwrap_or((0, 0));
            let p = self.proj_mut(&sid).unwrap();
            if let Some(r) = p.refs.get_mut(&target) {
                r.head = last.clone();
                r.head_seq = seq.0;
                r.revision = seq.1;
            }
            p.save_refs();
        }
        if let Some(p) = self.proj_mut(&sid) {
            p.tick_due = true;
        }
        self.schedule_project_tick(&sid);
        self.log_event("project-push", &format!("{} commit(s) to {} ({})", stored.len(), target, kind), &sid, &me);
        let ids: Obj = map.iter().fold(Obj::new(), |o, (k, v)| o.with(k, v.as_str()));
        let f = obj("project.pushed").with("sessionId", sid.as_str()).with("branch", target).with("head", last).with("created", created).with("fastForward", ff).with("ids", ids);
        self.reply(pid, f);
    }

    fn on_project_ready(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.project_scoped(pid, msg) else { return };
        if self.o.loopback {
            return self.send(pid, err_detail("loopback-only", "a loopback server is never handed off"));
        }
        let can = msg.get("canHost").as_bool() == Some(true) && msg.get("optOut").as_bool() != Some(true);
        if !can {
            self.proj_mut(&sid).unwrap().ready.remove(&me);
            self.schedule_project_tick(&sid);
            return;
        }
        let addrs: Vec<String> = msg.get("addrs").as_arr().map(|a| a.iter().take(8).map(s_of).collect()).unwrap_or_default();
        let port = msg.get("port").as_int().unwrap_or(0);
        let url = msg.get("publicUrl").as_str().map(String::from);
        if addrs.iter().any(|a| !ipv4_ok(a)) || !(1..=65535).contains(&port) || url.as_deref().map(|u| !url_ok(u)).unwrap_or(false) {
            return self.send(pid, err_detail("project-bad-addr", "addrs: IPv4 addresses, port 1-65535, publicUrl http(s)"));
        }
        let mut r = Obj::new().with("addrs", Value::Arr(addrs.into_iter().map(Value::from).collect())).with("port", port);
        if let Some(u) = url {
            r.set("publicUrl", u.into());
        }
        self.proj_mut(&sid).unwrap().ready.set(&me, Value::Obj(r));
        self.schedule_project_tick(&sid);
    }

    /// Eligible successors in rank order (section 10).
    pub fn project_successors(&self, sid: &str) -> Vec<Value> {
        let (Some(s), Some(p)) = (self.sess(sid), self.proj(sid)) else { return vec![] };
        let head = s.ops.last().map(crate::session::rev_of).unwrap_or(0);
        let mut rows: Vec<(bool, i64, String, Value)> = Vec::new();
        for (id, c) in s.clients.iter() {
            let Some(r) = p.ready.get(id) else { continue };
            if !c.connected || c.detached || !(c.role == "admin" || c.role == "editor") {
                continue;
            }
            let addrs: Vec<String> = r.get("addrs").as_arr().map(|a| a.iter().map(s_of).collect()).unwrap_or_default();
            if !addrs.iter().any(|a| !loopback_ip(a)) && !r.get("publicUrl").is_str() {
                continue;
            }
            // More than 50 revisions behind at its last pull: taking over would lose the newest edits.
            if head - p.pulled.get(id).copied().unwrap_or(0) > 50 {
                continue;
            }
            let mut row = Obj::new().with("clientId", id.as_str()).with("name", c.name.as_str()).with("role", c.role.as_str()).with("addrs", r.get("addrs").clone()).with("port", r.get("port").clone());
            if let Some(u) = r.get("publicUrl").as_str() {
                row.set("publicUrl", u.into());
            }
            rows.push((c.role != "admin", c.join_seq.unwrap_or(i64::MAX), id.clone(), Value::Obj(row)));
        }
        rows.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.cmp(&b.1)).then(a.2.cmp(&b.2)));
        rows.into_iter()
            .enumerate()
            .map(|(i, (_, _, _, mut v))| {
                v.set("rank", i);
                v
            })
            .collect()
    }

    fn cap_peers(&self, sid: &str) -> Vec<u64> {
        self.peers_of(sid).into_iter().filter(|p| self.peers.get(p).map(|x| x.projects && x.alive && x.client_id.is_some()).unwrap_or(false)).collect()
    }

    /// replica.tick and project.roster, at most once per second each (Task::ProjectTick).
    pub fn project_tick(&mut self, sid: &str) {
        if self.proj(sid).is_none() {
            return;
        }
        self.project_sync(sid);
        self.proj_mut(sid).unwrap().tick_at = 0.0;
        let peers = self.cap_peers(sid);
        let head = self.sess(sid).unwrap().ops.last().map(crate::session::rev_of).unwrap_or(0);
        let succ = self.project_successors(sid);
        if !self.o.loopback {
            let ids: Vec<String> = succ.iter().filter_map(|r| r.str_of("clientId").map(String::from)).collect();
            let p = self.proj_mut(sid).unwrap();
            p.successors_seen.extend(ids.iter().cloned());
            // Saved as it changes (a tick is at most once a second), so the copy a successor
            // adopts holds the list as close to its last roster as its last pull of project.json.
            if p.successors != ids {
                p.successors = ids;
                self.project_save_meta(sid);
            }
        }
        let embedded = self.o.embedded;
        let p = self.proj(sid).unwrap();
        let chain = p.head_chain();
        let refs_sha = pj::sha_hex(json::stringify(&p.refs_value()).as_bytes());
        let tick_key = format!("{}|{}|{}|{}", head, chain, p.commits.len(), refs_sha);
        let tick = (tick_key != p.tick_last).then(|| {
            Value::Obj(obj("replica.tick").with("sessionId", sid).with("head", head).with("chain", chain.as_str()).with("commits", p.commits.len()).with("cchain", p.head_cchain()).with("refsSha", refs_sha.as_str()))
        });
        let roster_body = Obj::new()
            .with("projectId", p.id.as_str())
            .with("epoch", p.epoch)
            .with("claimant", p.claimant.as_str())
            .with("owner", p.owner.as_str())
            .with("embedded", embedded)
            .with("successors", Value::Arr(succ));
        let rkey = json::stringify(&Value::Obj(roster_body.clone()));
        let roster_changed = rkey != p.roster_last && !self.o.loopback;
        let p = self.proj_mut(sid).unwrap();
        p.tick_last = tick_key;
        p.tick_due = false;
        let roster = if roster_changed {
            p.roster_last = rkey;
            p.roster_seq += 1;
            let mut r = roster_body;
            r.set("kind", "project.roster".into());
            r.set("v", 1.into());
            r.set("sessionId", sid.into());
            r.set("head", head.into());
            r.set("chain", chain.as_str().into());
            r.set("rosterSeq", p.roster_seq.into());
            Some(Value::Obj(r))
        } else {
            None
        };
        for pid in peers {
            if let Some(t) = &tick {
                self.send(pid, t.clone());
            }
            if let Some(r) = &roster {
                self.send(pid, r.clone());
            }
        }
    }

    fn on_project_handoff(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.project_scoped(pid, msg) else { return };
        if self.o.loopback {
            return self.send(pid, err_detail("loopback-only", "a loopback server is never handed off"));
        }
        if role_of(self.sess(&sid).unwrap(), Some(&me)) != Some("host") {
            return self.send(pid, err_detail("role-denied", "only the host hands the project off"));
        }
        let succ = self.project_successors(&sid);
        let to = s_of(msg.get("to"));
        let pick = if to.is_empty() { succ.first().cloned() } else { succ.iter().find(|r| r.str_of("clientId") == Some(to.as_str())).cloned() };
        let Some(row) = pick else { return self.send(pid, err_detail("project-not-eligible", if to.is_empty() { "no eligible successor" } else { &to })) };
        let claimant = s_of(row.get("clientId"));
        self.project_sync(&sid);
        let s = self.sess(&sid).unwrap();
        let rev = s.ops.last().map(crate::session::rev_of).unwrap_or(0);
        let p = self.proj(&sid).unwrap();
        let base = Value::Obj(Obj::new().with("revision", rev).with("chain", p.head_chain()).with("commits", p.commits.len()).with("cchain", p.head_cchain()));
        let epoch = p.epoch + 1;
        let deadline = self.o.move_deadline_ms;
        self.proj_mut(&sid).unwrap().moving = Some(Moving { epoch, claimant: claimant.clone() });
        let f = Value::Obj(obj("project.moving").with("sessionId", sid.as_str()).with("epoch", epoch).with("claimant", claimant.as_str()).with("base", base).with("deadlineMs", deadline));
        self.broadcast(&sid, &f, None);
        self.schedule(deadline, Task::MoveDeadline(sid.clone(), epoch));
        self.log_event("project-handoff", &format!("to {} (epoch {})", claimant, epoch), &sid, &me);
    }

    pub fn project_move_deadline(&mut self, sid: &str, epoch: i64) {
        let Some(p) = self.proj_mut(sid) else { return };
        if p.moving.as_ref().map(|m| m.epoch) != Some(epoch) {
            return;
        }
        p.moving = None;
        let f = Value::Obj(obj("project.moveFailed").with("sessionId", sid).with("epoch", epoch).with("detail", "the successor did not take over in time: writes resume"));
        self.broadcast(sid, &f, None);
        self.log_event("project-move-failed", &format!("epoch {}", epoch), sid, "");
    }

    fn on_project_took(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.project_scoped(pid, msg) else { return };
        let p = self.proj(&sid).unwrap();
        let Some(m) = p.moving.as_ref() else { return self.send(pid, err_detail("bad-args", "no handoff in progress")) };
        if m.claimant != me {
            return self.send(pid, err_detail("role-denied", "only the claimant reports the move"));
        }
        if msg.get("epoch").as_int() != Some(m.epoch) {
            return self.send(pid, err_detail("stale-epoch", "epoch"));
        }
        let port = msg.get("port").as_int().unwrap_or(0);
        let addrs: Vec<String> = msg.get("addrs").as_arr().map(|a| a.iter().take(8).map(s_of).collect()).unwrap_or_default();
        if !(1..=65535).contains(&port) || addrs.iter().any(|a| !ipv4_ok(a)) {
            return self.send(pid, err_detail("project-bad-addr", "addrs, port"));
        }
        let mut moved = Obj::new().with("addrs", Value::Arr(addrs.iter().map(|a| Value::from(a.as_str())).collect())).with("port", port);
        if let Some(u) = msg.get("publicUrl").as_str().filter(|u| url_ok(u)) {
            moved.set("publicUrl", u.into());
        }
        let epoch = m.epoch;
        let claimant = m.claimant.clone();
        let p = self.proj_mut(&sid).unwrap();
        p.moving = None;
        p.epoch = epoch;
        p.claimant = claimant.clone();
        p.claim_rank = 0;
        p.moved = Some(Value::Obj(moved.clone()));
        self.project_save_meta(&sid);
        let code = self.sess(&sid).unwrap().code.clone();
        let mut f = obj("project.moved").with("sessionId", sid.as_str()).with("epoch", epoch).with("claimant", claimant.as_str()).with("code", code);
        f.assign(&moved);
        self.broadcast(&sid, &Value::Obj(f), None);
        self.log_event("project-moved", &format!("epoch {} to {}", epoch, claimant), &sid, &me);
    }

    /// Objects no commit, checkpoint or file table references (older than an hour: uploads waiting
    /// for their push) are deleted; trashed projects older than 7 days are purged. At most every 10 min.
    pub fn project_housekeeping(&mut self, now: f64) {
        // Stale uploads go on every sweep, not only when the collector below runs.
        let idle = self.o.upload_idle_ms;
        for sid in self.sessions.sessions.key_list() {
            if let Some(p) = self.proj_mut(&sid) {
                p.uploads.retain(|_, u| now - u.at < idle);
            }
        }
        if now - self.project_gc_at < self.o.object_gc_every_ms {
            return;
        }
        self.project_gc_at = now;
        for sid in self.sessions.sessions.key_list() {
            if self.proj(&sid).is_none() {
                continue;
            }
            let mut live: HashSet<String> = HashSet::new();
            if self.mf_loaded(&sid) {
                for t in self.mf_of(&sid).tables.values() {
                    live.extend(t.files.values().map(|e| e.sha256.clone()));
                }
            } else if self.file_log.mf_dir_for(&sid).exists() {
                continue; // an index that did not load (damaged, kept aside): collect nothing
            }
            // Version file tables (session snapshots) name blobs too.
            for sn in &self.sess(&sid).unwrap().snapshots {
                collect_hex(sn.get("files"), &mut live);
            }
            let n = self.proj(&sid).unwrap().sweep_objects(&live, self.o.object_grace_ms);
            if n > 0 {
                crate::logging::info("project.objects_collected", Obj::new().with("sessionId", sid.as_str()).with("objects", n));
            }
        }
        let trash = self.o.data_dir.join("trash");
        let mut purged = false;
        if let Ok(rd) = std::fs::read_dir(&trash) {
            for e in rd.flatten() {
                // <projectId>-<ms trashed>: a rename keeps the folder's old mtime, so the name says when.
                let name = e.file_name().to_string_lossy().to_string();
                let at = name.rsplit('-').next().and_then(|t| t.parse::<f64>().ok());
                if at.map(|t| now - t > 7.0 * 86_400_000.0).unwrap_or(false) {
                    let _ = std::fs::remove_dir_all(e.path());
                    purged = true;
                }
            }
        }
        // Purged for good: the people its list or bans held are ordinary again.
        if purged {
            self.held_trash_rescan();
        }
    }

    /// `retentionDays` (docs/dev/server.md): sessions idle for more than `days` go. A 0.6 session's
    /// flat files are deleted (config::prune_sessions, as before); a project moves to the trash like a
    /// closed one (`<data>/trash/<projectId>-<ms>/`, purged after 7 days by project_housekeeping), so a
    /// wrong setting can still be undone for a week. Idle means: no file at the top of the project
    /// folder (log, commits, refs, session meta) nor its mission-file index changed for `days`.
    /// Never touched: a loaded session (someone is in it or was a moment ago) and `keep_project` (the
    /// project a loopback or adopting server was started for). Runs under the state lock, so a join
    /// cannot load a project while it is being moved. Returns (0.6 sessions, projects) removed;
    /// projects by folder name, which is what an operator moves back.
    pub fn prune_idle(&mut self, days: i64, now: f64, keep_project: Option<&str>) -> (Vec<String>, Vec<String>) {
        if days <= 0 {
            return (vec![], vec![]);
        }
        let loaded = self.sessions.sessions.key_list();
        let legacy = crate::config::prune_sessions(&self.o.data_dir, days, now, &loaded);
        let cutoff = now - days as f64 * 86_400_000.0;
        let newest = |d: &std::path::Path| -> f64 {
            let mut t = 0.0f64;
            let files = std::fs::read_dir(d).map(|rd| rd.flatten().map(|e| e.path()).collect::<Vec<_>>()).unwrap_or_default();
            for f in files.into_iter().chain(std::iter::once(d.join("mfiles").join("index.json"))) {
                let Ok(md) = std::fs::metadata(&f) else { continue };
                if !md.is_file() {
                    continue;
                }
                if let Some(m) = md.modified().ok().and_then(|m| m.duration_since(std::time::UNIX_EPOCH).ok()) {
                    t = t.max(m.as_millis() as f64);
                }
            }
            t
        };
        let mut routes: Vec<(String, std::path::PathBuf)> = self.file_log.routes.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
        routes.sort();
        let mut gone = Vec::new();
        for (sid, dir) in routes {
            let name = dir.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
            if loaded.contains(&sid) || keep_project == Some(name.as_str()) || newest(&dir) >= cutoff {
                continue;
            }
            self.disk_codes.retain(|_, s| *s != sid);
            self.file_log.remove(&sid);
            self.held_gone(&sid);
            crate::logging::info("retention.project_trashed", Obj::new().with("sessionId", sid.as_str()).with("projectId", name.as_str()).with("days", days));
            gone.push(name);
        }
        (legacy, gone)
    }

    /// The `stale-epoch` refusal of a server that moved or was superseded.
    pub fn stale_epoch_frame(&self, sid: &str) -> Option<Value> {
        let p = self.proj(sid)?;
        let moved = p.moved.as_ref()?;
        let mut f = obj("error").with("code", "stale-epoch").with("detail", "the project moved to another server").with("epoch", p.epoch).with("claimant", p.claimant.as_str()).with("claimRank", p.claim_rank);
        if moved.as_obj().map(|o| !o.is_empty()).unwrap_or(false) {
            f.set("moved", moved.clone());
        }
        Some(Value::Obj(f))
    }

    /// A joiner with a better claim: this server freezes as `moved` (section 10).
    pub fn project_superseded(&mut self, sid: &str, epoch: i64, claimant: &str, rank: i64) -> Value {
        let p = self.proj_mut(sid).unwrap();
        p.epoch = epoch;
        p.claimant = claimant.to_string();
        p.claim_rank = rank;
        p.moving = None;
        p.moved = Some(Value::Obj(Obj::new()));
        self.project_save_meta(sid);
        self.log_event("project-superseded", &format!("epoch {} claimant {} rank {}", epoch, claimant, rank), sid, claimant);
        Value::Obj(obj("error").with("code", "project-superseded").with("detail", "a better claim exists: this server stops taking writes").with("epoch", epoch).with("claimant", claimant).with("claimRank", rank))
    }
}

/// Every 64-hex string in a value (the blob hashes of a version's file table).
fn collect_hex(v: &Value, out: &mut HashSet<String>) {
    match v {
        Value::Str(s) if crate::project::is_hex64(s) => {
            out.insert(s.to_string());
        }
        Value::Arr(a) => a.iter().for_each(|x| collect_hex(x, out)),
        Value::Obj(o) => o.values().for_each(|x| collect_hex(x, out)),
        _ => {}
    }
}
