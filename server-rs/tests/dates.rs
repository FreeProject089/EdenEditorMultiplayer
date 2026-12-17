//! Dates in history. The game stamps its ops with Arma's uptime (`diag_tickTime` in ms: 754321 is
//! twelve minutes into a session), so every history view that showed the client's stamp read 1970,
//! "20,000 days ago". The server now stamps an op with its own clock when it takes it; these tests
//! send uptime stamps like the game does and check every date field the API serves.

mod common;
use common::json::Value;
use common::*;

fn now_ms() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as f64
}

/// Every number under a date key (`timestamp`, `at`, or a key ending in `At`), with its path.
fn dates(v: &Value, path: &str, out: &mut Vec<(String, f64)>) {
    match v {
        Value::Obj(o) => {
            for (k, x) in o.iter() {
                let p = format!("{path}.{k}");
                if let Value::Num(n) = x {
                    if k == "timestamp" || k == "at" || k.ends_with("At") {
                        out.push((p.clone(), *n));
                    }
                }
                dates(x, &p, out);
            }
        }
        Value::Arr(a) => {
            for (i, x) in a.iter().enumerate() {
                dates(x, &format!("{path}[{i}]"), out);
            }
        }
        _ => {}
    }
}

/// All date fields of `v` lie between t0 and t1 (a few seconds of slack for the server's clock).
fn all_real(what: &str, v: &Value, t0: f64, t1: f64, at_least: usize) {
    let mut d = Vec::new();
    dates(v, "", &mut d);
    assert!(d.len() >= at_least, "{what}: expected at least {at_least} date fields, found {d:?}");
    for (p, n) in &d {
        assert!(*n >= t0 - 5000.0 && *n <= t1 + 5000.0, "{what}{p} = {n}, not a time of this test ({t0}..{t1})");
    }
}

