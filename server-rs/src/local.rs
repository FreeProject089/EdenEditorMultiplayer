//! `/v1/local/*`: the developer API for tools on the same machine (docs in server-rs/README.md).
//!
//! Four gates before any route, each with its own refusal: the server is bound to loopback, the
//! caller is a loopback peer with a loopback `Host` and no proxy header, its `Origin` (if any) is
//! this machine, and it presents the admin token (a server without one has no local API). Reads are
//! open after that; writes need `--local-api-write` on the command line. Everything a reader gets
//! is the member view: in a code-off session no stored code leaves, admin token or not.

use crate::http::{jerr, origin_host, Request, Response};
use crate::json::{self, js_slice_to, Obj, Value};
use crate::limits::{has_proxy_header, hash_token, new_token, now_ms, really_local, safe_equal};
use crate::server::Core;
use crate::session::{ClientRecord, MAIN};
use std::sync::mpsc::{sync_channel, Receiver, SyncSender, TrySendError};

/// Open event streams at once (each holds an HTTP thread).
pub const MAX_STREAMS: usize = 16;
/// Events queued for one stream before it is cut as too slow.
const STREAM_QUEUE: usize = 1024;
/// Entities per page: default and cap.
const PAGE_DEFAULT: usize = 200;
const PAGE_MAX: usize = 1000;

struct Sub {
    sid: Option<String>,
    tx: SyncSender<String>,
}

#[derive(Default)]
pub struct LocalState {
    subs: Vec<Sub>,
    seq: u64,
}

fn ok(v: Obj) -> Response {
    Response::json(200, &Value::Obj(v.with("ok", true))).with("Cache-Control", "no-store")
}

