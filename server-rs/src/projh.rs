//! Projects wired into the server (docs/PROJECTS.md): every session is the live room of a project
//! (`<data>/projects/<projectId>/`). This file: lifecycle and legacy migration, the `project` block,
//! commits, checkpoints, history frames, branches at a commit, and the commit-DAG merge. Replica
//! streams, objects, push and handoff are in `projr.rs`.

use crate::gitops;
use crate::json::{self, js_slice_to, Obj, Value};
use crate::limits::now_ms;
use crate::lobby::{can_do, is_privileged};
use crate::mfiles as mf;
use crate::project::{self as pj, Project, Ref};
use crate::server::{err_detail, err_frame, obj, Core, Task};
use crate::session::{Branch, MAIN};
use crate::snapshots;
use std::collections::HashSet;

/// Newest commits `snapshot.list` carries for a project; older ones page through commit.list.
pub const SNAPSHOT_LIST_COMMITS: usize = 50;

/// Kinds of docs/PROJECTS.md section 17 handled here and in projr.rs.
pub const PROJECT_KINDS: [&str; 16] = [
    "commit.create", "commit.list", "commit.get", "commit.diff", "commit.checkout", "checkpoint.list", "project.hello", "object.put", "object.get",
    "project.push", "replica.pull", "replica.meta.get", "replica.blob.get", "project.ready", "project.handoff", "project.took",
];

/// Writes refused while a project moves (`moving`) or after it moved or was superseded (`moved`).
pub const FROZEN_WRITES: [&str; 17] = [
    "op.submit", "commit.create", "commit.checkout", "snapshot.create", "snapshot.restore", "branch.create", "branch.delete", "branch.merge", "mission.replace",
    "session.revert", "project.push", "object.put", "mfile.put", "mfile.del", "mfile.resolve", "mfile.mission", "project.handoff",
];

pub fn clean_message(v: &Value) -> String {
    let s: String = v.as_str().unwrap_or("").chars().filter(|c| !c.is_control()).collect();
    js_slice_to(s.trim(), pj::MESSAGE_MAX).to_string()
}

/// 0.6 merge-preview rows carry raw `ours`/`theirs` (a whole entity, or a mission value): in a
/// code-off session the code in them is withheld, mission rows by key.
pub fn strip_legacy_conflicts(rows: &mut [Value]) {
    for r in rows.iter_mut() {
        if r.get("kind").as_str() == Some("mission") {
            let id = r.get("id").as_str().unwrap_or("").to_string();
            let (sec, key) = id.split_once('.').map(|(a, b)| (Some(a), b)).unwrap_or((None, id.as_str()));
            let mut hit = false;
            for side in ["base", "ours", "theirs"] {
                if let Some(v) = r.get_opt(side).cloned() {
                    if crate::protocol::mission_attr_code(sec, key, &v) {
                        r.set(side, Value::Null);
                        hit = true;
                    }
                }
            }
            if hit {
                // The human-readable line quotes both values: rebuild it without them.
                if r.get_opt("text").is_some() {
                    let res = s_of(r.get("resolution"));
                    r.set("text", format!("mission attribute {}: code withheld ({})", id, if res.is_empty() { "unresolved".to_string() } else { format!("kept {}", res) }).as_str());
                }
                r.set("codeWithheld", true);
            }
        } else if crate::protocol::strip_code(r) {
            if r.get_opt("text").is_some() {
                let id = s_of(r.get("id"));
                r.set("text", format!("entity {}: code withheld", id).as_str());
            }
            r.set("codeWithheld", true);
        }
    }
}

fn s_of(v: &Value) -> String {
    json::js_string_or_empty(v)
}

impl Core {
    pub fn proj(&self, sid: &str) -> Option<&Project> {
        self.sess(sid)?.project.as_deref()
    }

    pub fn proj_mut(&mut self, sid: &str) -> Option<&mut Project> {
        self.sess_mut(sid)?.project.as_deref_mut()
    }

    pub fn project_save_meta(&self, sid: &str) {
        if let (Some(p), Some(s)) = (self.proj(sid), self.sess(sid)) {
            p.save_meta(s.code.as_deref().unwrap_or(""));
        }
    }

    fn session_world(&self, sid: &str) -> String {
        self.sess(sid).map(|s| if !s.settings.world.is_empty() { s.settings.world.clone() } else { s.settings.map.clone() }).unwrap_or_default()
    }

    pub fn branch_world(&self, sid: &str, branch: &str) -> String {
        match self.proj(sid).and_then(|p| p.refs.get(branch)) {
            Some(r) if !r.world.is_empty() => r.world.clone(),
            _ => self.session_world(sid),
        }
    }

    /// A session created now is a new project (minted id, or EEM_PROJECT_ID when no project has it yet).
    pub fn project_new(&mut self, sid: &str, creator: &str) {
        if self.proj(sid).is_some() || self.file_log.routes.contains_key(sid) {
            return;
        }
        let want = std::env::var("EEM_PROJECT_ID").ok().filter(|p| pj::valid_project_id(p));
        let pid = match want {
            Some(p) if !self.o.data_dir.join("projects").join(&p).exists() => p,
            _ => pj::new_project_id(),
        };
        let dir = self.o.data_dir.join("projects").join(&pid);
        let mut p = Project::new(dir.clone(), &pid, sid, creator);
        let world = self.session_world(sid);
        p.world = world.clone();
        p.refs.set(MAIN, Ref { world, created_at: now_ms(), by: creator.to_string(), ..Default::default() });
        let _ = std::fs::create_dir_all(dir.join("objects"));
        self.file_log.routes.insert(sid.to_string(), dir);
        let code = self.sess(sid).and_then(|s| s.code.clone()).unwrap_or_default();
        p.save_meta(&code);
        p.save_refs();
        p.save_checkpoints();
        p.disk = Some(self.file_log.disk.clone());
        if let Some(s) = self.sess_mut(sid) {
            s.project = Some(Box::new(p));
        }
        self.log_event("project-create", &pid, sid, creator);
    }

    /// A 0.6 session on disk (`session-<sid>.*`, `snapshots-<sid>.json`, `mfiles-<sid>/`) becomes a
    /// project: files copied into the project folder, the originals renamed `*.migrated`.
    /// Returns true when a migration happened (the caller then imports the snapshots).
    /// Copies, never moves: if any copy fails the half-built folder is removed and the 0.6 files are
    /// untouched, so the next load simply tries again.
    pub fn project_migrate_legacy(&mut self, sid: &str) -> bool {
        if self.file_log.routes.contains_key(sid) {
            return false;
        }
        let fl = &self.file_log;
        let (log, meta, snaps, mfd) = (fl.legacy_file_for(sid), fl.legacy_meta_file_for(sid), fl.legacy_snap_file_for(sid), fl.legacy_mf_dir_for(sid));
        if !log.exists() && !meta.exists() {
            return false;
        }
        self.file_log.release(sid);
        let pid = pj::new_project_id();
        let dir = self.o.data_dir.join("projects").join(&pid);
        let copy = |from: &std::path::Path, to: &std::path::Path| -> bool {
            if !from.exists() {
                return true;
            }
            if let Some(d) = to.parent() {
                let _ = std::fs::create_dir_all(d);
            }
            std::fs::copy(from, to).is_ok()
        };
        let mut ok = std::fs::create_dir_all(dir.join("objects")).is_ok();
        ok &= copy(&log, &dir.join("log.jsonl"));
        ok &= copy(&meta, &dir.join("session.json"));
        ok &= copy(&snaps, &dir.join("snapshots.json"));
        ok &= copy(&mfd.join("index.json"), &dir.join("mfiles").join("index.json"));
        if let Ok(rd) = std::fs::read_dir(mfd.join("blobs")) {
            for e in rd.flatten() {
                let n = e.file_name().to_string_lossy().to_string();
                if pj::is_hex64(&n) {
                    ok &= copy(&e.path(), &pj::object_path(&dir, &n));
                }
            }
        }
        let host = std::fs::read_to_string(&meta).ok().and_then(|r| json::parse(&r).ok()).and_then(|m| m.str_of("hostId").map(String::from)).unwrap_or_default();
        let p = Project::new(dir.clone(), &pid, sid, &host);
        let code = std::fs::read_to_string(&meta).ok().and_then(|r| json::parse(&r).ok()).and_then(|m| m.str_of("code").map(String::from)).unwrap_or_default();
        p.save_meta(&code);
        if !ok {
            let _ = std::fs::remove_dir_all(&dir);
            crate::logging::warn("project.migrate_failed", Obj::new().with("sessionId", sid));
            return false;
        }
        for f in [&log, &meta, &snaps, &mfd] {
            if f.exists() {
                let _ = std::fs::rename(f, format!("{}.migrated", f.display()));
            }
        }
        self.file_log.routes.insert(sid.to_string(), dir);
        crate::logging::info("project.migrated", Obj::new().with("sessionId", sid).with("projectId", pid.as_str()));
        true
    }

