//! The `mfile.*` frames: who may read and write mission files, chunked uploads and downloads,
//! and who gets told. The file tables, merges and blob store live in mfiles.rs; this file is the
//! gatekeeper in front of them. Wire rules and limits: docs/dev/protocol.md, "Mission files".

use crate::json::{self, js_slice_to, Obj, Value};
use crate::limits::now_ms;
use crate::lobby::{can_do, is_privileged};
use crate::mfiles::{self as mf, Actor, BlobStore, MfEntry, MfMission, MfSession};
use crate::server::{obj, Core, MfUpload};

fn hex64(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

pub fn mission_value(m: &Option<MfMission>) -> Value {
    match m {
        Some(m) => Value::Obj(Obj::new().with("name", m.name.as_str()).with("world", m.world.as_str())),
        None => Value::Null,
    }
}

impl Core {
    pub fn mf_blobs(&self, sid: &str) -> BlobStore {
        if let Some(d) = self.file_log.routes.get(sid) {
            return BlobStore::objects(d.join("objects"));
        }
        BlobStore::new(self.file_log.mf_dir_for(sid).join("blobs"))
    }

    /// The session's file tables, loaded from disk on first use.
    pub fn mf_of(&mut self, sid: &str) -> &mut MfSession {
        let raw = if self.sess(sid).map(|s| s.mfiles.is_none()).unwrap_or(false) { Some(self.file_log.load_mfiles(sid)) } else { None };
        let s = self.sessions.get_mut(sid).unwrap();
        if let Some(raw) = raw {
            let mut ms = match raw {
                Some(r) => mf::from_json(&r),
                None => mf::new_session(),
            };
            for name in s.branches.key_list() {
                mf::table_of(&mut ms, &name);
            }
            s.mfiles = Some(ms);
        }
        s.mfiles.as_mut().unwrap()
    }

    /// True when the session has a file table, in memory or on disk (then loaded). Unlike `mf_of`
    /// it does not make an empty one for a session that never used files.
    pub fn mf_loaded(&mut self, sid: &str) -> bool {
        match self.sess(sid) {
            Some(s) if s.mfiles.is_some() => true,
            Some(_) => {
                if self.file_log.load_mfiles(sid).is_some() {
                    self.mf_of(sid);
                    true
                } else {
                    false
                }
            }
            None => false,
        }
    }

    pub fn mf_table_files_main(&mut self, sid: &str) -> Option<Value> {
        if !self.mf_loaded(sid) {
            return None;
        }
        Some(mf::table_files(self.mf_of(sid), crate::session::MAIN))
    }

    /// Collects unreferenced blobs, then writes the table. The files a saved version (snapshot)
    /// lists are pinned, or restoring that version would find its content gone.
    pub fn mf_save(&mut self, sid: &str) {
        let blobs = self.mf_blobs(sid);
        let Some(s) = self.sessions.get_mut(sid) else { return };
        let mut pinned = Vec::new();
        for sn in &s.snapshots {
            if let Some(f) = sn.get("files").as_obj() {
                for v in f.values() {
                    pinned.push(json::js_string(v.get("sha256")));
                }
            }
        }
        let Some(ms) = s.mfiles.as_mut() else { return };
        mf::gc_store(ms, &blobs, &pinned);
        let j = mf::to_json(ms);
        if let Err(e) = self.file_log.save_mfiles(sid, &j) {
            crate::logging::warn("mfile.save_failed", Obj::new().with("sessionId", sid).with("detail", e.to_string()));
        }
        if let Some(p) = self.proj(sid) {
            p.objects_changed();
        }
        // Mission-file blobs reach objects/ through the blob store (and leave it by its
        // collection): the cap's figure is walked again, off the lock.
        self.file_log.disk.poke();
    }

    pub fn mf_actor(&self, sid: &str, me: &str) -> Actor {
        let s = self.sess(sid).unwrap();
        let name = s.clients.get(me).map(|c| c.name.clone()).filter(|n| !n.is_empty()).unwrap_or_else(|| me.to_string());
        Actor { id: me.to_string(), name, op_rev: s.revision }
    }

    /// mfile.* frames are never fragmented: the extension consumes them before SQF sees anything.
    pub fn mf_send(&mut self, pid: u64, o: &Value) {
        let crate::server::Core { peers, stats, .. } = self;
        if let Some(p) = peers.get_mut(&pid) {
            if !p.alive || !p.is_ws {
                return;
            }
            p.send_frame(crate::ws::encode_text(&json::stringify(o)).into(), false, stats);
        }
    }

    pub fn mf_manifest(&mut self, sid: &str, branch: &str) -> Value {
        let allow = self.sess(sid).map(|s| s.settings.allow_init).unwrap_or(false);
        let ms = self.mf_of(sid);
        let files = mf::manifest_files(ms, branch);
        Value::Obj(
            obj("mfile.manifest")
                .with("sessionId", sid)
                .with("branch", branch)
                .with("mission", mission_value(&ms.mission))
                .with("allowCode", allow)
                .with(
                    "limits",
                    Obj::new().with("fileBytes", mf::MFILE_MAX_BYTES).with("files", mf::MFILE_MAX_FILES).with("totalBytes", mf::MFILE_MAX_TOTAL).with("chunkBytes", mf::MFILE_CHUNK),
                )
                .with("files", Value::Arr(files)),
        )
    }

    pub fn mf_send_manifest(&mut self, sid: &str, pid: u64) {
        let mfile = self.peers.get(&pid).map(|p| p.mfile).unwrap_or(false);
        if !mfile || self.is_detached_peer(sid, pid) {
            return;
        }
        let cid = self.peer_client(pid);
        let b = self.branch_of_client(sid, cid.as_deref());
        let m = self.mf_manifest(sid, &b);
        self.mf_send(pid, &m);
    }

    pub fn mf_peers(&self, sid: &str, branch: &str) -> Vec<u64> {
        self.peers_of(sid)
            .into_iter()
            .filter(|pid| {
                let p = &self.peers[pid];
                p.alive && p.mfile && !self.is_detached_peer(sid, *pid) && self.branch_of_client(sid, p.client_id.as_deref()) == branch
            })
            .collect()
    }

    pub fn mf_manifest_to_branch(&mut self, sid: &str, branch: &str) {
        let ps = self.mf_peers(sid, branch);
        if ps.is_empty() {
            return;
        }
        let m = self.mf_manifest(sid, branch);
        for p in ps {
            self.mf_send(p, &m);
        }
    }

    pub fn mf_changed(&mut self, sid: &str, branch: &str, entries: &[MfEntry]) {
        let ps = self.mf_peers(sid, branch);
        for e in entries {
            let mut f = obj("mfile.changed").with("sessionId", sid).with("branch", branch);
            if let Value::Obj(w) = mf::entry_wire(e) {
                f.assign(&w);
            }
            let f = Value::Obj(f);
            for p in &ps {
                self.mf_send(*p, &f);
            }
        }
    }

    pub fn mf_refuse(&mut self, pid: u64, sid: Option<&str>, pathv: &Value, code: &str, detail: &str) {
        let path = pathv.as_str().map(|s| js_slice_to(s, 200).to_string()).unwrap_or_default();
        let f = Value::Obj(obj("mfile.refused").with("sessionId", sid.unwrap_or("")).with("path", path).with("code", code).with("detail", detail));
        self.mf_send(pid, &f);
        if let Some(sid) = sid {
            let p120 = pathv.as_str().map(|s| js_slice_to(s, 120).to_string()).unwrap_or_default();
            let cid = self.peer_client(pid).unwrap_or_default();
            self.log_event("mfile-refused", &format!("{} {} {}", code, p120, detail), sid, &cid);
        }
    }

    pub fn mission_file_of(&self, sid: &str) -> Value {
        let s = self.sess(sid).unwrap();
        let world = if !s.settings.world.is_empty() { s.settings.world.clone() } else { s.settings.map.clone() };
        let mission = match &s.mfiles {
            Some(ms) => ms.mission.clone(),
            None => self.file_log.load_mfiles(sid).map(|r| mf::from_json(&r)).and_then(|m| m.mission),
        };
        if let Some(m) = mission {
            return Value::Obj(Obj::new().with("name", m.name).with("world", if m.world.is_empty() { world } else { m.world }).with("fromHost", true));
        }
        let title = if s.settings.title.is_empty() { s.session_id.clone() } else { s.settings.title.clone() };
        Value::Obj(Obj::new().with("name", crate::protocol::mission_slug(&Value::from(title))).with("world", world).with("fromHost", false))
    }

    pub fn handle_mfile(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.scoped(pid, msg) else { return };
        let sid = sid.as_str();
        self.mf_of(sid);
        let branch = self.branch_of_client(sid, Some(&me));
        let allow_code = self.sess(sid).unwrap().settings.allow_init;
        let kind = msg.get("kind").as_str().unwrap_or("").to_string();
        let empty = Value::from("");
        match kind.as_str() {
            "mfile.list" => {
                let m = self.mf_manifest(sid, &branch);
                self.mf_send(pid, &m);
                return;
            }
            "mfile.mission" => {
                if !mf::valid_mission_name(msg.get("name"), msg.get("world")) {
                    self.mf_refuse(pid, Some(sid), &empty, "mfile-bad-mission", "name: 1-120 characters without control characters or any of the nine Windows-reserved ones; world: [A-Za-z0-9_-]");
                    return;
                }
                let want = MfMission { name: msg.str_of("name").unwrap_or("").into(), world: msg.str_of("world").unwrap_or("").into() };
                let cur = self.mf_of(sid).mission.clone();
                let same = cur.as_ref().map(|c| c.name.to_lowercase() == want.name.to_lowercase() && c.world.to_lowercase() == want.world.to_lowercase()).unwrap_or(false);
                let s = self.sess(sid).unwrap();
                if !is_privileged(s, Some(&me)) {
                    if !can_do(s, Some(&me), "edit") {
                        self.mf_refuse(pid, Some(sid), &empty, "mfile-denied", "the mission folder is set by a member with the edit right");
                        return;
                    }
                    if let Some(c) = &cur {
                        if !same {
                            let d = format!("the files of this session belong to {}.{}", c.name, c.world);
                            self.mf_refuse(pid, Some(sid), &empty, "mfile-mission-locked", &d);
                            return;
                        }
                    }
                    let own = self.mission_file_of(sid);
                    let (on, ow) = (own.str_of("name").unwrap_or("").to_string(), own.str_of("world").unwrap_or("").to_string());
                    if cur.is_none() && (want.name.to_lowercase() != on.to_lowercase() || (!ow.is_empty() && want.world.to_lowercase() != ow.to_lowercase())) {
                        let d = format!("only the session's own name {}.{} may be announced by a member", on, ow);
                        self.mf_refuse(pid, Some(sid), &empty, "mfile-not-session-name", &d);
                        return;
                    }
                }
                if !same {
                    if let Some(c) = &cur {
                        let live: usize = self.mf_of(sid).tables.values().map(|t| t.files.values().filter(|e| !e.deleted).count()).sum();
                        if live > 0 {
                            let d = format!("the files of this session belong to {}.{}", c.name, c.world);
                            self.mf_refuse(pid, Some(sid), &empty, "mfile-mission-locked", &d);
                            return;
                        }
                    }
                    let label = format!("{}.{}", want.name, want.world);
                    self.mf_of(sid).mission = Some(want);
                    self.mf_save(sid);
                    self.log_event("mfile-mission", &label, sid, &me);
                }
                for b in self.sess(sid).unwrap().branches.key_list() {
                    self.mf_manifest_to_branch(sid, &b);
                }
                if !self.peers.get(&pid).map(|p| p.mfile).unwrap_or(false) {
                    let m = self.mf_manifest(sid, &branch);
                    self.mf_send(pid, &m);
                }
                return;
            }
            "mfile.get" => {
                let v = match mf::validate_path_value(msg.get("path")) {
                    Ok(v) => v,
                    Err(e) => {
                        self.mf_refuse(pid, Some(sid), msg.get("path"), e.error, &e.detail);
                        return;
                    }
                };
                if v.code && !allow_code {
                    self.mf_refuse(pid, Some(sid), msg.get("path"), "mfile-code-off", "code files need the session setting allowInit");
                    return;
                }
                let e = mf::table_of(self.mf_of(sid), &branch).files.get(&v.key).cloned();
                let Some(e) = e else {
                    self.mf_refuse(pid, Some(sid), msg.get("path"), "mfile-not-found", &v.path);
                    return;
                };
                // An older sha256 is served only if this path held it (its history or a conflict
                // side). The blob store is shared by every path and branch of the session, so a
                // free choice of sha would let any member fetch any blob, code files of a code-off
                // session included. Anything else quietly gets the current version.
                let mut sha = e.sha256.clone();
                if let Some(want) = msg.str_of("sha256") {
                    if hex64(want) && want != sha {
                        let known = e.history.iter().any(|h| h.sha256 == want) || e.conflict.as_ref().map(|c| c.ours == want || c.theirs == want || c.base == want).unwrap_or(false);
                        if known {
                            sha = want.to_string();
                        }
                    }
                }
                if sha.is_empty() {
                    self.mf_refuse(pid, Some(sid), msg.get("path"), "mfile-not-found", "deleted");
                    return;
                }
                let Some(buf) = self.mf_blobs(sid).get(&sha) else {
                    self.mf_refuse(pid, Some(sid), msg.get("path"), "mfile-not-found", "content missing on the server");
                    return;
                };
                // A reference copy with code stays with code-on sessions. commit_put flags it; one
                // that came back by a restore or merge, or was stored before the flag existed, is
                // read here (only in a code-off session, only for this one path).
                if v.reference && !allow_code && (e.code || mf::sqm_bytes_code(&buf)) {
                    self.mf_refuse(pid, Some(sid), msg.get("path"), "mfile-code-off", "this mission.sqm holds code and the session does not take code (allowInit off)");
                    return;
                }
                let n = 1usize.max(buf.len().div_ceil(mf::MFILE_CHUNK));
                let iv = msg.get("i");
                let i: i64 = if iv.is_int() { iv.as_int().unwrap_or(0) } else { 0 };
                if i < 0 || i as usize >= n {
                    let d = format!("i must be 0..{}", n - 1);
                    self.mf_refuse(pid, Some(sid), msg.get("path"), "mfile-bad-chunk", &d);
                    return;
                }
                let i = i as usize;
                let a = (i * mf::MFILE_CHUNK).min(buf.len());
                let b = ((i + 1) * mf::MFILE_CHUNK).min(buf.len());
                let f = Value::Obj(
                    obj("mfile.data")
                        .with("sessionId", sid)
                        .with("branch", branch.as_str())
                        .with("path", e.path.as_str())
                        .with("sha256", sha.as_str())
                        .with("size", buf.len())
                        .with("i", i)
                        .with("n", n)
                        .with("data", crate::crypto::base64(&buf[a..b])),
                );
                self.mf_send(pid, &f);
                return;
            }
            _ => {}
        }
        let clear_up = |c: &mut Core| {
            if let Some(p) = c.peers.get_mut(&pid) {
                p.mf_up = None;
            }
        };
        if !can_do(self.sess(sid).unwrap(), Some(&me), "edit") {
            clear_up(self);
            self.mf_refuse(pid, Some(sid), msg.get("path"), "mfile-denied", "writing mission files needs the edit permission");
            return;
        }
        let v = match mf::validate_path_value(msg.get("path")) {
            Ok(v) => v,
            Err(e) => {
                clear_up(self);
                self.mf_refuse(pid, Some(sid), msg.get("path"), e.error, &e.detail);
                return;
            }
        };
        if v.code && !allow_code {
            clear_up(self);
            self.mf_refuse(pid, Some(sid), msg.get("path"), "mfile-code-off", "code files need the session setting allowInit");
            return;
        }
        let who = self.mf_actor(sid, &me);
        let blobs = self.mf_blobs(sid);
        let r = if kind == "mfile.del" {
            let base = msg.str_of("baseSha").unwrap_or("").to_string();
            Ok(mf::commit_del(self.mf_of(sid), &branch, &mf::DelReq { path: &v.path, base_sha: &base, allow_code }, &who))
        } else if kind == "mfile.resolve" {
            let choice = json::js_string_or_empty(msg.get("choice"));
            mf::resolve_conflict(self.mf_of(sid), &blobs, &branch, &mf::ResolveReq { path: &v.path, choice: &choice, allow_code }, &who)
        } else {
            let (nv, iv, sv) = (msg.get("n"), msg.get("i"), msg.get("size"));
            let max_n = mf::MFILE_MAX_BYTES.div_ceil(mf::MFILE_CHUNK) as i64;
            let n = if nv.is_int() { nv.as_int().unwrap_or(0) } else { -1 };
            let i = if iv.is_int() { iv.as_int().unwrap_or(-1) } else { -1 };
            if n < 1 || n > max_n || i < 0 || i >= n {
                clear_up(self);
                let d = format!("i/n out of range (n <= {})", max_n);
                self.mf_refuse(pid, Some(sid), msg.get("path"), "mfile-bad-chunk", &d);
                return;
            }
            let size = if sv.is_int() { sv.as_int().unwrap_or(-1) } else { -1 };
            if size < 0 || size as usize > mf::MFILE_MAX_BYTES {
                clear_up(self);
                let d = format!("a file is at most {} bytes", mf::MFILE_MAX_BYTES);
                self.mf_refuse(pid, Some(sid), msg.get("path"), "mfile-too-large", &d);
                return;
            }
            let sha = msg.str_of("sha256").unwrap_or("").to_string();
            if !hex64(&sha) {
                clear_up(self);
                self.mf_refuse(pid, Some(sid), msg.get("path"), "mfile-bad-sha", "sha256: 64 lower-case hex");
                return;
            }
            let base_sha = msg.str_of("baseSha").filter(|s| hex64(s)).unwrap_or("").to_string();
            // Two caps: a cheap one on the text before it is decoded (base64 is 4/3 of the raw
            // size, so twice the chunk is roomy), then the real one on the decoded bytes.
            let data = match msg.get("data").as_str() {
                Some(d) if json::js_len(d) <= mf::MFILE_CHUNK * 2 => d.to_string(),
                _ => {
                    clear_up(self);
                    self.mf_refuse(pid, Some(sid), msg.get("path"), "mfile-bad-chunk", "data missing or too long");
                    return;
                }
            };
            let part = if msg.get("enc").as_str() == Some("utf8") { data.into_bytes() } else { crate::crypto::base64_decode_lenient(&data) };
            if part.len() > mf::MFILE_CHUNK {
                clear_up(self);
                let d = format!("a chunk is at most {} bytes", mf::MFILE_CHUNK);
                self.mf_refuse(pid, Some(sid), msg.get("path"), "mfile-bad-chunk", &d);
                return;
            }
            // The upload in flight lives on the peer, one per connection: a new i=0 replaces it,
            // any chunk out of order drops it, and the client starts over. The 60 s idle drop
            // reads `at`.
            let (n, i, size) = (n as usize, i as usize, size as usize);
            let p = self.peers.get_mut(&pid).unwrap();
            if i == 0 {
                p.mf_up = Some(MfUpload { key: v.key.clone(), path: v.path.clone(), sha: sha.clone(), size, base_sha, n, next: 0, parts: vec![], bytes: 0, at: now_ms() });
            }
            let ok = matches!(&p.mf_up, Some(up) if up.key == v.key && up.sha == sha && up.n == n && up.next == i);
            if !ok {
                p.mf_up = None;
                self.mf_refuse(pid, Some(sid), msg.get("path"), "mfile-bad-chunk", "chunks must arrive in order, one upload at a time (restart at i=0)");
                return;
            }
            let up = p.mf_up.as_mut().unwrap();
            up.bytes += part.len();
            up.parts.push(part);
            up.next += 1;
            up.at = now_ms();
            if up.bytes > up.size {
                p.mf_up = None;
                self.mf_refuse(pid, Some(sid), msg.get("path"), "mfile-bad-size", "more bytes than announced");
                return;
            }
            if i < n - 1 {
                let f = Value::Obj(obj("mfile.ack").with("sessionId", sid).with("path", v.path.as_str()).with("i", i).with("n", n));
                self.mf_send(pid, &f);
                return;
            }
            let up = p.mf_up.take().unwrap();
            let data: Vec<u8> = up.parts.concat();
            if data.len() != up.size {
                let d = format!("{} bytes, {} announced", data.len(), up.size);
                self.mf_refuse(pid, Some(sid), msg.get("path"), "mfile-bad-size", &d);
                return;
            }
            if mf::sha256(&data) != up.sha {
                self.mf_refuse(pid, Some(sid), msg.get("path"), "mfile-bad-sha", "content does not match sha256");
                return;
            }
            mf::commit_put(self.mf_of(sid), &blobs, &branch, &mf::PutReq { path: &v.path, data: &data, base_sha: &up.base_sha, allow_code }, &who)
        };
        let r = match r {
            Ok(r) => r,
            Err(e) => {
                self.mf_refuse(pid, Some(sid), msg.get("path"), "mfile-refused", &e.to_string());
                return;
            }
        };
        if !r.ok {
            let code = r.error.clone().unwrap_or_else(|| "mfile-refused".into());
            self.mf_refuse(pid, Some(sid), msg.get("path"), &code, r.detail.as_deref().unwrap_or(""));
            return;
        }
        if !r.changed.is_empty() {
            self.mf_save(sid);
        }
        let mut ack = obj("mfile.ack").with("sessionId", sid).with("path", v.path.as_str());
        if let Some(i) = msg.get_opt("i") {
            ack.set("i", i.clone());
        }
        if let Some(n) = msg.get_opt("n") {
            ack.set("n", n.clone());
        }
        ack.set("done", true.into());
        if let Some(rev) = r.rev {
            ack.set("rev", rev.into());
        }
        ack.set("sha256", r.sha256.clone().unwrap_or_default().into());
        if r.merged == Some(true) {
            ack.set("merged", true.into());
        }
        if r.conflicted == Some(true) {
            ack.set("conflicted", true.into());
        }
        if kind == "mfile.del" {
            ack.set("deleted", true.into());
        }
        self.mf_send(pid, &Value::Obj(ack));
        if !r.changed.is_empty() {
            self.mf_changed(sid, &branch, &r.changed);
            let label = format!(
                "{} {}{}{}",
                &kind[6..],
                v.path,
                if r.merged == Some(true) { " (merged)" } else { "" },
                if r.conflicted == Some(true) { " (CONFLICT)" } else { "" }
            );
            self.log_event("mfile", &label, sid, &me);
        }
    }
}
