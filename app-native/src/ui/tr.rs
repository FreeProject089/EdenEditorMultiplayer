//! UI strings: lookup in the generated tables (src/gen/i18n.rs), English fallback, `%1` arguments.
//! The tables are binary-searched, so they must stay sorted by key; the test below checks it.
use crate::gen::i18n::{LANGS, TABLES};

pub fn lang_index(code: &str) -> usize {
    LANGS.iter().position(|l| *l == code).unwrap_or(0)
}

/// A language as its pickers show it: its own name, with its share translated when not complete.
pub fn lang_label(i: usize) -> String {
    let name = crate::gen::i18n::LANG_NAMES.get(i).copied().unwrap_or("?");
    match crate::gen::i18n::LANG_COMPLETE.get(i) {
        Some(pc) if *pc < 100 => format!("{} · {}%", name, pc),
        _ => name.to_string(),
    }
}

fn lookup(lang: usize, key: &str) -> Option<&'static str> {
    let table = TABLES.get(lang)?;
    table
        .binary_search_by(|(k, _)| (*k).cmp(key))
        .ok()
        .map(|i| table[i].1)
}

static UI_LANG: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

// The drawing thread's own copy. The app has one UI thread, but the tests draw several apps at once,
// one per test thread, in different languages: a process-wide value let one test's language leak
// into another's frame. The global stays for the worker thread (its toasts).
thread_local! {
    static UI_LANG_HERE: std::cell::Cell<Option<usize>> = const { std::cell::Cell::new(None) };
    static PSEUDO: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// The language being drawn, for formatters that take no language (sizes).
pub fn set_ui_lang(l: usize) {
    UI_LANG.store(l, std::sync::atomic::Ordering::Relaxed);
    UI_LANG_HERE.with(|c| c.set(Some(l)));
}

/// The language being drawn (set_ui_lang), for widgets that are not handed one.
pub fn ui_lang() -> usize {
    UI_LANG_HERE.with(|c| c.get()).unwrap_or_else(|| UI_LANG.load(std::sync::atomic::Ordering::Relaxed))
}

/// Byte units: French writes octets (o, Ko, Mo, Go).
pub fn byte_units() -> [&'static str; 4] {
    match LANGS.get(ui_lang()) {
        Some(&"fr") => ["o", "Ko", "Mo", "Go"],
        _ => ["B", "KB", "MB", "GB"],
    }
}

/// Screenshots and layout checks only: every string about 40% longer, to see the layout hold with a
/// wordier language. Per thread (see UI_LANG_HERE): process-wide, a test that turned it on would
/// lengthen the strings of every other test running beside it (a French Help page got pseudo text
/// and failed its layout check one run in three).
pub fn set_pseudo(on: bool) {
    PSEUDO.with(|c| c.set(on));
}

// Table strings are &'static str, and the padded copy must be too, so it is leaked. The cache
// makes that one leak per string in the table, not one per frame.
fn pseudo(s: &'static str) -> &'static str {
    use std::collections::HashMap;
    use std::sync::{Mutex, OnceLock};
    static CACHE: OnceLock<Mutex<HashMap<&'static str, &'static str>>> = OnceLock::new();
    let mut g = CACHE
        .get_or_init(Default::default)
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    g.entry(s).or_insert_with(|| {
        let extra = (s.chars().count() * 2).div_ceil(5);
        let pad: String = "~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ".chars().cycle().take(extra).collect();
        Box::leak(format!("[{} {}]", s, pad.trim_end()).into_boxed_str())
    })
}

/// The text for `key`: the language asked, else English, else the key itself (a missing key stays visible).
pub fn t(lang: usize, key: &str) -> &str {
    match lookup(lang, key).or_else(|| lookup(0, key)) {
        Some(s) if PSEUDO.with(|c| c.get()) => pseudo(s),
        Some(s) => s,
        None => key,
    }
}

/// `%1`..`%9` replaced by `args`, in one pass (an argument containing `%2` is not expanded again).
pub fn tf(lang: usize, key: &str, args: &[&str]) -> String {
    let s = t(lang, key);
    let mut out = String::with_capacity(s.len() + 16);
    let mut it = s.chars().peekable();
    while let Some(c) = it.next() {
        if c == '%' {
            if let Some(d) = it.peek().and_then(|d| d.to_digit(10)).filter(|d| *d >= 1) {
                it.next();
                out.push_str(args.get(d as usize - 1).copied().unwrap_or(""));
                continue;
            }
        }
        out.push(c);
    }
    out
}

/// A count in a sentence: `<key>.one` or `<key>.other` by the language's rule (i18n/languages.json
/// "plural": French and Portuguese use the singular for 0 and 1), with `%1` the count and `%2`.. the
/// rest of `args`. No more "mod(s)".
pub fn tn(lang: usize, key: &str, n: usize, args: &[&str]) -> String {
    let code = crate::gen::i18n::LANGS.get(lang).copied().unwrap_or("en");
    let one = if matches!(code, "fr" | "pt") { n <= 1 } else { n == 1 };
    let k = format!("{}.{}", key, if one { "one" } else { "other" });
    let num = n.to_string();
    let mut all: Vec<&str> = vec![&num];
    all.extend_from_slice(args);
    tf(lang, &k, &all)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn counts_pick_their_form() {
        assert_eq!(tn(0, "app.mods.missingTitle", 1, &[]), "1 enabled mod not installed");
        assert_eq!(tn(0, "app.mods.missingTitle", 3, &[]), "3 enabled mods not installed");
        assert_eq!(tn(1, "app.adm.row.modsOk", 1, &[]), "Demande 1 mod, installé");
        assert_eq!(tn(1, "app.adm.row.modsOk", 2, &[]), "Demande 2 mods, tous installés");
    }
    // The pseudo-locale and the drawing language stay on the thread that set them: tests draw
    // several apps at once, and one test's switch must not reach another's frame.
    #[test]
    fn the_pseudo_locale_and_language_stay_on_their_thread() {
        let other = std::thread::spawn(|| {
            set_pseudo(true);
            set_ui_lang(1);
            (t(0, "app.rail.server").to_string(), byte_units()[1])
        })
        .join()
        .unwrap();
        assert!(other.0.starts_with("[Server") && other.1 == "Ko", "{other:?}");
        set_ui_lang(0);
        assert_eq!(t(0, "app.rail.server"), "Server", "not lengthened here");
        assert_eq!(byte_units()[1], "KB", "English units here");
    }
    #[test]
    fn tables_are_sorted_and_complete() {
        for table in TABLES {
            assert!(
                table.windows(2).all(|w| w[0].0 < w[1].0),
                "sorted for binary search"
            );
            assert_eq!(table.len(), TABLES[0].len(), "every language has every key");
        }
        assert_eq!(t(1, "app.no.such.key"), "app.no.such.key");
    }
}
