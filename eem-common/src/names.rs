//! Names of files inside an archive (a mod zip, an update zip) before any of them is written. Windows
//! decides what a name means, not the zip: `@X/NUL` is the null device, `addons/x.pbo` and
//! `addons/X.PBO` are one file, `a.` is `a`, and `CON.txt` is the console. Every such name is refused,
//! so an archive writes exactly the files it lists, each once, inside the folder it is given.

/// Why a name is refused (None: it is safe). `unsafe-name` for everything except a repeat.
pub fn entry_problem(name: &str) -> Option<&'static str> {
    segments(name).err()
}

/// The path segments of a safe name (a trailing `/` marks a folder and is dropped).
pub fn segments(name: &str) -> Result<Vec<&str>, &'static str> {
    const BAD: &str = "unsafe-name";
    if name.is_empty() || name.len() > 1024 || name.starts_with('/') {
        return Err(BAD);
    }
    let segs: Vec<&str> = name.strip_suffix('/').unwrap_or(name).split('/').collect();
    for s in &segs {
        if !segment_ok(s) {
            return Err(BAD);
        }
    }
    Ok(segs)
}

fn segment_ok(s: &str) -> bool {
    if s.is_empty() || s == "." || s == ".." || s.len() > 255 {
        return false;
    }
    if s.ends_with('.') || s.ends_with(' ') {
        return false;
    }
    if s.chars().any(|c| (c as u32) < 0x20 || c == '\u{7f}' || matches!(c, '<' | '>' | ':' | '"' | '|' | '?' | '*' | '\\')) {
        return false;
    }
    !reserved(s)
}

/// A Windows device name, alone or with any extension: CON, PRN, AUX, NUL, COM0-9 and LPT0-9 (the
/// superscript digits ¹²³ count too), CONIN$, CONOUT$, CLOCK$. Spaces before the dot do not save it.
fn reserved(s: &str) -> bool {
    let stem = s.split('.').next().unwrap_or("").trim_end_matches(' ').to_uppercase();
    if matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$" | "CLOCK$") {
        return true;
    }
    let mut c = stem.chars();
    let head: String = c.by_ref().take(3).collect();
    let rest: Vec<char> = c.collect();
    (head == "COM" || head == "LPT") && rest.len() == 1 && (rest[0].is_ascii_digit() || matches!(rest[0], '¹' | '²' | '³'))
}

/// The first file name that is another one once case is folded (Windows sees one file), or None.
pub fn repeated<'a>(names: impl IntoIterator<Item = &'a str>) -> Option<&'a str> {
    let mut seen = std::collections::HashSet::new();
    names.into_iter().find(|n| !seen.insert(n.trim_end_matches('/').to_lowercase()))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The table both zip readers of the app rely on. tests/fixtures/entry_names.json (the game
    /// side's vector file, shared with the extension's reader) is read too.
    const TABLE: &[(&str, bool)] = &[
        ("addons/eem.pbo", true),
        ("@EEM/addons/eem.pbo", true),
        ("@EEM/", true),
        ("mod.cpp", true),
        ("a.b.c/d e/f-g_h.txt", true),
        ("Opération/fichier.txt", true),
        ("consoles/x", true),
        ("COM10.txt", true),
        ("LPT", true),
        ("nul_file", true),
        ("@X/NUL", false),
        ("nul", false),
        ("NUL.txt", false),
        ("con", false),
        ("Con.tar.gz", false),
        ("aux/x", false),
        ("PRN", false),
        ("COM1", false),
        ("com0.log", false),
        ("LPT9", false),
        ("LPT¹", false),
        ("COM².txt", false),
        ("CONIN$", false),
        ("conout$.x", false),
        ("CLOCK$", false),
        ("NUL .txt", false),
        ("a.", false),
        ("a/b.", false),
        ("a ", false),
        ("dir /x", false),
        ("a\u{1}b", false),
        ("a\tb", false),
        ("a<b", false),
        ("a>b", false),
        ("a:b", false),
        ("C:/x", false),
        ("a\"b", false),
        ("a|b", false),
        ("a?b", false),
        ("a*b", false),
        ("a\\b", false),
        ("/abs", false),
        ("../x", false),
        ("a/../../x", false),
        ("a//b", false),
        ("./a", false),
        ("", false),
    ];

    #[test]
    fn windows_device_names_dots_and_odd_characters_are_refused() {
        for (n, ok) in TABLE {
            assert_eq!(entry_problem(n).is_none(), *ok, "{n:?}");
            if !ok {
                assert_eq!(entry_problem(n), Some("unsafe-name"));
            }
        }
    }

    #[test]
    fn the_game_sides_vector_file_agrees_when_it_exists() {
        let p = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/entry_names.json");
        let Ok(raw) = std::fs::read_to_string(&p) else {
            eprintln!("skipped: {} not written yet", p.display());
            return;
        };
        let v = crate::json::parse(&raw).expect("entry_names.json parses");
        let rows = v.get("cases").as_arr().or_else(|| v.as_arr()).expect("a list of cases");
        let mut n = 0;
        for r in rows {
            let Some(name) = r.get("name").as_str() else { continue };
            let ok = match (r.get("ok").as_bool(), r.get("verdict").as_str(), r.get("expect").as_str()) {
                (Some(b), _, _) => b,
                (_, Some(v), _) | (_, _, Some(v)) => v == "ok" || v == "accept" || v == "safe",
                _ => continue,
            };
            assert_eq!(entry_problem(name).is_none(), ok, "{name:?} in {}", p.display());
            n += 1;
        }
        assert!(n > 0, "no case read from {}", p.display());
    }

    #[test]
    fn a_name_that_is_another_once_case_is_folded_is_a_repeat() {
        assert_eq!(repeated(["addons/x.pbo", "addons/X.PBO"]), Some("addons/X.PBO"));
        assert_eq!(repeated(["Ä/x", "ä/x"]), Some("ä/x"));
        assert_eq!(repeated(["addons/x.pbo", "addons/y.pbo", "mod.cpp"]), None);
    }
}
