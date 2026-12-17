//! Launch settings: flags, environment, `.env` files, the per-user admin token file and the
//! dedicated config file. A port of the Node server's lan.ts, envfile.ts and config.ts, same rules
//! and same error texts (the process half of tests/dedicated.test.ts runs against either server).
//!
//! Precedence, highest first: flag, environment, config file, default. The admin token rules are
//! the security part: a non-loopback bind never runs without a token, and an operator-managed
//! server (config file, `--dedicated`, `--public`) never gets one minted for it.

use crate::json::{self, Value};
use crate::sys::random_hex;
use std::collections::HashMap;
use std::path::{Path, PathBuf};

pub type Env = HashMap<String, String>;

/// One minimum for the server and the command line; the constant sits in cli.rs (see there).
pub use crate::cli::MIN_TOKEN;

#[derive(Debug)]
pub struct ConfigError(pub String);

fn env_get<'a>(env: &'a Env, k: &str) -> Option<&'a str> {
    env.get(k).map(|s| s.as_str()).filter(|s| !s.is_empty())
}

// From lan.ts: the plain `--host` / `--bind` launch.

pub fn arg_of(argv: &[String], name: &str) -> Option<String> {
    let i = argv.iter().position(|a| a == name)?;
    let v = argv.get(i + 1)?;
    if v.is_empty() || v.starts_with("--") {
        None
    } else {
        Some(v.clone())
    }
}

pub fn default_data_dir(env: &Env, home: &Path) -> PathBuf {
    if let Some(l) = env_get(env, "LOCALAPPDATA") {
        return Path::new(l).join("EEM").join("server");
    }
    if let Some(x) = env_get(env, "XDG_DATA_HOME") {
        return Path::new(x).join("eem").join("server");
    }
    home.join(".local").join("share").join("eem").join("server")
}

/// std has no interface listing: the source address of a routed UDP socket stands in for it.
/// 192.0.2.1 is a documentation address (TEST-NET-1) and a UDP connect sends nothing, so no
/// packet leaves the machine. One address only: the interface of the default route.
pub fn lan_addresses() -> Vec<String> {
    let mut out = Vec::new();
    if let Ok(s) = std::net::UdpSocket::bind("0.0.0.0:0") {
        if s.connect("192.0.2.1:9").is_ok() {
            if let Ok(a) = s.local_addr() {
                let ip = a.ip();
                if !ip.is_loopback() && !ip.is_unspecified() {
                    out.push(ip.to_string());
                }
            }
        }
    }
    out
}

pub struct Launch {
    pub port: i64,
    pub data_dir: PathBuf,
    pub admin_token: String,
    pub generated_token: bool,
    #[allow(dead_code)]
    pub bind: String,
    #[allow(dead_code)]
    pub mode: String,
    #[allow(dead_code)]
    pub require_password: bool,
}

fn js_parse_int(s: &str) -> Option<i64> {
    let t = s.trim_start();
    let (neg, t) = if let Some(r) = t.strip_prefix('-') { (true, r) } else { (false, t.strip_prefix('+').unwrap_or(t)) };
    let d: String = t.chars().take_while(|c| c.is_ascii_digit()).collect();
    if d.is_empty() {
        return None;
    }
    let v: i64 = d.parse().unwrap_or(i64::MAX);
    Some(if neg { -v } else { v })
}

