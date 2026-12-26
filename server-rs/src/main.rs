//! `eem-server`: reads the settings (flags, environment, .env, config file), checks a copied
//! project before opening it, listens, then waits for a stop signal. `eem-server <word>` with a
//! word from CLI_WORDS runs the command line instead.
//!
//! Exit codes other tools read: 2 bad settings, 3 a copied or adopted project refused, 1 cannot
//! listen, 0 clean stop.
#![deny(unsafe_code)]

mod access;
mod accounts;
mod activity;
mod admin;
mod archive;
mod cli;
mod config;
// Generated: CSP is exported for other readers and already sits inside HEADERS.
#[allow(dead_code)]
mod console_assets;
mod consoleh;
mod crypto;
mod discover;
mod export;
mod gitops;
mod handlers;
mod handlers2;
mod http;
mod imports;
mod json;
mod limits;
mod local;
mod metrics;
mod lobby;
mod logging;
mod mfh;
mod mfiles;
mod net;
mod omap;
mod operations;
mod palette;
mod presence;
mod project;
mod projh;
mod projr;
mod protocol;
mod seat;
mod server;
mod session;
mod snapshots;
mod store;
mod sys;
mod transport;
mod version;
mod ws;

/// `println!` that cannot panic. With stdout a pipe whose reader is gone (`eem-server | head`, a
/// supervisor that was killed), `println!` panics on the broken pipe and the panic hook wrote a
/// crash dump for what is only a closed terminal. A line nobody can read is simply dropped.
macro_rules! say {
    ($($t:tt)*) => {{
        use std::io::Write as _;
        let _ = writeln!(std::io::stdout(), $($t)*);
    }};
}

/// The same for stderr.
macro_rules! say_err {
    ($($t:tt)*) => {{
        use std::io::Write as _;
        let _ = writeln!(std::io::stderr(), $($t)*);
    }};
}

use json::{Obj, Value};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// `Number(x) || fallback`, as the Node server reads its environment: 0, empty and junk all fall back.
fn num_or(v: Option<&String>, fallback: f64) -> f64 {
    match v.and_then(|s| s.trim().parse::<f64>().ok()) {
        Some(n) if n.is_finite() && n != 0.0 => n,
        _ => fallback,
    }
}

fn knob(k: &Value, name: &str) -> Option<f64> {
    k.get(name).as_f64().filter(|x| x.is_finite())
}

/// The first word of `eem-server <word>` that runs the command line instead of a server.
const CLI_WORDS: [&str; 15] = ["status", "health", "sessions", "host", "create", "members", "branch", "save", "versions", "restore", "commits", "log", "export", "help", "server"];

/// Server options that take a value (the next argument).
const VALUE_FLAGS: [&str; 10] = ["--port", "--data", "--bind", "--admin-token", "--config", "--max-clients", "--max-players", "--max-sessions", "--retention-days", "--max-data-mb"];
/// Server options that stand alone.
const BARE_FLAGS: [&str; 6] = ["--dedicated", "--host", "--lan", "--public", "--require-password", "--local-api-write"];

const USAGE: &str = "eem-server: the EEM session server.

Usage: eem-server [options]          run a server (Ctrl+C stops it)
       eem-server <word> [...]       the command line against a running server (eem-server help)
       eem-server --help | --version

Options:
  --host, --lan             listen on the network (0.0.0.0) instead of this PC only
  --bind ADDR               the address to listen on
  --port N                  the port (default 8090)
  --data DIR                the data folder
  --config FILE             a settings file (JSON); --dedicated and --public start strict
  --dedicated               a dedicated server: refuses to start on a bad setting
  --public                  a public server: needs an admin token
  --admin-token TOKEN       the admin token (12 characters or more; EEM_ADMIN_TOKEN is better)
  --require-password        every session needs a password
  --max-clients N, --max-sessions N, --max-players N
  --retention-days N        move sessions and projects idle this many days to the trash
  --max-data-mb N           refuse new sessions and writes once the projects take N MB (0: no cap)
  --local-api-write         allow the write routes of /v1/local

