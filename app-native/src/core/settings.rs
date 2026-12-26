//! Settings files. launcher-settings.json and launcher-identity.json are shared with the Node app (same fields,
//! same validation, same writer). The native app's own preferences live in app-native.json, because the Node
//! writer rewrites a fixed field list and would drop anything it does not know.
use super::{paths, url};
use eem_common::json::{self, Obj, Value};
use std::path::{Path, PathBuf};

pub const DEFAULT_LAN_PORT: u16 = 8090;
/// The ports the settings accept, for the file reader and the Settings field alike: the field once
/// stopped at 65525, ten short of what the file accepted.
pub const LAN_PORTS: std::ops::RangeInclusive<u16> = 1024..=65535;

#[derive(Clone, Debug, PartialEq)]
pub struct SavedServer {
    pub id: String,
    pub name: String,
    pub url: String,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Settings {
    pub arma_dir: Option<String>,
    pub arma_prompted: bool,
    pub firewall_prompted: bool,
    pub auto_eden: bool,
    pub eden_direct: bool,
    pub eden_world: String,
    pub windowed: bool,
    pub net_mode: String,
    pub remote_url: String,
    pub lan_port: u16,
    pub servers: Vec<SavedServer>,
    pub active_server: String,
    pub public_server_url: String,
    pub launch_via: String,
    pub eem_copy: String,
    /// With eem_copy "local": the local copy picked when there are several (a folder), else empty.
    pub eem_local: String,
    pub eden_lang: String,
    pub restore_on_arma_exit: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            arma_dir: None,
            arma_prompted: false,
            firewall_prompted: false,
            auto_eden: false,
            eden_direct: false,
            eden_world: String::new(),
            windowed: false,
            net_mode: "local".into(),
            remote_url: String::new(),
            lan_port: DEFAULT_LAN_PORT,
            servers: Vec::new(),
            active_server: String::new(),
            public_server_url: String::new(),
            launch_via: "auto".into(),
            eem_copy: "auto".into(),
            eem_local: String::new(),
            eden_lang: String::new(),
            restore_on_arma_exit: true,
        }
    }
}

fn world_ok(s: &str) -> bool {
    !s.is_empty() && s.len() <= 40 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

/// What was typed for this server's public address, stored as ws(s)://host[:port] ("" when it is no address).
pub fn clean_public_url(s: &str) -> String {
    url::server_ws(s).unwrap_or_default()
}

pub fn settings_file(data: &Path) -> PathBuf {
    data.join("launcher-settings.json")
}

pub fn read_settings(data: &Path) -> Settings {
    let mut out = Settings::default();
    let Some(j) = paths::read_text(&settings_file(data)).and_then(|t| json::parse(&t).ok()) else {
        return out;
    };
    if !j.is_obj() {
        return out;
    }
    let ver = j.get("v").as_f64().unwrap_or(1.0);
    if let Some(d) = j.str_of("armaDir") {
        out.arma_dir = Some(d.to_string());
    }
    out.arma_prompted = j.get("armaPrompted").as_bool() == Some(true);
    out.firewall_prompted = j.get("firewallPrompted").as_bool() == Some(true);
    // In a v1 file autoEden was the old default, not a choice anyone made: read it as off.
    out.auto_eden = ver >= 2.0 && j.get("autoEden").as_bool() == Some(true);
    out.eden_direct = j.get("edenDirect").as_bool() == Some(true);
    if let Some(w) = j.str_of("edenWorld").filter(|w| world_ok(w)) {
        out.eden_world = w.into();
    }
    out.windowed = j.get("windowed").as_bool() == Some(true);
    if let Some(v @ ("steam" | "direct")) = j.str_of("launchVia") {
        out.launch_via = v.into();
    }
    if j.str_of("eemCopy") == Some("local") {
        out.eem_copy = "local".into();
    }
    if let Some(d) = j.str_of("eemLocal").filter(|d| d.len() <= 260 && !paths::is_unc(d)) {
        out.eem_local = d.into();
    }
    if j.get("restoreOnArmaExit").as_bool() == Some(false) {
        out.restore_on_arma_exit = false;
    }
    if let Some(l) = j
        .str_of("edenLang")
        .filter(|l| crate::gen::i18n::LANGS.contains(l))
    {
        out.eden_lang = l.into();
    }
    if let Some(m @ ("lan" | "remote")) = j.str_of("netMode") {
        out.net_mode = m.into();
    }
    if let Some(r) = j.str_of("remoteUrl") {
        // An address saved with an endpoint after it (".../v1/health") is read as the server itself.
        out.remote_url = match url::Url::parse(r.trim()) {
            Some(u) => u.server_base(),
            // Typed without http(s):// ("eem.example.org:8090"): an address all the same.
            None => url::clean_server_url(r).unwrap_or_else(|| r.into()),
        };
    }
    if let Some(p) = j.str_of("publicServerUrl") {
        out.public_server_url = clean_public_url(p);
    }
    if let Some(p) = j
        .get("lanPort")
        .as_int()
        .filter(|p| (*LAN_PORTS.start() as i64..=*LAN_PORTS.end() as i64).contains(&(*p as i64)))
    {
        // The 0.6 launcher (v1 files) ran its own server on 8091 by default, next to the game's on 8090:
        // two servers, each side dialling the other's port. Such a file is read as the game's port: one server.
        out.lan_port = if ver < 2.0 && p == 8091 { DEFAULT_LAN_PORT } else { p as u16 };
    }
    if let Some(a) = j.get("servers").as_arr() {
        for x in a.iter().take(50) {
            let id = x.str_of("id").unwrap_or("");
            let name = x.str_of("name");
            let u = x.str_of("url").and_then(url::clean_server_url);
            let id_ok = id.len() == 12
                && id.starts_with("srv_")
                && id[4..]
                    .bytes()
                    .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase());
            if let (true, Some(name), Some(u)) = (id_ok, name, u) {
                if !out.servers.iter().any(|s| s.id == id) {
                    out.servers.push(SavedServer {
                        id: id.into(),
                        name: name.chars().take(60).collect(),
                        url: u,
                    });
                }
            }
        }
    }
    if let Some(a) = j.str_of("activeServer") {
        if out.servers.iter().any(|s| s.id == a) {
            out.active_server = a.into();
        }
    }
    out
}