pub fn parse_launch(argv: &[String], env: &Env, home: &Path) -> Launch {
    let lan = argv.iter().any(|a| a == "--host" || a == "--lan");
    let port_s = arg_of(argv, "--port")
        .or_else(|| env_get(env, "EEM_PORT").or(env_get(env, "PORT")).map(String::from))
        .unwrap_or_else(|| "8090".into());
    let port = js_parse_int(&port_s).unwrap_or(-1);
    let data_dir = arg_of(argv, "--data")
        .or_else(|| env_get(env, "EEM_DATA").map(String::from))
        .map(PathBuf::from)
        .unwrap_or_else(|| default_data_dir(env, home));
    let require_password = argv.iter().any(|a| a == "--require-password");
    let bind = arg_of(argv, "--bind").unwrap_or_else(|| if lan { "0.0.0.0".into() } else { "127.0.0.1".into() });
    let loopback = bind == "127.0.0.1" || bind == "::1";
    let mut admin_token = arg_of(argv, "--admin-token").or_else(|| env_get(env, "EEM_ADMIN_TOKEN").map(String::from)).unwrap_or_default();
    let mut generated_token = false;
    if (lan || !loopback) && admin_token.is_empty() {
        admin_token = random_hex(12);
        generated_token = true;
    }
    let mode = if lan { "lan" } else if loopback { "local" } else { "dedicated" }.to_string();
    Launch { port, data_dir, admin_token, generated_token, bind, mode, require_password }
}

pub fn share_addresses(bind: &str, port: i64, addrs: &[String]) -> Vec<String> {
    if bind == "127.0.0.1" || bind == "::1" {
        return vec![format!("ws://127.0.0.1:{}", port)];
    }
    if bind != "0.0.0.0" && bind != "::" {
        return vec![format!("ws://{}:{}", bind, port)];
    }
    addrs.iter().map(|a| format!("ws://{}:{}", a, port)).collect()
}

// From envfile.ts: where the admin token comes from, with no dotenv crate.

/// `KEY=value` lines: `#` comments, `export KEY=v`, matching quotes, BOM and CRLF. A later line
/// for the same key wins. An unquoted value loses a ` #` tail; a quoted one keeps it.
pub fn parse_env(text: &str) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = Vec::new();
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    for raw in text.split('\n') {
        let line = raw.strip_suffix('\r').unwrap_or(raw).trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let mut rest = line;
        if let Some(r) = rest.strip_prefix("export") {
            if r.starts_with(|c: char| c.is_whitespace()) {
                rest = r.trim_start();
            }
        }
        let name_end = rest.find(|c: char| !(c.is_ascii_alphanumeric() || c == '_')).unwrap_or(rest.len());
        let name = &rest[..name_end];
        if name.is_empty() || name.as_bytes()[0].is_ascii_digit() {
            continue;
        }
        let after = rest[name_end..].trim_start();
        let Some(v) = after.strip_prefix('=') else { continue };
        let mut v = v.trim_start().to_string();
        let b = v.as_bytes();
        if b.len() >= 2 && (b[0] == b'"' || b[0] == b'\'') && b[b.len() - 1] == b[0] {
            v = v[1..v.len() - 1].to_string();
        } else {
            let bytes = v.as_bytes();
            let mut cut = None;
            for i in 0..bytes.len().saturating_sub(1) {
                if (bytes[i] as char).is_whitespace() && bytes[i + 1] == b'#' {
                    cut = Some(i);
                    break;
                }
            }
            if let Some(c) = cut {
                v.truncate(c);
            }
            v = v.trim().to_string();
        }
        if let Some(e) = out.iter_mut().find(|(k, _)| k == name) {
            e.1 = v;
        } else {
            out.push((name.to_string(), v));
        }
    }
    out
}

pub fn app_dir(env: &Env, home: &Path) -> PathBuf {
    if let Some(h) = env_get(env, "EEM_HOME") {
        return PathBuf::from(h);
    }
    if let Some(l) = env_get(env, "LOCALAPPDATA") {
        return Path::new(l).join("EEM");
    }
    env_get(env, "XDG_CONFIG_HOME").map(PathBuf::from).unwrap_or_else(|| home.join(".config")).join("eem")
}

pub fn token_file_path(env: &Env, home: &Path) -> PathBuf {
    app_dir(env, home).join("admin.token")
}

