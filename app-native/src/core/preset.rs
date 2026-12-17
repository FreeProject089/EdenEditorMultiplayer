//! Arma 3 Launcher presets: the .html export (read and write) and the launcher's own *.preset2 files (read only).
//! Accepts what server/src/armamods.ts accepts. Nothing read from a preset is ever executed or written to:
//! a `local:` path is only checked for existence.
use super::{mods, paths};
use std::path::{Path, PathBuf};

pub const MAX_BYTES: usize = 8 * 1024 * 1024;
const MAX_NAME: usize = 160;
const MAX_MODS: usize = 512;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Source {
    Steam,
    Local,
    Unknown,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Item {
    pub name: String,
    pub source: Source,
    pub workshop_id: String,
    /// local: mods only, as the launcher wrote it (absolute path or @folder).
    pub path: String,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Dlc {
    pub name: String,
    pub app_id: String,
}

#[derive(Clone, Debug, PartialEq, Default)]
pub struct Preset {
    pub name: String,
    pub mods: Vec<Item>,
    pub dlcs: Vec<Dlc>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ReadError {
    Empty,
    TooLarge,
    NotPreset,
    Truncated,
}

impl ReadError {
    /// The i18n key of the reason shown to the user.
    pub fn key(self) -> &'static str {
        match self {
            ReadError::Empty => "app.preset.err.empty",
            ReadError::TooLarge => "app.preset.err.tooLarge",
            ReadError::NotPreset => "app.preset.err.notPreset",
            ReadError::Truncated => "app.preset.err.truncated",
        }
    }
}

/// A plain find from `from`, despite the name: callers pass the lowercased text and a lowercase
/// needle, then use the index on the original. That only works because ASCII lowercasing keeps
/// every byte offset.
fn find_ci(hay: &str, needle: &str, from: usize) -> Option<usize> {
    hay.get(from..)?.find(needle).map(|i| i + from)
}

/// The value of attribute `name` in one tag (`low` is the lowercased tag, `tag` the original), any quote, any order.
fn attr(tag: &str, low: &str, name: &str) -> Option<String> {
    let mut from = 0;
    while let Some(i) = find_ci(low, name, from) {
        from = i + name.len();
        let before_ok = i == 0 || low.as_bytes()[i - 1].is_ascii_whitespace();
        let rest = &low[from..];
        let eq = rest.len() - rest.trim_start().len();
        if !before_ok || !rest[eq..].starts_with('=') {
            continue;
        }
        let mut j = from + eq + 1;
        while j < low.len() && low.as_bytes()[j].is_ascii_whitespace() {
            j += 1;
        }
        let q = *low.as_bytes().get(j)?;
        if q != b'"' && q != b'\'' {
            continue;
        }
        let end = low[j + 1..].find(q as char)? + j + 1;
        return Some(mods::decode_entities(&tag[j + 1..end]));
    }
    None
}

/// Every `<tagname ...>` start tag: (start, end, original, lowercased).
fn tags<'a>(
    content: &'a str,
    low: &'a str,
    tagname: &str,
) -> Vec<(usize, usize, &'a str, &'a str)> {
    let open = format!("<{}", tagname);
    let mut out = Vec::new();
    let mut from = 0;
    while let Some(i) = find_ci(low, &open, from) {
        let after = low.as_bytes().get(i + open.len()).copied();
        from = i + open.len();
        if !matches!(after, Some(b) if b.is_ascii_whitespace() || b == b'>' || b == b'/') {
            continue;
        }
        let Some(gt) = low[i..].find('>') else { break };
        out.push((i, i + gt + 1, &content[i..i + gt + 1], &low[i..i + gt + 1]));
        from = i + gt + 1;
    }
    out
}

fn text_of(html: &str) -> String {
    let mut out = String::new();
    let mut inside = false;
    for ch in html.chars() {
        match ch {
            '<' => inside = true,
            '>' if inside => inside = false,
            _ if !inside => out.push(ch),
            _ => {}
        }
    }
    mods::decode_entities(&out)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn id_from_url(u: &str) -> String {
    for p in ["?id=", "&id="] {
        if let Some(i) = u.find(p) {
            return u[i + 4..]
                .chars()
                .take_while(|c| c.is_ascii_digit())
                .take(20)
                .collect();
        }
    }
    String::new()
}

/// The cells of one row: (opening tag lowercased, inner html).
fn cells(row: &str, low: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    for (_, end, _, tl) in tags(row, low, "td") {
        let close = find_ci(low, "</td>", end).unwrap_or(row.len());
        out.push((tl.to_string(), row[end..close].to_string()));
    }
    out
}

/// Read an Arma 3 Launcher .html export (arma:Type list or preset). Identified by content, never by name.
pub fn read_html(bytes: &[u8]) -> Result<Preset, ReadError> {
    if bytes.is_empty() {
        return Err(ReadError::Empty);
    }
    if bytes.len() > MAX_BYTES {
        return Err(ReadError::TooLarge);
    }
    let text = String::from_utf8_lossy(bytes);
    let content = text.trim_start_matches('\u{feff}');
    if content.trim().is_empty() {
        return Err(ReadError::Empty);
    }
    let low = content.to_ascii_lowercase();
    let mut kind_ok = false;
    let mut name = String::new();
    for (_, _, tag, tl) in tags(content, &low, "meta") {
        match attr(tag, tl, "name")
            .map(|n| n.to_ascii_lowercase())
            .as_deref()
        {
            Some("arma:type") => {
                if matches!(
                    attr(tag, tl, "content")
                        .map(|c| c.to_ascii_lowercase())
                        .as_deref(),
                    Some("list") | Some("preset")
                ) {
                    kind_ok = true;
                }
            }
            Some("arma:presetname") => {
                name = attr(tag, tl, "content")
                    .unwrap_or_default()
                    .chars()
                    .take(MAX_NAME)
                    .collect()
            }
            _ => {}
        }
    }
    if !kind_ok || !low.contains("arma 3 launcher") {
        return Err(ReadError::NotPreset);
    }
    if !low.contains("</table>") && !low.contains("</html>") {
        return Err(ReadError::Truncated);
    }
    let mut p = Preset {
        name,
        ..Preset::default()
    };
    let starts: Vec<usize> = tags(content, &low, "tr").into_iter().map(|t| t.0).collect();
    for (k, s) in starts.iter().enumerate() {
        let e = starts.get(k + 1).copied().unwrap_or(content.len());
        let (row, rl) = (&content[*s..e], &low[*s..e]);
        let Some(head) = tags(row, rl, "tr").into_iter().next() else {
            continue;
        };
        let kind = attr(head.2, head.3, "data-type")
            .unwrap_or_default()
            .to_ascii_lowercase();
        let cs = cells(row, rl);
        if cs.is_empty() {
            continue;
        }
        let nm: String = text_of(&cs[0].1).chars().take(MAX_NAME).collect();
        if nm.is_empty() {
            continue;
        }
        let rest: String = cs[1..]
            .iter()
            .map(|c| c.1.as_str())
            .collect::<Vec<_>>()
            .join(" ");
        let rest_low = rest.to_ascii_lowercase();
        let href = tags(&rest, &rest_low, "a")
            .into_iter()
            .find_map(|t| attr(t.2, t.3, "href"))
            .unwrap_or_default();
        if kind == "dlccontainer" {
            let app = href
                .rsplit('/')
                .find(|s| !s.is_empty())
                .unwrap_or("")
                .chars()
                .filter(|c| c.is_ascii_digit())
                .take(12)
                .collect();
            p.dlcs.push(Dlc {
                name: nm,
                app_id: app,
            });
            continue;
        }
        if kind != "modcontainer" || p.mods.len() >= MAX_MODS {
            continue;
        }
        let mut source = Source::Unknown;
        let mut path = String::new();
        for t in tags(&rest, &rest_low, "span") {
            let cls = attr(t.2, t.3, "class")
                .unwrap_or_default()
                .to_ascii_lowercase();
            if cls == "from-local" {
                source = Source::Local;
            } else if cls == "from-steam" && source == Source::Unknown {
                source = Source::Steam;
            }
            if let Some(meta) = attr(t.2, t.3, "data-meta") {
                if let Some(v) = meta.strip_prefix("local:") {
                    path = v
                        .split('|')
                        .next()
                        .unwrap_or("")
                        .chars()
                        .take(400)
                        .collect();
                }
            }
        }
        let workshop_id = id_from_url(&href);
        p.mods.push(Item {
            name: nm,
            source,
            workshop_id,
            path,
        });
    }
    Ok(p)
}

fn esc(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// An .html preset the Arma 3 Launcher imports by drag and drop: arma:Type preset, a name, a BOM, escaped text.
pub fn write_html(name: &str, items: &[Item], dlcs: &[Dlc]) -> Vec<u8> {
    let name: String = name
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(MAX_NAME)
        .collect();
    let name = if name.is_empty() {
        "EEM".to_string()
    } else {
        name
    };
    let mut rows = String::new();
    for m in items.iter().filter(|m| !m.name.is_empty()).take(MAX_MODS) {
        let id: String = m
            .workshop_id
            .chars()
            .filter(|c| c.is_ascii_digit())
            .collect();
        let n: String = m
            .name
            .chars()
            .filter(|c| !c.is_control())
            .take(MAX_NAME)
            .collect();
        rows.push_str("        <tr data-type=\"ModContainer\">\n");
        rows.push_str(&format!(
            "          <td data-type=\"DisplayName\">{}</td>\n",
            esc(&n)
        ));
        if m.source == Source::Local || id.is_empty() {
            let p = if m.path.is_empty() {
                n.clone()
            } else {
                m.path.clone()
            };
            rows.push_str("          <td>\n            <span class=\"from-local\">Local</span>\n          </td>\n");
            rows.push_str(&format!("          <td>\n            <span class=\"whups\" data-type=\"Link\" data-meta=\"local:{}|{}|\" />\n          </td>\n", esc(&p), esc(&n)));
        } else {
            let url = format!(
                "https://steamcommunity.com/sharedfiles/filedetails/?id={}",
                id
            );
            rows.push_str("          <td>\n            <span class=\"from-steam\">Steam</span>\n          </td>\n");
            rows.push_str(&format!("          <td>\n            <a href=\"{0}\" data-type=\"Link\">{0}</a>\n          </td>\n", url));
        }
        rows.push_str("        </tr>\n");
    }
    let mut dl = String::new();
    for d in dlcs {
        let app: String = d.app_id.chars().filter(|c| c.is_ascii_digit()).collect();
        if app.is_empty() {
            continue;
        }
        let url = format!("https://store.steampowered.com/app/{}", app);
        dl.push_str(&format!("        <tr data-type=\"DlcContainer\">\n          <td data-type=\"DisplayName\">{}</td>\n          <td>\n            <a href=\"{1}\" data-type=\"Link\">{1}</a>\n          </td>\n        </tr>\n", esc(&d.name), url));
    }
    let dlc_block = if dl.is_empty() {
        String::new()
    } else {
        format!(
            "    <div class=\"dlc-list\">\n      <table>\n{}      </table>\n    </div>\n",
            dl
        )
    };
    let n = esc(&name);
    let body = format!(
        "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<html>\n  <!--Created by EEM (Eden Editor Multiplayer) for the Arma 3 Launcher-->\n  <head>\n    <meta name=\"arma:Type\" content=\"preset\" />\n    <meta name=\"arma:PresetName\" content=\"{n}\" />\n    <meta name=\"generator\" content=\"EEM - for the Arma 3 Launcher\" />\n    <title>Arma 3</title>\n  </head>\n  <body>\n    <h1>Arma 3  - Preset <strong>{n}</strong></h1>\n    <p class=\"before-list\">\n      <em>To import this preset, drag this file onto the Launcher window. Or click the MODS tab, then PRESET in the top right, then IMPORT at the bottom, and finally select this file.</em>\n    </p>\n    <div class=\"mod-list\">\n      <table>\n{rows}      </table>\n    </div>\n{dlc_block}    <div class=\"footer\">\n      <span>Created by EEM. EEM is not affiliated with Bohemia Interactive.</span>\n    </div>\n  </body>\n</html>\n"
    );
    let mut out = vec![0xEF, 0xBB, 0xBF];
    out.extend_from_slice(body.as_bytes());
    out
}

/// One of the launcher's own presets (%LOCALAPPDATA%\Arma 3 Launcher\Presets\*.preset2): ids only, no names.
pub fn read_preset2(text: &str, name: &str) -> Result<Preset, ReadError> {
    let t = text.trim_start_matches('\u{feff}');
    if t.trim().is_empty() {
        return Err(ReadError::Empty);
    }
    if t.len() > MAX_BYTES {
        return Err(ReadError::TooLarge);
    }
    let low = t.to_ascii_lowercase();
    if !low.contains("<addons-presets") {
        return Err(ReadError::NotPreset);
    }
    if !low.contains("</addons-presets>") {
        return Err(ReadError::Truncated);
    }
    let mut p = Preset {
        name: name.chars().take(MAX_NAME).collect(),
        ..Preset::default()
    };
    let mut from = 0;
    while let Some(i) = find_ci(&low, "<id>", from) {
        let Some(e) = find_ci(&low, "</id>", i) else {
            break;
        };
        let v = mods::decode_entities(t[i + 4..e].trim());
        from = e + 5;
        if p.mods.len() >= MAX_MODS {
            break;
        }
        if let Some(id) = v.strip_prefix("steam:") {
            let id: String = id.chars().filter(|c| c.is_ascii_digit()).take(20).collect();
            if !id.is_empty() {
                p.mods.push(Item {
                    name: String::new(),
                    source: Source::Steam,
                    workshop_id: id,
                    path: String::new(),
                });
            }
        } else if let Some(path) = v.strip_prefix("local:") {
            let path: String = path.chars().take(400).collect();
            let nm = path
                .trim_end_matches(['\\', '/'])
                .rsplit(['\\', '/'])
                .next()
                .unwrap_or("")
                .to_string();
            p.mods.push(Item {
                name: nm,
                source: Source::Local,
                workshop_id: String::new(),
                path,
            });
        }
    }
    Ok(p)
}

pub fn launcher_dir() -> PathBuf {
    paths::game_local_app_data()
        .join("Arma 3 Launcher")
        .join("Presets")
}

/// The launcher's presets on this PC, newest first: (name, file). Read only.
pub fn launcher_presets(dir: &Path) -> Vec<(String, PathBuf)> {
    let mut v: Vec<(String, PathBuf, i64)> = std::fs::read_dir(dir)
        .map(|r| {
            r.flatten()
                .map(|e| e.path())
                .filter(|p| {
                    p.is_file()
                        && p.extension()
                            .map(|x| x.eq_ignore_ascii_case("preset2"))
                            .unwrap_or(false)
                })
                .map(|p| {
                    (
                        p.file_stem()
                            .map(|s| s.to_string_lossy().to_string())
                            .unwrap_or_default(),
                        paths::mtime_ms(&p),
                        p,
                    )
                })
                .map(|(n, m, p)| (n, p, m))
                .collect()
        })
        .unwrap_or_default();
    v.sort_by(|a, b| b.2.cmp(&a.2));
    v.into_iter().map(|(n, p, _)| (n, p)).collect()
}

/// Read a preset file of either kind (size capped before reading).
pub fn load(file: &Path) -> Result<Preset, ReadError> {
    let len = std::fs::metadata(file)
        .map(|m| m.len())
        .map_err(|_| ReadError::Empty)?;
    if len as usize > MAX_BYTES {
        return Err(ReadError::TooLarge);
    }
    let bytes = std::fs::read(file).map_err(|_| ReadError::Empty)?;
    if file
        .extension()
        .map(|x| x.eq_ignore_ascii_case("preset2"))
        .unwrap_or(false)
    {
        let name = file
            .file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_default();
        return read_preset2(&String::from_utf8_lossy(&bytes), &name);
    }
    let mut p = read_html(&bytes)?;
    if p.name.is_empty() {
        p.name = file
            .file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_default();
    }
    Ok(p)
}

/// Where a preset mod is on this PC: a discovered Workshop or local mod, or (local: paths) an existing folder.
/// `Some(Some(d))` found by the mod scan, `Some(None)` only the folder exists, `None` missing.
pub fn resolve<'a>(
    it: &Item,
    found: &'a [mods::Discovered],
) -> Option<Option<&'a mods::Discovered>> {
    if !it.workshop_id.is_empty() {
        return found
            .iter()
            .find(|d| d.workshop_id == it.workshop_id)
            .map(Some);
    }
    let folder = it
        .path
        .trim_end_matches(['\\', '/'])
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or(&it.name)
        .to_lowercase();
    if let Some(d) = found.iter().find(|d| {
        d.workshop_id.is_empty()
            && (d.folder.to_lowercase() == folder || d.name.eq_ignore_ascii_case(&it.name))
    }) {
        return Some(Some(d));
    }
    let p = Path::new(&it.path);
    if !it.path.is_empty() && p.is_absolute() && !paths::is_unc(&it.path) && p.is_dir() {
        return Some(None);
    }
    None
}

/// Make the state's enabled set exactly the ticked preset mods (adding the ones it did not list yet).
pub fn apply(st: &mut mods::State, items: &[Item], found: &[mods::Discovered]) -> usize {
    for m in st.mods.iter_mut() {
        m.enabled = false;
    }
    let mut n = 0;
    for it in items.iter().take(MAX_MODS) {
        let disk = resolve(it, found).flatten();
        let hit = st.mods.iter_mut().find(|m| {
            (!it.workshop_id.is_empty() && m.workshop_id == it.workshop_id)
                || (it.workshop_id.is_empty()
                    && m.workshop_id.is_empty()
                    && disk
                        .map(|d| m.folder.eq_ignore_ascii_case(&d.folder))
                        .unwrap_or(false))
                || (it.workshop_id.is_empty()
                    && m.workshop_id.is_empty()
                    && !m.name.is_empty()
                    && m.name.eq_ignore_ascii_case(&it.name))
        });
        match hit {
            Some(m) => m.enabled = true,
            None => st.mods.push(mods::Entry {
                folder: disk.map(|d| d.folder.clone()).unwrap_or_default(),
                name: if it.name.is_empty() {
                    disk.map(|d| d.name.clone())
                        .unwrap_or_else(|| it.workshop_id.clone())
                } else {
                    it.name.clone()
                },
                workshop_id: it.workshop_id.clone(),
                source: if it.source == Source::Local {
                    "local".into()
                } else {
                    "steam".into()
                },
                enabled: true,
            }),
        }
        n += 1;
    }
    n
}

/// The enabled mods of the state as preset items (for export), names from disk where known.
pub fn from_state(st: &mods::State, found: &[mods::Discovered]) -> Vec<Item> {
    st.mods
        .iter()
        .filter(|m| m.enabled)
        .map(|m| {
            let d = mods::find_disk(found, m);
            let local = m.workshop_id.is_empty();
            Item {
                name: if m.name.is_empty() {
                    d.map(|d| d.name.clone())
                        .unwrap_or_else(|| m.folder.clone())
                } else {
                    m.name.clone()
                },
                source: if local { Source::Local } else { Source::Steam },
                workshop_id: m.workshop_id.clone(),
                path: if local {
                    d.map(|d| d.path.to_string_lossy().to_string())
                        .unwrap_or_else(|| m.folder.clone())
                } else {
                    String::new()
                },
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> Vec<u8> {
        std::fs::read(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("..")
                .join("tests")
                .join("fixtures")
                .join("arma3_launcher_preset.html"),
        )
        .unwrap()
    }

    // Same expectations as tests/launcher_preset.test.ts on the same fixture.
    #[test]
    fn reads_the_launcher_export_like_the_node_parser() {
        let f = fixture();
        let p = read_html(&f).unwrap();
        assert_eq!(p.name, "Ops & Training");
        assert_eq!(
            p.mods
                .iter()
                .map(|m| m.workshop_id.as_str())
                .collect::<Vec<_>>(),
            vec!["450814997", "463939057", "894678801", "843577117", ""]
        );
        assert_eq!(p.mods[3].name, "RHSUSAF & RHSAFRF <3");
        assert_eq!(p.mods[4].source, Source::Local);
        assert_eq!(p.mods[4].path, "@unit_textures");
        assert_eq!(
            p.dlcs,
            vec![
                Dlc {
                    name: "Contact".into(),
                    app_id: "1021790".into()
                },
                Dlc {
                    name: "Global Mobilization - Cold War Germany".into(),
                    app_id: "1042220".into()
                }
            ]
        );
        let s = String::from_utf8(f.clone()).unwrap();
        assert!(read_html(
            s.replace("content=\"preset\"", "content=\"list\"")
                .as_bytes()
        )
        .is_ok());
        assert!(read_html(
            s.replace(
                "<meta name=\"arma:Type\" content=\"preset\" />",
                "<meta content='preset' name='arma:Type'/>"
            )
            .as_bytes()
        )
        .is_ok());
        let mut bom = vec![0xEF, 0xBB, 0xBF];
        bom.extend_from_slice(&f);
        assert_eq!(read_html(&bom).unwrap().mods.len(), 5);
        assert_eq!(
            read_html(b"<html><body>hello</body></html>"),
            Err(ReadError::NotPreset)
        );
        assert_eq!(read_html(b""), Err(ReadError::Empty));
        assert_eq!(
            read_html(&vec![b' '; MAX_BYTES + 1]),
            Err(ReadError::TooLarge)
        );
    }

    #[test]
    fn truncated_files_are_an_error_not_a_panic() {
        let f = fixture();
        let s = String::from_utf8(f).unwrap();
        let cut = &s[..s.find("<td data-type=\"DisplayName\">ace").unwrap() + 20];
        assert_eq!(read_html(cut.as_bytes()), Err(ReadError::Truncated));
        for n in (0..s.len()).step_by(97) {
            if s.is_char_boundary(n) {
                let _ = read_html(s[..n].as_bytes());
            }
        }
        assert_eq!(
            read_preset2("<addons-presets><published-ids><id>steam:1", "x"),
            Err(ReadError::Truncated)
        );
    }

    #[test]
    fn write_then_read_gives_the_same_list() {
        let items = vec![
            Item {
                name: "A & B <\"quoted\"> 'x'".into(),
                source: Source::Steam,
                workshop_id: "450814997".into(),
                path: String::new(),
            },
            Item {
                name: "@local_one".into(),
                source: Source::Local,
                workshop_id: String::new(),
                path: "D:\\Mods\\@local_one".into(),
            },
        ];
        let dlcs = vec![Dlc {
            name: "Contact".into(),
            app_id: "1021790".into(),
        }];
        let out = write_html("Night & Day", &items, &dlcs);
        assert_eq!(&out[..3], &[0xEF, 0xBB, 0xBF]);
        let back = read_html(&out).unwrap();
        assert_eq!(back.name, "Night & Day");
        assert_eq!(back.mods, items);
        assert_eq!(back.dlcs, dlcs);
        let empty = read_html(&write_html("", &[], &[])).unwrap();
        assert!(empty.mods.is_empty() && empty.name == "EEM");
    }

    /// `EEM_PRESET_SAMPLE=<file> cargo test sample_file -- --ignored`: a real export read without copying it here.
    #[test]
    #[ignore]
    fn sample_file() {
        let f = std::env::var("EEM_PRESET_SAMPLE").unwrap();
        let p = load(Path::new(&f)).unwrap();
        eprintln!(
            "{} mods, {} dlcs, ids ok: {}",
            p.mods.len(),
            p.dlcs.len(),
            p.mods
                .iter()
                .all(|m| !m.workshop_id.is_empty() || m.source == Source::Local)
        );
        if !f.ends_with(".preset2") {
            let back = read_html(&write_html(&p.name, &p.mods, &p.dlcs)).unwrap();
            assert_eq!(back.mods, p.mods);
        }
    }

    #[test]
    fn launcher_preset2() {
        let x = "\u{feff}<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<addons-presets>\n  <last-update>2026-11-18T16:58:39+01:00</last-update>\n  <published-ids>\n    <id>steam:450814997</id>\n    <id>local:C:\\Games\\Arma 3\\@my_mod</id>\n    <id>steam:bad</id>\n  </published-ids>\n  <dlcs-appids />\n</addons-presets>\n";
        let p = read_preset2(x, "Imported preset").unwrap();
        assert_eq!(p.mods.len(), 2);
        assert_eq!(p.mods[0].workshop_id, "450814997");
        assert_eq!(
            (p.mods[1].name.as_str(), p.mods[1].source),
            ("@my_mod", Source::Local)
        );
        assert_eq!(read_preset2("<other/>", "x"), Err(ReadError::NotPreset));
        let d = std::env::temp_dir().join(format!(
            "eem-native-presets-{}",
            crate::core::sys::random_hex(4)
        ));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("Imported preset.preset2"), x).unwrap();
        std::fs::write(d.join("notes.txt"), "x").unwrap();
        let l = launcher_presets(&d);
        assert_eq!(l.len(), 1);
        assert_eq!(load(&l[0].1).unwrap().mods.len(), 2);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn apply_and_export() {
        let found = vec![mods::Discovered {
            key: "450814997".into(),
            name: "CBA_A3".into(),
            source: "workshop",
            origin: "steam-library",
            folder: String::new(),
            workshop_id: "450814997".into(),
            path: PathBuf::from("W\\450814997"),
            arg: "W\\450814997".into(),
            size_bytes: 1,
            is_eem: false,
        }];
        let mut st = mods::State::default();
        st.mods.push(mods::Entry {
            folder: String::new(),
            name: "Old".into(),
            workshop_id: "1".into(),
            source: "steam".into(),
            enabled: true,
        });
        let items = vec![
            Item {
                name: "CBA_A3".into(),
                source: Source::Steam,
                workshop_id: "450814997".into(),
                path: String::new(),
            },
            Item {
                name: "Gone".into(),
                source: Source::Steam,
                workshop_id: "999".into(),
                path: String::new(),
            },
        ];
        assert_eq!(resolve(&items[0], &found).map(|d| d.is_some()), Some(true));
        assert!(resolve(&items[1], &found).is_none());
        assert_eq!(apply(&mut st, &items, &found), 2);
        assert!(!st.mods[0].enabled);
        assert_eq!(st.mods.iter().filter(|m| m.enabled).count(), 2);
        let ex = from_state(&st, &found);
        assert_eq!(
            ex.iter()
                .map(|i| i.workshop_id.as_str())
                .collect::<Vec<_>>(),
            vec!["450814997", "999"]
        );
    }

    // Ported from tests/armamods.test.ts (the Node launcher's preset reader, retired with it): the
    // same four-row launcher export, read by content, written back, read again.
    const FOUR_ROWS: &str = r#"<?xml version="1.0" encoding="utf-8"?>
<html>
  <!--Created by Arma 3 Launcher: https://arma3.com-->
  <head>
    <meta name="arma:Type" content="list" />
    <meta name="generator" content="Arma 3 Launcher - https://arma3.com" />
    <title>Arma 3</title>
  </head>
  <body>
    <h1>Arma 3 Mods</h1>
    <div class="mod-list">
      <table>
        <tr data-type="ModContainer">
          <td data-type="DisplayName">[ANDIA] - FUBAR System (DEV)</td>
          <td><span class="from-steam">Steam</span></td>
          <td><a href="https://steamcommunity.com/sharedfiles/filedetails/?id=3650593763" data-type="Link">https://steamcommunity.com/sharedfiles/filedetails/?id=3650593763</a></td>
        </tr>
        <tr data-type="ModContainer">
          <td data-type="DisplayName">ace</td>
          <td><span class="from-steam">Steam</span></td>
          <td><a href="https://steamcommunity.com/sharedfiles/filedetails/?id=463939057" data-type="Link">https://steamcommunity.com/sharedfiles/filedetails/?id=463939057</a></td>
        </tr>
        <tr data-type="ModContainer">
          <td data-type="DisplayName">My Local Mod &amp; Friends</td>
          <td><span class="from-local">Local</span></td>
          <td><span class="from-local">local mod</span></td>
        </tr>
        <tr data-type="ModContainer">
          <td data-type="DisplayName">CBA_A3</td>
          <td><span class="from-steam">Steam</span></td>
          <td><a href="https://steamcommunity.com/sharedfiles/filedetails/?id=450814997" data-type="Link">https://steamcommunity.com/sharedfiles/filedetails/?id=450814997</a></td>
        </tr>
      </table>
    </div>
  </body>
</html>
"#;

    #[test]
    fn the_node_preset_vectors_hold_here() {
        let p = read_html(FOUR_ROWS.as_bytes()).expect("a real launcher list export is a preset");
        assert_eq!(p.mods.len(), 4);
        assert_eq!(p.mods[0].name, "[ANDIA] - FUBAR System (DEV)", "no attribute leak");
        assert_eq!(p.mods[0].workshop_id, "3650593763");
        assert_eq!(p.mods[0].source, Source::Steam);
        assert_eq!(p.mods[1].name, "ace");
        assert_eq!(p.mods[2].source, Source::Local);
        assert_eq!(p.mods[2].workshop_id, "");
        assert_eq!(p.mods[2].name, "My Local Mod & Friends", "entities decoded");
        for m in &p.mods {
            assert!(!m.name.contains(['<', '>']) && !m.name.contains("data-type"), "{}", m.name);
        }
        // Content decides, not the file name.
        let dir = std::env::temp_dir().join(format!("eem-native-preset-{}", crate::core::sys::random_hex(4)));
        std::fs::create_dir_all(&dir).unwrap();
        let weird = dir.join("not-a-preset.txt");
        std::fs::write(&weird, FOUR_ROWS).unwrap();
        assert_eq!(load(&weird).unwrap().mods.len(), 4, "a misnamed copy still reads");
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(read_html(b"<html><head><title>my notes</title></head><body>hello</body></html>"), Err(ReadError::NotPreset));
        assert_eq!(
            read_html(FOUR_ROWS.replace("content=\"list\"", "content=\"profile\"").as_bytes()),
            Err(ReadError::NotPreset),
            "a launcher file that is not a mod list is refused, not guessed at"
        );

        assert_eq!(id_from_url("https://steamcommunity.com/sharedfiles/filedetails/?id=463939057"), "463939057");
        assert_eq!(id_from_url("https://example.com/?id=42"), "42");
        assert_eq!(id_from_url("https://example.com/nothing"), "");

        let written = write_html("EEM", &p.mods, &[]);
        let text = String::from_utf8_lossy(&written).to_string();
        assert!(text.contains("<meta name=\"arma:Type\""), "{text}");
        assert!(text.contains("ModContainer"));
        assert!(text.contains("&amp;"), "the ampersand is escaped on export");
        let back = read_html(&written).unwrap();
        assert_eq!(back.mods.len(), 4);
        for (a, b) in back.mods.iter().zip(&p.mods) {
            assert_eq!((&a.name, &a.workshop_id), (&b.name, &b.workshop_id));
        }
    }

    /// A large modpack: 300 mods, the file well over 64 KiB. Every row comes back, read from bytes
    /// or from the file, in order, with its Workshop id.
    #[test]
    fn a_300_mod_preset_over_64_kib_reads_whole() {
        let items: Vec<Item> = (0..300)
            .map(|i| Item {
                name: format!("Community Expansion Pack Number {:03} - Weapons, Vehicles and Terrains", i),
                source: Source::Steam,
                workshop_id: format!("{}", 1_000_000_000u64 + i),
                path: String::new(),
            })
            .collect();
        let html = write_html("Big pack", &items, &[]);
        assert!(html.len() > 64 * 1024, "{} bytes", html.len());
        let p = read_html(&html).expect("reads");
        assert_eq!(p.mods.len(), 300);
        assert_eq!(p.mods[0].workshop_id, "1000000000");
        assert_eq!(p.mods[299].workshop_id, "1000000299");
        assert_eq!(p.mods[150].name, items[150].name);
        let f = std::env::temp_dir().join(format!("eem-native-bigpreset-{}.html", crate::core::sys::random_hex(4)));
        std::fs::write(&f, &html).unwrap();
        let q = load(&f).expect("loads");
        assert_eq!(q.mods, p.mods);
        let _ = std::fs::remove_file(&f);
    }
}
