//! docs/user, embedded at build time (src/gen/docs.rs, written by tools/gen_app_docs.cjs from the nav of
//! mkdocs.yml): the site's pages, in the site's order, under the site's section titles.

pub struct Page {
    pub name: &'static str,
    /// [en, fr]
    pub title: [&'static str; 2],
    pub text: [&'static str; 2],
}

pub use crate::gen::docs::GROUPS;

pub const SITE: &str = "https://edeneditor-multiplayer.netlify.app";

pub fn find(name: &str) -> Option<&'static Page> {
    GROUPS
        .iter()
        .flat_map(|g| g.2.iter())
        .find(|p| p.name == name)
}

pub fn first() -> &'static Page {
    &GROUPS[0].2[0]
}

/// The page on the website, in the app's language: MkDocs serves docs/user/x.md at /docs/user/x/, French at /docs/fr/....
pub fn site_url(name: &str, lang: usize) -> String {
    site_path(&format!("user/{}.md", name), "", lang)
}

/// A docs/ file as the website serves it: a page at its folder address, anything else (a picture) as is.
fn site_path(rel: &str, anchor: &str, lang: usize) -> String {
    let fr = if lang == 1 { "fr/" } else { "" };
    let hash = if anchor.is_empty() { String::new() } else { format!("#{}", anchor) };
    match rel.strip_suffix(".md") {
        Some(page) => {
            let page = page.trim_end_matches(".fr");
            let page = if page == "index" { String::new() } else { format!("{}/", page.trim_end_matches("/index")) };
            format!("{}/docs/{}{}{}", SITE, fr, page, hash)
        }
        None => format!("{}/docs/{}", SITE, rel),
    }
}

pub const REPO: &str = "https://github.com/FreeProject089/EdenEditorMultiplayer/blob/main";

/// Where a link in a page goes: another embedded page (and its anchor), or an https address to open outside.
#[derive(Debug, PartialEq)]
pub enum Target {
    Page(&'static str, String),
    Anchor(String),
    External(String),
    None,
}

/// A link of a docs/user page, read as MkDocs reads it (relative to docs/user/): an embedded page opens here;
/// any other docs/ file opens on the website; a file outside docs/ opens on GitHub, as the site's hook does.
pub fn resolve(link: &str, lang: usize) -> Target {
    let link = link.trim();
    if let Some(a) = link.strip_prefix('#') {
        return Target::Anchor(a.to_string());
    }
    if link.starts_with("https://") || link.starts_with("http://") {
        return Target::External(link.to_string());
    }
    if link.is_empty() || link.contains(':') {
        return Target::None;
    }
    let (path, anchor) = link.split_once('#').unwrap_or((link, ""));
    let mut parts: Vec<&str> = vec!["docs", "user"];
    for seg in path.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                if parts.pop().is_none() {
                    return Target::None;
                }
            }
            s => parts.push(s),
        }
    }
    if parts.first() != Some(&"docs") {
        return Target::External(format!("{}/{}", REPO, parts.join("/")));
    }
    let rel = parts[1..].join("/");
    if let Some(stem) = rel.strip_prefix("user/").and_then(|f| f.strip_suffix(".md")) {
        if let Some(p) = find(stem.trim_end_matches(".fr")) {
            return Target::Page(p.name, anchor.to_string());
        }
    }
    if rel.is_empty() {
        return Target::None;
    }
    Target::External(site_path(&rel, anchor, lang))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn every_embedded_page_has_text_and_a_title() {
        assert!(!GROUPS.is_empty());
        for (g_en, g_fr, pages) in GROUPS {
            assert!(!g_en.is_empty() && !g_fr.is_empty() && !pages.is_empty());
            for p in *pages {
                assert!(!p.text[0].trim().is_empty() && !p.text[1].trim().is_empty(), "{}", p.name);
                assert!(!p.title[0].is_empty() && !p.title[1].is_empty(), "{}", p.name);
                assert_eq!(find(p.name).map(|x| x.name), Some(p.name));
            }
        }
        assert_eq!(first().name, GROUPS[0].2[0].name);
    }

    #[test]
    fn links_open_here_on_the_site_or_on_github() {
        let p = first().name;
        assert_eq!(resolve(&format!("{}.md#top", p), 0), Target::Page(p, "top".into()));
        assert_eq!(resolve(&format!("./{}.fr.md", p), 1), Target::Page(p, String::new()));
        assert_eq!(resolve("#top", 0), Target::Anchor("top".into()));
        assert_eq!(resolve("https://example.org", 0), Target::External("https://example.org".into()));
        let site = "https://edeneditor-multiplayer.netlify.app/docs";
        assert_eq!(resolve("../dev/server.md#capacity", 0), Target::External(format!("{}/dev/server/#capacity", site)));
        assert_eq!(resolve("../dev/server.fr.md", 1), Target::External(format!("{}/fr/dev/server/", site)));
        // A guide the app does not carry (not in the site's nav yet) still opens, on the site.
        assert_eq!(resolve("not-in-the-nav.md", 0), Target::External(format!("{}/user/not-in-the-nav/", site)));
        assert_eq!(resolve("../images/app-play-en.png", 0), Target::External(format!("{}/images/app-play-en.png", site)));
        assert_eq!(resolve("../../tools/gen_i18n.cjs", 0), Target::External(format!("{}/tools/gen_i18n.cjs", REPO)));
        assert_eq!(resolve("../../../../etc/passwd", 0), Target::None);
        assert_eq!(resolve("mailto:someone@example.org", 0), Target::None);
        assert_eq!(site_url("faq", 0), format!("{}/user/faq/", site));
        assert_eq!(site_url("faq", 1), format!("{}/fr/user/faq/", site));
    }
}
