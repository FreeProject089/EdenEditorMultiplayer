//! "Report a problem". The archive is built by eem-common (`eem_common::report`, the layout and scrub
//! rules of the game's extension), and what the app shows before a report is made comes from the same
//! place: `eem_common::report::plan` walks the entries `build` writes, so the list on screen and the
//! zip cannot name different files (test `the_shown_list_is_what_the_zip_holds` below).
use super::paths;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

/// What the person chose to add on top of the logs.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Options {
    pub dumps: bool,
    /// A mission folder (never a packed .pbo): its files go under mission/, text redacted.
    pub mission: Option<PathBuf>,
    pub perf: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RowKind {
    /// A text file, masked before it is written.
    Redacted,
    /// A crash dump, copied as is.
    Raw,
    /// Written by the report itself (summary, readme, redaction list).
    Generated,
    /// Found but not taken (size cap, not a text file); named in SKIPPED.txt.
    LeftOut,
}

#[derive(Clone, Debug, PartialEq)]
pub struct PlanRow {
    pub name: String,
    /// Upper bound: the file's size, capped like the archive caps it.
    pub bytes: u64,
    pub kind: RowKind,
}

/// The report as the app uses it, so the archive builder can be replaced without touching the view.
pub trait Backend: Send {
    /// What the archive would hold with these options, read from file sizes only.
    fn plan(&self, o: &Options) -> Vec<PlanRow>;
    fn build(&self, o: &Options, server_log: &[String]) -> Result<PathBuf, String>;
    /// The newest performance capture, when there is one to offer.
    fn perf_capture(&self) -> Option<PathBuf>;
}

/// The folders a report reads and writes. `Dirs::here()` is this PC's; a test points them at a
/// temp folder.
#[derive(Clone, Debug)]
pub struct Dirs {
    /// %LOCALAPPDATA% (EEM\ and, by default, Arma 3\).
    pub local_app_data: PathBuf,
    /// The game's %LOCALAPPDATA% (its EEM\perf captures).
    pub game_local_app_data: PathBuf,
    /// The *.rpt and dumps folder.
    pub rpt_dir: PathBuf,
    /// %TEMP% (the extension's EEM_traffic.log).
    pub temp_dir: PathBuf,
    /// Where the zip goes.
    pub out_dir: PathBuf,
}

impl Dirs {
    pub fn here() -> Dirs {
        Dirs {
            local_app_data: paths::local_app_data(),
            game_local_app_data: paths::game_local_app_data(),
            rpt_dir: paths::rpt_dir(),
            temp_dir: std::env::temp_dir(),
            out_dir: reports_dir(),
        }
    }
}

/// The bundle of eem-common (schema eem-report/2, the same layout and scrub rules as the game's
/// extension), built here without the game: no eem/*.json parts except a performance capture.
pub struct Shared {
    pub data: PathBuf,
    pub lang: String,
}

impl Shared {
    fn options(&self, o: &Options) -> eem_common::report::Options {
        self.options_in(o, &Dirs::here())
    }

    fn options_in(&self, o: &Options, d: &Dirs) -> eem_common::report::Options {
        let mut versions = BTreeMap::new();
        versions.insert("app".to_string(), env!("EEM_VERSION").to_string());
        let mut os = BTreeMap::new();
        os.insert("name".to_string(), std::env::consts::OS.to_string());
        os.insert("arch".to_string(), std::env::consts::ARCH.to_string());
        let mut eden = Vec::new();
        if o.perf {
            if let Some(t) = perf_capture(&d.game_local_app_data).and_then(|f| paths::read_text(&f)) {
                eden.push(("perf".to_string(), t));
            }
        }
        eem_common::report::Options {
            out_dir: d.out_dir.clone(),
            rpt_dir: d.rpt_dir.clone(),
            temp_dir: d.temp_dir.clone(),
            data_dir: Some(self.data.clone()),
            mission_dir: o.mission.clone(),
            include_dumps: o.dumps,
            include_mission: o.mission.is_some(),
            perf_capture: o.perf,
            built_by: "app".into(),
            now_ms: paths::now_ms(),
            // The manifest's "tz" and the zip's name: this PC's offset, not UTC.
            tz_offset_min: super::sys::utc_offset_min(),
            user_name: std::env::var("USERNAME")
                .or_else(|_| std::env::var("USER"))
                .ok(),
            salt: super::sys::random_hex(16),
            versions,
            os,
            language: self.lang.clone(),
            eden,
            local_app_data: d.local_app_data.clone(),
            ..Default::default()
        }
    }
}

