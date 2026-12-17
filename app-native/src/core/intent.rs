//! The launch order the game reads once: %LOCALAPPDATA%\EEM\intents\<profile>.json (AGENTS.md 4.25).
//! Same fields and order as launcher/src/index.ts writeSpecIntent; the extension deletes the file when it reads it.
use super::paths;
use eem_common::json::{self, Obj, Value};
use std::path::{Path, PathBuf};

pub const TTL_MS: i64 = 15 * 60 * 1000;

#[derive(Clone, Debug, PartialEq)]
pub enum Role {
    Join,
    Host,
    Solo,
}
impl Role {
    pub fn as_str(&self) -> &'static str {
        match self {
            Role::Join => "join",
            Role::Host => "host",
            Role::Solo => "solo",
        }
    }
}

#[derive(Clone, Debug)]
pub struct Spec {
    pub role: Role,
    /// ws:// or wss:// as the game connects.
    pub server_url: String,
    pub session_id: String,
    pub code: String,
    pub world: String,
    pub auto_eden: bool,
    pub second: bool,
    pub title: String,
    pub visibility: String,
    pub max_players: u32,
    /// "<Name>.<World>" and the profile folder ('' = default profile).
    pub mission: Option<(String, String)>,
    /// One-shot ticket traded for a password (the order file never holds a password).
    pub ticket: String,
    pub name: String,
    pub color: String,
    pub lang: String,
    /// Host only: the session's script sharing, the mods it asks of players (name, Workshop id), and
    /// whether a player without them is refused. The game carries them into its session.create
    /// (fn_intentParse, fn_intentRequest), so a session on a server the app does not administer
    /// (the shared one) gets them too.
    pub allow_init: bool,
    pub required_mods: Vec<(String, String)>,
    pub enforce_mods: bool,
    /// Join only: the host seat the app reserved when it imported this session, handed to the game.
    /// Written only when it is for `session_id`.
    pub seat: Option<Seat>,
    /// Join only: a list invite (`eeml_` + 64 hex, core::access) the player pasted, for a session or
    /// a server that lets in listed people only. The game hands it to its `session.join` (`invite`)
    /// with its identity secret. A Secret: no Debug form, kept out of the history.
    pub invite: Option<super::admin::Secret>,
}

/// A host seat on a session the app imported: the server made `client_id` its host and answered the
/// resume token that seat joins with, plus the creator token (host at the first join of a public
/// import). Credentials: the Debug form never shows the tokens, the history log never gets them,
/// and nothing writes them to disk but the order itself (which the extension deletes on reading).
#[derive(Clone, PartialEq, Default)]
pub struct Seat {
    pub session_id: String,
    pub client_id: String,
    pub resume_token: String,
    pub creator_token: String,
    /// The session's join code at import: Join binds the seat to an invite by it when the server's
    /// pre-join check does not name the session (code_matches). Never written to the intent.
    pub code: String,
}

impl Seat {
    /// Whether an invite's code is this seat's session's code (case, spaces and dashes aside).
    pub fn code_matches(&self, code: &str) -> bool {
        let norm = |s: &str| s.chars().filter(|c| c.is_ascii_alphanumeric()).map(|c| c.to_ascii_uppercase()).collect::<String>();
        !self.code.is_empty() && norm(&self.code) == norm(code)
    }
}

impl std::fmt::Debug for Seat {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Seat").field("session_id", &self.session_id).field("client_id", &self.client_id).finish_non_exhaustive()
    }
}

/// The session a join order names: the id the server's pre-join check answered; else, for the
/// session this app imported with a seat kept for it, the seat's own id when the invite carries that
/// session's code (an enforced-mods session answers "missing-mods" without its id). build() then
/// writes the seat only when this id is the seat's.
pub fn join_session_id(answered: Option<&str>, seat: Option<&Seat>, code: &str) -> String {
    match (answered.filter(|x| !x.is_empty()), seat) {
        (Some(id), _) => id.chars().take(64).collect(),
        (None, Some(s)) if s.code_matches(code) => s.session_id.clone(),
        _ => String::new(),
    }
}