fn op(sid: &str, cid: &str, id: &str, ent: &str, typ: &str, payload: &str, ts: u64) -> String {
    format!(r#"{{"v":1,"kind":"op.submit","op":{{"operationId":"{id}","clientId":"{cid}","sessionId":"{sid}","revision":0,"entityId":"{ent}","baseRevision":0,"type":"{typ}","payload":{payload},"timestamp":{ts}}}}}"#)
}

fn query(w: &mut Ws, rq: u32, view: &str, sid: &str) -> Value {
    w.send(&format!(r#"{{"v":1,"kind":"ui.query","reqId":{rq},"view":"{view}","params":{{"sessionId":"{sid}"}}}}"#));
    let t = w.wait(|t| t.contains(r#""kind":"ui.result""#) && t.contains(&format!(r#""reqId":{rq}"#)), view);
    let v = jparse(&t);
    assert_eq!(v.get("ok").as_bool(), Some(true), "{view}: {t}");
    v
}

#[test]
fn every_history_date_is_the_servers_time_not_the_games_uptime() {
    let srv = start("dates", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let sid = "dates_s1";
    let t0 = now_ms();
    let mut a = Ws::join(p, sid, "cli_a");
    let mut b = Ws::join(p, sid, "cli_b");
    a.send(&op(sid, "cli_a", "op_d1", "ent_1", "entity.create", r#"{"kind":"Object","class":"B_Soldier_F","position":[1,2,3],"rotation":[0,0,0]}"#, 754321));
    let echo = jparse(&b.wait(|t| t.contains("op_d1"), "the op"));
    a.send(&op(sid, "cli_a", "op_d2", "ent_1", "entity.transform", r#"{"position":[4,5,6]}"#, 754999));
    b.wait(|t| t.contains("op_d2"), "the second op");
    b.send(&op(sid, "cli_b", "op_d3", "ent_2", "entity.create", r#"{"kind":"Object","class":"C_Car","position":[7,8,9],"rotation":[0,0,0]}"#, 12));
    a.wait(|t| t.contains("op_d3"), "b's op");
    a.send(&format!(r#"{{"v":1,"kind":"branch.create","sessionId":"{sid}","name":"feat"}}"#));
    a.wait(|t| t.contains(r#""feat""#), "the branch");
    let t1 = now_ms();

    // The op as the others receive it: the server's time under the same name.
    all_real("op broadcast", &echo, t0, t1, 1);

    for view in ["activity", "history", "git"] {
        let v = query(&mut a, 40, view, sid);
        all_real(&format!("ui.query {view}"), &v, t0, t1, 2);
    }
    for path in [format!("/admin/api/activity?sessionId={sid}"), format!("/admin/api/git?sessionId={sid}"), "/admin/api/overview".to_string()] {
        let (st, raw) = http(p, "GET", &path, ADM, "");
        assert_eq!(st, 200, "{path}: {raw}");
        all_real(&path, &jbody(&raw), t0, t1, 1);
    }
    // The archive keeps each op's time, so a re-import shows the same dates.
    let (st, raw) = http(p, "GET", &format!("/v1/session/{sid}/export"), ADM, "");
    assert_eq!(st, 200, "{raw}");
    let arch = jbody(&raw);
    let mut d = Vec::new();
    dates(arch.get("ops"), "ops", &mut d);
    assert_eq!(d.len(), 3, "{d:?}");
    assert!(d.iter().all(|(_, n)| *n >= t0 - 5000.0 && *n <= t1 + 5000.0), "{d:?}");
}

/// Data written before the fix keeps the game's uptime in its ops. Those stamps are not repaired
/// (each one is in the replica hash chain, and no file says when an op was made), so every reader
/// treats a time before 2001 as unknown: no field, or 0 where the field is a number, never 1970.
#[test]
fn old_uptime_stamps_read_as_unknown() {
    let srv = start("dates-old", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let sid = "dates_old";
    let mut a = Ws::join(p, sid, "cli_a");
    a.send(&op(sid, "cli_a", "op_o1", "ent_1", "entity.create", r#"{"kind":"Object","class":"B_Soldier_F","position":[1,2,3],"rotation":[0,0,0]}"#, 754321));
    a.wait(|t| t.contains(r#""kind":"op.ack""#), "the ack");
    drop(a);
    let data = stop_keep(srv);
    // Rewrite the stored stamp as a 0.7.0 server stored it: the client's uptime.
    let log = project_dir(&data, sid).join("log.jsonl");
    let text = std::fs::read_to_string(&log).expect("the op log");
    let i = text.find(r#""timestamp":"#).expect("a stamp") + 12;
    let j = i + text[i..].find(|c: char| !c.is_ascii_digit() && c != '.').unwrap();
    std::fs::write(&log, format!("{}754321{}", &text[..i], &text[j..])).unwrap();

    let srv = start_in(data, "dates-old2", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    // Another member: cli_a's id is held by its resume token now.
    let mut a = Ws::join(p, sid, "cli_c");
    let t1 = now_ms();
    let mut found = Vec::new();
    for view in ["activity", "history", "git"] {
        let v = query(&mut a, 41, view, sid);
        if view == "activity" {
            let e = &v.get("data").get("entries").as_arr().expect("entries")[0];
            assert_eq!(e.get("entityId").as_str(), Some("ent_1"), "the old op is there");
            assert!(e.get_opt("at").is_none(), "with no time: {e:?}");
        }
        dates(&v, view, &mut found);
    }
    for path in [format!("/admin/api/activity?sessionId={sid}"), format!("/admin/api/git?sessionId={sid}"), "/admin/api/overview".to_string()] {
        let (_, raw) = http(p, "GET", &path, ADM, "");
        dates(&jbody(&raw), &path, &mut found);
    }
    for (path, n) in &found {
        assert!(*n == 0.0 || (*n > 978_307_200_000.0 && *n <= t1 + 5000.0), "{path} = {n}: an uptime stamp leaked as a date");
    }
}