/// eem-common's plan as rows for the view: every entry of the zip in its order, then what is left out.
pub fn rows(take: Vec<eem_common::report::Item>, skip: Vec<eem_common::report::Item>) -> Vec<PlanRow> {
    let mut rows: Vec<PlanRow> = take
        .into_iter()
        .map(|i| PlanRow {
            kind: if eem_common::report::WRITTEN.contains(&i.path.as_str()) {
                RowKind::Generated
            } else if i.path.starts_with("dumps/") {
                RowKind::Raw
            } else {
                RowKind::Redacted
            },
            name: i.path,
            bytes: i.bytes,
        })
        .collect();
    rows.extend(skip.into_iter().map(|i| PlanRow {
        name: i.path,
        bytes: i.bytes,
        kind: RowKind::LeftOut,
    }));
    rows
}

impl Backend for Shared {
    fn plan(&self, o: &Options) -> Vec<PlanRow> {
        let (take, skip) = eem_common::report::plan(&self.options(o));
        rows(take, skip)
    }
    fn build(&self, o: &Options, _server_log: &[String]) -> Result<PathBuf, String> {
        eem_common::report::build(&self.options(o), None).map(|b| b.zip)
    }
    fn perf_capture(&self) -> Option<PathBuf> {
        perf_capture(&paths::game_local_app_data())
    }
}

pub fn perf_capture(la: &Path) -> Option<PathBuf> {
    list(&la.join("EEM").join("perf"), &["json", "csv", "txt", "log"])
        .into_iter()
        .next()
        .map(|f| f.p)
}

struct FileInfo {
    p: PathBuf,
    mtime: i64,
}

