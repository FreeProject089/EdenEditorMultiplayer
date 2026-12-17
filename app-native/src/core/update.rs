//! Is there a newer EEM, and what can this app honestly do about it.
//!
//! Three kinds of install, three answers:
//! - the Steam Workshop copy: Steam updates it, never the app. The app says so and opens the Workshop page;
//! - an @EEM folder in the Arma folder (installer or manual copy): the app can replace it with the release's
//!   portable zip, but only when the release publishes a SHA-256 for that zip, Arma is closed, and the app
//!   itself does not run from inside that folder (Windows will not rename a folder a running program lives in);
//! - the app itself (EEM.exe outside the mod): never replaced in place. The release page has the installer.
//!
//! Nothing here runs a downloaded file, and nothing talks to the network on its own: the Help page asks.
//! The hash comes from the same GitHub release as the zip, so it proves the file arrived whole and is the
//! one published there, not who published it.
use eem_common::crypto::sha256_hex as crypto_hex;
use eem_common::json::Value;
use std::path::{Path, PathBuf};

pub const LATEST_API: &str =
    "https://api.github.com/repos/FreeProject089/EdenEditorMultiplayer/releases/latest";
pub const RELEASES: &str = "https://github.com/FreeProject089/EdenEditorMultiplayer/releases/latest";
const RELEASE_PAGE: &str = "https://github.com/FreeProject089/EdenEditorMultiplayer/releases/";
const DOWNLOAD: &str = "https://github.com/FreeProject089/EdenEditorMultiplayer/releases/download/";
/// Where a release asset may come from, redirects included (the same list the tunnel download uses).
pub const ALLOWED_HOSTS: [&str; 3] = [
    "github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
];
/// Ceilings against a hostile or broken answer; the real zip is about 15 MB.
const MAX_ZIP: u64 = 256 * 1024 * 1024;
const MAX_UNPACKED: u64 = 1024 * 1024 * 1024;
const MAX_ENTRIES: usize = 20_000;

/// "0.6.0", "v0.7.1", "0.7.0-rc1" -> [0, 7, 0, 0]; anything else is not a version (never a guess).
pub fn parse_version(v: &str) -> Option<[u32; 4]> {
    let v = v.trim();
    let v = v.strip_prefix('v').unwrap_or(v);
    let core = v.split(['-', '+']).next()?;
    let mut out = [0u32; 4];
    let parts: Vec<&str> = core.split('.').collect();
    if parts.is_empty() || parts.len() > 4 {
        return None;
    }
    for (i, p) in parts.iter().enumerate() {
        if p.is_empty() || p.len() > 6 || !p.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        out[i] = p.parse().ok()?;
    }
    Some(out)
}

/// True only when `a` is a version strictly greater than `b`; an unknown side is neither older nor newer.
pub fn newer(a: &str, b: &str) -> bool {
    matches!((parse_version(a), parse_version(b)), (Some(x), Some(y)) if x > y)
}

#[derive(Clone, Debug, PartialEq)]
pub struct Asset {
    pub name: String,
    pub url: String,
    pub size: u64,
    /// GitHub's own "sha256:..." digest of the uploaded file, when the API gives one.
    pub sha256: Option<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Release {
    pub version: String,
    pub page: String,
    pub assets: Vec<Asset>,
}

fn hex64(s: &str) -> Option<String> {
    let s = s.trim().to_ascii_lowercase();
    (s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())).then_some(s)
}

fn safe_name(n: &str) -> bool {
    !n.is_empty()
        && n.len() <= 128
        && n.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        && !n.starts_with('.')
}

/// The answer of GET /releases/latest, kept only where it is what this project publishes: a plain version,
/// pages and files on this repository's release addresses, sane names. Anything else is dropped.
pub fn parse_release(v: &Value) -> Option<Release> {
    if v.get("draft").as_bool() == Some(true) || v.get("prerelease").as_bool() == Some(true) {
        return None;
    }
    let tag = v.str_of("tag_name")?;
    parse_version(tag)?;
    let version = tag.trim().trim_start_matches('v').to_string();
    let page = v
        .str_of("html_url")
        .filter(|u| u.starts_with(RELEASE_PAGE) && !u.contains(['?', '#', ' ']))
        .unwrap_or(RELEASES)
        .to_string();
    let mut assets = Vec::new();
    if let Some(list) = v.get("assets").as_arr() {
        for a in list {
            let (Some(name), Some(url)) = (a.str_of("name"), a.str_of("browser_download_url")) else {
                continue;
            };
            if !safe_name(name) || !url.starts_with(DOWNLOAD) || !url.ends_with(&format!("/{}", name)) {
                continue;
            }
            let sha256 = a
                .str_of("digest")
                .and_then(|d| d.strip_prefix("sha256:"))
                .and_then(hex64);
            assets.push(Asset {
                name: name.to_string(),
                url: url.to_string(),
                size: a.get("size").as_f64().unwrap_or(0.0).max(0.0) as u64,
                sha256,
            });
        }
    }
    Some(Release { version, page, assets })
}