Settings also come from EEM_* variables and a .env file: docs/dev/server.md.
";

/// `--help`, `--version` and unknown arguments, before anything reads settings or touches a
/// folder. Some(exit code) when the server must not start.
fn early_exit(argv: &[String]) -> Option<i32> {
    if argv.iter().any(|a| a == "--help" || a == "-h") {
        let _ = std::io::Write::write_all(&mut std::io::stdout(), USAGE.as_bytes());
        return Some(0);
    }
    if argv.iter().any(|a| a == "--version" || a == "-V") {
        say!("eem-server {} (EEM {}, protocol v{})", version::SERVER_VERSION, version::EEM_VERSION, protocol::PROTOCOL_VERSION);
        return Some(0);
    }
    let mut i = 0;
    while i < argv.len() {
        let a = argv[i].as_str();
        if VALUE_FLAGS.contains(&a) {
            // A missing value is config.rs's to report (it knows which ones are required).
            i += if argv.get(i + 1).map(|v| !v.starts_with("--")).unwrap_or(false) { 2 } else { 1 };
            continue;
        }
        if BARE_FLAGS.contains(&a) {
            i += 1;
            continue;
        }
        // An unknown option is an error: ignored, `--prot 9000` would start a server on 8090.
        say_err!("[EEM] unknown argument: {} (eem-server --help lists the options)", a);
        return Some(2);
    }
    None
}