/// The first 4 characters and an ellipsis. The full token is never printed or logged.
pub fn mask_token(t: &str) -> String {
    if t.is_empty() {
        return "(none)".into();
    }
    format!("{}\u{2026}", t.chars().take(4).collect::<String>())
}

fn absolutize(p: PathBuf) -> PathBuf {
    let p = if p.is_absolute() { p } else { std::env::current_dir().unwrap_or_default().join(p) };
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            std::path::Component::ParentDir => {
                out.pop();
            }
            std::path::Component::CurDir => {}
            other => out.push(other.as_os_str()),
        }
    }
    out
}

pub fn env_file_candidates(env: &Env, home: &Path, exe_dir: &Path) -> Vec<PathBuf> {
    let list = vec![exe_dir.join(".env"), exe_dir.join("..").join(".env"), app_dir(env, home).join(".env")];
    let mut seen: Vec<PathBuf> = Vec::new();
    for p in list {
        let a = absolutize(p);
        if !seen.contains(&a) {
            seen.push(a);
        }
    }
    seen
}

/// Only `EEM_*` keys are taken, and never over a variable already set: a `.env` dropped next to
/// the binary cannot change PATH or override what the operator exported. Returns the files read.
pub fn load_env_files(env: &mut Env, candidates: &[PathBuf]) -> Vec<PathBuf> {
    let mut used = Vec::new();
    for f in candidates {
        let Ok(text) = std::fs::read_to_string(f) else { continue };
        used.push(f.clone());
        for (k, v) in parse_env(&text) {
            if k.starts_with("EEM_") && env_get(env, &k).is_none() && !v.is_empty() {
                env.insert(k, v);
            }
        }
    }
    used
}

pub struct TokenResult {
    pub token: String,
    pub source: &'static str,
    pub file: PathBuf,
}

/// Reads the per-user `admin.token`, or writes a new one (48 hex, file 0600, folder 0700 on Unix).
/// A file holding fewer than 12 characters is replaced, not trusted.
pub fn ensure_token_file(env: &Env, home: &Path) -> std::io::Result<TokenResult> {
    let file = token_file_path(env, home);
    if let Ok(t) = std::fs::read_to_string(&file) {
        let t = t.trim().to_string();
        if t.len() >= MIN_TOKEN {
            return Ok(TokenResult { token: t, source: "file", file });
        }
    }
    let token = random_hex(24);
    if let Some(d) = file.parent() {
        std::fs::create_dir_all(d)?;
        crate::store::set_mode(d, 0o700);
    }
    let mut oo = std::fs::OpenOptions::new();
    oo.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut oo, 0o600);
    std::io::Write::write_all(&mut oo.open(&file)?, format!("{}\n", token).as_bytes())?;
    crate::store::set_mode(&file, 0o600);
    Ok(TokenResult { token, source: "created", file })
}

fn truthy_flag(v: Option<&str>) -> bool {
    matches!(v.map(|s| s.to_ascii_lowercase()).as_deref(), Some("1") | Some("true") | Some("yes"))
}

pub struct Prep {
    pub files: Vec<PathBuf>,
    pub token: Option<TokenResult>,
}

/// Loads the `.env` files, then makes sure a plain local run has an admin token by reading or
/// creating the token file, and puts it in `EEM_ADMIN_TOKEN`. Skipped when a token is given or
/// the run is operator-managed: there `resolve_dedicated` demands a chosen token instead.
pub fn prepare_server_env(argv: &[String], env: &mut Env, home: &Path, exe_dir: &Path) -> Prep {
    let files = load_env_files(env, &env_file_candidates(env, home, exe_dir));
    let has = |f: &str| argv.iter().any(|a| a == f);
    let given = env_get(env, "EEM_ADMIN_TOKEN").is_some() || has("--admin-token");
    let managed = has("--config") || env_get(env, "EEM_CONFIG").is_some() || has("--dedicated") || has("--public") || truthy_flag(env_get(env, "EEM_PUBLIC"));
    if given || managed {
        return Prep { files, token: None };
    }
    match ensure_token_file(env, home) {
        Ok(t) => {
            env.insert("EEM_ADMIN_TOKEN".into(), t.token.clone());
            Prep { files, token: Some(t) }
        }
        Err(_) => Prep { files, token: None },
    }
}

