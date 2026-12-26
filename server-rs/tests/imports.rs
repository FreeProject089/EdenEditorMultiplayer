//! Export and import of a whole session from the game and the app (feature `sessionImport`): an
//! export in parts over the socket, an upload that is inspected before anything changes, an import
//! as a new session from the server's own machine, and "replace this session" for its host.

mod common;
use common::json::{self, Value};
use common::*;

#[path = "../src/crypto.rs"]
#[allow(dead_code)]
mod crypto;

/// A socket from another machine (a tunnel's header names the real address).
fn remote(p: u16, ip: &str) -> Ws {
    let (s, st) = upgrade(v4(p), &format!("127.0.0.1:{p}\r\ncf-ray: 1-AMS\r\ncf-connecting-ip: {ip}"), None);
    assert_eq!(st, 101);
    Ws(s)
}

fn local(p: u16) -> Ws {
    let (s, st) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
    assert_eq!(st, 101);
    Ws(s)
}

/// An `eem.history` file: `n` boxes named `{prefix}_{i}`, an init line on the first when `code`.
fn archive(prefix: &str, n: usize, world: &str, code: bool) -> String {
    let ops: Vec<String> = (1..=n)
        .map(|i| {
            let attrs = if code && i == 1 { r#","attrs":{"init":"hint 'hi'"}"# } else { "" };
            format!(r#"{{"revision":{i},"type":"entity.create","entityId":"{prefix}_{i}","author":"a1","timestamp":{},"payload":{{"kind":"Object","class":"Land_CamoBox","position":[{i},0,0],"rotation":[0,0,0]{attrs}}}}}"#, 1_700_000_000_000u64 + i as u64 * 1000)
        })
        .collect();
    format!(
        r#"{{"v":1,"kind":"eem.history","format":1,"exportedAt":"2026-12-14T10:00:00.000Z","generator":"eem-server test","session":{{"id":"src","title":"Archived op","topic":"t","world":"{world}","map":"{world}","visibility":"public","createdAt":1700000000000,"revision":{n},"compactedBefore":0,"enforceMods":true,"requiredMods":[{{"name":"@CBA_A3","version":"3.18","workshopId":"450814997"}}]}},"authors":[{{"key":"a1","name":"Archivist"}}],"branches":[],"snapshots":[],"ops":[{}]}}"#,
        ops.join(",")
    )
}

fn ask(w: &mut Ws, frame: &str, want: &[&str]) -> Value {
    w.send(frame);
    jparse(&w.wait(|t| want.iter().any(|k| t.contains(&format!(r#""kind":"{k}""#))), want[0]))
}

/// Uploads `text` in chunks of `chunk` bytes; the answer to the last chunk (or the first refusal).
fn upload(w: &mut Ws, text: &str, chunk: usize, extra: &str) -> Value {
    let sha = crypto::sha256_hex(text.as_bytes());
    let parts: Vec<&str> = text.as_bytes().chunks(chunk).map(|c| std::str::from_utf8(c).unwrap()).collect();
    let n = parts.len();
    for (i, part) in parts.iter().enumerate() {
        let data = json::stringify(&Value::from(*part));
        let f = format!(r#"{{"v":1,"kind":"session.import","action":"put","i":{i},"n":{n},"size":{},"sha256":"{sha}","data":{data}{extra}}}"#, text.len());
        let a = ask(w, &f, &["session.import.ack", "session.import.inspect"]);
        if a.str_of("kind") == Some("session.import.inspect") || a.get("ok").as_bool() != Some(true) {
            return a;
        }
        assert!(i < n - 1, "the last chunk is answered by the inspection: {a:?}");
    }
    unreachable!()
}

fn commit(w: &mut Ws, rest: &str) -> Value {
    ask(w, &format!(r#"{{"v":1,"kind":"session.import","action":"commit"{rest}}}"#), &["session.imported"])
}

/// A session made by a host; the id the server gave it (another machine gets one of the server's
/// choosing) and its code.
fn create(p: u16, sid: &str, world: &str, ip: Option<&str>) -> (Ws, String, String) {
    let mut h = match ip {
        Some(ip) => remote(p, ip),
        None => local(p),
    };
    h.send(&format!(r#"{{"v":1,"kind":"session.create","sessionId":"{sid}","clientId":"cli_host","name":"Host","world":"{world}"}}"#));
    let made = jparse(&h.wait(|t| t.contains(r#""kind":"session.created""#), "session.created"));
    h.wait(|t| t.contains(r#""kind":"session.state""#), "the host's state");
    (h, made.str_of("sessionId").expect("an id").to_string(), made.str_of("code").expect("a code").to_string())
}

fn create_op(sid: &str, id: &str, x: u32) -> String {
    opj(sid, "cli_host", &format!("op_{id}"), id, "entity.create", &format!(r#"{{"kind":"Object","class":"Land_CamoBox","position":[{x},0,0],"rotation":[0,0,0]}}"#))
}

#[test]
fn the_archive_is_inspected_before_anything_changes_then_imported_as_new_from_this_machine() {
    let srv = start("imp-new", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let text = archive("arc", 3, "Altis", false);

    // A player on another machine, in no session, may bring one in as new (as anyone may
    // create one), one upload start per 10 s from its address.
    let mut stranger = remote(p, "198.51.100.20");
    let a = upload(&mut stranger, &text, 4096, "");
    assert_eq!(a.get("ok").as_bool(), Some(true), "{a:?}");
    let again = upload(&mut stranger, &text, 4096, "");
    assert_eq!(again.str_of("error"), Some("import-rate-limited"), "{again:?}");
    let r = commit(&mut stranger, r#","mode":"new","visibility":"private""#);
    assert_eq!(r.get("ok").as_bool(), Some(true), "{r:?}");
    assert!(r.str_of("creatorToken").map(|t| t.len() == 64).unwrap_or(false), "the importer gets the creator token: {r:?}");
    assert_eq!(r.str_of("host"), Some("firstJoin"));
    let far = r.str_of("sessionId").unwrap().to_string();
    let (_, raw) = http(p, "GET", &format!("/admin/api/session/settings?sessionId={far}"), ADM, "");
    assert!(raw.contains(r#""visibility":"private""#), "the caller's choice wins over the file's: {raw}");

    // The server's own machine, not in any session: two chunks, then what the file holds.
    let (_, before) = http(p, "GET", "/admin/api/overview", ADM, "");
    let mut me = local(p);
    let ins = upload(&mut me, &text, text.len() / 2 + 1, r#","reqId":"r1""#);
    assert_eq!(ins.str_of("kind"), Some("session.import.inspect"));
    assert_eq!(ins.get("ok").as_bool(), Some(true), "{ins:?}");
    assert_eq!(ins.str_of("reqId"), Some("r1"));
    assert_eq!(ins.str_of("title"), Some("Archived op"));
    assert_eq!(ins.str_of("world"), Some("Altis"));
    assert_eq!(ins.get("entities").as_f64(), Some(3.0));
    assert_eq!(ins.get("ops").as_f64(), Some(3.0));
    assert_eq!(ins.get("bytes").as_f64(), Some(text.len() as f64));
    assert_eq!(ins.get("lastAt").as_f64(), Some(1_700_000_003_000.0));
    assert_eq!(ins.get("holdsCode").as_bool(), Some(false));
    assert_eq!(ins.get("staged").as_bool(), Some(true));
    assert!(json::stringify(ins.get("requiredMods")).contains("@CBA_A3"), "{ins:?}");
    // Nothing changed yet.
    let (_, raw) = http(p, "GET", "/admin/api/overview", ADM, "");
    assert_eq!(raw.matches("Archived op").count(), before.matches("Archived op").count(), "inspect imports nothing: {raw}");

    let r = commit(&mut me, r#","mode":"new""#);
    assert_eq!(r.get("ok").as_bool(), Some(true), "{r:?}");
    let sid = r.str_of("sessionId").unwrap().to_string();
    assert!(sid.starts_with("imp_"), "an id of the server's choosing: {sid}");
    let code = r.str_of("code").expect("the code to join it").to_string();
    let r = commit(&mut me, r#","mode":"new""#);
    assert_eq!(r.str_of("error"), Some("nothing-staged"), "one upload, one import: {r:?}");

    // The first one in with the code is its host, and finds the content.
    let mut j = local(p);
    j.send(&format!(r#"{{"v":1,"kind":"session.join","code":"{code}","clientId":"cli_j","name":"J","world":"Altis","mods":[{{"name":"@CBA_A3"}}]}}"#));
    let st = j.wait(|t| t.contains(r#""kind":"session.state""#), "the state");
    assert!(st.contains("arc_3") && st.contains(r#""role":"host""#), "{st}");
    let (_, raw) = http(p, "GET", &format!("/admin/api/session/settings?sessionId={sid}"), ADM, "");
    assert!(raw.contains("@CBA_A3") && raw.contains(r#""enforceMods":true"#), "the archive's mods come with it: {raw}");
    assert!(raw.contains(r#""visibility":"public""#), "and its visibility: {raw}");

    // Only the admin token names the new session's id.
    let (mut h, _, _) = create(p, "imp_far", "Altis", Some("198.51.100.21"));
    let ins = upload(&mut h, &text, 1 << 17, "");
    assert_eq!(ins.get("ok").as_bool(), Some(true), "{ins:?}");
    let r = commit(&mut h, r#","mode":"new","sessionId":"imp_mine""#);
    assert!(r.get("ok").as_bool() == Some(true) && r.str_of("sessionId") != Some("imp_mine"), "{r:?}");
    std::thread::sleep(std::time::Duration::from_millis(3100));
    let ins = upload(&mut h, &text, 1 << 17, "");
    assert_eq!(ins.get("ok").as_bool(), Some(true), "{ins:?}");
    let r = commit(&mut h, &format!(r#","mode":"new","adminToken":"{TOK}","sessionId":"imp_named""#));
    assert_eq!(r.str_of("sessionId"), Some("imp_named"), "the admin token may name it: {r:?}");
}

#[test]
fn the_host_replaces_its_session_and_everyone_in_it_resyncs() {
    let srv = start("imp-replace", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    // A host on another machine: the host rule, not the local one, lets it replace.
    let (mut h, sid, code) = create(p, "rep_s1", "Altis", Some("198.51.100.30"));
    let sid = sid.as_str();
    for (i, id) in ["old_1", "old_2", "old_3", "old_4", "old_5"].iter().enumerate() {
        h.send(&create_op(sid, id, i as u32));
        h.wait(|t| t.contains("op.ack"), "ack");
    }
    let mut m = remote(p, "198.51.100.31");
    m.send(&format!(r#"{{"v":1,"kind":"session.join","code":"{code}","clientId":"cli_m","name":"M","world":"Altis"}}"#));
    m.wait(|t| t.contains(r#""kind":"session.state""#), "the member's state");

    // A member who is not host may upload (for a new session) but not replace this one.
    let a = upload(&mut m, &archive("arc", 3, "Altis", false), 1 << 17, "");
    assert_eq!(a.get("ok").as_bool(), Some(true), "{a:?}");
    let r = commit(&mut m, r#","mode":"replace","replace":true"#);
    assert_eq!(r.str_of("error"), Some("forbidden"), "{r:?}");

    let ins = upload(&mut h, &archive("arc", 3, "Altis", false), 1 << 17, "");
    assert_eq!(ins.get("ok").as_bool(), Some(true), "{ins:?}");
    let r = commit(&mut h, r#","mode":"replace""#);
    assert_eq!(r.str_of("error"), Some("replace-needs-flag"), "{r:?}");
    let r = commit(&mut h, r#","mode":"replace","replace":true"#);
    assert_eq!(r.get("ok").as_bool(), Some(true), "{r:?}");
    assert_eq!(r.str_of("sessionId"), Some(sid));
    assert_eq!(r.str_of("code"), Some(code.as_str()), "the code stays");
    assert_eq!(r.get("replaced").as_bool(), Some(true));

    // The member is still in, is told to resync, and finds the archive at a revision number the
    // old content also had (3): the digest pages are the new content's.
    let rs = jparse(&m.wait(|t| t.contains(r#""kind":"resync.required""#), "resync.required"));
    assert_eq!(rs.get("head").as_f64(), Some(3.0), "{rs:?}");
    let full = ask(&mut m, &format!(r#"{{"v":1,"kind":"sync.full","sessionId":"{sid}"}}"#), &["sync.full.state"]);
    let st = json::stringify(full.get("state"));
    assert!(st.contains("arc_3") && !st.contains("old_1"), "{st}");
    let d = ask(&mut m, &format!(r#"{{"v":1,"kind":"sync.digests","sessionId":"{sid}","revision":3}}"#), &["sync.digests.page"]);
    let ids: Vec<String> = d.get("entries").as_arr().unwrap().iter().map(|e| e.str_of("id").unwrap().to_string()).collect();
    assert_eq!(ids, ["arc_1", "arc_2", "arc_3"], "{d:?}");
    // The people stay members, the host stays host.
    let (_, raw) = http(p, "GET", &format!("/admin/api/git?sessionId={sid}"), ADM, "");
    assert!(raw.contains("cli_m") && raw.contains("cli_host"), "{raw}");
    // The old content is in the trash, where the console restores it from.
    let trash: Vec<_> = std::fs::read_dir(srv.dirs[0].join("trash")).expect("a trash folder").flatten().collect();
    assert_eq!(trash.len(), 1, "the replaced content went to the trash");
}

#[test]
fn a_replace_keeps_the_sessions_rules() {
    let srv = start("imp-rules", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let (mut h, _, _) = create(p, "rul_s1", "Altis", None);
    h.send(&create_op("rul_s1", "keep_1", 1));
    h.wait(|t| t.contains("op.ack"), "ack");

    // Code sharing is off (the default): an archive with an init line is refused, whoever brings it.
    let ins = upload(&mut h, &archive("arc", 2, "Altis", true), 1 << 17, "");
    assert_eq!(ins.get("holdsCode").as_bool(), Some(true), "{ins:?}");
    let r = commit(&mut h, r#","mode":"replace","replace":true"#);
    assert_eq!(r.str_of("error"), Some("code-disabled"), "{r:?}");
    // Content for another terrain would load into the wrong world: that is an import as new.
    std::thread::sleep(std::time::Duration::from_millis(3100)); // one upload start per 3 s
    let ins = upload(&mut h, &archive("arc", 2, "Stratis", false), 1 << 17, "");
    assert_eq!(ins.get("ok").as_bool(), Some(true), "{ins:?}");
    let r = commit(&mut h, r#","mode":"replace","replace":true"#);
    assert_eq!(r.str_of("error"), Some("world-mismatch"), "{r:?}");
    // A refusal keeps the upload: the same file can still go in as a new session.
    let r = commit(&mut h, r#","mode":"new""#);
    assert_eq!(r.get("ok").as_bool(), Some(true), "{r:?}");
    let full = ask(&mut h, r#"{"v":1,"kind":"sync.full","sessionId":"rul_s1"}"#, &["sync.full.state"]);
    assert!(json::stringify(full.get("state")).contains("keep_1"), "the session is untouched");
}

#[test]
fn http_inspect_and_the_replace_flag() {
    let srv = start("imp-http", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let text = archive("web", 4, "Altis", false);
    let (st, raw) = http(p, "POST", "/admin/api/import/inspect", &[("x-eem-admin", "wrong-token")], &text);
    assert_eq!(st, 403, "{raw}");
    let (st, raw) = http(p, "POST", "/admin/api/import/inspect", ADM, &text);
    assert_eq!(st, 200, "{raw}");
    let v = jbody(&raw);
    assert_eq!(v.get("entities").as_f64(), Some(4.0), "{raw}");
    assert!(v.get_opt("staged").is_none(), "HTTP keeps nothing between calls");
    let (_, raw) = http(p, "GET", "/admin/api/overview", ADM, "");
    assert!(!raw.contains("Archived op"), "{raw}");

    let (st, raw) = http(p, "POST", "/admin/api/import", ADM, &format!(r#"{{"archive":{text},"sessionId":"web_s1"}}"#));
    assert_eq!(st, 200, "{raw}");
    let (st, raw) = http(p, "POST", "/admin/api/import", ADM, &format!(r#"{{"archive":{},"sessionId":"web_s1"}}"#, archive("web2", 2, "Altis", false)));
    assert_eq!(st, 409, "never over a session without the flag: {raw}");
    assert!(raw.contains("session-exists") && raw.contains("replace"), "{raw}");
    let (st, raw) = http(p, "POST", "/admin/api/import", ADM, &format!(r#"{{"archive":{},"sessionId":"web_s1","replace":true}}"#, archive("web2", 2, "Altis", false)));
    assert_eq!(st, 200, "{raw}");
    assert!(raw.contains(r#""replaced":true"#), "{raw}");
}

#[test]
fn a_large_export_comes_in_parts_over_the_socket() {
    let srv = start("imp-parts", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let (st, raw) = http(p, "POST", "/admin/api/import", ADM, &format!(r#"{{"archive":{},"sessionId":"big_s1"}}"#, archive("big", 1500, "Altis", false)));
    assert_eq!(st, 200, "{raw}");
    let mut w = local(p);
    w.send(r#"{"v":1,"kind":"session.join","sessionId":"big_s1","clientId":"cli_r","name":"R","world":"Altis","mods":[{"name":"@CBA_A3"}]}"#);
    w.wait(|t| t.contains(r#""kind":"session.state""#), "the state");

    // Asked for a later part first: there is no export in parts yet.
    let x = ask(&mut w, r#"{"v":1,"kind":"session.export","sessionId":"big_s1","part":1}"#, &["session.exported"]);
    assert_eq!(x.str_of("error"), Some("export-expired"), "{x:?}");
    let first = ask(&mut w, r#"{"v":1,"kind":"session.export","sessionId":"big_s1","part":0,"reqId":"x0"}"#, &["session.exported"]);
    assert_eq!(first.get("ok").as_bool(), Some(true), "{first:?}");
    let parts = first.get("parts").as_f64().unwrap() as usize;
    assert!(parts >= 2, "{parts} parts");
    let mut text = first.str_of("data").unwrap().to_string();
    for i in 1..parts {
        let x = ask(&mut w, &format!(r#"{{"v":1,"kind":"session.export","sessionId":"big_s1","part":{i}}}"#), &["session.exported"]);
        assert_eq!(x.get("part").as_f64(), Some(i as f64));
        text.push_str(x.str_of("data").unwrap());
    }
    assert_eq!(text.len() as f64, first.get("bytes").as_f64().unwrap());
    assert_eq!(crypto::sha256_hex(text.as_bytes()), first.str_of("sha256").unwrap());
    let a = jparse(&text);
    assert_eq!(a.get("ops").as_arr().unwrap().len(), 1500);
    assert!(json::stringify(a.get("session")).contains("@CBA_A3"), "the mods travel in the export");

    // And it goes back in: inspected and imported over the socket, in parts the other way.
    let ins = upload(&mut w, &text, 1 << 17, "");
    assert_eq!(ins.get("entities").as_f64(), Some(1500.0), "{ins:?}");
}

/// A join by code from another machine; the session.state it gets.
fn join_code(p: u16, ip: &str, code: &str, cid: &str, extra: &str) -> (Ws, Value) {
    let mut w = remote(p, ip);
    w.send(&format!(r#"{{"v":1,"kind":"session.join","code":"{code}","clientId":"{cid}","name":"{cid}","world":"Altis","mods":[{{"name":"@CBA_A3"}}]{extra}}}"#));
    let st = jparse(&w.wait(|t| t.contains(r#""kind":"session.state""#), "the state"));
    (w, st)
}

fn role(st: &Value) -> String {
    st.get("you").str_of("role").unwrap_or("").to_string()
}

/// A public import must not go to whoever types its code first: before this, the first joiner of
/// an imported session was its host, so a stranger reading the code off a public list took it.
#[test]
fn a_public_import_waits_for_its_creator_even_across_a_restart() {
    let srv = start("imp-creator", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let mut imp = remote(p, "198.51.100.50");
    let ins = upload(&mut imp, &archive("pub", 2, "Altis", false), 1 << 17, "");
    assert_eq!(ins.str_of("visibility"), Some("public"), "{ins:?}");
    let r = commit(&mut imp, r#","mode":"new""#);
    assert_eq!(r.get("ok").as_bool(), Some(true), "{r:?}");
    assert_eq!(r.str_of("host"), Some("firstJoin"));
    assert!(r.get("hostId") == &Value::Null, "no host yet: {r:?}");
    let creator = r.str_of("creatorToken").unwrap().to_string();
    let code = r.str_of("code").unwrap().to_string();
    let data = stop_keep(srv);

    let srv = start_in(data, "imp-creator2", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let (_first, st) = join_code(p, "198.51.100.51", &code, "cli_first", "");
    assert_eq!(role(&st), "editor", "the first one in without the creator token is not host: {:?}", st.get("you"));
    assert!(st.get("hostId") == &Value::Null, "{:?}", st.get("hostId"));
    let (_me, st) = join_code(p, "198.51.100.50", &code, "cli_creator", &format!(r#","creatorToken":"{creator}""#));
    assert_eq!(role(&st), "host", "the importer, with its creator token, is: {:?}", st.get("you"));

    // A private import is joined with its code: whoever has it was given it, and is host first.
    let mut imp = remote(p, "198.51.100.52");
    let ins = upload(&mut imp, &archive("prv", 2, "Altis", false), 1 << 17, "");
    assert_eq!(ins.get("ok").as_bool(), Some(true), "{ins:?}");
    let r = commit(&mut imp, r#","mode":"new","visibility":"private""#);
    let code = r.str_of("code").expect("a code").to_string();
    let (_j, st) = join_code(p, "198.51.100.53", &code, "cli_friend", "");
    assert_eq!(role(&st), "host", "{:?}", st.get("you"));
}

/// The app speaks HTTP only: it inspects and imports with no admin token, reserves its own seat as
/// host, and replaces the session it hosts with its client id and resume token.
#[test]
fn the_app_imports_and_replaces_over_http_without_the_admin_token() {
    let srv = start("imp-app", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let far: &[(&str, &str)] = &[("cf-ray", "1-AMS"), ("cf-connecting-ip", "198.51.100.60")];
    let text = archive("app", 3, "Altis", false);

    let (st, raw) = http(p, "POST", "/v1/session/import/inspect", far, &text);
    assert_eq!(st, 200, "{raw}");
    let v = jbody(&raw);
    assert_eq!((v.get("entities").as_f64(), v.str_of("world")), (Some(3.0), Some("Altis")), "{raw}");
    let (st, raw) = http(p, "POST", "/v1/session/import/inspect", far, &text);
    assert_eq!(st, 429, "one inspect per 10 s from one address: {raw}");

    let body = format!(r#"{{"archive":{text},"sessionId":"app_named","clientId":"cli_app","name":"App","visibility":"private"}}"#);
    let (st, raw) = http(p, "POST", "/v1/session/import", far, &body);
    assert_eq!(st, 200, "{raw}");
    let r = jbody(&raw);
    let sid = r.str_of("sessionId").unwrap().to_string();
    assert_ne!(sid, "app_named", "another machine does not name the id");
    assert_eq!(r.str_of("host"), Some("reserved"));
    assert_eq!(r.str_of("hostId"), Some("cli_app"));
    let resume = r.str_of("resumeToken").expect("the seat's token").to_string();
    assert!(r.str_of("creatorToken").is_some());
    let code = r.str_of("code").unwrap().to_string();
    let (_, raw) = http(p, "GET", &format!("/admin/api/session/settings?sessionId={sid}"), ADM, "");
    assert!(raw.contains(r#""visibility":"private""#), "{raw}");

    // Someone else in first is an editor; the app's seat, with its token, is the host.
    let (mut other, st) = join_code(p, "198.51.100.61", &code, "cli_other", "");
    assert_eq!(role(&st), "editor");
    let other_tok = st.get("you").str_of("resumeToken").unwrap().to_string();
    let (_app, st) = join_code(p, "198.51.100.60", &code, "cli_app", &format!(r#","resumeToken":"{resume}""#));
    assert_eq!(role(&st), "host", "{:?}", st.get("you"));
    let mut thief = remote(p, "198.51.100.62");
    thief.send(&format!(r#"{{"v":1,"kind":"session.join","code":"{code}","clientId":"cli_app","name":"X","world":"Altis"}}"#));
    let no = thief.wait(|t| t.contains(r#""kind":"error""#) || t.contains("session.state"), "the refusal");
    assert!(!no.contains("session.state"), "the seat is not taken with a bare id: {no}");

    // Replace: a stranger, or a wrong token, hears "no such session"; a member who is not host
    // is refused; the host's own id and token replace, and the answer says where the old went.
    let rep = |cid: &str, tok: &str| format!(r#"{{"archive":{},"sessionId":"{sid}","replace":true,"clientId":"{cid}","token":"{tok}"}}"#, archive("new", 2, "Altis", false));
    std::thread::sleep(std::time::Duration::from_millis(10_100)); // one import per 10 s per address
    let (st, raw) = http(p, "POST", "/v1/session/import", far, &rep("cli_app", "wrong"));
    assert_eq!(st, 404, "{raw}");
    assert!(raw.contains("unknown-session"), "{raw}");
    let (st, raw) = http(p, "POST", "/v1/session/import", &[("cf-ray", "1-AMS"), ("cf-connecting-ip", "198.51.100.63")], &rep("cli_other", &other_tok));
    assert_eq!(st, 403, "{raw}");
    let (st, raw) = http(p, "POST", "/v1/session/import", &[("cf-ray", "1-AMS"), ("cf-connecting-ip", "198.51.100.64"), ("x-eem-client", "cli_app"), ("x-eem-token", &resume)], &rep("", ""));
    assert_eq!(st, 200, "{raw}");
    let r = jbody(&raw);
    assert_eq!(r.get("replaced").as_bool(), Some(true));
    assert_eq!(r.str_of("hostId"), Some("cli_app"), "the host stays: {raw}");
    assert_eq!(r.get("previous").get("revision").as_f64(), Some(3.0), "{raw}");
    assert!(r.get("previous").str_of("trash").is_some(), "the old content's trash entry: {raw}");
    other.wait(|t| t.contains(r#""kind":"resync.required""#), "the member's resync");
}

/// The old content of a replace comes back: close the replacement (it goes to the trash too),
/// restore the entry the replace named, and the session is as it was. A member who was in
/// rejoins the replacement with the resume token it had.
#[test]
fn a_replaced_content_is_restored_from_the_trash() {
    let srv = start("imp-restore", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let (mut h, sid, code) = create(p, "res_s1", "Altis", None);
    for (i, id) in ["old_1", "old_2"].iter().enumerate() {
        h.send(&create_op(&sid, id, i as u32));
        h.wait(|t| t.contains("op.ack"), "ack");
    }
    let (mut m, st) = join_code(p, "198.51.100.70", &code, "cli_m", "");
    let m_tok = st.get("you").str_of("resumeToken").unwrap().to_string();
    let (st, raw) = http(p, "POST", "/admin/api/import", ADM, &format!(r#"{{"archive":{},"sessionId":"{sid}","replace":true}}"#, archive("arc", 3, "Altis", false)));
    assert_eq!(st, 200, "{raw}");
    let trash = jbody(&raw).get("previous").str_of("trash").expect("a trash entry").to_string();
    m.wait(|t| t.contains(r#""kind":"resync.required""#), "resync");
    drop(m);
    let (_m, st) = join_code(p, "198.51.100.70", &code, "cli_m", &format!(r#","resumeToken":"{m_tok}""#));
    assert_eq!(role(&st), "editor", "the member is still one: {st:?}");
    assert!(json::stringify(&st).contains("arc_3"), "and finds the new content");

    // While the replacement lives, restoring would clash with it: the console says so.
    let (_, raw) = http(p, "POST", "/admin/api/trash/restore", ADM, &format!(r#"{{"name":"{trash}"}}"#));
    assert!(raw.contains("session-exists"), "{raw}");
    let (_, raw) = http(p, "POST", "/admin/api/close", ADM, &format!(r#"{{"sessionId":"{sid}"}}"#));
    assert!(raw.contains(r#""ok":true"#), "{raw}");
    let (st, raw) = http(p, "POST", "/admin/api/trash/restore", ADM, &format!(r#"{{"name":"{trash}"}}"#));
    assert_eq!(st, 200, "{raw}");
    let mut w = local(p);
    w.send(&format!(r#"{{"v":1,"kind":"session.join","sessionId":"{sid}","clientId":"cli_r","name":"R","world":"Altis","adminToken":"{TOK}"}}"#));
    let st = w.wait(|t| t.contains(r#""kind":"session.state""#), "the restored state");
    let full = ask(&mut w, &format!(r#"{{"v":1,"kind":"sync.full","sessionId":"{sid}"}}"#), &["sync.full.state"]);
    let s = json::stringify(full.get("state"));
    assert!(s.contains("old_2") && !s.contains("arc_1"), "the old content is back: {s} ({st})");
}

/// An archive from a server that kept the game's uptime: it imports, and its old ops show no time
/// while a real one next to it does (one author, both kinds, in one group).
#[test]
fn an_old_archive_with_uptime_stamps_imports_with_unknown_dates() {
    let srv = start("imp-old", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let real = 1_765_000_000_000u64;
    let op = |i: u32, ts: u64| format!(r#"{{"revision":{i},"type":"entity.create","entityId":"o_{i}","author":"a1","timestamp":{ts},"payload":{{"kind":"Object","class":"Land_CamoBox","position":[{i},0,0],"rotation":[0,0,0]}}}}"#);
    let old_only = format!(
        r#"{{"v":1,"kind":"eem.history","format":1,"exportedAt":"2026-12-01T10:00:00.000Z","generator":"eem-server 0.6","session":{{"id":"src","title":"Old","world":"Altis","map":"Altis","createdAt":754000,"revision":2,"compactedBefore":0}},"authors":[{{"key":"a1","name":"Old timer"}}],"branches":[],"snapshots":[],"ops":[{},{}]}}"#,
        op(1, 754321),
        op(2, 754999)
    );
    let (st, raw) = http(p, "POST", "/admin/api/import/inspect", ADM, &old_only);
    assert_eq!(st, 200, "{raw}");
    let v = jbody(&raw);
    assert!(v.get("lastAt") == &Value::Null && v.get("createdAt") == &Value::Null, "uptime is no date: {raw}");

    let mixed = old_only.replace(&format!(",{}]", op(2, 754999)), &format!(",{},{}]", op(2, 754999), op(3, real))).replace(r#""revision":2,"compactedBefore""#, r#""revision":3,"compactedBefore""#);
    let (st, raw) = http(p, "POST", "/admin/api/import", ADM, &format!(r#"{{"archive":{mixed},"sessionId":"old_s1"}}"#));
    assert_eq!(st, 200, "{raw}");
    let (_, raw) = http(p, "GET", "/admin/api/activity?sessionId=old_s1", ADM, "");
    let text = body_of(&raw).to_string();
    assert!(!text.contains("754321") && !text.contains("754999") && !text.contains(":754000"), "no uptime leaks: {text}");
    assert!(text.contains(&real.to_string()), "the real time is there: {text}");
    assert_eq!(text.matches(r#""at":"#).count(), 1, "only the real op has a time: {text}");
}

/// A real export keeps its session's visibility: a public session exported and imported again is
/// public, without the caller saying so.
#[test]
fn an_export_brings_its_visibility_back() {
    let srv = start("imp-vis", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let (mut h, sid, _) = create(p, "vis_s1", "Altis", None);
    h.send(&create_op(&sid, "v_1", 1));
    h.wait(|t| t.contains("op.ack"), "ack");
    let (st, raw) = http(p, "POST", "/admin/api/session/settings", ADM, &format!(r#"{{"sessionId":"{sid}","settings":{{"visibility":"public"}}}}"#));
    assert_eq!(st, 200, "{raw}");
    let (st, raw) = http(p, "GET", &format!("/v1/session/{sid}/export"), ADM, "");
    assert_eq!(st, 200, "{raw}");
    let arch = body_of(&raw).to_string();
    let (st, raw) = http(p, "POST", "/admin/api/import", ADM, &arch);
    assert_eq!(st, 200, "{raw}");
    let nid = jbody(&raw).str_of("sessionId").unwrap().to_string();
    let (_, raw) = http(p, "GET", &format!("/admin/api/session/settings?sessionId={nid}"), ADM, "");
    assert!(raw.contains(r#""visibility":"public""#), "{raw}");
}

/// The inspect routes take a file as large as the import routes do (it was cut at 1 MB, the admin
/// body cap, and a real session's export answered 413).
#[test]
fn inspect_takes_a_file_past_the_admin_body_cap() {
    let srv = start("imp-big", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let text = archive("big", 6000, "Altis", false);
    assert!(text.len() > 1_000_000, "{} bytes", text.len());
    let (st, raw) = http(p, "POST", "/admin/api/import/inspect", ADM, &text);
    assert_eq!(st, 200, "{}", &raw[..raw.len().min(300)]);
    assert_eq!(jbody(&raw).get("entities").as_f64(), Some(6000.0));
    let (st, raw) = http(p, "POST", "/v1/session/import/inspect", &[], &text);
    assert_eq!(st, 200, "{}", &raw[..raw.len().min(300)]);
}

/// Bodies of open imports are read before the lock and can weigh 32 MB: two strangers at a time,
/// server-wide. A third waits (`import-busy`), and a slot comes back when its request ends.
#[test]
fn strangers_read_two_http_imports_at_a_time() {
    use std::io::Write;
    let srv = start("imp-slots", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let text = archive("slot", 2, "Altis", false);
    // Two uploads that announce their size and send half of it: they hold their slots.
    let hold = |ip: &str| {
        let mut s = connect(v4(p));
        write!(s, "POST /v1/session/import/inspect HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\ncf-ray: 1-AMS\r\ncf-connecting-ip: {ip}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{}", text.len(), &text[..text.len() / 2]).unwrap();
        s
    };
    let a = hold("198.51.100.80");
    let b = hold("198.51.100.81");
    std::thread::sleep(std::time::Duration::from_millis(300));
    let (st, raw) = http(p, "POST", "/v1/session/import/inspect", &[("cf-ray", "1-AMS"), ("cf-connecting-ip", "198.51.100.82")], &text);
    assert_eq!(st, 503, "{raw}");
    assert!(raw.contains("import-busy"), "{raw}");
    // This machine is not a stranger: it is never kept waiting by them.
    let (st, raw) = http(p, "POST", "/v1/session/import/inspect", &[], &text);
    assert_eq!(st, 200, "{raw}");
    drop(a);
    drop(b);
    let mut ok = false;
    for _ in 0..50 {
        std::thread::sleep(std::time::Duration::from_millis(100));
        let (st, _) = http(p, "POST", "/v1/session/import/inspect", &[("cf-ray", "1-AMS"), ("cf-connecting-ip", "198.51.100.83")], &text);
        if st == 200 {
            ok = true;
            break;
        }
    }
    assert!(ok, "the slots come back when the held requests end");
}

/// The socket's upload pools hold off other machines, never the server's own: two hosts elsewhere
/// holding uploads open must not answer `import-busy` to this machine (the HTTP route never did),
/// and this machine's uploads take no slot from them.
#[test]
fn hosts_elsewhere_never_keep_this_machine_from_importing() {
    let srv = start("imp-owner", &[], &[]);
    let p = srv.port;
    let text = archive("own", 4, "Altis", false);
    let sha = crypto::sha256_hex(text.as_bytes());
    let half = text.len() / 2;
    let first = |w: &mut Ws| {
        let data = json::stringify(&Value::from(&text[..half]));
        ask(w, &format!(r#"{{"v":1,"kind":"session.import","action":"put","i":0,"n":2,"size":{},"sha256":"{sha}","data":{data}}}"#, text.len()), &["session.import.ack"])
    };
    // Two hosts on other machines (standing: each hosts a session here) start uploads and stop.
    let (mut h1, _, _) = create(p, "sess_own_a", "Altis", Some("198.51.100.90"));
    let (mut h2, _, _) = create(p, "sess_own_b", "Altis", Some("198.51.100.91"));
    assert_eq!(first(&mut h1).get("ok").as_bool(), Some(true));
    assert_eq!(first(&mut h2).get("ok").as_bool(), Some(true));
    // A third host elsewhere waits: the pool is full.
    let (mut h3, _, _) = create(p, "sess_own_c", "Altis", Some("198.51.100.92"));
    let a = first(&mut h3);
    assert_eq!(a.str_of("error"), Some("import-busy"), "{a:?}");
    // This machine does not, and its whole upload goes through to the inspection.
    let mut me = local(p);
    let a = upload(&mut me, &text, half + 1, "");
    assert_eq!(a.str_of("kind"), Some("session.import.inspect"), "{a:?}");
    assert!(a.get("staged").truthy(), "{a:?}");
    // Its staged archive takes no slot: with one host gone, the third gets one.
    drop(h1);
    let mut ok = false;
    for _ in 0..50 {
        std::thread::sleep(std::time::Duration::from_millis(100));
        if first(&mut h3).get("ok").as_bool() == Some(true) {
            ok = true;
            break;
        }
    }
    assert!(ok, "a slot comes back when its host goes, this machine's staged file holding none");
}

/// A socket import parses and checks the whole file at its last chunk and again at its commit,
/// about 2 s each for the densest file. Under the state lock every other client would wait that
/// long, so both run off it: the server answers others meanwhile.
#[test]
fn a_big_import_is_read_without_holding_everyone_else() {
    let srv = start("imp-offlock", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    // About 20 MB of soldiers with full loadouts: the densest content an export holds.
    let loadout = r#"[["arifle_MX_F","","acc_pointer_IR","optic_Aco",["30Rnd_65x39_caseless_mag",30],[],""],[],["hgun_P07_F","","","",["16Rnd_9x21_Mag",16],[],""],["U_B_CombatUniform_mcam",[["FirstAidKit",1],["30Rnd_65x39_caseless_mag",2,30]]],["V_PlateCarrier1_rgr",[["30Rnd_65x39_caseless_mag",3,30],["16Rnd_9x21_Mag",2,16],["SmokeShell",1,1],["HandGrenade",2,1]]],[],"H_HelmetB","",[],["ItemMap","","ItemRadio","ItemCompass","ItemWatch","NVGoggles"]]"#;
    let n = 34_000;
    let ops: Vec<String> = (1..=n)
        .map(|i| format!(r#"{{"revision":{i},"type":"entity.create","entityId":"u_{i}","author":"a1","timestamp":{},"payload":{{"kind":"Object","class":"B_Soldier_F","position":[{i},0,0],"rotation":[0,0,0],"attrs":{{"a.unitLoadout":{loadout},"a.skill":0.5}}}}}}"#, 1_700_000_000_000u64 + i as u64))
        .collect();
    let text = format!(
        r#"{{"v":1,"kind":"eem.history","format":1,"exportedAt":"2026-12-14T10:00:00.000Z","generator":"eem-server test","session":{{"id":"src","title":"Dense","topic":"t","world":"Altis","map":"Altis","visibility":"private","createdAt":1700000000000,"revision":{n},"compactedBefore":0}},"authors":[{{"key":"a1","name":"Archivist"}}],"branches":[],"snapshots":[],"ops":[{}]}}"#,
        ops.join(",")
    );
    let mut w = local(p);
    let sha = crypto::sha256_hex(text.as_bytes());
    let chunk = 128 * 1024;
    let parts: Vec<&str> = text.as_bytes().chunks(chunk).map(|c| std::str::from_utf8(c).unwrap()).collect();
    let k = parts.len();
    let frame = |i: usize| format!(r#"{{"v":1,"kind":"session.import","action":"put","i":{i},"n":{k},"size":{},"sha256":"{sha}","data":{}}}"#, text.len(), json::stringify(&Value::from(parts[i])));
    for i in 0..k - 1 {
        let a = ask(&mut w, &frame(i), &["session.import.ack", "session.import.inspect"]);
        assert_eq!(a.get("ok").as_bool(), Some(true), "{a:?}");
    }
    // While the server reads the whole file, someone else asks it something: the answer must
    // come well before the file is read (under the lock it came after).
    let probe = |w: &mut Ws, f: &str, kind: &str| -> (Value, std::time::Duration, std::time::Duration) {
        w.send(f);
        let t0 = std::time::Instant::now();
        std::thread::sleep(std::time::Duration::from_millis(30));
        let h = std::thread::spawn(move || {
            let (st, _) = http(p, "GET", "/v1/health", &[], "");
            assert_eq!(st, 200);
            std::time::Instant::now()
        });
        let k = format!(r#""kind":"{kind}""#);
        let v = jparse(&w.wait(|t| t.contains(&k), kind));
        let t_done = std::time::Instant::now();
        let t_health = h.join().unwrap();
        (v, t_health.duration_since(t0), t_done.duration_since(t0))
    };
    for (f, kind, key) in [(frame(k - 1), "session.import.inspect", "staged"), (r#"{"v":1,"kind":"session.import","action":"commit","mode":"new"}"#.to_string(), "session.imported", "ok")] {
        let (v, health, read) = probe(&mut w, &f, kind);
        assert_eq!(v.get(key).as_bool(), Some(true), "{v:?}");
        eprintln!("{kind}: health answered at {health:?}, the file read at {read:?}");
        assert!(health + std::time::Duration::from_millis(150) < read, "{kind}: the server answered nobody while it read the file (health {health:?}, file {read:?})");
    }
}

/// What the game's self-test (extension/mfile_selftest.py) sends from this machine: a cut-off
/// archive and a header with nothing in it. Neither inspects ok, neither can be committed, and the
/// server's own machine is outside the 3 s upload pace (dc53e5b), so a second try is refused for
/// what it is, not for coming too soon. A stranger still gets the pace.
#[test]
fn a_cut_or_empty_archive_is_never_staged_and_this_machine_has_no_upload_pace() {
    let srv = start("imp-cut", &[], &[]);
    let p = srv.port;
    let mut me = local(p);
    let whole = archive("cut", 40, "Altis", false);
    let cut = &whole[..whole.len() * 2 / 3];
    let header = r#"{"v":1,"kind":"eem.history","format":1}"#;
    for (what, text) in [("cut", cut), ("header", header), ("header again", header), ("cut again", cut)] {
        let a = upload(&mut me, text, 1024, "");
        assert_eq!(a.str_of("kind"), Some("session.import.inspect"), "{what}: {a:?}");
        assert_eq!(a.get("ok").as_bool(), Some(false), "{what} must not inspect ok: {a:?}");
        assert!(a.get("staged").as_bool() != Some(true), "{what}: nothing staged: {a:?}");
        let c = commit(&mut me, r#","mode":"new""#);
        assert_eq!(c.str_of("error"), Some("nothing-staged"), "{what} cannot be committed: {c:?}");
    }
    // The whole file right after: staged, from this machine with no wait.
    let ok = upload(&mut me, &whole, 1024, "");
    assert_eq!((ok.get("ok").as_bool(), ok.get("entities").as_f64()), (Some(true), Some(40.0)), "{ok:?}");
    // From another machine the pace holds: the second start inside 3 s is refused.
    let mut far = remote(p, "198.51.100.77");
    let _ = upload(&mut far, header, 1024, "");
    let again = upload(&mut far, header, 1024, "");
    assert_eq!(again.str_of("error"), Some("import-rate-limited"), "{again:?}");
}

/// `archive` with two operations of a branch the file does not list, revisions 2 and `n + 2`, the
/// way a server exported a session whose branch had been deleted (its operations stay in the log).
fn with_deleted_branch(prefix: &str, n: usize, branch: &str, digest: &str) -> String {
    let op = |rev: usize, x: usize, id: &str, on: &str| {
        let b = if on.is_empty() { String::new() } else { format!(r#","branch":"{on}""#) };
        format!(r#"{{"revision":{rev},"type":"entity.create","entityId":"{id}","author":"a1","timestamp":1700000000000{b},"payload":{{"kind":"Object","class":"Land_CamoBox","position":[{x},0,0],"rotation":[0,0,0]}}}}"#)
    };
    let mut ops = vec![op(1, 1, &format!("{prefix}_1"), ""), op(2, 9, "gone_1", branch)];
    ops.extend((2..=n).map(|i| op(i + 1, i, &format!("{prefix}_{i}"), "")));
    ops.push(op(n + 2, 9, "gone_2", branch));
    let last = n + 2;
    format!(
        r#"{{"v":1,"kind":"eem.history","format":1,"exportedAt":"2026-12-02T18:25:28.000Z","generator":"eem-server 0.6.1","session":{{"id":"src","title":"","topic":"","world":"Altis","map":"Altis","visibility":"private","createdAt":1700000000000,"revision":{last},"compactedBefore":0}},"authors":[{{"key":"a1","name":"Archivist"}}],"branches":[{{"name":"main","parent":"","base":0,"head":{last}}}],"snapshots":[{{"id":"snap_v1","revision":{last},"createdAt":1700000000000,"label":"v1","author":"a1"}}],"ops":[{}]{digest}}}"#,
        ops.join(",")
    )
}

#[test]
fn a_file_with_operations_of_a_deleted_branch_comes_in_without_them() {
    let srv = start("imp-orphans", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    // The state the main line ends in, as a clean export of it says.
    let (_, raw) = http(p, "POST", "/admin/api/import", ADM, &format!(r#"{{"archive":{},"sessionId":"orp_ref"}}"#, archive("arc", 3, "Altis", false)));
    assert!(raw.contains(r#""ok":true"#), "{raw}");
    let (_, raw) = http(p, "GET", "/v1/session/orp_ref/export", ADM, "");
    let digest = jbody(&raw).get("stats").str_of("headDigest").unwrap().to_string();

    let good = with_deleted_branch("arc", 3, "test", &format!(r#","stats":{{"headDigest":"{digest}"}}"#));
    let (st, raw) = http(p, "POST", "/admin/api/import/inspect", ADM, &good);
    assert_eq!(st, 200, "{raw}");
    let v = jbody(&raw);
    assert_eq!(v.get("ops").as_f64(), Some(3.0), "{raw}");
    assert_eq!(v.get("dropped").get("ops").as_f64(), Some(2.0), "what is left out is said: {raw}");
    assert!(json::stringify(v.get("dropped").get("branches")).contains("test"), "{raw}");
    let (st, raw) = http(p, "POST", "/admin/api/import", ADM, &format!(r#"{{"archive":{good},"sessionId":"orp_s1"}}"#));
    assert_eq!(st, 200, "{raw}");
    assert_eq!(jbody(&raw).get("dropped").get("ops").as_f64(), Some(2.0), "{raw}");

    // The branch did not come back, and the version saved past the last operation kept still serves.
    let (_, raw) = http(p, "GET", "/admin/api/git?sessionId=orp_s1", ADM, "");
    assert!(!raw.contains(r#""name":"test""#), "{raw}");
    let mut w = local(p);
    w.send(r#"{"v":1,"kind":"session.join","sessionId":"orp_s1","clientId":"cli_o","name":"O","world":"Altis"}"#);
    w.wait(|t| t.contains(r#""kind":"session.state""#), "the state");
    let snap = ask(&mut w, r#"{"v":1,"kind":"snapshot.request","sessionId":"orp_s1"}"#, &["snapshot.state", "error"]);
    let text = json::stringify(&snap);
    assert!(text.contains("arc_3") && !text.contains("gone_"), "{text}");

    // Hostile or damaged files stay out: main does not add up without them, nothing vouches for
    // it, or the name is no branch name at all.
    let bad = |text: &str, why: &str| {
        let (_, raw) = http(p, "POST", "/admin/api/import", ADM, text);
        assert!(raw.contains(r#""error":"bad-op""#) && raw.contains("operation #2"), "{why}: {raw}");
    };
    bad(&with_deleted_branch("arc", 3, "test", r#","stats":{"headDigest":"deadbeef"}"#), "a digest that does not match");
    bad(&with_deleted_branch("arc", 3, "test", ""), "no digest");
    bad(&with_deleted_branch("arc", 3, "../x", &format!(r#","stats":{{"headDigest":"{digest}"}}"#)), "a bad name");
}

#[test]
fn a_session_with_a_deleted_branch_imports_its_own_export() {
    let srv = start("imp-delbranch", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let (mut h, _, _) = create(p, "del_s1", "Altis", None);
    h.send(&create_op("del_s1", "main_1", 1));
    h.wait(|t| t.contains("op.ack"), "ack");
    h.send(r#"{"v":1,"kind":"branch.create","sessionId":"del_s1","name":"side"}"#);
    h.send(r#"{"v":1,"kind":"branch.switch","sessionId":"del_s1","name":"side"}"#);
    h.wait(|t| t.contains(r#""switched":true"#), "on the branch");
    h.send(&create_op("del_s1", "side_1", 2));
    h.wait(|t| t.contains("op.ack"), "ack");
    h.send(r#"{"v":1,"kind":"snapshot.create","sessionId":"del_s1","label":"late"}"#);
    h.wait(|t| t.contains("snapshot.saved"), "a version");
    h.send(r#"{"v":1,"kind":"branch.delete","sessionId":"del_s1","name":"side"}"#);
    h.wait(|t| t.contains(r#""kind":"branch.list""#) && !t.contains(r#""name":"side""#), "deleted");
    let (_, raw) = http(p, "GET", "/v1/session/del_s1/export", ADM, "");
    let text = json::stringify(&jbody(&raw));
    assert!(text.contains("main_1") && !text.contains("side_1"), "a deleted branch is not exported: {text}");
    let (st, raw) = http(p, "POST", "/admin/api/import", ADM, &format!(r#"{{"archive":{text},"sessionId":"del_s2"}}"#));
    assert_eq!(st, 200, "{raw}");
}

fn join(p: u16, code: &str, cid: &str, world: &str, more: &str) -> (Ws, Value) {
    let mut w = local(p);
    w.send(&format!(r#"{{"v":1,"kind":"session.join","code":"{code}","clientId":"{cid}","name":"{cid}","world":"{world}"{more}}}"#));
    let st = jparse(&w.wait(|t| t.contains(r#""kind":"session.state""#) || t.contains(r#""kind":"error""#), "the state"));
    (w, st)
}

/// Every text frame that arrives in the next `ms`.
fn frames(w: &mut Ws, sid: &str, ms: u64) -> Vec<String> {
    std::thread::sleep(std::time::Duration::from_millis(ms));
    // A question every member may ask ends the wait: what came before it is what was sent.
    w.send(&format!(r#"{{"v":1,"kind":"session.list","sessionId":"{sid}"}}"#));
    let got = std::cell::RefCell::new(Vec::new());
    let _ = w.wait(
        |t| {
            got.borrow_mut().push(t.to_string());
            t.contains(r#""kind":"session.list"#)
        },
        "the list",
    );
    got.into_inner()
}

fn of_kind(all: &[String], kind: &str) -> Vec<Value> {
    all.iter().filter(|t| t.contains(&format!(r#""kind":"{kind}""#))).map(|t| jparse(t)).filter(|v| v.str_of("kind") == Some(kind)).collect()
}

#[test]
fn a_member_on_the_same_terrain_gets_the_new_content_whatever_revision_it_was_at() {
    let srv = start("imp-reload", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let (mut h, sid, code) = create(p, "rel_s1", "Altis", None);
    for i in 0..8 {
        h.send(&create_op(&sid, &format!("old_{i}"), i));
        h.wait(|t| t.contains("op.ack"), "ack");
    }
    let (mut m, _) = join(p, &code, "cli_m", "Altis", "");
    // One who leaves for a moment, at revision 8 of the content that is about to go.
    let (away, st) = join(p, &code, "cli_away", "Altis", "");
    let token = st.get("you").str_of("resumeToken").expect("a resume token").to_string();
    drop(away);
    std::thread::sleep(std::time::Duration::from_millis(300));

    upload(&mut h, &archive("arc", 3, "Altis", false), 1 << 17, "");
    let r = commit(&mut h, r#","mode":"replace","replace":true"#);
    assert_eq!(r.get("ok").as_bool(), Some(true), "{r:?}");
    // The new history ends at 3, below the 8 the game counts: only a restore reaches it.
    let got = frames(&mut m, &sid, 200);
    let snap = of_kind(&got, "snapshot.state");
    assert_eq!(snap.len(), 1, "{got:?}");
    assert_eq!(snap[0].get("restore").as_bool(), Some(true));
    let text = json::stringify(&snap[0]);
    assert!(text.contains("arc_3") && !text.contains("old_"), "{text}");
    assert_eq!(of_kind(&got, "resync.required").len(), 1);
    assert!(of_kind(&got, "mission.replaced").is_empty(), "nobody is asked anything when the terrain stays: {got:?}");

    let (mut back, st) = join(p, &code, "cli_away", "Altis", &format!(r#","since":8,"resumeToken":"{token}""#));
    assert_eq!(st.str_of("kind"), Some("session.state"), "{st:?}");
    assert_eq!(st.get("ops").as_arr().map(|a| a.len()), Some(0), "no tail counted in the old history: {st:?}");
    let snap = jparse(&back.wait(|t| t.contains(r#""kind":"snapshot.state""#), "the whole mission"));
    assert!(snap.get("restore").as_bool() == Some(true) && json::stringify(&snap).contains("arc_3"), "{snap:?}");
}

#[test]
fn a_replace_on_another_terrain_moves_the_session_and_leaves_its_members_where_they_are() {
    let srv = start("imp-world", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let (mut h, sid, code) = create(p, "wld_s1", "Altis", Some("198.51.100.40"));
    h.send(&create_op(&sid, "old_1", 1));
    h.wait(|t| t.contains("op.ack"), "ack");
    let (mut m, _) = join(p, &code, "cli_m", "Altis", "");
    let (mut b, _) = join(p, &code, "cli_b", "Altis", "");
    b.send(&format!(r#"{{"v":1,"kind":"branch.create","sessionId":"{sid}","name":"side"}}"#));
    b.send(&format!(r#"{{"v":1,"kind":"branch.switch","sessionId":"{sid}","name":"side"}}"#));
    b.wait(|t| t.contains(r#""switched":true"#), "on the branch");

    // Without the flag, today's refusal; with it, still only the host's or an admin's to say.
    let file = archive("arc", 2, "Stratis", false);
    let ins = upload(&mut h, &file, 1 << 17, "");
    assert_eq!(ins.get("ok").as_bool(), Some(true), "{ins:?}");
    let r = commit(&mut h, r#","mode":"replace","replace":true"#);
    assert_eq!(r.str_of("error"), Some("world-mismatch"), "{r:?}");
    let r = commit(&mut h, r#","mode":"replace","replace":true,"changeWorld":"yes""#);
    assert_eq!(r.str_of("error"), Some("world-mismatch"), "only true is a yes: {r:?}");
    for role in ["editor", "viewer", "moderator"] {
        h.send(&format!(r#"{{"v":1,"kind":"lobby.role","sessionId":"{sid}","clientId":"cli_m","role":"{role}"}}"#));
        std::thread::sleep(std::time::Duration::from_millis(3100)); // one upload start per 3 s
        let ins = upload(&mut m, &file, 1 << 17, "");
        assert_eq!(ins.get("ok").as_bool(), Some(true), "{ins:?}");
        let r = commit(&mut m, r#","mode":"replace","replace":true,"changeWorld":true"#);
        assert_eq!(r.str_of("error"), Some("forbidden"), "{role}: {r:?}");
    }

    let r = commit(&mut h, r#","mode":"replace","replace":true,"changeWorld":true"#);
    assert_eq!(r.get("ok").as_bool(), Some(true), "{r:?}");
    assert_eq!(r.get("worldChanged").as_bool(), Some(true), "{r:?}");
    assert_eq!(r.str_of("world"), Some("Stratis"));
    assert_eq!(r.get("membersBehind").as_f64(), Some(3.0), "the host as well: its Eden is on Altis: {r:?}");

    // A member on main is asked, with no `by` a 0.7.0 game could take for itself, and gets none
    // of the other terrain's content.
    let got = frames(&mut m, &sid, 200);
    let f = of_kind(&got, "mission.replaced");
    assert_eq!(f.len(), 1, "{got:?}");
    assert_eq!((f[0].str_of("world"), f[0].get("worldChanged").as_bool(), f[0].str_of("by")), (Some("Stratis"), Some(true), Some("")), "{f:?}");
    assert_eq!((f[0].str_of("reason"), f[0].get("detached").as_bool()), (Some("import"), Some(true)));
    assert!(of_kind(&got, "snapshot.state").is_empty() && of_kind(&got, "resync.required").is_empty() && of_kind(&got, "op.broadcast").is_empty(), "{got:?}");
    // Its next edit is refused rather than put on a terrain it was not made for.
    m.send(&opj(&sid, "cli_m", "op_late", "late_1", "entity.create", r#"{"kind":"Object","class":"Land_CamoBox","position":[1,0,0],"rotation":[0,0,0]}"#));
    let rej = m.wait(|t| t.contains("op.rejected"), "a refusal");
    assert!(rej.contains("detached"), "{rej}");

    // Someone on a branch: `world` is their own terrain, so a 0.7.0 game does not move by itself.
    let got = frames(&mut b, &sid, 0);
    let f = of_kind(&got, "mission.replaced");
    assert_eq!(f.len(), 1, "{got:?}");
    assert_eq!((f[0].str_of("branch"), f[0].str_of("world"), f[0].str_of("movedTo")), (Some("side"), Some("Altis"), Some("Stratis")), "{f:?}");
    assert_eq!((f[0].get("worldChanged").as_bool(), f[0].get("branchKept").as_bool()), (Some(false), Some(false)), "{f:?}");
    assert!(of_kind(&got, "snapshot.state").is_empty() && of_kind(&got, "resync.required").is_empty(), "{got:?}");

    // The session is there now: from its new terrain anyone comes in as usual, from the old one not.
    let (_, st) = join(p, &code, "cli_new", "Stratis", "");
    assert!(json::stringify(&st).contains("arc_2"), "{st:?}");
    let (_, st) = join(p, &code, "cli_old", "Altis", "");
    assert_eq!(st.str_of("code"), Some("world-mismatch"), "{st:?}");
    // The old content, its branch included, waits in the trash.
    let trash: Vec<_> = std::fs::read_dir(srv.dirs[0].join("trash")).expect("a trash folder").flatten().collect();
    assert_eq!(trash.len(), 1);
}

#[test]
fn a_file_without_a_terrain_keeps_the_sessions() {
    let srv = start("imp-noworld", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let (mut h, _, code) = create(p, "now_s1", "Altis", None);
    h.send(&create_op("now_s1", "old_1", 1));
    h.wait(|t| t.contains("op.ack"), "ack");
    let (st, raw) = http(p, "POST", "/admin/api/import", ADM, &format!(r#"{{"archive":{},"sessionId":"now_s1","replace":true}}"#, archive("arc", 2, "", false)));
    assert_eq!(st, 200, "{raw}");
    let (_, st) = join(p, &code, "cli_x", "Stratis", "");
    assert_eq!(st.str_of("code"), Some("world-mismatch"), "still an Altis session: {st:?}");
    // The console's way to another terrain takes the same confirmation.
    let body = |more: &str| format!(r#"{{"archive":{},"sessionId":"now_s1","replace":true{more}}}"#, archive("arc", 2, "Stratis", false));
    let (st, raw) = http(p, "POST", "/admin/api/import", ADM, &body(""));
    assert!(st == 409 && raw.contains("world-mismatch"), "{raw}");
    let (st, raw) = http(p, "POST", "/admin/api/import", ADM, &body(r#","changeWorld":true"#));
    assert!(st == 200 && raw.contains(r#""world":"Stratis""#), "{raw}");
}