/// A token as the server makes them and fn_creatorToken keeps them: 16 to 128 of [A-Za-z0-9_-].
fn token_ok(t: &str) -> bool {
    (16..=128).contains(&t.len()) && t.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// A client id the server takes for a seat (server-rs imports::import_seat): 1 to 64 characters, no
/// control character, not an archive author's `imp_`. The app makes them `ent_` + 16 hex, the
/// shape of the game's own (fn_clientId).
pub fn seat_client_ok(c: &str) -> bool {
    !c.is_empty() && c.len() <= 64 && !c.starts_with("imp_") && c.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// A fresh client id for a seat the app reserves.
pub fn new_seat_client() -> String {
    format!("ent_{}", super::sys::random_hex(8))
}

/// fn_intentParse's whitelist for a required mod: a name of 1 to 64 characters from this set and a
/// Workshop id of at most 20 digits; 128 rows at most. A name it would refuse drops the row there,
/// an id it would refuse drops only the id: the writer does the same, so what the order says is what
/// the game takes.
const MOD_NAME_CHARS: &[u8] = b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-.@ ()&'+";

pub fn required_for_game(rows: &[(String, String)]) -> Vec<(String, String)> {
    rows.iter()
        .filter(|(n, _)| !n.is_empty() && n.len() <= 64 && n.bytes().all(|b| MOD_NAME_CHARS.contains(&b)))
        .map(|(n, id)| (n.clone(), if id.len() <= 20 && id.bytes().all(|b| b.is_ascii_digit()) { id.clone() } else { String::new() }))
        .take(128)
        .collect()
}

pub fn profile_ok(p: &str) -> bool {
    !p.is_empty() && p.len() <= 24 && p.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

/// The addon's whitelist for "mission" (fn_intentParse: 128 chars of alnum _-.%, with a terrain suffix) and
/// "missionProfile" (64 chars, same set). A value it would drop is not written.
pub fn mission_fields_ok(folder: &str, profile: &str) -> bool {
    let set = |s: &str, max: usize| {
        s.len() <= max
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"_-.%".contains(&b))
    };
    !folder.is_empty()
        && folder.find('.').map(|i| i > 0).unwrap_or(false)
        && set(folder, 128)
        && set(profile, 64)
}

pub fn intent_path(dir: &Path, profile: &str) -> PathBuf {
    let name = if profile_ok(profile) {
        profile
    } else {
        "default"
    };
    dir.join(format!("{}.json", name))
}

/// The order as JSON. Field order is part of the contract with the Node writer; the test
/// same_bytes_as_the_node_writer pins it byte for byte.
pub fn build(spec: &Spec, now: i64) -> Value {
    let mut o = Obj::new()
        .with("v", 1)
        .with("role", spec.role.as_str())
        .with("name", spec.name.as_str())
        .with("color", spec.color.as_str())
        .with("autoEden", spec.auto_eden)
        .with("world", spec.world.as_str())
        .with("instance", if spec.second { "second" } else { "main" })
        .with("lang", spec.lang.as_str())
        .with("createdAt", now)
        .with("expiresAt", now + TTL_MS);
    if spec.role != Role::Solo {
        o.set("serverUrl", spec.server_url.as_str().into());
        if !spec.session_id.is_empty() {
            o.set("sessionId", spec.session_id.as_str().into());
        }
        if !spec.code.is_empty() {
            o.set("code", spec.code.as_str().into());
        }
    } else {
        o.set("edenOnly", true.into());
    }
    if spec.role == Role::Host {
        o.set("title", spec.title.as_str().into());
        o.set("visibility", spec.visibility.as_str().into());
        o.set("maxPlayers", spec.max_players.into());
    }
    if let (Some((folder, profile)), true) = (
        &spec.mission,
        spec.role != Role::Join
            && spec
                .mission
                .as_ref()
                .map(|(f, p)| mission_fields_ok(f, p))
                .unwrap_or(false),
    ) {
        o.set("mission", folder.as_str().into());
        o.set("missionProfile", profile.as_str().into());
    }
    if !spec.ticket.is_empty() {
        o.set("ticket", spec.ticket.as_str().into());
    }
    // The reserved seat, for the session it was made for only: `creatorToken`, and `seat` with the
    // client id and resume token the game joins as (names agreed with the addon).
    if let (Role::Join, Some(st)) = (&spec.role, &spec.seat) {
        if !spec.session_id.is_empty() && st.session_id == spec.session_id {
            if token_ok(&st.creator_token) {
                o.set("creatorToken", st.creator_token.as_str().into());
            }
            if seat_client_ok(&st.client_id) && token_ok(&st.resume_token) {
                o.set("seat", Value::Obj(Obj::new().with("clientId", st.client_id.as_str()).with("resumeToken", st.resume_token.as_str())));
            }
        }
    }
    // The list invite, shaped as the server makes them, for a join only (after `seat`: the order of
    // the fields is part of the contract with the addon).
    if let (Role::Join, Some(inv)) = (&spec.role, &spec.invite) {
        if super::access::invite_ok(&inv.0) {
            o.set("invite", inv.0.as_str().into());
        }
    }
    if spec.role == Role::Host {
        let mods = required_for_game(&spec.required_mods);
        o.set("allowInit", spec.allow_init.into());
        o.set("enforceMods", (spec.enforce_mods && !mods.is_empty()).into());
        o.set(
            "requiredMods",
            Value::Arr(mods.iter().map(|(n, id)| Value::Obj(Obj::new().with("name", n.as_str()).with("workshopId", id.as_str()))).collect()),
        );
    }
    Value::Obj(o)
}

/// Write the order (temp file, rename, 0600 where modes exist) and append the history line without secrets.
pub fn write(
    dir: &Path,
    profile: &str,
    spec: &Spec,
    data_dir: &Path,
) -> Result<(PathBuf, i64), String> {
    let now = paths::now_ms();
    let v = build(spec, now);
    let file = intent_path(dir, profile);
    paths::write_atomic(&file, json::stringify(&v).as_bytes()).map_err(|e| e.to_string())?;
    let mut keep = Obj::new().with("at", iso(now)).with("profile", profile);
    if let Some(o) = v.as_obj() {
        for (k, val) in o.iter() {
            // Credentials stay out of the history: the ticket, the join code, the seat, a list invite
            // and any token.
            if k != "ticket" && k != "code" && k != "seat" && k != "invite" && !k.to_ascii_lowercase().contains("token") {
                keep.set(k, val.clone());
            }
        }
    }
    let line = json::stringify(&Value::Obj(keep)) + "\n";
    let _ = std::fs::create_dir_all(data_dir);
    let _ = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(data_dir.join("launch-intents.log"))
        .and_then(|mut f| std::io::Write::write_all(&mut f, line.as_bytes()));
    Ok((file, now))
}

pub fn remove(dir: &Path, profile: &str) {
    let _ = std::fs::remove_file(intent_path(dir, profile));
}

/// An order still waiting for the game (present and not expired).
pub fn pending(dir: &Path, profile: &str) -> bool {
    let f = intent_path(dir, profile);
    let Some(j) = paths::read_text(&f).and_then(|t| json::parse(&t).ok()) else {
        return false;
    };
    let exp = j
        .get("expiresAt")
        .as_f64()
        .map(|x| x as i64)
        .unwrap_or_else(|| j.get("createdAt").as_f64().unwrap_or(0.0) as i64 + TTL_MS);
    exp > paths::now_ms()
}

/// 2026-12-08T10:00:00.000Z from epoch milliseconds.
pub fn iso(ms: i64) -> String {
    let secs = ms.div_euclid(1000);
    let millis = ms.rem_euclid(1000);
    let days = secs.div_euclid(86400);
    let sod = secs.rem_euclid(86400);
    let (y, m, d) = civil(days);
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
        y,
        m,
        d,
        sod / 3600,
        (sod / 60) % 60,
        sod % 60,
        millis
    )
}

/// A host order may be written only when its server answers: a loopback address must have a server
/// listening on its port (`answers`, the health check). Join and solo orders, and a shared server's
/// address (checked by the host flow before), pass.
pub fn server_up(spec: &Spec, answers: impl Fn(u16) -> bool) -> bool {
    if spec.role != Role::Host {
        return true;
    }
    match super::url::Url::parse(&spec.server_url) {
        Some(u) if u.is_loopback() => answers(u.port.unwrap_or(if u.is_tls() { 443 } else { 80 })),
        Some(_) => true,
        None => false,
    }
}

/// Local time with its offset, to the second: "2026-12-15T14:32:00+01:00".
pub fn iso_local(ms: i64, tz_min: i32) -> String {
    let secs = (ms + tz_min as i64 * 60_000).div_euclid(1000);
    let (y, m, d) = civil(secs.div_euclid(86400));
    let sod = secs.rem_euclid(86400);
    let a = tz_min.abs();
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}{}{:02}:{:02}",
        y,
        m,
        d,
        sod / 3600,
        (sod / 60) % 60,
        sod % 60,
        if tz_min < 0 { '-' } else { '+' },
        a / 60,
        a % 60
    )
}

