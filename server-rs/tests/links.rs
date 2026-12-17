//! Heal of links. The whole digest (sync.verify) ends with the connections, the heal's entity pages
//! carried none: two editors that differed only by a link failed verify again and again while the
//! heal found 0 divergent entities (two-PC session, 0.7: 8 mismatches, `heal divergent=0`).

mod common;
use common::json::Value;
use common::*;

fn djb2(s: &str) -> String {
    let mut h: u32 = 5381;
    for u in s.encode_utf16() {
        h = h.wrapping_mul(33).wrapping_add(u as u32);
    }
    format!("{:08x}", h)
}

fn create(sid: &str, cid: &str, n: u32, ent: &str, x: u32) -> String {
    opj(sid, cid, &format!("op_{sid}_{n}"), ent, "entity.create", &format!(r#"{{"kind":"Object","class":"Land_CamoBox","position":[{x},0,0],"rotation":[0,0,0]}}"#))
}

/// The session's entities and, when `link`, one Sync link between the two.
fn session(p: u16, sid: &str, link: bool) -> Ws {
    let mut w = Ws::join(p, sid, "cli_h");
    w.send(&create(sid, "cli_h", 1, "ent_a", 1));
    w.wait(|t| t.contains("op.ack"), "ack 1");
    w.send(&create(sid, "cli_h", 2, "ent_b", 2));
    w.wait(|t| t.contains("op.ack"), "ack 2");
    if link {
        w.send(&opj(sid, "cli_h", &format!("op_{sid}_3"), "connection", "connection.add", r#"{"connection":"Sync","from":"ent_a","to":"ent_b"}"#));
        w.wait(|t| t.contains("op.ack"), "ack 3");
    }
    w
}

fn ask(w: &mut Ws, frame: &str, want: &str) -> Value {
    w.send(frame);
    jparse(&w.wait(|t| t.contains(want), want))
}

#[test]
fn two_editors_that_differ_only_by_a_link_find_it_and_can_repair_it() {
    let srv = start("links", &[], &[]);
    let p = srv.port;
    let mut a = session(p, "lnk_with", true);
    let mut b = session(p, "lnk_without", false);

    // Verify: the two whole digests differ.
    let da = ask(&mut a, r#"{"v":1,"kind":"sync.verify","sessionId":"lnk_with","revision":3,"digest":"x"}"#, "sync.mismatch");
    let db = ask(&mut b, r#"{"v":1,"kind":"sync.verify","sessionId":"lnk_without","revision":2,"digest":"x"}"#, "sync.mismatch");
    assert_ne!(da.str_of("expected"), db.str_of("expected"), "the link is in the whole digest");

    // The entity pages: every entity hashes the same on both sides, so they alone find nothing.
    let pa = ask(&mut a, r#"{"v":1,"kind":"sync.digests","sessionId":"lnk_with","revision":3}"#, "sync.digests.page");
    let pb = ask(&mut b, r#"{"v":1,"kind":"sync.digests","sessionId":"lnk_without","revision":2}"#, "sync.digests.page");
    assert_eq!(common::json::stringify(pa.get("entries")), common::json::stringify(pb.get("entries")), "the entities agree");
    // ...but each page now says what the links hash to: the same text the client hashes after `#`.
    assert_eq!(pa.str_of("links"), Some(djb2("Sync|ent_a|ent_b").as_str()), "{pa:?}");
    assert_eq!(pb.str_of("links"), Some(djb2("").as_str()), "{pb:?}");
    assert_eq!(pa.get("linksTotal").as_f64(), Some(1.0));
    assert_eq!(pb.get("linksTotal").as_f64(), Some(0.0));

    // The link pages name exactly the link that differs, in the digest's order.
    let la = ask(&mut a, r#"{"v":1,"kind":"sync.digests","sessionId":"lnk_with","revision":3,"part":"links"}"#, r#""part":"links""#);
    assert_eq!(common::json::stringify(la.get("entries")), r#"[["Sync","ent_a","ent_b"]]"#, "{la:?}");
    assert_eq!(la.get("total").as_f64(), Some(1.0));
    assert_eq!(la.get("done").as_bool(), Some(true));
    assert_eq!(la.str_of("links"), pa.str_of("links"));
    let lb = ask(&mut b, r#"{"v":1,"kind":"sync.digests","sessionId":"lnk_without","revision":2,"part":"links"}"#, r#""part":"links""#);
    assert_eq!(common::json::stringify(lb.get("entries")), "[]");

    // At an older revision the link is not there yet: the pages follow the revision asked for.
    std::thread::sleep(std::time::Duration::from_millis(1100)); // one link walk per second
    let old = ask(&mut a, r#"{"v":1,"kind":"sync.digests","sessionId":"lnk_with","revision":2,"part":"links","offset":0}"#, r#""part":"links""#);
    assert_eq!(old.get("total").as_f64(), Some(0.0), "{old:?}");
}

#[test]
fn link_pages_are_paged_and_their_walk_is_limited() {
    let srv = start("links-page", &[], &[]);
    let p = srv.port;
    let sid = "lnk_many";
    let mut w = Ws::join(p, sid, "cli_h");
    for i in 0..3u32 {
        w.send(&create(sid, "cli_h", i + 1, &format!("ent_{i}"), i));
        w.wait(|t| t.contains("op.ack"), "ack");
    }
    for (n, (f, t)) in [("ent_2", "ent_0"), ("ent_0", "ent_1"), ("ent_1", "ent_2")].iter().enumerate() {
        w.send(&opj(sid, "cli_h", &format!("op_l{n}"), "connection", "connection.add", &format!(r#"{{"connection":"Group","from":"{f}","to":"{t}"}}"#)));
        w.wait(|t| t.contains("op.ack"), "link ack");
    }
    let first = ask(&mut w, r#"{"v":1,"kind":"sync.digests","sessionId":"lnk_many","part":"links","limit":2}"#, r#""part":"links""#);
    assert_eq!(common::json::stringify(first.get("entries")), r#"[["Group","ent_0","ent_1"],["Group","ent_1","ent_2"]]"#, "sorted like the digest");
    assert_eq!(first.get("done").as_bool(), Some(false));
    let rest = ask(&mut w, r#"{"v":1,"kind":"sync.digests","sessionId":"lnk_many","part":"links","limit":2,"offset":2}"#, r#""part":"links""#);
    assert_eq!(common::json::stringify(rest.get("entries")), r#"[["Group","ent_2","ent_0"]]"#);
    assert_eq!(rest.get("done").as_bool(), Some(true));
    // A second walk from 0 within the second is refused; the entity walk is not touched by it.
    let again = ask(&mut w, r#"{"v":1,"kind":"sync.digests","sessionId":"lnk_many","part":"links"}"#, r#""kind":"error""#);
    assert!(common::json::stringify(&again).contains("heal-rate-limited"), "{again:?}");
    let ents = ask(&mut w, r#"{"v":1,"kind":"sync.digests","sessionId":"lnk_many"}"#, "sync.digests.page");
    assert_eq!(ents.get("total").as_f64(), Some(3.0), "{ents:?}");
}