    /// After a project session's meta and ops are in memory: the project folder, chains, refs.
    pub fn project_open(&mut self, sid: &str, migrated: bool) {
        let Some(dir) = self.file_log.routes.get(sid).cloned() else { return };
        let mut p = match Project::load(&dir, false) {
            Ok(p) => p,
            Err(e) => {
                crate::logging::warn("project.open_failed", Obj::new().with("sessionId", sid).with("detail", e.as_str()));
                return;
            }
        };
        if p.world.is_empty() {
            p.world = self.session_world(sid);
        }
        // A log line that is not exactly stringify(op), or an op the load dropped: the file is rewritten
        // canonically (the original kept as .bad-<ms>) so the chain is over the bytes on disk.
        let n_file = std::fs::read_to_string(dir.join("log.jsonl")).map(|t| t.lines().filter(|l| !l.is_empty()).count()).unwrap_or(0);
        let n_mem = self.sess(sid).map(|s| s.ops.len()).unwrap_or(0);
        if !self.file_log.last_canonical || n_file != n_mem {
            let lines: Vec<String> = self.sess(sid).unwrap().ops.iter().map(json::stringify).collect();
            self.file_log.rewrite_lines(sid, &lines);
        }
        {
            let s = self.sess(sid).unwrap();
            p.sync_chains(&s.ops);
            let names = s.branches.key_list();
            for n in names {
                if !p.refs.contains(&n) {
                    let b = s.branches.get(&n).unwrap();
                    let parent = if n == MAIN { String::new() } else if b.parent.is_empty() { MAIN.to_string() } else { b.parent.clone() };
                    p.refs.set(&n, Ref { parent, created_at: b.created_at, by: b.by.clone(), merged: b.merged, ..Default::default() });
                }
            }
        }
        let host = self.sess(sid).and_then(|s| s.host_id.clone()).unwrap_or_default();
        if p.claimant.is_empty() {
            p.claimant = host.clone();
        }
        if p.owner.is_empty() {
            p.owner = host;
        }
        let code = self.sess(sid).and_then(|s| s.code.clone()).unwrap_or_default();
        p.disk = Some(self.file_log.disk.clone());
        self.sess_mut(sid).unwrap().project = Some(Box::new(p));
        if migrated {
            self.project_import_snapshots(sid);
        }
        let p = self.proj(sid).unwrap();
        p.save_meta(&code);
        p.save_refs();
    }

    /// Migration: each named snapshot becomes a commit on main (kind import, parents in revision
    /// order), each server-made one a checkpoint.
    fn project_import_snapshots(&mut self, sid: &str) {
        let snaps: Vec<Value> = {
            let raw = std::fs::read_to_string(self.file_log.snap_file_for(sid)).ok().and_then(|r| json::parse(&r).ok());
            raw.and_then(|v| v.as_arr().cloned()).unwrap_or_default()
        };
        let mut snaps: Vec<Value> = snaps.into_iter().filter(|s| s.get("state").is_object_like() && s.get("revision").is_int()).collect();
        snaps.sort_by_key(|s| s.get("revision").as_int().unwrap_or(0));
        let world = self.session_world(sid);
        let mission = s_of(self.mission_file_of(sid).get("name"));
        let mut last = String::new();
        let mut last_rev = 0;
        for sn in snaps {
            let label = sn.str_of("label").unwrap_or("").to_string();
            let tree = pj::tree_of(&snapshots::as_state(sn.get("state")), &world);
            let table = self.legacy_files_table(sid, sn.get("files"));
            let p = self.proj(sid).unwrap();
            let (Ok(tid), Ok(fid)) = (p.put_object(pj::cjson(&tree).as_bytes()), p.put_object(pj::cjson(&table).as_bytes())) else { continue };
            let at = sn.get("createdAt").as_f64().unwrap_or_else(now_ms);
            let rev = sn.get("revision").as_int().unwrap_or(0);
            if snapshots::is_server_snapshot(&label) {
                let cp = Obj::new()
                    .with("id", format!("cp_{}", crate::sys::random_hex(8)))
                    .with("branch", MAIN)
                    .with("revision", rev)
                    .with("tree", tid)
                    .with("files", fid)
                    .with("label", if label.starts_with("pre-") || label.starts_with("test-") { label.as_str() } else { "auto" })
                    .with("at", at)
                    .with("by", "server");
                self.proj_mut(sid).unwrap().checkpoints.push(Value::Obj(cp));
                continue;
            }
            let mut c = Obj::new()
                .with("v", 1)
                .with("project", self.proj(sid).unwrap().id.as_str())
                .with("parents", Value::Arr(if last.is_empty() { vec![] } else { vec![Value::from(last.as_str())] }))
                .with("tree", tid)
                .with("files", fid)
                .with("world", world.as_str())
                .with("mission", mission.as_str())
                .with("branch", MAIN)
                .with("revision", 0)
                .with("chain", "")
                .with("author", sn.str_of("by").unwrap_or(""))
                .with("authorName", sn.str_of("byName").unwrap_or(""))
                .with("message", js_slice_to(&label, pj::MESSAGE_MAX))
                .with("kind", "import")
                .with("time", at);
            let id = pj::commit_id(&Value::Obj(c.clone()));
            c.set("id", id.as_str().into());
            if self.proj_mut(sid).unwrap().append_commit(Value::Obj(c)).is_ok() {
                last = id;
                last_rev = rev;
            }
        }
        let seq = self.sess(sid).map(|s| s.seq_at(MAIN, last_rev)).unwrap_or(0);
        let p = self.proj_mut(sid).unwrap();
        if !last.is_empty() {
            if let Some(r) = p.refs.get_mut(MAIN) {
                r.head = last.clone();
                r.base = last;
                r.head_seq = seq;
            }
        }
        p.save_checkpoints();
    }

    fn legacy_files_table(&mut self, sid: &str, files: &Value) -> Value {
        let blobs = self.mf_blobs(sid);
        let mut out = Obj::new();
        if let Some(o) = files.as_obj() {
            for (k, f) in o.iter() {
                let sha = s_of(f.get("sha256"));
                let size = blobs.get(&sha).map(|b| b.len()).unwrap_or(0);
                out.set(k, Value::Obj(Obj::new().with("path", f.get("path").clone()).with("sha256", sha).with("size", size)));
            }
        }
        Value::Obj(Obj::new().with("v", 1).with("files", out))
    }