/// Days since 1970-01-01 to (year, month, day), proleptic Gregorian (Howard Hinnant's civil_from_days).
pub fn civil(z: i64) -> (i64, u32, u32) {
    let z = z + 719468;
    let era = z.div_euclid(146097);
    let doe = z.rem_euclid(146097);
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn spec(role: Role) -> Spec {
        Spec {
            role,
            server_url: "ws://127.0.0.1:8090".into(),
            session_id: "sess_1".into(),
            code: "ABC123".into(),
            world: "Altis".into(),
            auto_eden: true,
            second: false,
            title: "Op".into(),
            visibility: "public".into(),
            max_players: 8,
            mission: Some(("Raid.Altis".into(), "John%20Doe".into())),
            ticket: "tkt_000000000000000000000000".into(),
            name: "Pat".into(),
            color: "#e8c547".into(),
            lang: "".into(),
            allow_init: false,
            required_mods: Vec::new(),
            enforce_mods: false,
            seat: None,
            invite: None,
        }
    }

    /// A list invite pasted by the player goes to the game in a join order only, under `invite`,
    /// and never into the history log or a Debug line.
    #[test]
    fn a_list_invite_travels_in_a_join_order_only() {
        let inv = format!("eeml_{}", "ab".repeat(32));
        let mut j = spec(Role::Join);
        j.invite = Some(super::super::admin::Secret(inv.clone()));
        let v = build(&j, 0);
        assert_eq!(v.str_of("invite"), Some(inv.as_str()));
        assert!(!format!("{:?}", j).contains(&inv), "Debug hides it");
        let d = std::env::temp_dir().join(format!("eem-native-intent-inv-{}", crate::core::sys::random_hex(4)));
        let (f, _) = write(&d, "", &j, &d).unwrap();
        assert!(std::fs::read_to_string(&f).unwrap().contains(&inv));
        let log = std::fs::read_to_string(d.join("launch-intents.log")).unwrap();
        assert!(!log.contains("eeml_") && !log.contains("\"invite\""), "{log}");
        let _ = std::fs::remove_dir_all(&d);
        let mut h = spec(Role::Host);
        h.invite = j.invite.clone();
        assert!(!build(&h, 0).has("invite"), "a host order has none");
        j.invite = Some(super::super::admin::Secret("eeml_short".into()));
        assert!(!build(&j, 0).has("invite"), "not shaped like an invite: nothing");
    }

    /// The seat the app reserved goes to the game in the join order of that session only, under the
    /// agreed names, and never into the history log or a Debug line.
    #[test]
    fn a_reserved_seat_travels_only_with_its_own_session() {
        let ct = "c".repeat(64);
        let rt = "r".repeat(64);
        let mut j = spec(Role::Join);
        j.seat = Some(Seat { session_id: "sess_1".into(), client_id: "ent_0123456789abcdef".into(), resume_token: rt.clone(), creator_token: ct.clone(), code: "K7Q-42M".into() });
        let v = build(&j, 1790000000000);
        assert_eq!(v.str_of("creatorToken"), Some(ct.as_str()));
        assert_eq!(v.get("seat").str_of("clientId"), Some("ent_0123456789abcdef"));
        assert_eq!(v.get("seat").str_of("resumeToken"), Some(rt.as_str()));
        assert!(json::stringify(&v).ends_with(&format!(r#""creatorToken":"{ct}","seat":{{"clientId":"ent_0123456789abcdef","resumeToken":"{rt}"}}}}"#)));
        assert!(!format!("{:?}", j).contains(&rt) && !format!("{:?}", j).contains(&ct), "Debug hides the tokens");
        // Written, then the history: no token, no seat.
        let d = std::env::temp_dir().join(format!("eem-native-intent-seat-{}", crate::core::sys::random_hex(4)));
        let (f, _) = write(&d, "", &j, &d).unwrap();
        assert!(std::fs::read_to_string(&f).unwrap().contains(&rt), "the order itself carries it");
        let log = std::fs::read_to_string(d.join("launch-intents.log")).unwrap();
        assert!(!log.contains(&rt) && !log.contains(&ct) && !log.contains("\"seat\"") && !log.contains("ent_0123"), "{log}");
        let _ = std::fs::remove_dir_all(&d);
        // Another session, a host order, or a malformed token: nothing.
        j.session_id = "sess_2".into();
        let o = build(&j, 0);
        assert!(!o.has("seat") && !o.has("creatorToken"));
        let mut h = spec(Role::Host);
        h.seat = Some(Seat { session_id: "sess_1".into(), client_id: "ent_1".into(), resume_token: rt.clone(), creator_token: ct.clone(), code: "K7Q-42M".into() });
        assert!(!build(&h, 0).has("seat") && !build(&h, 0).has("creatorToken"));
        let mut bad = spec(Role::Join);
        bad.seat = Some(Seat { session_id: "sess_1".into(), client_id: "imp_a1".into(), resume_token: "short".into(), creator_token: "has space in it 0123".into(), code: String::new() });
        let b = build(&bad, 0);
        assert!(!b.has("seat") && !b.has("creatorToken"));
        // Only the creator token (a public import without a reserved seat): that alone.
        let mut only = spec(Role::Join);
        only.seat = Some(Seat { session_id: "sess_1".into(), creator_token: ct.clone(), ..Default::default() });
        let b = build(&only, 0);
        assert!(b.has("creatorToken") && !b.has("seat"));
        assert!(seat_client_ok(&new_seat_client()) && new_seat_client().len() == 20);
        // The join order's session: the server's answer first; the seat's own id only for its code.
        let s = Seat { session_id: "sess_1".into(), code: "K7Q-42M".into(), ..Default::default() };
        assert_eq!(join_session_id(Some("sess_9"), Some(&s), "k7q42m"), "sess_9");
        assert_eq!(join_session_id(None, Some(&s), "k7q 42m"), "sess_1");
        assert_eq!(join_session_id(Some(""), Some(&s), "OTHER1"), "");
        assert_eq!(join_session_id(None, None, "K7Q-42M"), "");
    }
    // A host order naming a port with nothing behind it leaves the game dialling nobody (the two-PC
    // session of 14 December, port 8091). Only the port that answers passes; a join or a shared
    // server is not this check's business.
    #[test]
    fn a_host_order_names_a_server_that_answers() {
        let up = |p: u16| p == 8090;
        let mut h = spec(Role::Host);
        assert!(server_up(&h, up));
        h.server_url = "ws://127.0.0.1:8091".into();
        assert!(!server_up(&h, up), "nothing listens on 8091");
        h.server_url = "ws://localhost:8091".into();
        assert!(!server_up(&h, up));
        h.server_url = "".into();
        assert!(!server_up(&h, up), "a host order without an address is refused");
        h.server_url = "wss://eem.example.org".into();
        assert!(server_up(&h, up), "a shared server was checked by the host flow");
        let mut j = spec(Role::Join);
        j.server_url = "ws://127.0.0.1:8091".into();
        assert!(server_up(&j, up));
    }

    #[test]
    fn same_bytes_as_the_node_writer() {
        let v = build(&spec(Role::Host), 1790000000000);
        assert_eq!(
            json::stringify(&v),
            r##"{"v":1,"role":"host","name":"Pat","color":"#e8c547","autoEden":true,"world":"Altis","instance":"main","lang":"","createdAt":1790000000000,"expiresAt":1790000900000,"serverUrl":"ws://127.0.0.1:8090","sessionId":"sess_1","code":"ABC123","title":"Op","visibility":"public","maxPlayers":8,"mission":"Raid.Altis","missionProfile":"John%20Doe","ticket":"tkt_000000000000000000000000","allowInit":false,"enforceMods":false,"requiredMods":[]}"##
        );
        let j = build(&spec(Role::Join), 1);
        assert!(
            !j.has("mission") && !j.has("title"),
            "a joiner opens the session's terrain, never a local mission"
        );
        let s = build(&spec(Role::Solo), 1);
        assert!(s.get("edenOnly").as_bool() == Some(true) && !s.has("serverUrl"));
    }
    /// The host settings travel in the order under the names fn_intentParse reads (allowInit,
    /// enforceMods, requiredMods of {name, workshopId}), with only what its whitelist keeps; a join
    /// or a solo order carries none of them.
    #[test]
    fn a_host_order_carries_the_sessions_settings() {
        let mut h = spec(Role::Host);
        h.allow_init = true;
        h.enforce_mods = true;
        h.required_mods = vec![
            ("CBA_A3".into(), "450814997".into()),
            ("CUP Terrains - Core".into(), "583496184".into()),
            ("@unit".into(), String::new()),
            ("Bad: name!".into(), "1".into()),
            ("ok".into(), "12ab".into()),
            ("x".repeat(65), "2".into()),
        ];
        let v = build(&h, 1790000000000);
        let text = json::stringify(&v);
        assert!(
            text.ends_with(r#""allowInit":true,"enforceMods":true,"requiredMods":[{"name":"CBA_A3","workshopId":"450814997"},{"name":"CUP Terrains - Core","workshopId":"583496184"},{"name":"@unit","workshopId":""},{"name":"ok","workshopId":""}]}"#),
            "{text}"
        );
        // Written to disk as the game reads it.
        let d = std::env::temp_dir().join(format!("eem-native-intent-host-{}", crate::core::sys::random_hex(4)));
        let (f, _) = write(&d, "", &h, &d).unwrap();
        let back = json::parse(&std::fs::read_to_string(&f).unwrap()).unwrap();
        assert_eq!(back.get("allowInit").as_bool(), Some(true));
        assert_eq!(back.get("requiredMods").as_arr().map(|a| a.len()), Some(4));
        assert_eq!(back.get("requiredMods").as_arr().unwrap()[1].str_of("workshopId"), Some("583496184"));
        let _ = std::fs::remove_dir_all(&d);
        // Enforced with nothing to enforce is not enforced.
        h.required_mods.clear();
        assert_eq!(build(&h, 0).get("enforceMods").as_bool(), Some(false));
        // 128 rows at most, as the game takes.
        h.required_mods = (0..200).map(|i| (format!("m{i}"), String::new())).collect();
        assert_eq!(build(&h, 0).get("requiredMods").as_arr().map(|a| a.len()), Some(128));
        for r in [Role::Join, Role::Solo] {
            let mut o = spec(r);
            o.allow_init = true;
            o.required_mods = vec![("CBA_A3".into(), "450814997".into())];
            let b = build(&o, 0);
            assert!(!b.has("allowInit") && !b.has("requiredMods") && !b.has("enforceMods"));
        }
    }

    #[test]
    fn profile_names_and_history_without_secrets() {
        let d = std::env::temp_dir().join(format!(
            "eem-native-intent-{}",
            crate::core::sys::random_hex(4)
        ));
        assert!(intent_path(&d, "../evil").ends_with("default.json"));
        assert!(intent_path(&d, "EEM2").ends_with("EEM2.json"));
        let (f, _) = write(&d, "", &spec(Role::Host), &d).unwrap();
        assert!(f.ends_with("default.json") && pending(&d, ""));
        let log = std::fs::read_to_string(d.join("launch-intents.log")).unwrap();
        assert!(
            !log.contains("tkt_") && !log.contains("ABC123") && log.contains("\"role\":\"host\"")
        );
        remove(&d, "");
        assert!(!pending(&d, ""));
        assert_eq!(iso(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(iso(1790000000123), "2026-09-21T14:13:20.123Z");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn mission_fields_follow_the_addon_whitelist() {
        assert!(mission_fields_ok("Op%20Night.Tanoa", "John%20Doe"));
        assert!(mission_fields_ok("Raid.Altis", ""));
        assert!(
            !mission_fields_ok("My Mission.Altis", ""),
            "a space is dropped by the addon"
        );
        assert!(!mission_fields_ok("NoSuffix", ""));
        assert!(!mission_fields_ok(".Altis", ""));
        assert!(!mission_fields_ok(
            &format!("{}.Altis", "a".repeat(130)),
            ""
        ));
        assert!(!mission_fields_ok("Raid.Altis", "Bad/Profile"));
        let spec = Spec {
            mission: Some(("My Mission.Altis".into(), String::new())),
            ..spec(Role::Host)
        };
        assert!(
            !build(&spec, 0).has("mission"),
            "never written when the addon would refuse it"
        );
    }
}
