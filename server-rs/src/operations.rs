//! The op log's front door: validation, operationId dedupe, revision stamping and conflict
//! tagging (port of operations.ts). Everything that enters a session's history goes through
//! submit_op. Keep the stamped fields as Node writes them: the same protocol suite runs on both.

use crate::json::{Obj, Value};
use crate::protocol::validate_op;
use crate::session::{branch_of, rev_of, Session, MAIN};
use crate::snapshots::{js_text, stamp_waypoint_rank};

pub enum Submit {
    Applied(Value),
    Duplicate(i64),
    Invalid(String),
}

/// Where an op's "last touching revision" is tracked: per branch, and connection and mission
/// ops keyed by what they touch, since all of them share one entityId. Main keys carry no prefix;
/// other branches are prefixed with the name and `\u{1}`, as in Node.
pub fn head_key(op: &Value) -> String {
    let b = branch_of(op);
    let p = op.get("payload");
    let p = if p.is_obj() { p.clone() } else { Value::obj() };
    let t = op.get("type").as_str().unwrap_or("");
    let k = if t == "connection.add" || t == "connection.remove" {
        format!("connection|{}|{}|{}", js_text(p.get_opt("connection")), js_text(p.get_opt("from")), js_text(p.get_opt("to")))
    } else if t == "mission.attribute" {
        let sec = if p.get("section").truthy() { js_text(p.get_opt("section")) } else { "Scenario".into() };
        format!("mission|{}.{}", sec, js_text(p.get_opt("key")))
    } else {
        op.get("entityId").as_str().unwrap_or("").to_string()
    };
    if b == MAIN {
        k
    } else {
        format!("{}\u{1}{}", b, k)
    }
}

/// Records an op in the dedupe set, the revision map and the entity heads. The live submit path
/// and the load-from-disk path both call it, so the two cannot drift.
pub fn index_op(session: &mut Session, op: &Value) {
    session.op_bytes += crate::json::stringify(op).len() as u64 + 1;
    let id = op.get("operationId").as_str().unwrap_or("").to_string();
    let rev = rev_of(op);
    let (t, eid, p) = crate::snapshots::op_effect(op);
    if t == "entity.create" && p.get("kind").as_str() == Some("Waypoint") {
        session.wp_ids.insert(eid.to_string());
    }
    // Its place in the log is the count of the ops indexed before it: some callers push it first,
    // others after.
    if matches!(t, "entity.create" | "entity.delete" | "entity.transform") && session.wp_ids.contains(eid) {
        session.wp_at.push(session.op_ids.len());
    }
    session.op_ids.insert(id.clone());
    session.op_id_to_rev.insert(id, rev);
    let k = head_key(op);
    let e = session.entity_head.entry(k).or_insert(0);
    *e = (*e).max(rev);
}

fn detect_conflict(session: &Session, op: &Value) -> Option<i64> {
    let head = *session.entity_head.get(&head_key(op))?;
    let b = op.get("baseRevision");
    let base = if b.is_int() { b.as_int().unwrap_or(0) } else { 0 };
    if base >= head {
        None
    } else {
        Some(head)
    }
}

/// The single point where authority is stamped: `revision` is global and monotonic, `seq` is dense
/// per branch. `log` gets the stamped op before it is pushed and indexed. `synthesised` marks ops
/// the server generated (merge, revert, restore replays): they carry no baseRevision, so conflict
/// tagging would flag every one of them.
pub fn submit_op(session: &mut Session, op: &Value, synthesised: bool, log: &mut dyn FnMut(&str, &Value)) -> Submit {
    // The write gate for ops the server builds itself (restore, revert, merge, mission.replace,
    // all through here): a member's op with code is refused while allowInit is off, and one
    // rebuilt from an older state must not write that code back either. It goes in without it.
    let stripped;
    let op = if synthesised && !session.settings.allow_init && crate::protocol::op_carries_code(op) {
        let mut o = op.clone();
        crate::protocol::strip_code(&mut o);
        session.code_stripped += 1;
        stripped = o;
        &stripped
    } else {
        op
    };
    if let Some(bad) = validate_op(op) {
        return Submit::Invalid(bad);
    }
    let opid = op.get("operationId").as_str().unwrap_or("");
    if session.op_ids.contains(opid) {
        return Submit::Duplicate(*session.op_id_to_rev.get(opid).unwrap_or(&0));
    }
    session.revision += 1;
    // The server's clock, not the client's: the game stamps an op with Arma's uptime (a float32
    // second count, no date in it), and every history view read that as 1970. Stamped here, before
    // `log`, because the stored line is what the replica hash chain covers.
    let now = crate::limits::now_ms();
    let mut s = Obj::new()
        .with("operationId", op.get("operationId").clone())
        .with("clientId", op.get("clientId").clone())
        .with("sessionId", op.get("sessionId").clone())
        .with("revision", session.revision)
        .with("entityId", op.get("entityId").clone())
        .with("type", op.get("type").clone())
        .with("timestamp", now);
    // A whitelist, not a copy of the frame: validate_op bounds the known fields only, so an unknown
    // field would be stored and rebroadcast with no bound at all.
    for k in ["payload", "baseRevision", "branch", "batch"] {
        if let Some(v) = op.get_opt(k) {
            s.set(k, v.clone());
        }
    }
    // The requester never applied a synthesised op locally, so its client must take it like a
    // remote op instead of skipping it as its own echo.
    if synthesised {
        s.set("synth", true.into());
    }
    // A client cannot claim to have seen a revision that does not exist yet: that would switch
    // conflict detection off for its op.
    if let Some(b) = s.get("baseRevision") {
        if b.is_int() && b.as_int().unwrap_or(0) > session.revision - 1 {
            s.set("baseRevision", (session.revision - 1).into());
        }
    }
    let mut stamped = Value::Obj(s);
    let bname = branch_of(&stamped).to_string();
    if let Some(br) = session.branches.get_mut(&bname) {
        br.seq += 1;
        stamped.set("seq", br.seq);
        // `prev` is the branch head before this op. Revisions are global, so a client on one branch
        // sees holes where other branches wrote; it orders on "prev <= what I applied". Ordering on
        // "revision == last + 1" parked every op for good as soon as a second branch existed.
        stamped.set("prev", br.head);
        if session.revision > br.head {
            br.head = session.revision;
        }
        br.last_at = now;
    }
    stamp_waypoint_rank(session, &mut stamped);
    if !synthesised {
        if let Some(w) = detect_conflict(session, &stamped) {
            stamped.set("conflict", Obj::new().with("withRevision", w));
        }
    }
    log(&session.session_id.clone(), &stamped);
    session.ops.push(stamped.clone());
    index_op(session, &stamped);
    Submit::Applied(stamped)
}

/// Index of the first op with revision > `since`. Ops are kept in revision order.
pub fn first_after(ops: &[Value], since: i64) -> usize {
    ops.partition_point(|o| rev_of(o) <= since)
}

/// The ops after `since` on one branch (main when None or empty). A client only ever sees the
/// branch it is on, so a catch-up must not leak another branch's ops.
pub fn ops_after(session: &Session, since: i64, branch: Option<&str>) -> Vec<Value> {
    let want = branch.filter(|b| !b.is_empty()).unwrap_or(MAIN);
    session.ops[first_after(&session.ops, since)..].iter().filter(|o| branch_of(o) == want).cloned().collect()
}