    pub fn project_sync(&mut self, sid: &str) -> usize {
        let Some(s) = self.sessions.get_mut(sid) else { return 0 };
        let crate::session::Session { ops, project, .. } = s;
        match project.as_deref_mut() {
            Some(p) => p.sync_chains(ops),
            None => 0,
        }
    }

    /// (revision, chain) of the log head.
    pub fn project_head(&mut self, sid: &str) -> (i64, String) {
        self.project_sync(sid);
        let s = self.sess(sid).unwrap();
        (s.ops.last().map(crate::session::rev_of).unwrap_or(0), s.project.as_ref().map(|p| p.head_chain()).unwrap_or_default())
    }

    pub fn project_terrain(&self, sid: &str) -> Value {
        let world = self.branch_world(sid, MAIN);
        self.sess(sid).unwrap().terrain_info(&world)
    }

    /// `session.state.project` (section 17).
    pub fn project_block(&self, sid: &str, cid: &str) -> Option<Value> {
        self.proj(sid)?;
        let s = self.sess(sid)?;
        let (rev, chain) = (s.ops.last().map(crate::session::rev_of).unwrap_or(0), s.project.as_ref().map(|p| p.head_chain()).unwrap_or_default());
        let branch = self.branch_of_client(sid, Some(cid));
        let mf = self.mission_file_of(sid);
        let folder = format!("{}.{}", s_of(mf.get("name")), s_of(mf.get("world")));
        let terrain = self.project_terrain(sid);
        let p = self.proj(sid).unwrap();
        let head = p.refs.get(&branch).map(|r| r.head.clone()).unwrap_or_default();
        Some(Value::Obj(
            Obj::new()
                .with("id", p.id.as_str())
                .with("epoch", p.epoch)
                .with("claimant", p.claimant.as_str())
                .with("claimRank", p.claim_rank)
                .with("head", Obj::new().with("revision", rev).with("chain", chain))
                .with("commits", p.commits.len())
                .with("cchain", p.head_cchain())
                .with("branch", branch.as_str())
                .with("branchHead", if head.is_empty() { Value::Null } else { Value::from(head) })
                .with("terrain", terrain)
                .with("folder", folder),
        ))
    }

    /// The branch's live mission-file table (section 4), never mission.sqm or eem_reference/.
    pub fn file_table(&mut self, sid: &str, branch: &str) -> Value {
        let mut files = Obj::new();
        if self.mf_loaded(sid) {
            let ms = self.mf_of(sid);
            for e in mf::table_of(ms, branch).files.values() {
                let k = e.key.to_lowercase();
                if e.deleted || k == "mission.sqm" || k.starts_with("eem_reference/") || e.sha256.is_empty() {
                    continue;
                }
                files.set(&e.key, Value::Obj(Obj::new().with("path", e.path.as_str()).with("sha256", e.sha256.as_str()).with("size", e.size)));
            }
        }
        Value::Obj(Obj::new().with("v", 1).with("files", files))
    }

    /// Tree and file table of a branch's working state, stored as objects: (tree, tree id, table id).
    fn store_branch(&mut self, sid: &str, branch: &str) -> Option<(Value, String, String)> {
        let world = self.branch_world(sid, branch);
        let state = gitops::branch_state(self.sess(sid)?, branch);
        let tree = pj::tree_of(&state, &world);
        let table = self.file_table(sid, branch);
        let p = self.proj(sid)?;
        let tid = p.put_object(pj::cjson(&tree).as_bytes()).ok()?;
        let fid = p.put_object(pj::cjson(&table).as_bytes()).ok()?;
        Some((tree, tid, fid))
    }

    pub fn ops_since_head(&self, sid: &str, branch: &str) -> bool {
        let (Some(s), Some(p)) = (self.sess(sid), self.proj(sid)) else { return false };
        let seq = s.branches.get(branch).map(|b| b.seq).unwrap_or(0);
        let r = p.refs.get(branch);
        match r {
            Some(r) => seq > r.head_seq,
            None => seq > 0,
        }
    }

    fn name_of(&self, sid: &str, cid: &str) -> String {
        self.sess(sid).and_then(|s| s.clients.get(cid)).map(|c| c.name.clone()).filter(|n| !n.is_empty()).unwrap_or_else(|| cid.to_string())
    }