/// The same field list and order as the Node writer (JSON.stringify drops an undefined armaDir).
pub fn settings_value(s: &Settings) -> Value {
    let servers: Vec<Value> = s
        .servers
        .iter()
        .map(|x| {
            Value::Obj(
                Obj::new()
                    .with("id", x.id.as_str())
                    .with("name", x.name.as_str())
                    .with("url", x.url.as_str()),
            )
        })
        .collect();
    let mut o = Obj::new().with("v", 2);
    if let Some(d) = &s.arma_dir {
        o.set("armaDir", d.as_str().into());
    }
    if s.arma_prompted {
        o.set("armaPrompted", true.into());
    }
    if s.firewall_prompted {
        o.set("firewallPrompted", true.into());
    }
    Value::Obj(
        o.with("autoEden", s.auto_eden)
            .with("edenDirect", s.eden_direct)
            .with("edenWorld", s.eden_world.as_str())
            .with("windowed", s.windowed)
            .with("netMode", s.net_mode.as_str())
            .with("remoteUrl", s.remote_url.as_str())
            .with("lanPort", s.lan_port as u32)
            .with("servers", Value::Arr(servers))
            .with("activeServer", s.active_server.as_str())
            .with("publicServerUrl", s.public_server_url.as_str())
            .with("launchVia", s.launch_via.as_str())
            .with("eemCopy", s.eem_copy.as_str())
            .with("eemLocal", s.eem_local.as_str())
            .with("edenLang", s.eden_lang.as_str())
            .with("restoreOnArmaExit", s.restore_on_arma_exit),
    )
}

pub fn write_settings(data: &Path, s: &Settings) -> std::io::Result<()> {
    paths::write_atomic(
        &settings_file(data),
        json::stringify_pretty(&settings_value(s)).as_bytes(),
    )
}

// Identity: the name and pencil colour shown to others in a session.

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Identity {
    pub name: String,
    pub color: String,
}

pub fn clean_name(x: &str) -> String {
    let s: String = x
        .chars()
        .filter(|c| (*c as u32) >= 0x20 && *c != '\u{7f}')
        .collect();
    s.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(32)
        .collect()
}

pub fn color_ok(c: &str) -> bool {
    (c.len() == 7 || c.len() == 9)
        && c.starts_with('#')
        && c[1..].bytes().all(|b| b.is_ascii_hexdigit())
}

pub fn read_identity(data: &Path) -> Identity {
    let Some(j) =
        paths::read_text(&data.join("launcher-identity.json")).and_then(|t| json::parse(&t).ok())
    else {
        return Identity::default();
    };
    Identity {
        name: clean_name(j.str_of("name").unwrap_or("")),
        color: j
            .str_of("color")
            .filter(|c| color_ok(c))
            .map(|c| c.to_lowercase())
            .unwrap_or_default(),
    }
}

pub fn write_identity(data: &Path, id: &Identity) -> std::io::Result<()> {
    let v = Value::Obj(
        Obj::new()
            .with("v", 1)
            .with("name", id.name.as_str())
            .with("color", id.color.as_str()),
    );
    paths::write_atomic(
        &data.join("launcher-identity.json"),
        json::stringify_pretty(&v).as_bytes(),
    )
}