// From config.ts: the dedicated server's JSON file and the final resolution.

const LEVELS: [&str; 4] = ["debug", "info", "warn", "error"];
const KNOWN: [&str; 13] = [
    "port", "bind", "adminToken", "adminTokenFile", "dataDir", "maxSessions", "maxClients", "maxPlayersPerSession",
    "sessionPasswords", "requirePassword", "logLevel", "retentionDays", "maxDataMb",
];

pub fn is_loopback(bind: &str) -> bool {
    bind == "127.0.0.1" || bind == "::1" || bind == "localhost"
}

fn int_in(v: &Value, name: &str, lo: i64, hi: i64) -> Result<i64, ConfigError> {
    match v {
        Value::Num(n) if n.fract() == 0.0 && *n >= lo as f64 && *n <= hi as f64 => Ok(*n as i64),
        _ => Err(ConfigError(format!("config: \"{}\" must be an integer from {} to {}", name, lo, hi))),
    }
}

/// An unknown key is a warning, not an error, so an older server still starts on a newer file;
/// keys starting with `$` or `_` are comments and pass silently. A known key with a bad value stops
/// the start.
pub fn load_config_file(file: &str) -> Result<(json::Obj, Vec<String>), ConfigError> {
    let raw = std::fs::read_to_string(file).map_err(|e| ConfigError(format!("config: cannot read {}: {}", file, e)))?;
    let raw = raw.strip_prefix('\u{feff}').unwrap_or(&raw);
    let j = json::parse(raw).map_err(|_| ConfigError(format!("config: {} is not valid JSON", file)))?;
    let Value::Obj(values) = j else {
        return Err(ConfigError(format!("config: {} must hold a JSON object", file)));
    };
    let mut warnings = Vec::new();
    for k in values.keys() {
        if k.starts_with('$') || k.starts_with('_') {
            continue;
        }
        if !KNOWN.contains(&k.as_str()) {
            warnings.push(format!("config: unknown key \"{}\" ignored", k));
        }
    }
    let lim = [("port", 1, 65535), ("maxSessions", 1, 100000), ("maxPlayersPerSession", 1, 256), ("maxClients", 1, 100000), ("retentionDays", 0, 36500), ("maxDataMb", 0, MAX_DATA_MB)];
    for (k, lo, hi) in lim {
        if let Some(v) = values.get(k) {
            int_in(v, k, lo, hi)?;
        }
    }
    for k in ["bind", "adminToken", "adminTokenFile", "dataDir"] {
        if let Some(v) = values.get(k) {
            if !v.is_str() {
                return Err(ConfigError(format!("config: \"{}\" must be a string", k)));
            }
        }
    }
    if let Some(v) = values.get("logLevel") {
        if !v.as_str().map(|s| LEVELS.contains(&s)).unwrap_or(false) {
            return Err(ConfigError(format!("config: \"logLevel\" must be one of {}", LEVELS.join(", "))));
        }
    }
    if let Some(v) = values.get("sessionPasswords") {
        if v.as_str() != Some("required") && v.as_str() != Some("optional") {
            return Err(ConfigError("config: \"sessionPasswords\" must be \"required\" or \"optional\"".into()));
        }
    }
    if let Some(v) = values.get("requirePassword") {
        if !v.is_bool() {
            return Err(ConfigError("config: \"requirePassword\" must be true or false".into()));
        }
    }
    Ok((values, warnings))
}

/// The largest `maxDataMb` (10 TB), the same from the file, the flag, the variable and the
/// console: a start value the console could not set back was shown and refused on the next save.
pub const MAX_DATA_MB: i64 = 10_000_000;