    /// Makes a commit of `branch` (section 5). Returns (commit, unchanged) or an error code.
    pub fn project_commit(&mut self, sid: &str, branch: &str, kind: &str, message: &str, author: &str, parents: Option<Vec<String>>) -> Result<(Value, bool), &'static str> {
        if self.proj(sid).is_none() {
            return Err("not-a-project");
        }
        let Some((_, tid, fid)) = self.store_branch(sid, branch) else { return Err("not-a-project") };
        let since = self.ops_since_head(sid, branch);
        let p = self.proj(sid).unwrap();
        let head = p.refs.get(branch).map(|r| r.head.clone()).unwrap_or_default();
        if parents.is_none() && kind != "merge" {
            if let Some(h) = p.commit(&head) {
                if !since && s_of(h.get("tree")) == tid && s_of(h.get("files")) == fid {
                    return Ok((h.clone(), true));
                }
            }
        }
        if p.commits.len() >= pj::MAX_COMMITS {
            return Err("commit-quota");
        }
        let parents = parents.unwrap_or_else(|| if head.is_empty() { vec![] } else { vec![head.clone()] });
        let (rev, chain) = self.project_head(sid);
        let world = self.branch_world(sid, branch);
        let mission = s_of(self.mission_file_of(sid).get("name"));
        let author_name = if author.starts_with("server") { String::new() } else { self.name_of(sid, author) };
        let p = self.proj(sid).unwrap();
        let mut c = Obj::new()
            .with("v", 1)
            .with("project", p.id.as_str())
            .with("parents", Value::Arr(parents.into_iter().map(Value::from).collect()))
            .with("tree", tid.as_str())
            .with("files", fid.as_str())
            .with("world", world.as_str())
            .with("mission", mission.as_str())
            .with("branch", branch)
            .with("revision", rev)
            .with("chain", if rev == 0 { String::new() } else { chain })
            .with("author", author)
            .with("authorName", author_name)
            .with("message", message)
            .with("kind", kind)
            .with("time", now_ms().floor());
        let id = pj::commit_id(&Value::Obj(c.clone()));
        c.set("id", id.as_str().into());
        let c = Value::Obj(c);
        let seq = self.sess(sid).unwrap().branches.get(branch).map(|b| (b.seq, b.head)).unwrap_or((0, 0));
        let p = self.proj_mut(sid).unwrap();
        if p.append_commit(c.clone()).is_err() {
            return Err("internal");
        }
        if !p.refs.contains(branch) {
            p.refs.set(branch, Ref::default());
        }
        // `base` stays what the branch started from: empty for a branch that started without a commit
        // (fresh session, fromRevision, migrated 0.6 branch); the merge then uses the op-lineage fork.
        let r = p.refs.get_mut(branch).unwrap();
        r.head = id.clone();
        r.head_seq = seq.0;
        r.revision = seq.1;
        r.world = world;
        p.save_refs();
        p.tick_due = true;
        let f = Value::Obj(obj("commit.new").with("sessionId", sid).with("commit", c.clone()));
        self.broadcast(sid, &f, None);
        self.log_event("commit", &format!("{} {} on {}: {}", kind, js_slice_to(&id, 12), branch, js_slice_to(message, 60)), sid, author);
        self.schedule_project_tick(sid);
        Ok((c, false))
    }

    /// Commits a branch's working ops if it has any (kind manual), e.g. before a merge or a branch.
    pub fn commit_pending(&mut self, sid: &str, branch: &str, message: &str, author: &str) {
        let none = self.proj(sid).and_then(|p| p.refs.get(branch)).map(|r| r.head.is_empty()).unwrap_or(true);
        if self.ops_since_head(sid, branch) || (none && self.sess(sid).and_then(|s| s.branches.get(branch)).map(|b| b.seq > 0 || b.base > 0).unwrap_or(false)) {
            let _ = self.project_commit(sid, branch, "manual", message, author, None);
        }
    }

    /// A checkpoint (section 5). `auto` obeys the gap and dedup rules; other labels only dedup
    /// against the newest checkpoint of the branch (which is then reused).
    pub fn project_checkpoint(&mut self, sid: &str, branch: &str, label: &str, by: &str) -> Option<Value> {
        self.proj(sid)?;
        let (_, tid, fid) = self.store_branch(sid, branch)?;
        let now = now_ms();
        let gap = self.o.checkpoint_gap_ms;
        let live = self.sess(sid).map(|s| snapshots::live_count(&gitops::branch_state(s, branch)) > 0).unwrap_or(false);
        let (rev, _) = self.project_head(sid);
        let p = self.proj_mut(sid).unwrap();
        let newest = p.checkpoints.iter().rev().find(|c| c.str_of("branch") == Some(branch)).cloned();
        if let Some(n) = &newest {
            if s_of(n.get("tree")) == tid && s_of(n.get("files")) == fid {
                return if label == "auto" { None } else { Some(n.clone()) };
            }
        }
        if label == "auto" {
            let head_tree = p.refs.get(branch).and_then(|r| p.commit(&r.head)).map(|c| s_of(c.get("tree"))).unwrap_or_default();
            if head_tree == tid || !live || now - p.auto_at.get(branch).copied().unwrap_or(0.0) < gap {
                return None;
            }
            p.auto_at.insert(branch.to_string(), now);
        }
        let cp = Value::Obj(
            Obj::new()
                .with("id", format!("cp_{}", crate::sys::random_hex(8)))
                .with("branch", branch)
                .with("revision", rev)
                .with("tree", tid)
                .with("files", fid)
                .with("label", label)
                .with("at", now.floor())
                .with("by", by),
        );
        p.checkpoints.push(cp.clone());
        let mine: Vec<usize> = p.checkpoints.iter().enumerate().filter(|(_, c)| c.str_of("branch") == Some(branch)).map(|(i, _)| i).collect();
        if mine.len() > pj::MAX_CHECKPOINTS {
            let drop: HashSet<usize> = mine[..mine.len() - pj::MAX_CHECKPOINTS].iter().copied().collect();
            let mut i = 0;
            p.checkpoints.retain(|_| {
                let keep = !drop.contains(&i);
                i += 1;
                keep
            });
        }
        p.save_checkpoints();
        Some(cp)
    }

    /// After ops were appended: chains, automatic checkpoints every N ops of a branch, replica.tick.
    pub fn project_after_ops(&mut self, sid: &str) {
        let before = self.proj(sid).map(|p| p.chains.len()).unwrap_or(0);
        let n = self.project_sync(sid);
        if n == 0 {
            return;
        }
        let every = self.o.checkpoint_every_ops.max(1);
        let due: Vec<String> = {
            let s = self.sess(sid).unwrap();
            let mut v: Vec<String> = Vec::new();
            for op in &s.ops[before.min(s.ops.len())..] {
                let seq = op.get("seq").as_int().unwrap_or(0);
                let b = crate::session::branch_of(op).to_string();
                if seq > 0 && seq % every == 0 && !v.contains(&b) {
                    v.push(b);
                }
            }
            v
        };
        for b in due {
            self.project_checkpoint(sid, &b, "auto", "server");
        }
        if let Some(p) = self.proj_mut(sid) {
            p.tick_due = true;
        }
        self.schedule_project_tick(sid);
    }

    pub fn schedule_project_tick(&mut self, sid: &str) {
        let Some(p) = self.proj_mut(sid) else { return };
        if p.tick_at > 0.0 {
            return;
        }
        let at = now_ms();
        p.tick_at = at;
        let last = p.roster_at.max(0.0);
        let _ = last;
        self.schedule(1000.0, Task::ProjectTick(sid.to_string()));
    }

    /// A commit or a checkpoint as a legacy snapshot row, for snapshot.restore / commit.checkout.
    pub fn snapshot_of_point(&mut self, sid: &str, id: &str) -> Option<Value> {
        let p = self.proj(sid)?;
        let (row, label, rev, at) = if let Some(c) = p.commit(id) {
            (c.clone(), s_of(c.get("message")), c.get("revision").as_int().unwrap_or(0), c.get("time").clone())
        } else {
            let cp = p.checkpoints.iter().find(|c| c.str_of("id") == Some(id))?.clone();
            let l = s_of(cp.get("label"));
            let r = cp.get("revision").as_int().unwrap_or(0);
            let at = cp.get("at").clone();
            (cp, l, r, at)
        };
        let tree = p.get_json(&s_of(row.get("tree")))?;
        let table = p.get_json(&s_of(row.get("files"))).unwrap_or(Value::Null);
        let state = pj::state_of_tree(&tree);
        let mut files = Obj::new();
        if let Some(fs) = table.get("files").as_obj() {
            for (k, f) in fs.iter() {
                files.set(k, Value::Obj(Obj::new().with("path", f.get("path").clone()).with("sha256", f.get("sha256").clone())));
            }
        }
        let digest = snapshots::digest_state(&state, None);
        Some(Value::Obj(
            Obj::new()
                .with("sessionId", sid)
                .with("id", id)
                .with("revision", rev)
                .with("createdAt", at)
                .with("label", label)
                .with("digest", digest)
                .with("state", state)
                .with("files", files),
        ))
    }

    /// Whether writes are frozen by a handoff: Some("moving") or Some("moved").
    pub fn frozen_code(&self, sid: &str) -> Option<&'static str> {
        let p = self.proj(sid)?;
        if p.moved.is_some() {
            Some("moved")
        } else if p.moving.is_some() {
            Some("moving")
        } else {
            None
        }
    }

    pub fn handle_project(&mut self, pid: u64, msg: &Value, kind: &str) {
        match kind {
            "commit.create" => self.on_commit_create(pid, msg),
            "commit.list" => self.on_commit_list(pid, msg),
            "commit.get" => self.on_commit_get(pid, msg),
            "commit.diff" => self.on_commit_diff(pid, msg),
            "commit.checkout" => self.on_commit_checkout(pid, msg),
            "checkpoint.list" => self.on_checkpoint_list(pid, msg),
            _ => self.handle_project_more(pid, msg, kind),
        }
    }

    /// (sid, me) of a project frame; answers the error otherwise.
    pub fn project_scoped(&mut self, pid: u64, msg: &Value) -> Option<(String, String)> {
        let (sid, me) = self.scoped(pid, msg)?;
        if self.proj(&sid).is_none() {
            self.send(pid, err_detail("not-a-project", "this session has no project"));
            return None;
        }
        Some((sid, me))
    }

    fn on_commit_create(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.project_scoped(pid, msg) else { return };
        // The rate check comes first and counts unchanged answers too (section 5): every call
        // builds and stores a tree, so a member hammering the button costs one build per gap.
        let gap = self.o.commit_min_gap_ms;
        let now = now_ms();
        let last = self.proj(&sid).unwrap().commit_at.get(&me).copied().unwrap_or(f64::NEG_INFINITY);
        if now - last < gap {
            return self.send(pid, err_detail("rate-limited", &format!("one commit every {} ms", gap)));
        }
        if !can_do(self.sess(&sid).unwrap(), Some(&me), "save") {
            return self.send(pid, err_detail("op-denied", "save"));
        }
        self.proj_mut(&sid).unwrap().commit_at.insert(me.clone(), now);
        let branch = match msg.get("branch").as_str() {
            Some(b) if self.sess(&sid).unwrap().branches.contains(b) => b.to_string(),
            Some(b) if !b.is_empty() => return self.send(pid, err_detail("unknown-branch", b)),
            _ => self.branch_of_client(&sid, Some(&me)),
        };
        if !self.may_write_branch(&sid, &me, &branch) {
            return self.send(pid, err_detail("branch-readonly", &branch));
        }
        let message = clean_message(msg.get("message"));
        let message = if message.is_empty() { "Version".to_string() } else { message };
        match self.project_commit(&sid, &branch, "manual", &message, &me, None) {
            Ok((c, unchanged)) => {
                let mut f = obj("commit.created").with("sessionId", sid.as_str()).with("commit", c);
                if unchanged {
                    f.set("unchanged", true.into());
                }
                self.reply(pid, f);
            }
            Err(code) => self.send(pid, err_frame(code)),
        }
    }

    /// Legacy snapshot.create: also a commit (a client never fills the checkpoint ring).
    pub fn commit_from_snapshot_create(&mut self, sid: &str, me: &str, label: &Value) {
        if self.proj(sid).is_none() {
            return;
        }
        let gap = self.o.commit_min_gap_ms;
        let now = now_ms();
        let last = self.proj(sid).unwrap().commit_at.get(me).copied().unwrap_or(f64::NEG_INFINITY);
        if now - last < gap {
            return;
        }
        self.proj_mut(sid).unwrap().commit_at.insert(me.to_string(), now);
        let raw = clean_message(label);
        let message = if raw.is_empty() || raw == "auto" || raw == "auto-save" { "Version".to_string() } else { raw };
        let branch = self.branch_of_client(sid, Some(me));
        if self.may_write_branch(sid, me, &branch) {
            let _ = self.project_commit(sid, &branch, "manual", &message, me, None);
        }
    }

    /// Personal branches take writes from their owner, the host and admins only.
    pub fn may_write_branch(&self, sid: &str, me: &str, branch: &str) -> bool {
        let (Some(s), Some(p)) = (self.sess(sid), self.proj(sid)) else { return true };
        match p.refs.get(branch) {
            Some(r) if r.personal && r.owner != me => is_privileged(s, Some(me)),
            _ => true,
        }
    }

    /// 1 per second per member on average, a burst of 10 (section 14 says 1 per second; tests and
    /// the console read a few trees in a row).
    fn history_rate_ok(&mut self, sid: &str, me: &str) -> bool {
        let now = now_ms();
        let p = self.proj_mut(sid).unwrap();
        let (tokens, at) = p.get_bucket.get(me).copied().unwrap_or((10.0, now));
        let t = (tokens + (now - at) / 1000.0).min(10.0);
        if t < 1.0 {
            p.get_bucket.insert(me.to_string(), (t, now));
            return false;
        }
        p.get_bucket.insert(me.to_string(), (t - 1.0, now));
        true
    }

    fn on_commit_list(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.project_scoped(pid, msg) else { return };
        let all = msg.get("all").as_bool() == Some(true);
        let branch = match msg.get("branch").as_str().filter(|b| !b.is_empty()) {
            Some(b) => b.to_string(),
            None => self.branch_of_client(&sid, Some(&me)),
        };
        let limit = msg.get("limit").as_int().filter(|n| (1..=200).contains(n)).unwrap_or(50) as usize;
        let p = self.proj(&sid).unwrap();
        let mut idx: Vec<usize> = if all {
            (0..p.commits.len()).rev().collect()
        } else {
            match p.refs.get(&branch) {
                Some(r) => p.reachable(&r.head),
                None => return self.send(pid, err_detail("unknown-branch", &branch)),
            }
        };
        if let Some(b) = msg.get("before").as_str().and_then(|b| p.index.get(b)) {
            idx.retain(|i| i < b);
        }
        let more = idx.len() > limit;
        let commits: Vec<Value> = idx.into_iter().take(limit).map(|i| p.commits[i].clone()).collect();
        let f = obj("commit.list.state").with("sessionId", sid.as_str()).with("branch", if all { Value::Null } else { Value::from(branch) }).with("commits", Value::Arr(commits)).with("more", more);
        self.reply(pid, f);
    }

    fn on_commit_get(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.project_scoped(pid, msg) else { return };
        let id = s_of(msg.get("id"));
        let part = msg.get("part").as_str().unwrap_or("commit").to_string();
        let Some(c) = self.proj(&sid).unwrap().commit(&id).cloned() else { return self.send(pid, err_frame("unknown-commit")) };
        if !self.history_rate_ok(&sid, &me) {
            return self.send(pid, err_detail("rate-limited", "commit.get"));
        }
        let data = match part.as_str() {
            "tree" | "files" => match self.proj(&sid).unwrap().get_json(&s_of(c.get(&part))) {
                Some(d) => d,
                None => return self.send(pid, err_frame("unknown-object")),
            },
            "commit" => c,
            _ => return self.send(pid, err_detail("bad-args", "part")),
        };
        let f = obj("commit.data").with("sessionId", sid.as_str()).with("id", id).with("part", part).with("data", data);
        self.reply(pid, f);
    }

    /// A commit id, "head" (the caller's branch head) or a checkpoint id: (tree, table).
    fn point_tree(&mut self, sid: &str, me: &str, id: &str) -> Option<Value> {
        let p = self.proj(sid)?;
        let id = if id == "head" {
            let b = self.branch_of_client(sid, Some(me));
            self.proj(sid)?.refs.get(&b)?.head.clone()
        } else {
            id.to_string()
        };
        let row = p.commit(&id).cloned().or_else(|| p.checkpoints.iter().find(|c| c.str_of("id") == Some(id.as_str())).cloned())?;
        p.get_json(&s_of(row.get("tree")))
    }

    fn on_commit_diff(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.project_scoped(pid, msg) else { return };
        let (from, to) = (s_of(msg.get("from")), s_of(msg.get("to")));
        let (Some(a), Some(b)) = (self.point_tree(&sid, &me, &from), self.point_tree(&sid, &me, &to)) else { return self.send(pid, err_frame("unknown-commit")) };
        if !self.history_rate_ok(&sid, &me) {
            return self.send(pid, err_detail("rate-limited", "commit.diff"));
        }
        let mut d = gitops::diff_states(&pj::state_of_tree(&a), &pj::state_of_tree(&b));
        let lines: Vec<Value> = gitops::describe_diff(&d, 0).into_iter().map(Value::from).collect();
        gitops::enrich_diff(&mut d);
        let counts = d.get("counts").clone();
        let f = obj("commit.diffState").with("sessionId", sid.as_str()).with("from", from).with("to", to).with("diff", d).with("counts", counts).with("lines", Value::Arr(lines));
        self.reply(pid, f);
    }

    /// What `snapshot.list` adds for a project (docs/PROJECTS.md section 5): the branch's newest
    /// commits, rows as in `commit.list.state`, then its checkpoints as in `checkpoint.list.state`.
    /// None outside a project. `more`: older commits exist past the cap (commit.list pages them).
    pub fn snapshot_list_points(&self, sid: &str, branch: &str) -> Option<(Vec<Value>, bool, Vec<Value>)> {
        let p = self.proj(sid)?;
        let idx = p.refs.get(branch).map(|r| p.reachable(&r.head)).unwrap_or_default();
        let more = idx.len() > SNAPSHOT_LIST_COMMITS;
        let commits = idx.into_iter().take(SNAPSHOT_LIST_COMMITS).map(|i| p.commits[i].clone()).collect();
        let checkpoints = p.checkpoints.iter().filter(|c| c.str_of("branch") == Some(branch)).cloned().collect();
        Some((commits, more, checkpoints))
    }

    fn on_checkpoint_list(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.project_scoped(pid, msg) else { return };
        let branch = match msg.get("branch").as_str().filter(|b| !b.is_empty()) {
            Some(b) => b.to_string(),
            None => self.branch_of_client(&sid, Some(&me)),
        };
        let list: Vec<Value> = self.proj(&sid).unwrap().checkpoints.iter().filter(|c| c.str_of("branch") == Some(branch.as_str())).cloned().collect();
        let f = obj("checkpoint.list.state").with("sessionId", sid.as_str()).with("branch", branch).with("checkpoints", Value::Arr(list));
        self.reply(pid, f);
    }

    fn on_commit_checkout(&mut self, pid: u64, msg: &Value) {
        let Some((sid, me)) = self.project_scoped(pid, msg) else { return };
        let id = s_of(msg.get("id"));
        if self.proj(&sid).unwrap().commit(&id).is_none() {
            return self.send(pid, err_frame("unknown-commit"));
        }
        if msg.get("mode").as_str() == Some("branch") {
            let mut m = msg.clone();
            m.set("at", id.as_str());
            if !m.get("name").is_str() {
                m.set("name", format!("at-{}", js_slice_to(&id, 8)));
            }
            return self.on_branch_create_at(pid, &sid, &me, &m);
        }
        let Some(snap) = self.snapshot_of_point(&sid, &id) else { return self.send(pid, err_frame("unknown-object")) };
        let rev = self.sess(&sid).unwrap().revision;
        let f = obj("snapshot.state").with("sessionId", sid.as_str()).with("revision", rev).with("snapshot", snap).with("restore", true).with("mode", "local").with("commit", id);
        self.reply(pid, f);
    }

    /// branch.create { at } / commit.checkout { mode: "branch" }.
    pub fn on_branch_create_at(&mut self, pid: u64, sid: &str, me: &str, msg: &Value) {
        let s = self.sess(sid).unwrap();
        if !can_do(s, Some(me), "edit") {
            return self.fail(pid, "op-denied", "branching needs edit");
        }
        if !gitops::valid_branch_name(msg.get("name")) {
            return self.fail(pid, "bad-branch-name", &s_of(msg.get("name")));
        }
        let name = s_of(msg.get("name"));
        if s.branches.contains(&name) || s.deleted_branches.contains(&name) {
            return self.fail(pid, "branch-exists", &name);
        }
        let personal = msg.get("personal").as_bool() == Some(true);
        if let Err(code) = self.branch_limits(sid, me, personal) {
            return self.fail(pid, code, "");
        }
        let at = s_of(msg.get("at"));
        if let Err(code) = self.branch_at_commit(sid, &name, &at, me, personal) {
            return self.fail(pid, code, &at);
        }
        self.log_event("branch-create", &format!("{} at {}", name, js_slice_to(&at, 12)), sid, me);
        let st = gitops::branch_state(self.sess(sid).unwrap(), &name);
        let b = self.sess(sid).unwrap().branches.get(&name).cloned().unwrap_or_default();
        let f = obj("branch.state")
            .with("sessionId", sid)
            .with("branch", name.as_str())
            .with("state", st)
            .with("base", b.base)
            .with("parent", b.parent.as_str())
            .with("revision", b.head)
            .with("seq", b.seq)
            .with("created", true)
            .with("head", at.as_str());
        self.reply(pid, f);
        self.send_branch_lists(sid, Some(pid));
    }

    /// At most 64 branches per project, 4 personal per member.
    pub fn branch_limits(&self, sid: &str, me: &str, personal: bool) -> Result<(), &'static str> {
        let s = self.sess(sid).unwrap();
        if s.branches.len() >= crate::server::MAX_BRANCHES {
            return Err("too-many-branches");
        }
        if personal {
            let mine = self.proj(sid).map(|p| p.refs.values().filter(|r| r.personal && r.owner == me).count()).unwrap_or(0);
            if mine >= pj::MAX_PERSONAL {
                return Err("too-many-branches");
            }
        }
        Ok(())
    }

    /// A new branch whose head is commit `at`: its lineage starts at the nearest ancestor commit the
    /// op log reproduces, then the ops that reach `at`'s tree and files are appended (synth).
    pub fn branch_at_commit(&mut self, sid: &str, name: &str, at: &str, by: &str, personal: bool) -> Result<(), &'static str> {
        let p = self.proj(sid).ok_or("not-a-project")?;
        let c = p.commit(at).cloned().ok_or("unknown-commit")?;
        let tree = p.get_json(&s_of(c.get("tree"))).ok_or("unknown-object")?;
        let table = p.get_json(&s_of(c.get("files"))).unwrap_or(Value::Null);
        // Nearest reproducible ancestor. Each candidate costs a fold of the log, so only the 64
        // newest reachable commits are tried; past them the branch starts at main's head and the
        // synth ops below do the rest.
        let mut base: Option<(String, i64)> = None;
        {
            let s = self.sess(sid).unwrap();
            let mut order = p.reachable(at);
            order.truncate(64);
            for i in order {
                let x = &p.commits[i];
                let (b, r) = (s_of(x.get("branch")), x.get("revision").as_int().unwrap_or(0));
                if r <= 0 || !s.branches.contains(&b) {
                    continue;
                }
                let Some(st) = snapshots::fold_to_revision(s, r, Some(&b)) else { continue };
                if pj::sha_hex(pj::cjson(&pj::tree_of(&st, &s_of(x.get("world")))).as_bytes()) == s_of(x.get("tree")) {
                    base = Some((b, r));
                    break;
                }
            }
        }
        let (parent, from) = base.unwrap_or_else(|| (MAIN.to_string(), self.sess(sid).unwrap().branches.get(MAIN).map(|b| b.head).unwrap_or(0)));
        let s = self.sess(sid).unwrap();
        let sync_seq = Some(s.seq_at(&parent, from));
        let b = Branch { name: name.to_string(), sync_seq, base: from, parent: parent.clone(), head: from, seq: 0, merged: false, created_at: now_ms(), by: by.to_string(), ..Default::default() };
        self.sess_mut(sid).unwrap().branches.set(name, b);
        if self.mf_loaded(sid) {
            mf::fork_table(self.mf_of(sid), &parent, name);
        }
        let world = s_of(c.get("world"));
        {
            let p = self.proj_mut(sid).unwrap();
            p.refs.set(name, Ref { head: at.to_string(), base: at.to_string(), parent: parent.clone(), owner: if personal { by.to_string() } else { String::new() }, personal, created_at: now_ms(), by: by.to_string(), world, ..Default::default() });
        }
        self.bring_branch_to(sid, name, by, &tree, &table);
        let seq = self.sess(sid).unwrap().branches.get(name).map(|b| (b.seq, b.head)).unwrap_or((0, 0));
        let p = self.proj_mut(sid).unwrap();
        if let Some(r) = p.refs.get_mut(name) {
            r.head_seq = seq.0;
            r.revision = seq.1;
        }
        p.save_refs();
        self.persist_meta(sid);
        Ok(())
    }

    /// Appends the ops (and file versions) that turn a branch's working state into `tree`/`table`;
    /// members on the branch receive them. Returns the number of ops applied.
    pub fn bring_branch_to(&mut self, sid: &str, branch: &str, by: &str, tree: &Value, table: &Value) -> usize {
        let cur = gitops::branch_state(self.sess(sid).unwrap(), branch);
        let target = pj::state_of_tree(tree);
        let mut ops = gitops::revert_ops(&cur, &target);
        // Fields the 0.6 replay does not carry (group, mod, waypoint order): the entity is re-created.
        let (ce, te) = (snapshots::as_state(&cur), target.clone());
        if let Some(t) = te.get("entities").as_obj() {
            for (id, e) in t.iter() {
                let c = ce.get("entities").get(id);
                if !c.is_obj() || c.get("deleted").truthy() {
                    continue;
                }
                let differs = ["group", "mod", "wpIndex", "waypointType"].iter().any(|k| c.get_opt(k) != e.get_opt(k));
                if differs {
                    let mut op = Obj::new().with("operationId", format!("op_prj_{}", crate::sys::random_hex(8))).with("clientId", by).with("sessionId", "").with("revision", 0).with("entityId", id.as_str()).with("type", "entity.create").with("timestamp", now_ms());
                    op.set("payload", Value::Obj(gitops::entity_payload_of(e)));
                    ops.push(Value::Obj(op));
                }
            }
        }
        let applied = self.submit_synth(sid, by, branch, ops);
        if applied.len() > gitops::MERGE_BROADCAST_MAX {
            let f = Value::Obj(self.resync_frame(sid).with("reason", "merge"));
            self.broadcast_branch(sid, &f, branch, None);
        } else {
            for o in &applied {
                let f = self.op_frame(sid, o);
                self.broadcast_branch(sid, &f, branch, None);
            }
        }
        if table.is_obj() {
            let mut want = Obj::new();
            if let Some(fs) = table.get("files").as_obj() {
                for (k, f) in fs.iter() {
                    want.set(k, Value::Obj(Obj::new().with("path", f.get("path").clone()).with("sha256", f.get("sha256").clone())));
                }
            }
            if !want.is_empty() || self.mf_loaded(sid) {
                let blobs = self.mf_blobs(sid);
                let actor = self.mf_actor(sid, by);
                let allow = self.sess(sid).unwrap().settings.allow_init;
                let rs = mf::restore_table(self.mf_of(sid), &blobs, branch, &Value::Obj(want), &actor, allow);
                if !rs.changed.is_empty() {
                    self.mf_save(sid);
                    self.mf_manifest_to_branch(sid, branch);
                }
            }
        }
        self.project_after_ops(sid);
        applied.len()
    }

    /// The tree of a commit id ("" = the empty tree of `world`).
    fn tree_of_commit(&self, sid: &str, id: &str, world: &str) -> Option<Value> {
        if id.is_empty() {
            return Some(pj::empty_tree(world));
        }
        let p = self.proj(sid)?;
        p.get_json(&s_of(p.commit(id)?.get("tree")))
    }

    fn table_of_commit(&self, sid: &str, id: &str) -> Value {
        self.proj(sid).and_then(|p| p.commit(id).and_then(|c| p.get_json(&s_of(c.get("files"))))).unwrap_or(Value::Null)
    }

    /// branch.merge for a client with the `projects` cap (section 7).
    pub fn project_merge(&mut self, pid: u64, sid: &str, me: &str, msg: &Value) {
        let from = match msg.get("from").as_str() {
            Some(f) if !f.is_empty() => f.to_string(),
            _ => s_of(msg.get("name")),
        };
        let into = match msg.get("into").as_str() {
            Some(i) if !i.is_empty() => i.to_string(),
            _ => MAIN.to_string(),
        };
        let s = self.sess(sid).unwrap();
        for b in [&from, &into] {
            if !s.branches.contains(b) {
                return self.fail(pid, "unknown-branch", b);
            }
        }
        if from == into {
            return self.fail(pid, "bad-merge", "cannot merge a branch into itself");
        }
        // Rights: into main, host or admin only; into a personal branch, its owner, host or admin;
        // into a shared branch, any editor.
        let privileged = is_privileged(s, Some(me));
        let into_ref = self.proj(sid).unwrap().refs.get(&into).cloned().unwrap_or_default();
        let allowed = privileged || (into != MAIN && can_do(s, Some(me), "edit") && (!into_ref.personal || into_ref.owner == me));
        if !allowed {
            let d = if into == MAIN { "merging into main is host/admin only" } else { "merging into a personal branch is for its owner or host/admin" };
            return self.fail(pid, "role-denied", d);
        }
        let dry = msg.get("dryRun").as_bool() == Some(true);
        let force = msg.get("force").as_bool() == Some(true);
        let strategy = match msg.get("strategy").as_str() {
            Some("ours") => "ours",
            Some("theirs") => "theirs",
            _ => "fail",
        };
        let (wf, wi) = (self.branch_world(sid, &from), self.branch_world(sid, &into));
        if !force && !wf.eq_ignore_ascii_case(&wi) {
            return self.fail(pid, "merge-world-mismatch", &format!("{} is on {}, {} on {}", from, wf, into, wi));
        }
        let started = now_ms();
        if !dry {
            self.commit_pending(sid, &into, "before merge", me);
            self.commit_pending(sid, &from, "before merge", me);
        }
        let p = self.proj(sid).unwrap();
        let a = p.refs.get(&into).map(|r| r.head.clone()).unwrap_or_default();
        let b = p.refs.get(&from).map(|r| r.head.clone()).unwrap_or_default();
        let (kind, cands) = if a.is_empty() || b.is_empty() { ("none", vec![]) } else { p.merge_bases(&a, &b) };
        // A side that never started from a commit (fresh session, fromRevision, migrated 0.6 branch)
        // has no commit in common with the other: its op-lineage fork point is the base instead
        // (kind "fork", additive). Two histories that both started from commits and share none are
        // unrelated.
        let unrooted = |n: &str, h: &str| h.is_empty() || (n != MAIN && p.refs.get(n).map(|r| r.base.is_empty()).unwrap_or(true));
        let fork = kind == "none" && (unrooted(&from, &b) || unrooted(&into, &a));
        if kind == "none" && !fork && !force {
            return self.fail(pid, "unrelated-histories", &format!("{} and {} share no commit", from, into));
        }
        let mut base_v = Obj::new().with("kind", if fork { "fork" } else { kind });
        if kind == "commit" {
            base_v.set("commit", cands[0].as_str().into());
        }
        base_v.set("candidates", Value::Arr(cands.iter().map(|c| Value::from(c.as_str())).collect()));
        let fork_tree = if fork {
            let s = self.sess(sid).unwrap();
            let (anc, mrev) = gitops::merge_base(s, &from, &into);
            base_v.set("fork", Value::Obj(Obj::new().with("branch", anc.as_str()).with("revision", mrev.map(Value::from).unwrap_or(Value::Null))));
            Some(pj::tree_of(&snapshots::fold_ops(snapshots::lineage_ops(s, &anc, mrev).iter(), 0), &wi))
        } else {
            None
        };
        let up_to_date = !b.is_empty() && p.is_ancestor(&b, &a) && !(dry && self.ops_since_head(sid, &from));
        let fast_forward = !up_to_date && p.is_ancestor(&a, &b);
        let world = wi.clone();
        // Trees: base (commit, virtual or empty), ours and theirs (working states for a dry run).
        let base_tree = match kind {
            "commit" => self.tree_of_commit(sid, &cands[0], &world),
            "virtual" => {
                let mut t = self.tree_of_commit(sid, &cands[0], &world);
                for c in &cands[1..] {
                    let (Some(acc), Some(next)) = (t.clone(), self.tree_of_commit(sid, c, &world)) else { break };
                    let inner = self.proj(sid).unwrap().merge_bases(&cands[0], c);
                    let ib = if inner.0 == "commit" { self.tree_of_commit(sid, &inner.1[0], &world) } else { Some(pj::empty_tree(&world)) };
                    t = Some(pj::merge_trees(&ib.unwrap_or_else(|| pj::empty_tree(&world)), &acc, &next, "ours", &pj::Resolve3::default(), &world).tree);
                }
                t
            }
            _ => Some(fork_tree.unwrap_or_else(|| pj::empty_tree(&world))),
        };
        let Some(base_tree) = base_tree else { return self.send(pid, err_frame("unknown-object")) };
        let ours = pj::tree_of(&gitops::branch_state(self.sess(sid).unwrap(), &into), &wi);
        let theirs = pj::tree_of(&gitops::branch_state(self.sess(sid).unwrap(), &from), &wf);
        let size = pj::merge_size(&base_tree, &ours, &theirs);
        if size > gitops::MERGE_MAX_ENTITIES {
            return self.fail(pid, "merge-too-large", &format!("{} entities, at most {} in one merge", size, gitops::MERGE_MAX_ENTITIES));
        }
        let resolve = pj::parse_resolve(msg.get("resolve"));
        let mut tm = pj::merge_trees(&base_tree, &ours, &theirs, strategy, &resolve, &world);
        // "Nothing was applied" is about ops: the "before merge" commits above are already made, and
        // they stay (history only grows).
        if now_ms() - started > gitops::MERGE_BUDGET_MS {
            return self.fail(pid, "merge-too-slow", &format!("over {} ms; nothing was applied", gitops::MERGE_BUDGET_MS));
        }
        let code_off = !self.sess(sid).unwrap().settings.allow_init;
        if code_off {
            pj::strip_conflict_code(&mut tm.conflicts);
        }
        let total = tm.conflicts.len();
        let shown: Vec<Value> = tm.conflicts.iter().take(gitops::MERGE_CONFLICTS_SHOWN).cloned().collect();
        let summary = if total == 0 { "no conflicts".to_string() } else { format!("{} conflict(s), {} unresolved", total, tm.unresolved) };
        let head_frame = |k: &str| {
            obj(k)
                .with("sessionId", sid)
                .with("from", from.as_str())
                .with("into", into.as_str())
                .with("branch", from.as_str())
                .with("base", Value::Obj(base_v.clone()))
                .with("conflicts", Value::Arr(shown.clone()))
                .with("conflictsTotal", total)
                .with("conflictsTruncated", total > gitops::MERGE_CONFLICTS_SHOWN)
                .with("summary", summary.as_str())
                .with("strategy", strategy)
        };
        if up_to_date {
            let f = head_frame("branch.merged").with("upToDate", true).with("fastForward", false).with("applied", 0).with("dryRun", dry);
            return self.reply(pid, f);
        }
        if tm.unresolved > 0 && !dry {
            let f = head_frame("branch.mergeFailed").with("unresolved", tm.unresolved);
            self.reply(pid, f);
            self.log_event("branch-merge", &format!("{} -> {} FAILED: {} conflicts", from, into, total), sid, me);
            return;
        }
        let dropped = Value::Arr(tm.dropped.clone());
        if dry {
            let mut d = gitops::diff_states(&pj::state_of_tree(&ours), &pj::state_of_tree(&tm.tree));
            let lines: Vec<Value> = gitops::describe_diff(&d, 0).into_iter().map(Value::from).collect();
            gitops::enrich_diff(&mut d);
            let mut f = head_frame("branch.merged").with("dryRun", true).with("fastForward", fast_forward).with("applied", 0).with("unresolved", tm.unresolved).with("counts", d.get("counts").clone()).with("lines", Value::Arr(lines)).with("diff", d).with("droppedConnections", dropped);
            if code_off {
                let mut v = Value::Obj(std::mem::take(&mut f));
                crate::protocol::strip_code(&mut v);
                f = v.as_obj().cloned().unwrap_or_default();
            }
            return self.reply(pid, f);
        }
        self.project_checkpoint(sid, &into, "pre-merge", me);
        let mut file_conflicts: Vec<Value> = Vec::new();
        let applied = self.bring_branch_to(sid, &into, me, &tm.tree, &Value::Null);
        if self.mf_loaded(sid) && self.mf_of(sid).tables.contains(&from) {
            // Files: three-way against the base commit's table when there is one.
            if kind == "commit" {
                let bt = self.table_of_commit(sid, &cands[0]);
                if let Some(fs) = bt.get("files").as_obj() {
                    let mut fork = crate::omap::OMap::new();
                    for (k, f) in fs.iter() {
                        fork.set(k, s_of(f.get("sha256")));
                    }
                    let ms = self.mf_of(sid);
                    mf::table_of(ms, &from).fork = Some(fork);
                }
            }
            let blobs = self.mf_blobs(sid);
            let actor = self.mf_actor(sid, me);
            let allow = self.sess(sid).unwrap().settings.allow_init;
            if let Ok(m) = mf::merge_tables(self.mf_of(sid), &blobs, &from, &into, &actor, allow) {
                file_conflicts = m.conflicts.iter().map(|x| Value::from(x.as_str())).collect();
                if !m.changed.is_empty() {
                    self.mf_save(sid);
                    self.mf_manifest_to_branch(sid, &into);
                }
            }
        }
        let parents = if a.is_empty() { vec![b.clone()] } else { vec![a.clone(), b.clone()] };
        let message = format!("merge {} into {}", from, into);
        let commit = match self.project_commit(sid, &into, "merge", &message, me, Some(parents)) {
            Ok((c, _)) => c,
            Err(code) => return self.send(pid, err_frame(code)),
        };
        if from != MAIN {
            if let Some(br) = self.sess_mut(sid).unwrap().branches.get_mut(&from) {
                br.merged = true;
            }
        }
        {
            let s = self.sess_mut(sid).unwrap();
            let (pseq, rev) = (s.branches.get(&from).map(|b| b.seq).unwrap_or(0), s.revision);
            if let Some(bi) = s.branches.get_mut(&into) {
                let parent = if bi.parent.is_empty() { MAIN } else { bi.parent.as_str() };
                if parent == from && into != MAIN {
                    bi.sync_seq = Some(pseq);
                    bi.sync_rev = rev;
                }
            }
        }
        self.persist_meta(sid);
        self.log_event("branch-merge", &format!("{} -> {}: {} op(s), {} conflict(s)", from, into, applied, total), sid, me);
        let rev = self.sess(sid).unwrap().revision;
        let f = head_frame("branch.merged")
            .with("commit", commit.get("id").clone())
            .with("fastForward", fast_forward)
            .with("applied", applied)
            .with("revision", rev)
            .with("fileConflicts", Value::Arr(file_conflicts))
            .with("droppedConnections", dropped);
        let fv = Value::Obj(f.clone());
        self.reply(pid, f);
        // Clients without the cap learn of merges by this frame (0.6 behaviour); others by commit.new.
        let others: Vec<u64> = self.peers_of(sid).into_iter().filter(|p| *p != pid && self.peers.get(p).map(|x| !x.projects && x.alive).unwrap_or(false)).collect();
        for o in others {
            self.send(o, fv.clone());
        }
        self.send_branch_lists(sid, None);
    }
}