// Preferences only the native app reads (app-native.json, see the header).

#[derive(Clone, Debug, PartialEq)]
pub struct Prefs {
    /// "en" unless the user picked another language: the system locale is never used.
    pub lang: String,
    /// "auto" | "light" | "dark"
    pub theme: String,
    /// Window outer position and inner size, logical points.
    pub window: Option<[f32; 4]>,
    pub maximized: bool,
    pub first_run_done: bool,
    /// The licence the one-time notice was shown for (LICENCE_ID), empty before it is seen.
    pub licence_seen: String,
    /// Shortcut bindings the user changed: command id -> "Ctrl+Shift+O".
    pub shortcuts: std::collections::BTreeMap<String, String>,
    /// Folders added by hand to look for unofficial EEM addons (addons/README.md).
    pub addon_dirs: Vec<String>,
    /// The Play tab's last choices: kind, hostMode, edenKind, world, visibility ("public" | "private",
    /// the value the intent's `visibility` field carries and the game keeps as EEM_hostVisibility).
    pub play: std::collections::BTreeMap<String, String>,
}

impl Default for Prefs {
    fn default() -> Self {
        Prefs {
            lang: "en".into(),
            theme: "auto".into(),
            window: None,
            maximized: false,
            first_run_done: false,
            licence_seen: String::new(),
            shortcuts: Default::default(),
            addon_dirs: Vec::new(),
            play: Default::default(),
        }
    }
}

/// The licence EEM ships under (the repository's LICENSE). Changing it shows the one-time notice again.
pub const LICENCE_ID: &str = "GPL-3.0";

/// The one-time licence notice is due: never seen, or seen for another licence.
pub fn licence_pending(p: &Prefs) -> bool {
    p.licence_seen != LICENCE_ID
}

pub fn prefs_file(data: &Path) -> PathBuf {
    data.join("app-native.json")
}

pub fn read_prefs(data: &Path) -> Prefs {
    let mut p = Prefs::default();
    let Some(j) = paths::read_text(&prefs_file(data)).and_then(|t| json::parse(&t).ok()) else {
        return p;
    };
    if let Some(l) = j
        .str_of("lang")
        .filter(|l| crate::gen::i18n::LANGS.contains(l))
    {
        p.lang = l.into();
    }
    if let Some(t @ ("auto" | "light" | "dark")) = j.str_of("theme") {
        p.theme = t.into();
    }
    if let Some(a) = j.get("window").as_arr() {
        let v: Vec<f32> = a
            .iter()
            .filter_map(|x| x.as_f64())
            .map(|x| x as f32)
            .collect();
        if v.len() == 4
            && v.iter().all(|x| x.is_finite())
            && v[2] >= 400.0
            && v[3] >= 300.0
            && v[2] <= 16384.0
            && v[3] <= 16384.0
        {
            p.window = Some([v[0], v[1], v[2], v[3]]);
        }
    }
    p.maximized = j.get("maximized").as_bool() == Some(true);
    p.first_run_done = j.get("firstRunDone").as_bool() == Some(true);
    if let Some(v) = j.str_of("licenceSeen").filter(|v| v.len() <= 40) {
        p.licence_seen = v.into();
    }
    if let Some(o) = j.get("shortcuts").as_obj() {
        for (k, v) in o.iter().take(64) {
            if let Some(v) = v.as_str().filter(|v| v.len() <= 40 && k.len() <= 40) {
                p.shortcuts.insert(k.to_string(), v.to_string());
            }
        }
    }
    if let Some(a) = j.get("addonDirs").as_arr() {
        p.addon_dirs = a
            .iter()
            .filter_map(|x| x.as_str())
            .filter(|s| !s.is_empty() && s.len() < 1024)
            .take(32)
            .map(str::to_string)
            .collect();
    }
    if let Some(o) = j.get("play").as_obj() {
        for k in ["kind", "hostMode", "edenKind", "world", "visibility"] {
            if let Some(v) = o.get(k).and_then(|v| v.as_str()).filter(|v| {
                !v.is_empty()
                    && v.len() <= 40
                    && v.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
            }) {
                p.play.insert(k.into(), v.into());
            }
        }
    }
    p
}