fn num_arg(v: Option<String>, name: &str) -> Result<Option<i64>, ConfigError> {
    let Some(v) = v.filter(|s| !s.is_empty()) else { return Ok(None) };
    let t = v.trim();
    let n: Option<f64> = if t.is_empty() { Some(0.0) } else { t.parse::<f64>().ok() };
    match n {
        Some(n) if n.fract() == 0.0 && n >= 0.0 && n.is_finite() => Ok(Some(n as i64)),
        _ => Err(ConfigError(format!("{} must be a whole number", name))),
    }
}

pub struct Dedicated {
    pub port: u16,
    pub data_dir: PathBuf,
    pub admin_token: String,
    pub generated_token: bool,
    pub bind: String,
    pub mode: String,
    pub require_password: bool,
    pub max_clients: i64,
    pub max_sessions: i64,
    pub max_players_per_session: i64,
    pub log_level: String,
    pub retention_days: i64,
    /// `maxDataMb`: the size the data folder's projects may reach before new sessions and new
    /// writes are refused (0: no cap, at most MAX_DATA_MB).
    pub max_data_mb: i64,
    pub public: bool,
    pub config_path: String,
    pub warnings: Vec<String>,
    /// `adminTokenFile` from the config, when the key came from it.
    pub admin_token_file: Option<PathBuf>,
}