fn main() {
    let argv: Vec<String> = std::env::args().skip(1).collect();
    if argv.first().map(|w| CLI_WORDS.contains(&w.as_str())).unwrap_or(false) {
        std::process::exit(cli::run(&argv));
    }
    if let Some(code) = early_exit(&argv) {
        std::process::exit(code);
    }
    let mut env: config::Env = std::env::vars().collect();
    let home = env
        .get("HOME")
        .or_else(|| env.get("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    let exe_dir = std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.to_path_buf())).unwrap_or_else(|| PathBuf::from("."));
    let prep = config::prepare_server_env(&argv, &mut env, &home, &exe_dir);
    let cfg = match config::resolve_dedicated(&argv, &env, &home) {
        Ok(c) => c,
        Err(e) => {
            say_err!("[EEM] {}", e.0);
            std::process::exit(2);
        }
    };
    let _ = std::fs::create_dir_all(&cfg.data_dir);
    logging::init(&cfg.data_dir);
    logging::install_panic_hook();
    let level = if !cfg.log_level.is_empty() { cfg.log_level.clone() } else { env.get("EEM_LOG_LEVEL").cloned().unwrap_or_default() };
    if !level.is_empty() {
        logging::set_level(&level);
    }

    // Test knobs (rate limits, timers) only travel with the test control channel: a stray
    // EEM_SERVER_OPTS in a production environment cannot loosen the limits.
    limits::TUNNEL.store(env.get("EEM_TUNNEL").map(|v| v.trim().eq_ignore_ascii_case("cloudflared")).unwrap_or(false), std::sync::atomic::Ordering::Relaxed);
    let test_channel = env.get("EEM_SHUTDOWN_ON_STDIN").map(|v| v == "1").unwrap_or(false);
    let knobs = if test_channel { env.get("EEM_SERVER_OPTS").and_then(|s| json::parse(s).ok()).unwrap_or(Value::Null) } else { Value::Null };
    if let Some(ms) = knob(&knobs, "headersTimeoutMs").filter(|x| *x > 0.0) {
        transport::HEADERS_MS.store(ms as u64, std::sync::atomic::Ordering::Relaxed);
    }
    let players = if cfg.max_players_per_session > 0 { (cfg.max_players_per_session as f64).min(256.0) } else { num_or(env.get("EEM_MAX_PLAYERS"), 128.0) };
    let players = if players.is_finite() && players >= 1.0 { players } else { 128.0 };
    let mut info = Obj::new()
        .with("ok", true)
        .with("v", 1)
        .with("mode", cfg.mode.as_str())
        .with("auth", !cfg.admin_token.is_empty())
        .with("requirePassword", cfg.require_password);
    info.set("maxSessions", if cfg.max_sessions > 0 { Value::from(cfg.max_sessions) } else { Value::Null });
    info.set("maxClients", if cfg.max_clients > 0 { Value::from(cfg.max_clients) } else { Value::Null });
    let (public_urls, not_urls) = seat::public_urls(env.get("EEM_PUBLIC_URL").map(String::as_str).unwrap_or(""));
    for u in &not_urls {
        logging::warn("address.ignored", Obj::new().with("setting", "EEM_PUBLIC_URL").with("value", u.as_str()).with("why", "not an address such as wss://eem.example.org, or one more than 8"));
    }
    let opts = server::Opts {
        port: cfg.port,
        local_api_write: argv.iter().any(|a| a == "--local-api-write"),
        metrics_window_ms: knob(&knobs, "metricsWindowMs").filter(|x| *x >= 200.0).unwrap_or(60000.0),
        data_dir: cfg.data_dir.clone(),
        admin_token: cfg.admin_token.clone(),
        mode: cfg.mode.clone(),
        require_password: cfg.require_password,
        server_locked: false,
        server_allow_list: false,
        max_connections: if cfg.max_clients > 0 { cfg.max_clients as usize } else { num_or(env.get("EEM_MAX_CONN"), 2048.0) as usize },
        max_connections_per_ip: num_or(env.get("EEM_MAX_CONN_IP"), 512.0) as usize,
        // A session's op history (docs/dev/server.md, "Limits"): 64 MB, past anything a real session
        // writes (a long evening of four players is a few MB; an export over 24 MB is refused
        // anyway). 0 lifts it.
        session_max_bytes: knob(&knobs, "sessionMaxBytes").filter(|x| *x >= 0.0).unwrap_or_else(|| num_or(env.get("EEM_MAX_SESSION_MB"), 64.0).max(0.0) * 1048576.0) as u64,
        // What one socket may send a second: 512 KB sustained, 3 MB at once (a paste of hundreds
        // of loaded units is 1 to 2 MB). The burst stays under a member's outbox cap (4 MiB), so a
        // member who reads at the sustained rate is never cut for another's burst. Uploads
        // (imports, objects, mission files) have their own bounds and are not counted.
        bytes_per_sec: knob(&knobs, "bytesPerSec").filter(|x| *x > 0.0).unwrap_or_else(|| num_or(env.get("EEM_BYTES_PER_SEC_KB"), 1024.0).max(1.0) * 1024.0),
        bytes_burst: knob(&knobs, "bytesBurst").filter(|x| *x > 0.0).unwrap_or_else(|| num_or(env.get("EEM_BYTES_BURST_MB"), 16.0).max(1.0) * 1048576.0),
        max_sessions: if cfg.max_sessions > 0 { cfg.max_sessions as usize } else { num_or(env.get("EEM_MAX_SESSIONS"), 1000.0) as usize },
        max_players_cap: players.floor().clamp(1.0, 256.0) as i64,
        slow_socket_bytes: knob(&knobs, "slowSocketBytes").filter(|x| *x > 0.0).map(|x| x as usize).unwrap_or(server::DEFAULT_SLOW_SOCKET_BYTES),
        msg_per_sec: knob(&knobs, "msgPerSec").filter(|x| *x != 0.0).unwrap_or(200.0),
        msg_burst: knob(&knobs, "msgBurst").filter(|x| *x != 0.0).unwrap_or(1500.0),
        ping_ms: knob(&knobs, "pingMs").filter(|x| *x != 0.0).unwrap_or(30000.0),
        idle_session_ms: num_or(env.get("EEM_IDLE_MS"), 600000.0),
        lock_ttl_ms: knob(&knobs, "lockTtlMs").filter(|x| *x != 0.0).unwrap_or(30000.0),
        lock_idle_ms: knob(&knobs, "lockIdleMs").filter(|x| *x != 0.0).unwrap_or(15000.0),
        heal_min_ms: knob(&knobs, "healMinMs").unwrap_or(5000.0),
        embedded: env.get("EEM_EMBEDDED").map(|v| v == "1").unwrap_or(false),
        auto_snapshot_gap_ms: knob(&knobs, "autoSnapshotGapMs").filter(|x| *x >= 0.0).unwrap_or(120000.0),
        sweep_ms: knob(&knobs, "sweepMs").filter(|x| *x > 0.0).unwrap_or(0.0),
        object_gc_every_ms: knob(&knobs, "objectGcEveryMs").filter(|x| *x >= 0.0).unwrap_or(600_000.0),
        object_grace_ms: knob(&knobs, "objectGraceMs").filter(|x| *x >= 0.0).unwrap_or(3_600_000.0),
        upload_idle_ms: knob(&knobs, "uploadIdleMs").filter(|x| *x > 0.0).unwrap_or(project::UPLOAD_IDLE_MS),
        max_data_bytes: (cfg.max_data_mb.max(0) as u64).saturating_mul(1024 * 1024),
        retention_days: cfg.retention_days,
        bind: cfg.bind.clone(),
        commit_min_gap_ms: knob(&knobs, "commitMinGapMs").filter(|x| *x >= 0.0).unwrap_or(2000.0),
        checkpoint_gap_ms: knob(&knobs, "checkpointGapMs").filter(|x| *x >= 0.0).unwrap_or(120000.0),
        checkpoint_every_ops: knob(&knobs, "checkpointEveryOps").filter(|x| *x >= 1.0).unwrap_or(100.0) as i64,
        move_deadline_ms: knob(&knobs, "moveDeadlineMs").filter(|x| *x > 0.0).unwrap_or(30000.0),
        loopback: env.get("EEM_LOOPBACK").map(|v| v == "1").unwrap_or(false),
        allowed_hosts: env
            .get("EEM_ALLOWED_HOSTS")
            .map(|s| s.to_ascii_lowercase().split(',').map(|x| x.trim().to_string()).filter(|x| !x.is_empty()).collect())
            .unwrap_or_default(),
        public_urls,
        // The files the admin key came from or is recorded in: a new key from the console is
        // written over each of them that holds the old one (accounts::rewrite_token_files).
        token_files: {
            let mut f: Vec<PathBuf> = Vec::new();
            if let Some(t) = &prep.token {
                f.push(t.file.clone());
            }
            f.push(config::token_file_path(&env, &home));
            if let Some(h) = accounts::hosting_token_file(&config::app_dir(&env, &home)) {
                f.push(h);
            }
            if let Some(t) = cfg.admin_token_file.clone() {
                f.push(t);
            }
            f
        },
        admin_key_source: if prep.token.is_some() || cfg.admin_token_file.is_some() {
            "file"
        } else if cfg.generated_token {
            "generated"
        } else if cfg.admin_token.is_empty() {
            "none"
        } else {
            "environment"
        },
        info,
    };
    if opts.admin_token.is_empty() {
        logging::warn("admin.token_missing", Obj::new().with("detail", "/admin/api is open"));
    }
    logging::info(
        "server.boot",
        Obj::new()
            .with("port", cfg.port as u32)
            .with("serverVersion", http::SERVER_VERSION)
            .with("eemVersion", protocol::EEM_VERSION)
            .with("protocolVersion", protocol::PROTOCOL_VERSION)
            .with("node", format!("v{}-rust", env!("CARGO_PKG_VERSION")))
            .with("dataDir", { let f = logging::file_path(); if f.is_empty() { "(console only)".to_string() } else { f } }),
    );

    let max_data_bytes = opts.max_data_bytes;
    let shared: transport::Shared = Arc::new(Mutex::new(server::Core::new(opts)));
    // The data cap's figure: one walk now, then the walker (every 5 minutes, or when poked).
    {
        let disk = transport::lock(&shared).file_log.disk.clone();
        let used = disk.walk_now();
        if max_data_bytes > 0 {
            say!("[EEM] data cap: projects take {} MB of {} MB (maxDataMb)", used / (1024 * 1024), max_data_bytes / (1024 * 1024));
        }
        let every = knob(&knobs, "diskWalkMs").filter(|x| *x >= 100.0).unwrap_or(300_000.0);
        disk.run(std::time::Duration::from_millis(every as u64));
    }
    let bind = cfg.bind.clone();
    // Opening a copy (loopback or adopt): verified before listening, exit code 3 when it fails.
    let adopt = match project::Adopt::from_env(&env) {
        Ok(a) => a,
        Err(e) => {
            say_err!("[EEM] {}", e);
            std::process::exit(3);
        }
    };
    if adopt.is_some() || env.get("EEM_LOOPBACK").map(|v| v == "1").unwrap_or(false) {
        let only = env.get("EEM_PROJECT_ID").cloned().filter(|p| project::valid_project_id(p));
        let mut dirs: Vec<PathBuf> = project::scan(&cfg.data_dir).into_iter().map(|(_, _, d, _)| d).collect();
        if let Some(p) = &only {
            dirs.retain(|d| d.file_name().map(|n| n.to_string_lossy() == p.as_str()).unwrap_or(false));
        }
        if adopt.is_some() && dirs.is_empty() {
            say_err!("[EEM] adopt: no project {} under {}", only.unwrap_or_default(), cfg.data_dir.display());
            std::process::exit(3);
        }
        for d in &dirs {
            if let Err(e) = project::verify_copy(d, adopt.as_ref()) {
                say_err!("[EEM] refusing to open {}: {}", d.display(), e);
                logging::error("project.copy_refused", Obj::new().with("dir", d.display().to_string()).with("detail", e.as_str()));
                std::process::exit(3);
            }
        }
    }
    let addrs = net::listen_addrs(&bind);
    let (port, bound) = match transport::listen(&shared, &addrs, cfg.port) {
        Ok(x) => x,
        Err(e) => {
            say_err!("[EEM] cannot listen on {}:{}: {}", cfg.bind, cfg.port, e);
            std::process::exit(1);
        }
    };
    {
        let sh = shared.clone();
        std::thread::Builder::new().name("timers".into()).spawn(move || transport::run_timers(sh)).expect("timer thread");
    }
    say!("[EEM] listening on {}:{} mode={} (ws + http fallback)", cfg.bind, port, cfg.mode);
    for a in addrs.iter().skip(1) {
        if !bound.contains(a) && (a == "::1" || a == "127.0.0.1") {
            logging::warn("server.listen_partial", Obj::new().with("address", a.as_str()).with("port", port as u32).with("detail", "loopback twin not bound; that address may reach another program"));
        }
    }
    say!("[EEM] data/log dir: {}", cfg.data_dir.display());
    if !cfg.config_path.is_empty() {
        say!("[EEM] config: {}", cfg.config_path);
    }
    for w in &cfg.warnings {
        say_err!("[EEM] {}", w);
    }
    if cfg.public {
        say!("[EEM] public mode: put a TLS proxy in front (wss://your-host on 443); players join with that address. See docs/HOSTING.md");
    }
    if cfg.mode != "local" {
        for a in config::share_addresses(&cfg.bind, port as i64, &config::lan_addresses()) {
            say!("[EEM] share: {}", a);
        }
        say!("[EEM] open the firewall for TCP {} if players cannot connect", port);
        if cfg.generated_token {
            say!("[EEM] admin token (generated for this run only): {}", config::mask_token(&cfg.admin_token));
        }
    }
    for f in &prep.files {
        say!("[EEM] settings read from {}", f.display());
    }
    if let Some(t) = &prep.token {
        say!("[EEM] admin token {}: {} in {}", if t.source == "created" { "created" } else { "read" }, config::mask_token(&t.token), t.file.display());
    } else if !cfg.admin_token.is_empty() {
        say!("[EEM] admin token: {} (environment, .env file or config)", config::mask_token(&cfg.admin_token));
    }

    // A loopback or adopting server never puts away the project it was started for.
    let keep_project = env.get("EEM_PROJECT_ID").cloned().filter(|p| project::valid_project_id(p));
    let prune = |shared: &transport::Shared| {
        if cfg.retention_days <= 0 {
            return;
        }
        let (old, projects) = transport::lock(shared).prune_idle(cfg.retention_days, limits::now_ms(), keep_project.as_deref());
        if !old.is_empty() {
            say!("[EEM] retention: removed {} 0.6 session(s) idle for more than {} day(s)", old.len(), cfg.retention_days);
        }
        if !projects.is_empty() {
            // Named one by one, with the way back: the kits turn retention on (90 days), so the
            // first start after an upgrade may put away old projects nobody expected to lose.
            say!("[EEM] retention: moved {} project(s) idle for more than {} day(s) to {} (kept 7 days; move a folder back to projects/ to keep it):", projects.len(), cfg.retention_days, cfg.data_dir.join("trash").display());
            for p in &projects {
                say!("[EEM]   {}", p);
            }
            say!("[EEM] retention: retentionDays 0 (EEM_RETENTION_DAYS=0, --retention-days 0) turns this off");
        }
    };
    prune(&shared);

    sys::install_stop_handlers();
    if env.get("EEM_SHUTDOWN_ON_STDIN").map(|v| v == "1").unwrap_or(false) {
        // Test control channel: EOF stops the server; a "sweep" line runs housekeeping now and
        // answers "[EEM] swept <n>", so a harness can sweep at a chosen instant like an in-process srv.sweep().
        let sh = shared.clone();
        std::thread::spawn(move || {
            let mut stdin = std::io::stdin().lock();
            let mut line = String::new();
            let mut n = 0u64;
            loop {
                line.clear();
                match std::io::BufRead::read_line(&mut stdin, &mut line) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {}
                }
                if line.trim() == "sweep" {
                    transport::lock(&sh).sweep();
                    n += 1;
                    say!("[EEM] swept {}", n);
                    let _ = std::io::Write::flush(&mut std::io::stdout());
                }
            }
            sys::request_stop();
        });
    }
    let mut last_prune = limits::now_ms();
    while !sys::stop_requested() {
        std::thread::sleep(Duration::from_millis(50));
        if cfg.retention_days > 0 && limits::now_ms() - last_prune > 24.0 * 3600.0 * 1000.0 {
            last_prune = limits::now_ms();
            prune(&shared);
        }
    }
    // Names and colours changed in the last second are still only in memory.
    transport::lock(&shared).flush_meta();
    // People seen and audit lines of the last second, likewise.
    transport::lock(&shared).acct.flush();
    let n = transport::lock(&shared).sessions.sessions.len();
    say!("[EEM] shutting down ({} session(s) loaded; ops are already on disk)", n);
    // Members get session.closed (reason server-stopping, kept:true), and the writers get 150 ms
    // to send it before the sockets close; then 100 ms more for the final flush.
    let told = transport::lock(&shared).announce_stop();
    if told > 0 {
        std::thread::sleep(Duration::from_millis(150));
    }
    transport::lock(&shared).close_all();
    std::thread::sleep(Duration::from_millis(100));
    say!("[EEM] stopped");
    sys::STOPPED.store(true, std::sync::atomic::Ordering::SeqCst);
    std::process::exit(0);
}