fn tool_name_ok(n: &str) -> bool {
    !n.is_empty() && n.len() <= 32 && n.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn parse_usize(v: Option<&str>, dflt: usize) -> Option<usize> {
    match v {
        None | Some("") => Some(dflt),
        Some(s) => s.parse::<usize>().ok(),
    }
}

impl Core {
    pub fn local_api(&mut self, req: &Request) -> Response {
        let bind = self.o.bind.as_str();
        if !(self.o.loopback || matches!(bind, "127.0.0.1" | "::1" | "localhost")) {
            return jerr(403, "local-api-off");
        }
        if !really_local(&req.remote, req) || has_proxy_header(req) {
            return jerr(403, "local-only");
        }
        if let Some(o) = req.h("origin") {
            match origin_host(o) {
                Some(h) if matches!(h.as_str(), "localhost" | "127.0.0.1" | "::1" | "[::1]") => {}
                _ => return jerr(403, "origin-denied"),
            }
        }
        if self.o.admin_token.is_empty() {
            return jerr(403, "token-required");
        }
        if !req.h("x-eem-admin").map(|g| safe_equal(g, &self.o.admin_token)).unwrap_or(false) {
            return jerr(403, "admin-denied");
        }
        let path = req.path.trim_end_matches('/');
        let parts: Vec<&str> = path.strip_prefix("/v1/local").unwrap_or("").split('/').filter(|p| !p.is_empty()).collect();
        let m = req.method.as_str();
        match (m, parts.as_slice()) {
            ("GET", ["sessions"]) => self.local_sessions(),
            ("GET", ["events"]) => self.local_events(req),
            ("GET", ["sessions", sid, what]) | ("POST", ["sessions", sid, what]) => {
                let sid = sid.to_string();
                if sid.len() > 64 || !sid.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-') {
                    return jerr(400, "bad-session-id");
                }
                self.ensure_loaded(&Value::Obj(Obj::new().with("sessionId", sid.as_str())));
                if self.sess(&sid).is_none() {
                    return jerr(404, "unknown-session");
                }
                if m == "POST" {
                    if !self.o.local_api_write {
                        return jerr(403, "read-only");
                    }
                    return match *what {
                        "ops" => self.local_ops(&sid, req),
                        "versions" => self.local_version(&sid, req),
                        "merge-preview" => self.local_merge_preview(&sid, req),
                        _ => jerr(404, "not-found"),
                    };
                }
                match *what {
                    "members" => self.local_members(&sid),
                    "branches" => self.local_read_frame(&sid, Obj::new().with("kind", "branch.list"), "branch.list"),
                    "versions" => self.local_read_frame(&sid, Obj::new().with("kind", "snapshot.list"), "snapshot.list"),
                    "commits" => self.local_commits(&sid, req),
                    "entities" => self.local_entities(&sid, req),
                    _ => jerr(404, "not-found"),
                }
            }
            (_, ["sessions", ..]) | (_, ["events"]) => jerr(405, "method-not-allowed"),
            _ => jerr(404, "not-found"),
        }
    }

    fn local_sessions(&self) -> Response {
        let mut rows = Vec::new();
        for s in self.sessions.sessions.values() {
            rows.push(Value::Obj(
                Obj::new()
                    .with("sessionId", s.session_id.as_str())
                    .with("title", s.settings.title.as_str())
                    .with("visibility", s.settings.visibility.as_str())
                    .with("terrain", s.terrain_info(s.world_name()))
                    .with("revision", s.revision)
                    .with("members", s.clients.len())
                    .with("connected", crate::lobby::connected_count(s))
                    .with("branches", s.branches.len())
                    .with("codeOff", !s.settings.allow_init)
                    .with("project", s.project.is_some()),
            ));
        }
        ok(Obj::new().with("sessions", Value::Arr(rows)))
    }

    fn local_members(&self, sid: &str) -> Response {
        let s = self.sess(sid).unwrap();
        let rows: Vec<Value> = s
            .clients
            .iter()
            .map(|(id, c)| {
                Value::Obj(
                    Obj::new()
                        .with("clientId", id.as_str())
                        .with("name", c.name.as_str())
                        .with("role", c.role.as_str())
                        .with("connected", c.connected)
                        .with("branch", if c.branch.is_empty() { MAIN } else { c.branch.as_str() })
                        .with("detached", c.detached),
                )
            })
            .collect();
        ok(Obj::new().with("sessionId", sid).with("hostId", s.host_id.clone()).with("members", Value::Arr(rows)))
    }

    /// A read through the member path, as the host: the same answer and the same code view a member gets.
    fn local_read_frame(&mut self, sid: &str, frame: Obj, want: &str) -> Response {
        let Some(actor) = self.admin_actor(sid, &Value::Null) else { return jerr(409, "no-actor") };
        let out = self.run_as(sid, &actor, frame, false, true);
        if let Some(e) = out.iter().find(|f| f.get("kind").as_str() == Some("error")) {
            return jerr(409, e.get("code").as_str().unwrap_or("refused"));
        }
        let Some(f) = out.into_iter().rev().find(|f| f.get("kind").as_str() == Some(want)) else { return jerr(500, "no-result") };
        let mut o = f.as_obj().cloned().unwrap_or_default();
        o.remove("v");
        o.remove("kind");
        let mut v = Value::Obj(o);
        if self.code_off(sid) {
            crate::protocol::strip_code(&mut v);
        }
        Response::json(200, &v).with("Cache-Control", "no-store")
    }

    pub fn local_commits(&mut self, sid: &str, req: &Request) -> Response {
        if self.proj(sid).is_none() {
            return jerr(409, "not-a-project");
        }
        let mut f = Obj::new().with("kind", "commit.list");
        if let Some(b) = req.q("branch").filter(|b| !b.is_empty()) {
            f.set("branch", js_slice_to(b, 64).into());
        }
        if req.q("all") == Some("1") {
            f.set("all", true.into());
        }
        if let Some(n) = req.q("limit").and_then(|n| n.parse::<i64>().ok()) {
            f.set("limit", n.into());
        }
        if let Some(b) = req.q("before").filter(|b| !b.is_empty()) {
            f.set("before", js_slice_to(b, 80).into());
        }
        self.local_read_frame(sid, f, "commit.list.state")
    }

    /// The live entities of a branch, sorted by id, a page at a time (`offset`, `limit`).
    fn local_entities(&mut self, sid: &str, req: &Request) -> Response {
        let branch = req.q("branch").filter(|b| !b.is_empty()).unwrap_or(MAIN).to_string();
        let (Some(offset), Some(limit)) = (parse_usize(req.q("offset"), 0), parse_usize(req.q("limit"), PAGE_DEFAULT)) else {
            return jerr(400, "bad-paging");
        };
        if limit == 0 || limit > PAGE_MAX {
            return jerr(400, "bad-paging");
        }
        let s = self.sess(sid).unwrap();
        if !s.branches.contains(&branch) {
            return jerr(404, "unknown-branch");
        }
        let rev = s.revision;
        let Some(state) = crate::snapshots::fold_to_revision(s, rev, Some(&branch)) else { return jerr(409, "resync-required") };
        let mut live: Vec<(String, Value)> = state
            .get("entities")
            .as_obj()
            .map(|o| o.iter().filter(|(_, e)| !e.get("deleted").truthy()).map(|(k, e)| (k.clone(), e.clone())).collect())
            .unwrap_or_default();
        live.sort_by(|a, b| json::js_cmp(&a.0, &b.0));
        let total = live.len();
        let mut page: Vec<Value> = live
            .into_iter()
            .skip(offset)
            .take(limit)
            .map(|(id, e)| {
                let mut o = e.as_obj().cloned().unwrap_or_default();
                o.set("id", id.into());
                Value::Obj(o)
            })
            .collect();
        if self.code_off(sid) {
            for e in page.iter_mut() {
                crate::protocol::strip_code(e);
            }
        }
        let next = if offset + page.len() < total { Value::from(offset + page.len()) } else { Value::Null };
        ok(Obj::new()
            .with("sessionId", sid)
            .with("branch", branch.as_str())
            .with("revision", rev)
            .with("total", total)
            .with("offset", offset)
            .with("next", next)
            .with("entities", Value::Arr(page)))
    }

    /// `text/event-stream` of the frames members of a session (or of every session) receive.
    fn local_events(&mut self, req: &Request) -> Response {
        let sid = req.q("sessionId").filter(|s| !s.is_empty()).map(String::from);
        if let Some(s) = &sid {
            self.ensure_loaded(&Value::Obj(Obj::new().with("sessionId", s.as_str())));
            if self.sess(s).is_none() {
                return jerr(404, "unknown-session");
            }
        }
        // An empty string probes a stream: its writer skips it, a closed one is dropped here.
        self.local.subs.retain(|s| !matches!(s.tx.try_send(String::new()), Err(TrySendError::Disconnected(_))));
        if self.local.subs.len() >= MAX_STREAMS {
            return jerr(503, "too-many-streams");
        }
        let (tx, rx): (SyncSender<String>, Receiver<String>) = sync_channel(STREAM_QUEUE);
        self.local.seq += 1;
        let hello = Obj::new().with("sessionId", sid.clone().map(Value::from).unwrap_or(Value::Null)).with("at", now_ms());
        let _ = tx.try_send(format!("id: {}\nevent: hello\ndata: {}\n\n", self.local.seq, json::stringify(&Value::Obj(hello))));
        self.local.subs.push(Sub { sid, tx });
        let mut r = Response::new(200);
        r.set("Content-Type", "text/event-stream; charset=utf-8");
        r.set("Cache-Control", "no-store");
        r.set("X-Accel-Buffering", "no");
        r.sse = Some(rx);
        r
    }

    /// Called with every frame broadcast to a session's members (before the code view).
    pub fn local_tap(&mut self, sid: &str, frame: &Value, branch: Option<&str>) {
        if self.local.subs.is_empty() {
            return;
        }
        let mut v = frame.clone();
        self.code_view(sid, &mut v);
        if self.code_off(sid) {
            crate::protocol::strip_code(&mut v);
        }
        let kind = frame.get("kind").as_str().unwrap_or("frame").to_string();
        self.local.seq += 1;
        let data = Obj::new().with("sessionId", sid).with("branch", branch.map(Value::from).unwrap_or(Value::Null)).with("frame", v);
        let text = format!("id: {}\nevent: {}\ndata: {}\n\n", self.local.seq, kind, json::stringify(&Value::Obj(data)));
        // A stream that is gone or 1024 events behind is dropped; its reader then ends the response.
        self.local.subs.retain(|s| {
            if s.sid.as_deref().map(|x| x != sid).unwrap_or(false) {
                return true;
            }
            !matches!(s.tx.try_send(text.clone()), Err(TrySendError::Full(_)) | Err(TrySendError::Disconnected(_)))
        });
    }

    /// `{tool, op}` or `{tool, ops:[...]}`: each op goes through `op.submit` as the client
    /// `tool_<tool>`, a member record made on first use (editor, never connected, no resume token).
    fn local_ops(&mut self, sid: &str, req: &Request) -> Response {
        let body = req.body_obj();
        let tool = body.get("tool").as_str().unwrap_or("").to_string();
        if !tool_name_ok(&tool) {
            return jerr(400, "bad-tool");
        }
        let ops: Vec<Value> = match (body.get("ops").as_arr(), body.get("op")) {
            (Some(a), _) => a.clone(),
            (None, o) if o.is_obj() => vec![o.clone()],
            _ => return jerr(400, "bad-op"),
        };
        if ops.is_empty() || ops.len() > 100 {
            return jerr(400, "bad-op");
        }
        let branch = body.get("branch").as_str().filter(|b| !b.is_empty()).unwrap_or(MAIN).to_string();
        if !self.sess(sid).unwrap().branches.contains(&branch) {
            return jerr(404, "unknown-branch");
        }
        let cid = format!("tool_{}", tool);
        let label = format!("{} (tool)", tool);
        // A `tool_<tool>` record with any other name was not made here: refused rather than written
        // under somebody else's id. The tool's resume token is random and thrown away at once, so
        // nobody can join as the tool; it only ever acts through this route.
        {
            let s = self.sessions.sessions.get_mut(sid).unwrap();
            match s.clients.get_mut(&cid) {
                Some(c) if c.name != label => return jerr(409, "tool-id-taken"),
                Some(c) => c.branch = branch.clone(),
                None => {
                    let rec = ClientRecord {
                        name: label,
                        role: "editor".into(),
                        connected: false,
                        branch: branch.clone(),
                        token_hash: hash_token(&new_token()),
                        ..Default::default()
                    };
                    s.join(&cid, rec);
                }
            }
        }
        self.persist_meta(sid);
        let mut results = Vec::new();
        let mut all_ok = true;
        for (i, op) in ops.into_iter().enumerate() {
            let Some(o) = op.as_obj() else {
                results.push(Value::Obj(Obj::new().with("ok", false).with("error", "bad-op")));
                all_ok = false;
                continue;
            };
            let mut o = o.clone();
            let id = o.get("operationId").and_then(|v| v.as_str()).filter(|v| !v.is_empty()).map(String::from).unwrap_or_else(|| format!("op_{}_{}_{}", cid, now_ms() as u64, i));
            let rev = self.sess(sid).unwrap().revision;
            o.set("operationId", id.as_str().into());
            o.set("clientId", cid.as_str().into());
            o.set("sessionId", sid.into());
            o.set("revision", 0.into());
            if !o.contains("baseRevision") {
                o.set("baseRevision", rev.into());
            }
            o.set("timestamp", now_ms().into());
            let out = self.run_as(sid, &cid, Obj::new().with("kind", "op.submit").with("op", Value::Obj(o)), false, true);
            let mut row = Obj::new().with("operationId", id.as_str());
            if let Some(a) = out.iter().find(|f| f.get("kind").as_str() == Some("op.ack")) {
                row.set("ok", true.into());
                row.set("revision", a.get("revision").clone());
            } else {
                all_ok = false;
                let e = out.iter().find(|f| matches!(f.get("kind").as_str(), Some("error") | Some("op.reject") | Some("op.rejected")));
                row.set("ok", false.into());
                row.set("error", e.map(|e| if e.get("code").truthy() { e.get("code").clone() } else { e.get("reason").clone() }).unwrap_or_else(|| "no-ack".into()));
            }
            results.push(Value::Obj(row));
        }
        let r = Obj::new().with("clientId", cid.as_str()).with("branch", branch.as_str()).with("results", Value::Arr(results)).with("revision", self.sess(sid).unwrap().revision);
        Response::json(if all_ok { 200 } else { 409 }, &Value::Obj(r.with("ok", all_ok))).with("Cache-Control", "no-store")
    }

    fn local_version(&mut self, sid: &str, req: &Request) -> Response {
        let body = req.body_obj();
        let label = body.get("label").as_str().filter(|l| !l.is_empty()).map(|l| js_slice_to(l, 80).to_string()).unwrap_or_else(|| "local api".into());
        let Some(actor) = self.admin_actor(sid, &Value::Null) else { return jerr(409, "no-actor") };
        let out = self.run_as(sid, &actor, Obj::new().with("kind", "snapshot.create").with("label", label), false, true);
        if let Some(e) = out.iter().find(|f| f.get("kind").as_str() == Some("error")) {
            return jerr(409, e.get("code").as_str().unwrap_or("refused"));
        }
        let Some(f) = out.iter().find(|f| f.get("kind").as_str() == Some("snapshot.saved")) else { return jerr(500, "no-result") };
        ok(Obj::new()
            .with("id", f.get("id").clone())
            .with("label", f.get("label").clone())
            .with("revision", f.get("revision").clone())
            .with("digest", f.get("digest").clone()))
    }

    /// A trial merge only: the real merge stays with members and the admin API.
    fn local_merge_preview(&mut self, sid: &str, req: &Request) -> Response {
        let body = req.body_obj();
        let from = body.get("from").as_str().map(|s| js_slice_to(s, 64).to_string()).unwrap_or_default();
        let into = body.get("into").as_str().filter(|s| !s.is_empty()).map(|s| js_slice_to(s, 64).to_string()).unwrap_or_else(|| MAIN.into());
        if from.is_empty() {
            return jerr(400, "bad-branch");
        }
        let f = Obj::new().with("kind", "branch.merge").with("from", from).with("into", into).with("strategy", "fail").with("dryRun", true);
        self.local_read_frame(sid, f, "branch.mergePreview")
    }
}