/// The final launch settings, or the reason to refuse the start (main exits 2 with it).
/// Token: flag, then environment, then `adminToken`, then `adminTokenFile`. A token minted by
/// `parse_launch` survives only on a legacy `--host` / `--bind` run; with `--public` the token is
/// mandatory even on loopback, because the TLS proxy in front usually reaches the server there.
pub fn resolve_dedicated(argv: &[String], env: &Env, home: &Path) -> Result<Dedicated, ConfigError> {
    let has = |f: &str| argv.iter().any(|a| a == f);
    let cfg_arg = arg_of(argv, "--config");
    if has("--config") && cfg_arg.is_none() {
        return Err(ConfigError("--config needs a file path".into()));
    }
    let config_path = cfg_arg.or_else(|| env_get(env, "EEM_CONFIG").map(String::from)).unwrap_or_default();
    let mut file = json::Obj::new();
    let mut warnings = Vec::new();
    if !config_path.is_empty() {
        let (v, w) = load_config_file(&config_path)?;
        file = v;
        warnings = w;
    }
    let base = parse_launch(argv, env, home);
    let public_flag = has("--public") || truthy_flag(env_get(env, "EEM_PUBLIC"));
    let strict = !config_path.is_empty() || has("--dedicated") || public_flag;
    let fstr = |k: &str| file.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let cfg_dir = if config_path.is_empty() {
        std::env::current_dir().unwrap_or_default()
    } else {
        absolutize(PathBuf::from(&config_path)).parent().map(|p| p.to_path_buf()).unwrap_or_default()
    };
    let port = if has("--port") || env_get(env, "EEM_PORT").is_some() || env_get(env, "PORT").is_some() {
        base.port
    } else {
        file.get("port").and_then(|v| v.as_f64()).map(|n| n as i64).unwrap_or(base.port)
    };
    // Port 0 (the system picks one, printed on the listening line) only with the test control channel.
    let test_port0 = port == 0 && env_get(env, "EEM_SHUTDOWN_ON_STDIN") == Some("1");
    if !(1..=65535).contains(&port) && !test_port0 {
        return Err(ConfigError("port must be from 1 to 65535".into()));
    }
    let data_dir = if has("--data") || env_get(env, "EEM_DATA").is_some() {
        base.data_dir.clone()
    } else if !fstr("dataDir").is_empty() {
        absolutize(cfg_dir.join(fstr("dataDir")))
    } else {
        base.data_dir.clone()
    };
    let lan_flag = has("--host") || has("--lan");
    let bind = arg_of(argv, "--bind").unwrap_or_else(|| {
        if lan_flag {
            "0.0.0.0".into()
        } else if !fstr("bind").is_empty() {
            fstr("bind")
        } else if public_flag {
            "0.0.0.0".into()
        } else {
            "127.0.0.1".into()
        }
    });
    let mut admin_token = if base.generated_token { String::new() } else { base.admin_token.clone() };
    if admin_token.is_empty() && !fstr("adminToken").is_empty() {
        admin_token = fstr("adminToken");
    }
    let mut admin_token_file = None;
    if admin_token.is_empty() && !fstr("adminTokenFile").is_empty() {
        let f = PathBuf::from(fstr("adminTokenFile"));
        let p = if f.is_absolute() { f } else { cfg_dir.join(f) };
        admin_token_file = Some(p.clone());
        let t = std::fs::read_to_string(&p).map_err(|e| ConfigError(format!("config: cannot read adminTokenFile {}: {}", p.display(), e)))?;
        admin_token = t.trim().to_string();
    }
    if !admin_token.is_empty() && json::js_len(&admin_token) < 12 {
        return Err(ConfigError("admin token is too short: use at least 12 characters (for example: openssl rand -hex 24)".into()));
    }
    let lp = is_loopback(&bind);
    let mut generated_token = false;
    if public_flag && admin_token.is_empty() {
        return Err(ConfigError("public mode (--public / EEM_PUBLIC=1) refuses to start without an admin token: set EEM_ADMIN_TOKEN (12+ characters, for example: openssl rand -hex 24). No default token is generated on purpose.".into()));
    }
    if !lp && admin_token.is_empty() {
        if strict {
            return Err(ConfigError(format!("refusing to bind {}:{} without an admin token: set \"adminToken\" or \"adminTokenFile\" in the config, EEM_ADMIN_TOKEN, or --admin-token", bind, port)));
        }
        admin_token = base.admin_token.clone();
        generated_token = true;
    }
    let require_password = has("--require-password") || file.get("sessionPasswords").and_then(|v| v.as_str()) == Some("required") || file.get("requirePassword").and_then(|v| v.as_bool()) == Some(true);
    let log_level = match env_get(env, "EEM_LOG_LEVEL") {
        Some(l) if LEVELS.contains(&l) => l.to_string(),
        _ => file.get("logLevel").and_then(|v| v.as_str()).unwrap_or("info").to_string(),
    };
    let fnum = |k: &str| file.get(k).and_then(|v| v.as_f64()).map(|n| n as i64).unwrap_or(0);
    let flag_or_env = |flag: &str, var: &str| arg_of(argv, flag).or_else(|| env.get(var).cloned());
    let max_clients = num_arg(flag_or_env("--max-clients", "EEM_MAX_CLIENTS"), "--max-clients")?.unwrap_or_else(|| fnum("maxClients"));
    let max_sessions = num_arg(flag_or_env("--max-sessions", "EEM_MAX_SESSIONS"), "--max-sessions")?.unwrap_or_else(|| fnum("maxSessions"));
    let retention_days = num_arg(flag_or_env("--retention-days", "EEM_RETENTION_DAYS"), "--retention-days")?.unwrap_or_else(|| fnum("retentionDays"));
    let max_data_mb = num_arg(flag_or_env("--max-data-mb", "EEM_MAX_DATA_MB"), "--max-data-mb")?.unwrap_or_else(|| fnum("maxDataMb"));
    if max_data_mb > MAX_DATA_MB {
        return Err(ConfigError(format!("--max-data-mb is 0 to {}", MAX_DATA_MB)));
    }
    let mode = if lan_flag { "lan" } else if lp && !public_flag { "local" } else { "dedicated" }.to_string();
    let max_players_per_session = num_arg(flag_or_env("--max-players", "EEM_MAX_PLAYERS"), "--max-players")?.unwrap_or_else(|| fnum("maxPlayersPerSession"));
    Ok(Dedicated {
        port: port as u16, data_dir, admin_token, generated_token, bind, mode, require_password, max_clients, max_sessions,
        max_players_per_session, log_level, retention_days, max_data_mb, public: public_flag, config_path, warnings, admin_token_file,
    })
}