/// The hash of `name` in a SHA256SUMS or `<file>.sha256` text ("<hex>  <name>" or "<hex> *<name>" per line).
pub fn sums_entry(text: &str, name: &str) -> Option<String> {
    text.lines().find_map(|l| {
        let mut it = l.split_whitespace();
        let h = hex64(it.next()?)?;
        let n = it.next()?.trim_start_matches('*');
        let n = n.rsplit(['/', '\\']).next().unwrap_or(n);
        (n == name).then_some(h)
    })
}

/// The file a folder install is replaced from: the portable zip, `@EEM` (with the app in `@EEM\bin`) inside.
pub fn zip_name(version: &str) -> String {
    format!("EEM-{}.zip", version)
}

/// Where the expected hash comes from, best first: GitHub's digest, the zip's own `.sha256`, then SHA256SUMS.
#[derive(Clone, Debug, PartialEq)]
pub enum HashFrom {
    Known(String),
    Sidecar(Asset),
}

pub fn hash_source(r: &Release, zip: &Asset) -> Option<HashFrom> {
    if let Some(h) = &zip.sha256 {
        return Some(HashFrom::Known(h.clone()));
    }
    let side = format!("{}.sha256", zip.name);
    r.assets
        .iter()
        .find(|a| a.name == side)
        .or_else(|| r.assets.iter().find(|a| a.name == "SHA256SUMS"))
        .map(|a| HashFrom::Sidecar(a.clone()))
}