fn list(dir: &Path, exts: &[&str]) -> Vec<FileInfo> {
    let mut v: Vec<FileInfo> = std::fs::read_dir(dir)
        .map(|r| {
            r.flatten()
                .filter_map(|e| {
                    let m = e.metadata().ok()?;
                    let name = e.file_name().to_string_lossy().to_string();
                    let ext = Path::new(&name)
                        .extension()?
                        .to_string_lossy()
                        .to_lowercase();
                    (m.is_file() && exts.contains(&ext.as_str())).then(|| FileInfo {
                        p: e.path(),
                        mtime: paths::mtime_ms(&e.path()),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    v.sort_by(|a, b| b.mtime.cmp(&a.mtime));
    v
}

pub fn reports_dir() -> PathBuf {
    paths::local_app_data().join("EEM").join("reports")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("eem-native-{}-{}", tag, super::super::sys::random_hex(4)));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    /// The names in a zip's central directory.
    fn zip_names(b: &[u8]) -> Vec<String> {
        let mut out = vec![];
        let mut p = 0;
        while p + 46 <= b.len() {
            if b[p..p + 4] == [0x50, 0x4b, 0x01, 0x02] {
                let n = u16::from_le_bytes([b[p + 28], b[p + 29]]) as usize;
                let x = u16::from_le_bytes([b[p + 30], b[p + 31]]) as usize;
                let c = u16::from_le_bytes([b[p + 32], b[p + 33]]) as usize;
                out.push(String::from_utf8_lossy(&b[p + 46..p + 46 + n]).into_owned());
                p += 46 + n + x + c;
            } else {
                p += 1;
            }
        }
        out
    }

    /// One entry of a zip, stored or deflated, found through the central directory.
    fn zip_entry(b: &[u8], want: &str) -> Option<Vec<u8>> {
        let u16at = |p: usize| u16::from_le_bytes([b[p], b[p + 1]]) as usize;
        let u32at = |p: usize| u32::from_le_bytes([b[p], b[p + 1], b[p + 2], b[p + 3]]) as usize;
        let mut p = 0;
        while p + 46 <= b.len() {
            if b[p..p + 4] != [0x50, 0x4b, 0x01, 0x02] {
                p += 1;
                continue;
            }
            let (method, size, n, x, c, at) = (u16at(p + 10), u32at(p + 20), u16at(p + 28), u16at(p + 30), u16at(p + 32), u32at(p + 42));
            if &b[p + 46..p + 46 + n] == want.as_bytes() {
                let data = at + 30 + u16at(at + 26) + u16at(at + 28);
                let raw = &b[data..data + size];
                return match method {
                    0 => Some(raw.to_vec()),
                    8 => miniz_oxide::inflate::decompress_to_vec(raw).ok(),
                    _ => None,
                };
            }
            p += 46 + n + x + c;
        }
        None
    }

    // The bundle the app builds says this PC's offset (a UTC+1 PC wrote +00:00 before) and carries
    // the app's own log as logs/app.log.
    #[test]
    fn the_app_bundle_has_the_local_offset_and_the_apps_log() {
        let data = tmp("reportlog");
        std::fs::write(data.join("eem-app.log"), "2026-12-15T14:32:00+01:00 app started\n").unwrap();
        let sh = Shared { data: data.clone(), lang: "en".into() };
        let o = sh.options(&Options::default());
        assert_eq!(o.tz_offset_min, super::super::sys::utc_offset_min());
        let rows = sh.plan(&Options::default());
        assert!(rows.iter().any(|r| r.name == "logs/app.log"), "{:?}", rows.iter().map(|r| &r.name).collect::<Vec<_>>());
        let _ = std::fs::remove_dir_all(&data);
    }

    /// The console's secrets never reach a report, even if a line of the app's log held one by
    /// mistake: a new admin key, an account key, an invite, a host pass, a client's identity secret,
    /// and the links that carry an invite or a pass after `#`. The app never writes them (they live in
    /// their own fields: ui/srv_admin.rs), and the report scrubs them anyway.
    #[test]
    fn console_keys_and_links_never_reach_a_report() {
        let d = tmp("report-console");
        let data = d.join("data");
        let dirs = Dirs {
            local_app_data: d.join("la"),
            game_local_app_data: d.join("la"),
            rpt_dir: d.join("la").join("Arma 3"),
            temp_dir: d.join("tmp"),
            out_dir: d.join("out"),
        };
        let admin_key = "343894eeefa3185be9636490d9182ad57c853325e4748df0";
        let account = format!("eema_{}", "5d".repeat(32));
        let invite = format!("eemi_{}", "a0".repeat(32));
        let pass = format!("eemp_{}", "c3".repeat(32));
        let ident = format!("eemid_{}", "7e".repeat(32));
        let log = format!(
            "2026-12-16T05:00:00+01:00 new admin key {admin_key}\n\
             2026-12-16T05:00:01+01:00 signed in with {account}\n\
             2026-12-16T05:00:02+01:00 invite http://192.168.1.20:8090/admin/#invite={invite}\n\
             2026-12-16T05:00:03+01:00 pass http://127.0.0.1:8090/admin/#pass={pass}\n\
             2026-12-16T05:00:04+01:00 identity {ident}\n"
        );
        std::fs::create_dir_all(&data).unwrap();
        std::fs::write(data.join("eem-app.log"), log).unwrap();
        let sh = Shared { data: data.clone(), lang: "en".into() };
        let eo = sh.options_in(&Options::default(), &dirs);
        let built = eem_common::report::build(&eo, None).unwrap();
        let bytes = std::fs::read(&built.zip).unwrap();
        let text = zip_entry(&bytes, "logs/app.log").expect("logs/app.log in the zip");
        let text = String::from_utf8_lossy(&text);
        assert!(text.contains("new admin key") && text.contains("/admin/#invite="), "the lines stay, readable: {text}");
        for secret in [admin_key, &account[5..], &invite[5..], &pass[5..], &ident[6..]] {
            assert!(!text.contains(secret), "{secret} survives in the report:\n{text}");
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    /// What the Report view lists before Create (the rows the app shows) is what the zip holds:
    /// a real report built in a temp folder, every row not left out is an entry and every entry a
    /// row. The app's log goes in as logs/app.log, the 0.6 launcher's as logs/launcher-0.6.log,
    /// and no row names a file the 0.7 app does not write.
    #[test]
    fn the_shown_list_is_what_the_zip_holds() {
        let d = tmp("report-shown");
        let data = d.join("data");
        let mission = d.join("Patrol.Altis");
        let dirs = Dirs {
            local_app_data: d.join("la"),
            game_local_app_data: d.join("la"),
            rpt_dir: d.join("la").join("Arma 3"),
            temp_dir: d.join("tmp"),
            out_dir: d.join("out"),
        };
        for (f, body) in [
            (data.join("eem-app.log"), "app started\n"),
            (data.join("eem-app.log.1"), "app, older\n"),
            (data.join("eem-launcher.log"), "0.6 launcher\n"),
            (data.join("launch-intents.log"), "host\n"),
            (data.join("launcher-settings.json"), "{\"armaDir\": \"C:\\\\Games\"}"),
            (d.join("tmp").join("EEM_traffic.log"), "traffic\n"),
            (d.join("la").join("EEM").join("hosting.json"), "{\"port\": 8091}"),
            (d.join("la").join("EEM").join("logs").join("bridge.log"), "bridge\n"),
            (d.join("la").join("EEM").join("admin.token"), "0123456789abcdef0123456789abcdef"),
            (d.join("la").join("EEM").join("perf").join("capture.json"), "{\"fps\": 60}"),
            (d.join("la").join("Arma 3").join("Arma3_x64.rpt"), "[EEM] hello\n"),
            (d.join("la").join("Arma 3").join("arma3.mdmp"), "MDMP"),
            (mission.join("mission.sqm"), "class Mission {};\n"),
            (mission.join("pic.paa"), "binary"),
        ] {
            std::fs::create_dir_all(f.parent().unwrap()).unwrap();
            std::fs::write(&f, body).unwrap();
        }
        let sh = Shared { data: data.clone(), lang: "en".into() };
        let o = Options { dumps: true, mission: Some(mission), perf: true };
        let eo = sh.options_in(&o, &dirs);
        let (take, skip) = eem_common::report::plan(&eo);
        let shown = rows(take, skip);
        let built = eem_common::report::build(&eo, None).unwrap();
        let mut held = zip_names(&std::fs::read(&built.zip).unwrap());
        held.sort();
        let mut listed: Vec<String> = shown.iter().filter(|r| r.kind != RowKind::LeftOut).map(|r| r.name.clone()).collect();
        listed.sort();
        assert_eq!(listed, held, "the Report view and the zip differ");
        for want in ["logs/app.log", "logs/app.log.1", "logs/launcher-0.6.log", "logs/extension.log", "logs/eem/bridge.log", "eem/perf.json", "dumps/arma3.mdmp", "mission/mission.sqm", "manifest.json"] {
            assert!(listed.iter().any(|n| n == want), "{} not shown: {:?}", want, listed);
        }
        assert!(shown.iter().any(|r| r.name == "mission/pic.paa" && r.kind == RowKind::LeftOut));
        assert!(shown.iter().any(|r| r.name == "manifest.json" && r.kind == RowKind::Generated));
        assert!(!shown.iter().any(|r| r.name.contains("eem-app") || r.name.contains("eem-launcher") || r.name.contains("settings") || r.name.contains("token")), "{:?}", listed);
        let _ = std::fs::remove_dir_all(&d);
    }
}