/// Deletes the files of sessions whose newest file is older than `days`; returns the keys removed.
/// Only the 0.6 flat files (`session-K.jsonl`, `session-K.meta.json`, `snapshots-K.json`) are
/// seen here, as in the Node server; projects are Core::prune_idle's (projr.rs), which calls this too.
pub fn prune_sessions(dir: &Path, days: i64, now_ms: f64, keep: &[String]) -> Vec<String> {
    if days <= 0 {
        return vec![];
    }
    let Ok(rd) = std::fs::read_dir(dir) else { return vec![] };
    let mut groups: Vec<(String, Vec<PathBuf>, f64)> = Vec::new();
    for e in rd.flatten() {
        let f = e.file_name().to_string_lossy().to_string();
        let key = if let Some(r) = f.strip_prefix("session-") {
            if let Some(k) = r.strip_suffix(".meta.json") {
                k.to_string()
            } else if let Some(k) = r.strip_suffix(".jsonl") {
                k.to_string()
            } else {
                continue;
            }
        } else if let Some(k) = f.strip_prefix("snapshots-").and_then(|r| r.strip_suffix(".json")) {
            k.to_string()
        } else {
            continue;
        };
        if key.is_empty() {
            continue;
        }
        let Ok(md) = e.metadata() else { continue };
        let t = md.modified().ok().and_then(|m| m.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as f64).unwrap_or(0.0);
        match groups.iter_mut().find(|g| g.0 == key) {
            Some(g) => {
                g.1.push(e.path());
                g.2 = g.2.max(t);
            }
            None => groups.push((key, vec![e.path()], t)),
        }
    }
    let cutoff = now_ms - days as f64 * 86400000.0;
    let mut removed = Vec::new();
    for (key, files, newest) in groups {
        if newest >= cutoff || keep.contains(&key) {
            continue;
        }
        for f in files {
            let _ = std::fs::remove_file(f);
        }
        removed.push(key);
    }
    removed
}

#[cfg(test)]
mod tests {
    use super::*;

    fn argv(s: &str) -> Vec<String> {
        s.split_whitespace().map(String::from).collect()
    }

    #[test]
    fn env_lines() {
        let kv = parse_env("\u{feff}# c\nexport EEM_A=1\r\nEEM_B = \"two # x\"\nEEM_C=three # note\nbad line\n9X=1\n");
        assert_eq!(kv, vec![("EEM_A".into(), "1".into()), ("EEM_B".into(), "two # x".into()), ("EEM_C".into(), "three".into())]);
    }

    #[test]
    fn dedicated_rules() {
        let home = PathBuf::from("/h");
        let env = Env::new();
        assert!(resolve_dedicated(&argv("--bind 0.0.0.0 --dedicated"), &env, &home).is_err());
        assert!(resolve_dedicated(&argv("--admin-token short"), &env, &home).is_err());
        assert!(resolve_dedicated(&argv("--public"), &env, &home).is_err());
        let d = resolve_dedicated(&argv("--bind 0.0.0.0"), &env, &home).unwrap();
        assert!(d.generated_token && d.mode == "dedicated");
        let d = resolve_dedicated(&argv("--port 9001"), &env, &home).unwrap();
        assert_eq!((d.port, d.mode.as_str(), d.bind.as_str()), (9001, "local", "127.0.0.1"));
        assert!(resolve_dedicated(&argv("--port 0"), &env, &home).is_err());
        assert!(resolve_dedicated(&argv("--max-clients x"), &env, &home).is_err());
    }
}