/// What the app knows about this PC, read by the caller (no disk access here).
#[derive(Clone, Debug, PartialEq)]
pub struct Facts {
    pub app_version: String,
    /// The EEM copy the game loads: ("workshop" | "local", its folder, its version).
    pub copy: Option<(String, PathBuf, String)>,
    /// The folder EEM.exe runs from.
    pub app_dir: PathBuf,
    pub windows: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Why {
    /// Only the app is older: it came from an installer, which the release page has.
    App,
    NoMod,
    NoAsset,
    NoHash,
    /// The app runs from inside the folder to replace.
    AppInside,
    NotWindows,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Plan {
    /// Nothing newer than what runs.
    Current,
    /// The Workshop copy is older: Steam updates it.
    Steam { version: String },
    /// One button: download, verify, replace `target`.
    Replace { version: String, zip: Asset, hash: HashFrom, target: PathBuf },
    /// Newer, but this app will not do it: the release page, for this reason.
    Page { version: String, page: String, why: Why },
}

/// Same folder or below it, compared as Windows does (case-insensitive), after resolving what exists.
pub fn inside(child: &Path, parent: &Path) -> bool {
    let norm = |p: &Path| {
        let p = std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
        let s = p.to_string_lossy().replace('\\', "/").to_lowercase();
        let s = s.trim_start_matches("//?/").trim_end_matches('/').to_string();
        s + "/"
    };
    norm(child).starts_with(&norm(parent))
}

pub fn plan(r: &Release, f: &Facts) -> Plan {
    let page = |why| Plan::Page { version: r.version.clone(), page: r.page.clone(), why };
    let mod_old = f.copy.as_ref().map(|c| newer(&r.version, &c.2));
    let app_old = newer(&r.version, &f.app_version);
    match (&f.copy, mod_old) {
        (Some((kind, _, _)), Some(true)) if kind == "workshop" => Plan::Steam { version: r.version.clone() },
        (Some((_, dir, _)), Some(true)) => {
            if !f.windows {
                return page(Why::NotWindows);
            }
            if inside(&f.app_dir, dir) {
                return page(Why::AppInside);
            }
            let name = zip_name(&r.version);
            let Some(zip) = r.assets.iter().find(|a| a.name == name) else {
                return page(Why::NoAsset);
            };
            match hash_source(r, zip) {
                Some(hash) => Plan::Replace { version: r.version.clone(), zip: zip.clone(), hash, target: dir.clone() },
                None => page(Why::NoHash),
            }
        }
        (None, _) if app_old => page(Why::NoMod),
        _ if app_old => page(Why::App),
        _ => Plan::Current,
    }
}

#[derive(Debug, PartialEq)]
pub enum Fail {
    Download(String),
    HashMissing,
    HashMismatch,
    BadZip(String),
    /// The zip holds no @EEM, or one whose eem.pbo is not the announced version.
    WrongContent,
    ArmaRunning,
    /// The folder could not be moved: a program from it still runs. Nothing was changed.
    InUse(String),
    Io(String),
}

/// One file of a zip, read whole. Only what the release zips use: stored or deflated, no zip64, no encryption.
pub struct Entry {
    pub name: String,
    pub data: Option<Vec<u8>>,
}

fn u16_at(b: &[u8], i: usize) -> Option<u16> {
    Some(u16::from_le_bytes(b.get(i..i + 2)?.try_into().ok()?))
}
fn u32_at(b: &[u8], i: usize) -> Option<u32> {
    Some(u32::from_le_bytes(b.get(i..i + 4)?.try_into().ok()?))
}

/// Every entry of the zip, checked: CRC, sizes, a ceiling on count and unpacked size. A directory has no data.
pub fn read_zip(b: &[u8]) -> Result<Vec<Entry>, Fail> {
    let bad = |w: &str| Fail::BadZip(w.to_string());
    let from = b.len().saturating_sub(22 + 65_535);
    let eocd = (from..b.len().saturating_sub(21))
        .rev()
        .find(|&i| u32_at(b, i) == Some(0x0605_4b50))
        .ok_or_else(|| bad("no end record"))?;
    let count = u16_at(b, eocd + 10).ok_or_else(|| bad("end record"))? as usize;
    let mut at = u32_at(b, eocd + 16).ok_or_else(|| bad("end record"))? as usize;
    if count > MAX_ENTRIES {
        return Err(bad("too many files"));
    }
    let mut total: u64 = 0;
    let mut out = Vec::with_capacity(count);
    for _ in 0..count {
        if u32_at(b, at) != Some(0x0201_4b50) {
            return Err(bad("central directory"));
        }
        let flags = u16_at(b, at + 8).ok_or_else(|| bad("entry"))?;
        let method = u16_at(b, at + 10).ok_or_else(|| bad("entry"))?;
        let crc = u32_at(b, at + 16).ok_or_else(|| bad("entry"))?;
        let csize = u32_at(b, at + 20).ok_or_else(|| bad("entry"))? as usize;
        let usize_ = u32_at(b, at + 24).ok_or_else(|| bad("entry"))? as u64;
        let nl = u16_at(b, at + 28).ok_or_else(|| bad("entry"))? as usize;
        let xl = u16_at(b, at + 30).ok_or_else(|| bad("entry"))? as usize;
        let cl = u16_at(b, at + 32).ok_or_else(|| bad("entry"))? as usize;
        let off = u32_at(b, at + 42).ok_or_else(|| bad("entry"))? as usize;
        let name = String::from_utf8(b.get(at + 46..at + 46 + nl).ok_or_else(|| bad("name"))?.to_vec())
            .map_err(|_| bad("name"))?;
        at += 46 + nl + xl + cl;
        if flags & 1 != 0 {
            return Err(bad("encrypted"));
        }
        if name.ends_with('/') {
            out.push(Entry { name, data: None });
            continue;
        }
        total += usize_;
        if total > MAX_UNPACKED {
            return Err(bad("too large unpacked"));
        }
        if u32_at(b, off) != Some(0x0403_4b50) {
            return Err(bad("local header"));
        }
        let lnl = u16_at(b, off + 26).ok_or_else(|| bad("local header"))? as usize;
        let lxl = u16_at(b, off + 28).ok_or_else(|| bad("local header"))? as usize;
        let start = off + 30 + lnl + lxl;
        let body = b.get(start..start + csize).ok_or_else(|| bad("cut short"))?;
        let data = match method {
            0 => body.to_vec(),
            8 => miniz_oxide::inflate::decompress_to_vec_with_limit(body, usize_ as usize)
                .map_err(|_| bad("deflate"))?,
            _ => return Err(bad("compression method")),
        };
        if data.len() as u64 != usize_ || eem_common::report::crc32(&data) != crc {
            return Err(bad("checksum"));
        }
        out.push(Entry { name, data: Some(data) });
    }
    Ok(out)
}

/// The part of an entry name under its `@EEM/` folder, or None. Refuses anything that could leave the
/// folder it is written to or that Windows reads as something else (eem_common::names: absolute
/// paths, drive letters, backslashes, `..`, device names such as NUL, trailing dots and spaces).
fn under_eem(name: &str) -> Option<Option<String>> {
    let segs = eem_common::names::segments(name).ok()?;
    match segs.iter().position(|s| s.eq_ignore_ascii_case("@EEM")) {
        Some(i) => Some(Some(segs[i + 1..].join("/"))),
        None => Some(None),
    }
}

/// Write the zip's @EEM folder into `dest` (created, must not exist). Every name is checked first, so a bad
/// zip writes nothing at all.
pub fn extract_eem(entries: &[Entry], dest: &Path) -> Result<usize, Fail> {
    let mut files: Vec<(String, &[u8])> = Vec::new();
    for e in entries {
        match under_eem(&e.name) {
            None => return Err(Fail::BadZip(format!("unsafe name {}", e.name))),
            Some(Some(rel)) if !rel.is_empty() => {
                if let Some(d) = &e.data {
                    files.push((rel, d));
                }
            }
            _ => {}
        }
    }
    // Two entries Windows sees as one file: the second would silently replace the first.
    if let Some(r) = eem_common::names::repeated(files.iter().map(|(r, _)| r.as_str())) {
        return Err(Fail::BadZip(format!("unsafe name {} (twice)", r)));
    }
    if !files.iter().any(|(r, _)| r.eq_ignore_ascii_case("addons/eem.pbo")) {
        return Err(Fail::WrongContent);
    }
    std::fs::create_dir(dest).map_err(|e| Fail::Io(e.to_string()))?;
    for (rel, data) in &files {
        let p = dest.join(rel);
        if let Some(dir) = p.parent() {
            std::fs::create_dir_all(dir).map_err(|e| Fail::Io(e.to_string()))?;
        }
        std::fs::write(&p, data).map_err(|e| Fail::Io(e.to_string()))?;
    }
    Ok(files.len())
}

/// Put `staged` where `target` is. The old folder is moved aside first and moved back if the new one
/// cannot take its place, so at every moment one complete @EEM sits at `target`. Returns the old copy's
/// folder, which the caller deletes.
pub fn swap(target: &Path, staged: &Path, aside: &Path) -> Result<(), Fail> {
    std::fs::rename(target, aside).map_err(|e| Fail::InUse(e.to_string()))?;
    if let Err(e) = std::fs::rename(staged, target) {
        return match std::fs::rename(aside, target) {
            Ok(()) => Err(Fail::InUse(e.to_string())),
            Err(back) => Err(Fail::Io(format!("{}; the old copy is at {}: {}", e, aside.display(), back))),
        };
    }
    Ok(())
}

/// Verify, unpack beside the target, check the version inside, then swap. `arma_running` is asked again
/// right before anything on disk changes. Nothing is executed. Leaves no temporary folder behind.
pub fn apply(zip: &Path, sha256: &str, target: &Path, version: &str, arma_running: &dyn Fn() -> bool) -> Result<(), Fail> {
    let bytes = std::fs::read(zip).map_err(|e| Fail::Io(e.to_string()))?;
    if crypto_hex(&bytes) != sha256 {
        return Err(Fail::HashMismatch);
    }
    let entries = read_zip(&bytes)?;
    drop(bytes);
    let parent = target.parent().ok_or_else(|| Fail::Io("no parent folder".into()))?;
    // Same folder as the target, so both moves are renames on one volume; not named @..., so neither the
    // game nor the Arma launcher ever lists them as a mod.
    let tag = super::sys::random_hex(6);
    let staged = parent.join(format!(".eem-update-new-{}", tag));
    let aside = parent.join(format!(".eem-update-old-{}", tag));
    let r = (|| {
        extract_eem(&entries, &staged)?;
        // The version inside must be read and must be the one announced: a pbo whose version cannot be
        // read is not proof of anything, so it is refused like a wrong one (the hash only proves the
        // zip is the one the release lists, not that the release lists what it says).
        let got = super::game::pbo_version(&staged.join("addons").join("eem.pbo"));
        if got != version {
            return Err(Fail::WrongContent);
        }
        if arma_running() {
            return Err(Fail::ArmaRunning);
        }
        swap(target, &staged, &aside)
    })();
    let _ = std::fs::remove_dir_all(&staged);
    if r.is_ok() {
        let _ = std::fs::remove_dir_all(&aside);
    }
    r
}

/// The expected hash of `zip`: known already, or read from a small sums file fetched with `fetch`.
pub fn expected(zip: &Asset, from: &HashFrom, fetch: &mut dyn FnMut(&Asset) -> Result<String, String>) -> Result<String, Fail> {
    match from {
        HashFrom::Known(h) => Ok(h.clone()),
        HashFrom::Sidecar(a) => {
            let text = fetch(a).map_err(Fail::Download)?;
            sums_entry(&text, &zip.name).ok_or(Fail::HashMissing)
        }
    }
}

/// The whole update, network included: the sums file and the zip into `work` (deleted after), then `apply`.
pub fn run(version: &str, zip: &Asset, from: &HashFrom, target: &Path, work: &Path, arma_running: &dyn Fn() -> bool, progress: &mut dyn FnMut(u64)) -> Result<(), Fail> {
    if arma_running() {
        return Err(Fail::ArmaRunning);
    }
    if zip.size > MAX_ZIP {
        return Err(Fail::Download("file larger than expected".into()));
    }
    std::fs::create_dir_all(work).map_err(|e| Fail::Io(e.to_string()))?;
    let tag = super::sys::random_hex(6);
    let mut fetch_small = |a: &Asset| -> Result<String, String> {
        let p = work.join(format!("sums-{}.part", tag));
        let r = super::net::download(&a.url, &p, 1024 * 1024, &ALLOWED_HOSTS, &mut |_| {})
            .and_then(|_| std::fs::read(&p).map_err(|e| e.to_string()));
        let _ = std::fs::remove_file(&p);
        r.map(|b| String::from_utf8_lossy(&b).to_string())
    };
    let sha = expected(zip, from, &mut fetch_small)?;
    let part = work.join(format!("{}.{}.part", zip.name, tag));
    let r = super::net::download(&zip.url, &part, MAX_ZIP, &ALLOWED_HOSTS, progress)
        .map_err(Fail::Download)
        .and_then(|_| apply(&part, &sha, target, version, arma_running));
    let _ = std::fs::remove_file(&part);
    r
}

#[cfg(test)]
mod tests {
    use super::*;
    use eem_common::json;

    fn release(assets: &str) -> Release {
        let text = format!(
            r#"{{"tag_name":"v0.7.0","draft":false,"prerelease":false,"html_url":"https://github.com/FreeProject089/EdenEditorMultiplayer/releases/tag/v0.7.0","assets":[{}]}}"#,
            assets
        );
        parse_release(&json::parse(&text).unwrap()).unwrap()
    }

    fn asset(name: &str, digest: &str) -> String {
        format!(
            r#"{{"name":"{n}","size":1000,"browser_download_url":"https://github.com/FreeProject089/EdenEditorMultiplayer/releases/download/v0.7.0/{n}"{d}}}"#,
            n = name,
            d = if digest.is_empty() { String::new() } else { format!(r#","digest":"{}""#, digest) }
        )
    }

    fn facts(kind: &str, dir: &str, ver: &str) -> Facts {
        Facts {
            app_version: "0.6.0".into(),
            copy: (!kind.is_empty()).then(|| (kind.to_string(), PathBuf::from(dir), ver.to_string())),
            app_dir: PathBuf::from(r"C:\Program Files\EEM"),
            windows: true,
        }
    }

    #[test]
    fn versions_compare_as_numbers_and_unknown_is_never_newer() {
        assert!(newer("0.10.0", "0.9.9"));
        assert!(newer("v0.7.0", "0.6.0"));
        assert!(newer("1.0", "0.99.99"));
        assert!(!newer("0.6.0", "0.6.0"));
        assert!(!newer("0.6.0", "0.7.0"));
        assert!(!newer("0.7.0", ""));
        assert!(!newer("latest", "0.6.0"));
        assert_eq!(parse_version("0.7.0-rc1"), Some([0, 7, 0, 0]));
        assert_eq!(parse_version("0..1"), None);
    }

    #[test]
    fn the_release_keeps_only_this_projects_files() {
        let r = release(&[
            asset("EEM-0.7.0.zip", "sha256:AB00000000000000000000000000000000000000000000000000000000000001"),
            r#"{"name":"evil.zip","size":1,"browser_download_url":"https://example.org/evil.zip"}"#.into(),
            r#"{"name":"../x.zip","size":1,"browser_download_url":"https://github.com/FreeProject089/EdenEditorMultiplayer/releases/download/v0.7.0/../x.zip"}"#.into(),
            asset("SHA256SUMS", "sha256:not-hex"),
        ]
        .join(","));
        assert_eq!(r.version, "0.7.0");
        let names: Vec<&str> = r.assets.iter().map(|a| a.name.as_str()).collect();
        assert_eq!(names, vec!["EEM-0.7.0.zip", "SHA256SUMS"]);
        assert_eq!(r.assets[0].sha256.as_deref(), Some("ab00000000000000000000000000000000000000000000000000000000000001"));
        assert_eq!(r.assets[1].sha256, None, "a digest that is not a SHA-256 is no digest");
        let draft = json::parse(r#"{"tag_name":"v9.0.0","draft":true}"#).unwrap();
        assert_eq!(parse_release(&draft), None);
        let odd = json::parse(r#"{"tag_name":"nightly"}"#).unwrap();
        assert_eq!(parse_release(&odd), None);
        let page = json::parse(r#"{"tag_name":"0.7.0","html_url":"https://phish.example/releases"}"#).unwrap();
        assert_eq!(parse_release(&page).unwrap().page, RELEASES);
    }

    #[test]
    fn sums_files_are_read_line_by_line() {
        let h = "a".repeat(64);
        let text = format!("{}  EEM-0.7.0-all.zip\n{} *EEM-0.7.0.zip\r\nnot a line\n", "b".repeat(64), h);
        assert_eq!(sums_entry(&text, "EEM-0.7.0.zip"), Some(h.clone()));
        assert_eq!(sums_entry(&text, "EEM-0.7.zip"), None);
        assert_eq!(sums_entry(&format!("{}  dist/EEM-0.7.0.zip", h), "EEM-0.7.0.zip"), Some(h));
    }

    #[test]
    fn each_install_kind_gets_its_honest_answer() {
        let with_hash = release(&asset("EEM-0.7.0.zip", &format!("sha256:{}", "c".repeat(64))));
        let sidecar = release(&[asset("EEM-0.7.0.zip", ""), asset("EEM-0.7.0.zip.sha256", "")].join(","));
        let sums = release(&[asset("EEM-0.7.0.zip", ""), asset("SHA256SUMS", "")].join(","));
        let bare = release(&asset("EEM-0.7.0.zip", ""));
        let none = release(&asset("EEM-0.7.0-installer.exe", ""));
        let arma = r"D:\Games\Arma 3\@EEM";

        // Workshop: Steam's job, whatever the release carries.
        assert_eq!(plan(&with_hash, &facts("workshop", r"D:\steam\107410\3848662766", "0.6.0")), Plan::Steam { version: "0.7.0".into() });
        // A folder in the Arma folder, a published hash: one button.
        match plan(&with_hash, &facts("local", arma, "0.6.0")) {
            Plan::Replace { hash: HashFrom::Known(h), target, .. } => {
                assert_eq!(h, "c".repeat(64));
                assert_eq!(target, PathBuf::from(arma));
            }
            p => panic!("{:?}", p),
        }
        assert!(matches!(plan(&sidecar, &facts("local", arma, "0.6.0")), Plan::Replace { hash: HashFrom::Sidecar(ref a), .. } if a.name == "EEM-0.7.0.zip.sha256"));
        assert!(matches!(plan(&sums, &facts("local", arma, "0.6.0")), Plan::Replace { hash: HashFrom::Sidecar(ref a), .. } if a.name == "SHA256SUMS"));
        // No hash, no zip, app inside the folder, not Windows: the release page, saying why.
        let why = |p: Plan| match p {
            Plan::Page { why, .. } => why,
            p => panic!("{:?}", p),
        };
        assert_eq!(why(plan(&bare, &facts("local", arma, "0.6.0"))), Why::NoHash);
        assert_eq!(why(plan(&none, &facts("local", arma, "0.6.0"))), Why::NoAsset);
        let mut inside_f = facts("local", arma, "0.6.0");
        inside_f.app_dir = PathBuf::from(r"d:\games\arma 3\@eem\bin");
        assert_eq!(why(plan(&with_hash, &inside_f)), Why::AppInside);
        let mut linux = facts("local", "/games/arma/@EEM", "0.6.0");
        linux.windows = false;
        assert_eq!(why(plan(&with_hash, &linux)), Why::NotWindows);
        // The mod is current but this app is older: it came from an installer.
        assert_eq!(why(plan(&with_hash, &facts("local", arma, "0.7.0"))), Why::App);
        assert_eq!(why(plan(&with_hash, &facts("", "", ""))), Why::NoMod);
        // Nothing newer anywhere.
        let mut cur = facts("local", arma, "0.7.0");
        cur.app_version = "0.7.0".into();
        assert_eq!(plan(&with_hash, &cur), Plan::Current);
        // A mod copy whose version cannot be read is not called outdated.
        let mut unknown = facts("local", arma, "");
        unknown.app_version = "0.7.0".into();
        assert_eq!(plan(&with_hash, &unknown), Plan::Current);
    }

    // A release-shaped zip: EEM-<v>/@EEM/... plus files beside it, deflated like tools/zip.cjs does.
    fn zip_of(files: &[(&str, &[u8])]) -> Vec<u8> {
        let deflate = |d: &[u8]| Some(miniz_oxide::deflate::compress_to_vec(d, 6));
        let mut z = eem_common::report::Zip::new(Vec::new(), 0);
        for (n, d) in files {
            z.add(n, d, Some(&deflate)).unwrap();
        }
        z.finish().unwrap()
    }

    fn pbo(ver: &str) -> Vec<u8> {
        format!("\0sreV\0prefix\0eem\0\0class CfgMods {{ versionStr = \"{}\"; }}{}", ver, "x".repeat(200)).into_bytes()
    }

    fn tmp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("eem-update-test-{}-{}", tag, super::super::sys::random_hex(4)));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn unsafe_names_write_nothing() {
        for evil in ["EEM-0.7.0/@EEM/../../evil.dll", "/@EEM/x", "EEM-0.7.0/@EEM/C:/x", "EEM-0.7.0\\@EEM\\x", "EEM-0.7.0/@EEM//x", "EEM-0.7.0/@EEM/NUL", "EEM-0.7.0/@EEM/bin/COM1.dll", "EEM-0.7.0/@EEM/mod.cpp.", "EEM-0.7.0/@EEM/ADDONS/EEM.PBO"] {
            let z = zip_of(&[("EEM-0.7.0/@EEM/addons/eem.pbo", &pbo("0.7.0")), (evil, b"boom")]);
            let d = tmp("evil");
            let dest = d.join("new");
            let r = extract_eem(&read_zip(&z).unwrap(), &dest);
            assert!(matches!(r, Err(Fail::BadZip(_))), "{}: {:?}", evil, r.err());
            assert!(!dest.exists(), "{}: nothing written", evil);
            let _ = std::fs::remove_dir_all(&d);
        }
        // A zip without the mod in it is not an update.
        let z = zip_of(&[("EEM-0.7.0/README.txt", b"hi")]);
        assert_eq!(extract_eem(&read_zip(&z).unwrap(), &tmp("empty").join("new")).err(), Some(Fail::WrongContent));
    }

    #[test]
    fn an_eem_pbo_whose_version_cannot_be_read_is_refused() {
        let d = tmp("nover");
        let target = d.join("@EEM");
        std::fs::create_dir_all(target.join("addons")).unwrap();
        std::fs::write(target.join("addons").join("eem.pbo"), pbo("0.6.0")).unwrap();
        let z = zip_of(&[("EEM-0.7.0/@EEM/addons/eem.pbo", b"not a pbo at all")]);
        let zp = d.join("EEM-0.7.0.zip");
        std::fs::write(&zp, &z).unwrap();
        assert_eq!(apply(&zp, &crypto_hex(&z), &target, "0.7.0", &|| false), Err(Fail::WrongContent));
        assert_eq!(crate::core::game::pbo_version(&target.join("addons").join("eem.pbo")), "0.6.0", "nothing replaced");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// Random bytes and every cut of a good zip (and of a good one with each byte flipped): an error
    /// or entries, never a panic. The app is built with panic = "abort".
    #[test]
    fn random_cut_and_flipped_zips_never_panic() {
        let z = zip_of(&[("EEM-0.7.0/@EEM/addons/eem.pbo", &pbo("0.7.0")), ("EEM-0.7.0/@EEM/", b""), ("a/b.txt", b"hello hello hello")]);
        for n in 0..z.len() {
            let _ = read_zip(&z[..n]);
            let mut f = z.clone();
            f[n] ^= 0xff;
            let _ = read_zip(&f);
            f[n] = 0xff;
            let _ = read_zip(&f);
        }
        let mut x = 0x2545f4914f6cdd1du64;
        for round in 0..3000 {
            let mut b: Vec<u8> = (0..(round % 300)).map(|_| { x ^= x << 13; x ^= x >> 7; x ^= x << 17; x as u8 }).collect();
            if round % 3 == 0 {
                b.extend_from_slice(b"PK\x05\x06\0\0\0\0\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\0\0");
            }
            let _ = read_zip(&b);
        }
    }

    #[test]
    fn a_damaged_zip_is_refused() {
        let mut z = zip_of(&[("EEM-0.7.0/@EEM/addons/eem.pbo", &pbo("0.7.0"))]);
        let i = 60.min(z.len() - 30);
        z[i] ^= 0xff;
        assert!(read_zip(&z).is_err());
        assert!(read_zip(b"PK\x05\x06").is_err());
        assert!(read_zip(&[]).is_err());
    }

    #[test]
    fn apply_replaces_the_folder_and_keeps_nothing_else() {
        let d = tmp("apply");
        let target = d.join("@EEM");
        std::fs::create_dir_all(target.join("addons")).unwrap();
        std::fs::write(target.join("addons").join("eem.pbo"), pbo("0.6.0")).unwrap();
        std::fs::write(target.join("old-only.txt"), b"from 0.6").unwrap();
        let z = zip_of(&[
            ("EEM-0.7.0/Start EEM.bat", b"@echo off"),
            ("EEM-0.7.0/@EEM/addons/eem.pbo", &pbo("0.7.0")),
            ("EEM-0.7.0/@EEM/bin/EEM.exe", b"MZ new app"),
            ("EEM-0.7.0/@EEM/mod.cpp", b"name = \"EEM\";"),
        ]);
        let zp = d.join("EEM-0.7.0.zip");
        std::fs::write(&zp, &z).unwrap();
        let sha = crypto_hex(&z);

        // Wrong hash: nothing changes.
        assert_eq!(apply(&zp, &"0".repeat(64), &target, "0.7.0", &|| false), Err(Fail::HashMismatch));
        assert!(target.join("old-only.txt").is_file());
        // Arma started meanwhile: nothing changes, no folder left behind.
        assert_eq!(apply(&zp, &sha, &target, "0.7.0", &|| true), Err(Fail::ArmaRunning));
        assert!(target.join("old-only.txt").is_file());
        // A zip that says 0.7.0 but holds another version.
        assert_eq!(apply(&zp, &sha, &target, "0.8.0", &|| false), Err(Fail::WrongContent));
        assert!(target.join("old-only.txt").is_file());

        apply(&zp, &sha, &target, "0.7.0", &|| false).unwrap();
        assert_eq!(crate::core::game::pbo_version(&target.join("addons").join("eem.pbo")), "0.7.0");
        assert_eq!(std::fs::read(target.join("bin").join("EEM.exe")).unwrap(), b"MZ new app");
        assert!(!target.join("old-only.txt").exists(), "the new folder replaces the old one, it is not merged into it");
        assert!(!d.join("Start EEM.bat").exists(), "only @EEM is written");
        let left: Vec<String> = std::fs::read_dir(&d).unwrap().flatten().map(|e| e.file_name().to_string_lossy().to_string()).collect();
        assert!(left.iter().all(|n| !n.starts_with(".eem-update")), "temporary folders removed: {:?}", left);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_failed_swap_puts_the_old_folder_back() {
        let d = tmp("swap");
        let target = d.join("@EEM");
        std::fs::create_dir_all(&target).unwrap();
        std::fs::write(target.join("eem.pbo"), b"old").unwrap();
        // The staged folder does not exist: the second move fails after the first one succeeded.
        let r = swap(&target, &d.join("missing"), &d.join("aside"));
        assert!(matches!(r, Err(Fail::InUse(_))), "{:?}", r);
        assert_eq!(std::fs::read(target.join("eem.pbo")).unwrap(), b"old");
        assert!(!d.join("aside").exists());
        // The target itself cannot move (here: it does not exist): nothing else is touched.
        let staged = d.join("staged");
        std::fs::create_dir_all(&staged).unwrap();
        assert!(matches!(swap(&d.join("nope"), &staged, &d.join("aside2")), Err(Fail::InUse(_))));
        assert!(staged.is_dir());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_hash_comes_from_the_release_never_from_the_download() {
        let zip = Asset { name: "EEM-0.7.0.zip".into(), url: String::new(), size: 1, sha256: None };
        let side = Asset { name: "SHA256SUMS".into(), url: String::new(), size: 1, sha256: None };
        let h = "d".repeat(64);
        let mut fetch = |_: &Asset| Ok(format!("{}  EEM-0.7.0.zip\n", h));
        assert_eq!(expected(&zip, &HashFrom::Sidecar(side.clone()), &mut fetch), Ok(h.clone()));
        let mut other = |_: &Asset| Ok(format!("{}  EEM-0.6.0.zip\n", h));
        assert_eq!(expected(&zip, &HashFrom::Sidecar(side.clone()), &mut other), Err(Fail::HashMissing));
        let mut down = |_: &Asset| Err("HTTP 404".to_string());
        assert_eq!(expected(&zip, &HashFrom::Sidecar(side), &mut down), Err(Fail::Download("HTTP 404".into())));
        assert_eq!(expected(&zip, &HashFrom::Known(h.clone()), &mut down), Ok(h));
    }
}