pub fn write_prefs(data: &Path, p: &Prefs) -> std::io::Result<()> {
    let mut o = Obj::new()
        .with("v", 1)
        .with("lang", p.lang.as_str())
        .with("theme", p.theme.as_str());
    if let Some(w) = p.window {
        o.set(
            "window",
            Value::Arr(w.iter().map(|x| Value::Num(x.round() as f64)).collect()),
        );
    }
    o.set("maximized", p.maximized.into());
    o.set("firstRunDone", p.first_run_done.into());
    if !p.licence_seen.is_empty() {
        o.set("licenceSeen", p.licence_seen.as_str().into());
    }
    let mut keys = Obj::new();
    for (k, v) in &p.shortcuts {
        keys.set(k, v.as_str().into());
    }
    o.set("shortcuts", Value::Obj(keys));
    o.set(
        "addonDirs",
        Value::Arr(
            p.addon_dirs
                .iter()
                .map(|d| Value::from(d.as_str()))
                .collect(),
        ),
    );
    if !p.play.is_empty() {
        let mut pl = Obj::new();
        for (k, v) in &p.play {
            pl.set(k, v.as_str().into());
        }
        o.set("play", Value::Obj(pl));
    }
    paths::write_atomic(
        &prefs_file(data),
        json::stringify_pretty(&Value::Obj(o)).as_bytes(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn settings_round_trip_in_node_order() {
        let dir = std::env::temp_dir().join(format!(
            "eem-native-settings-{}",
            crate::core::sys::random_hex(4)
        ));
        let mut s = Settings::default();
        s.lan_port = 8091;
        s.servers.push(SavedServer {
            id: "srv_0a1b2c3d".into(),
            name: "Club".into(),
            url: "http://eem.example.org:8090".into(),
        });
        s.active_server = "srv_0a1b2c3d".into();
        write_settings(&dir, &s).unwrap();
        let text = std::fs::read_to_string(settings_file(&dir)).unwrap();
        assert!(
            text.starts_with("{\n  \"v\": 2,\n  \"autoEden\": false,\n  \"edenDirect\": false,"),
            "{}",
            text
        );
        assert_eq!(read_settings(&dir), s);
        std::fs::write(settings_file(&dir), r#"{"v":1,"autoEden":true,"lanPort":80,"servers":[{"id":"x","name":"a","url":"http://a"}],"activeServer":"x","edenLang":"de"}"#).unwrap();
        let r = read_settings(&dir);
        assert!(
            !r.auto_eden,
            "v1 autoEden is the old default and is migrated off"
        );
        assert_eq!(r.lan_port, 8090);
        std::fs::write(settings_file(&dir), r#"{"v":1,"lanPort":8091}"#).unwrap();
        assert_eq!(read_settings(&dir).lan_port, 8090, "the 0.6 launcher's default port is not kept");
        std::fs::write(settings_file(&dir), r#"{"v":2,"lanPort":8091}"#).unwrap();
        assert_eq!(read_settings(&dir).lan_port, 8091, "a port chosen in this app is kept");
        std::fs::write(settings_file(&dir), r#"{"v":1,"autoEden":true,"lanPort":80,"servers":[{"id":"x","name":"a","url":"http://a"}],"activeServer":"x","edenLang":"de"}"#).unwrap();
        let r = read_settings(&dir);
        assert!(r.servers.is_empty() && r.active_server.is_empty() && r.eden_lang.is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    // The licence notice shows once: a fresh profile owes it, the answer is written and read back, a
    // later prefs save (which rewrites the file) keeps it, and another licence id owes it again.
    #[test]
    fn the_licence_notice_is_owed_once_per_licence() {
        let dir = std::env::temp_dir().join(format!("eem-native-licence-{}", crate::core::sys::random_hex(4)));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(licence_pending(&read_prefs(&dir)), "a fresh profile has not seen it");
        let mut p = read_prefs(&dir);
        p.licence_seen = LICENCE_ID.into();
        write_prefs(&dir, &p).unwrap();
        let mut again = read_prefs(&dir);
        assert!(!licence_pending(&again));
        again.lang = "fr".into();
        write_prefs(&dir, &again).unwrap();
        assert!(!licence_pending(&read_prefs(&dir)), "a prefs save keeps the answer");
        std::fs::write(prefs_file(&dir), r#"{"licenceSeen":"GPL-2.0"}"#).unwrap();
        assert!(licence_pending(&read_prefs(&dir)), "another licence is shown again");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn lan_port_accepts_the_top_of_the_range() {
        let dir = std::env::temp_dir().join(format!(
            "eem-native-port-{}",
            crate::core::sys::random_hex(4)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        for (given, kept) in [(65535, 65535u16), (65530, 65530), (65536, DEFAULT_LAN_PORT), (1023, DEFAULT_LAN_PORT)] {
            std::fs::write(settings_file(&dir), format!(r#"{{"v":2,"lanPort":{}}}"#, given)).unwrap();
            assert_eq!(read_settings(&dir).lan_port, kept, "lanPort {}", given);
            // What the file keeps, the Settings field can show and edit back.
            assert_eq!(LAN_PORTS.contains(&kept), true, "lanPort {} outside the field's range", kept);
        }
        let _ = std::fs::remove_dir_all(&dir);
    }
}
