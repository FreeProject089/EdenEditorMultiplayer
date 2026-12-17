//! "Share my editor preferences": a member offers its Eden preference values (`prefs.offer`) and
//! the others see them (`prefs.state`). A relay only: nothing stored, nothing replayed to a later
//! joiner, nothing in the op log.

mod common;
use common::json::Value;
use common::*;

fn offer(sid: &str, cid: &str, items: &str) -> String {
    format!(r#"{{"v":1,"kind":"prefs.offer","sessionId":"{sid}","clientId":"{cid}","items":{items}}}"#)
}

/// Reads frames until one matches `want`, or none comes within `ms` (then None).
fn maybe(w: &mut Ws, ms: u64, want: &str) -> Option<String> {
    w.0.set_read_timeout(Some(std::time::Duration::from_millis(ms))).unwrap();
    let mut out = None;
    while let Some((op, p)) = read_frame(&mut w.0) {
        let t = String::from_utf8_lossy(&p).into_owned();
        if op == 0x1 && t.contains(want) {
            out = Some(t);
            break;
        }
    }
    w.0.set_read_timeout(Some(std::time::Duration::from_secs(20))).unwrap();
    out
}

#[test]
fn an_offer_goes_to_the_others_once_and_is_kept_nowhere() {
    let srv = start("prefs", &[], &[("EEM_ADMIN_TOKEN", TOK)]);
    let p = srv.port;
    let sid = "prefs_s1";
    let mut a = Ws::join(p, sid, "cli_a");
    let mut b = Ws::join(p, sid, "cli_b");
    let st = jparse(&{
        let mut c = Ws::join(p, "prefs_other", "cli_x");
        c.send(r#"{"v":1,"kind":"sync.full","sessionId":"prefs_other"}"#);
        c.wait(|t| t.contains("sync.full.state"), "x");
        // A stranger to prefs_s1 cannot offer into it.
        c.send(&offer(sid, "cli_x", r#"[["camSpeed",2]]"#));
        c.wait(|t| t.contains(r#""kind":"error""#), "the refusal")
    });
    assert!(matches!(st.str_of("code"), Some("unknown-session") | Some("not-joined")), "{st:?}");

    // Bad payloads, each refused whole.
    for bad in [r#"[]"#, r#"[["cam-speed",1]]"#, r#"[["camSpeed","fast"]]"#, r#"[["camSpeed",1,2]]"#, r#"[["a",null]]"#, r#"{"camSpeed":1}"#, &format!("[{}]", vec![r#"["k",1]"#; 33].join(",")), r#"[["abcdefghijabcdefghijabcdefghijabc",1]]"#] {
        a.send(&offer(sid, "cli_a", bad));
        let e = a.wait(|t| t.contains(r#""kind":"error""#), "the refusal");
        assert!(e.contains("prefs-bad-payload"), "{bad}: {e}");
    }
    a.send(&offer(sid, "cli_b", r#"[["camSpeed",2]]"#));
    assert!(a.wait(|t| t.contains(r#""kind":"error""#), "refusal").contains("prefs-bad-payload"), "not someone else's offer");

    let items = format!("[{}]", (0..32).map(|i| format!(r#"["k{i}",{}]"#, if i % 2 == 0 { "1.5".to_string() } else { "true".to_string() })).collect::<Vec<_>>().join(","));
    a.send(&offer(sid, "cli_a", &items));
    let got = jparse(&b.wait(|t| t.contains(r#""kind":"prefs.state""#), "the offer"));
    assert_eq!(got.str_of("clientId"), Some("cli_a"));
    assert_eq!(got.str_of("name"), Some("cli_a"));
    assert_eq!(got.get("items").as_arr().map(|a| a.len()), Some(32));
    assert_eq!(common::json::stringify(&got.get("items").as_arr().unwrap()[1]), r#"["k1",true]"#);
    assert!(maybe(&mut a, 500, r#""kind":"prefs.state""#).is_none(), "the sender does not get its own offer");

    // One per 10 s per member.
    a.send(&offer(sid, "cli_a", r#"[["camSpeed",3]]"#));
    assert!(a.wait(|t| t.contains(r#""kind":"error""#), "refusal").contains("prefs-rate-limited"));
    // ...per member: b may offer now.
    b.send(&offer(sid, "cli_b", r#"[["camSpeed",4]]"#));
    a.wait(|t| t.contains(r#""kind":"prefs.state""#) && t.contains("cli_b"), "b's offer");

    // A later joiner is sent none of it, and nothing reached the op log.
    let mut c = Ws::join(p, sid, "cli_c");
    assert!(maybe(&mut c, 800, "prefs.state").is_none(), "not replayed to a joiner");
    let (_, raw) = http(p, "GET", &format!("/admin/api/activity?sessionId={sid}"), ADM, "");
    assert!(!raw.contains("camSpeed") && !raw.contains("k31"), "{raw}");
    drop((a, b, c));
    let data = stop_keep(srv);
    let mut found = Vec::new();
    fn walk(d: &std::path::Path, found: &mut Vec<String>) {
        for e in std::fs::read_dir(d).into_iter().flatten().flatten() {
            let p = e.path();
            if p.is_dir() {
                walk(&p, found);
            } else if std::fs::read(&p).map(|b| String::from_utf8_lossy(&b).contains("camSpeed")).unwrap_or(false) {
                found.push(p.display().to_string());
            }
        }
    }
    walk(&data, &mut found);
    assert!(found.is_empty(), "an offer is written nowhere: {found:?}");
}

#[test]
fn features_announce_prefs_offer() {
    let srv = start("prefs-feat", &[], &[]);
    let mut w = local_join(srv.port);
    let st: Value = jparse(&w.wait(|t| t.contains(r#""kind":"session.state""#), "state"));
    assert!(common::json::stringify(st.get("features")).contains("prefsOffer"), "{:?}", st.get("features"));
}

fn local_join(p: u16) -> Ws {
    let (s, st) = upgrade(v4(p), &format!("127.0.0.1:{p}"), None);
    assert_eq!(st, 101);
    let mut w = Ws(s);
    w.send(r#"{"v":1,"kind":"session.join","sessionId":"prefs_f","clientId":"cli_f","name":"F"}"#);
    w
}
