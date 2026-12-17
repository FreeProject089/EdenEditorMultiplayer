//! The Markdown that docs/user uses, turned into blocks the Docs view draws: headings, paragraphs, lists,
//! fenced code, quotes, tables, rules, and inline bold, italic, code and links. Raw HTML is dropped.
//! Anything else stays as text: a page always shows, even when it uses a form this reader skips.

#[derive(Clone, Debug, PartialEq, Default)]
pub struct Span {
    pub text: String,
    pub bold: bool,
    pub italic: bool,
    pub code: bool,
    pub link: Option<String>,
}

pub type Line = Vec<Span>;

#[derive(Clone, Debug, PartialEq)]
pub enum Block {
    Heading {
        level: u8,
        text: Line,
        anchor: String,
    },
    Para(Line),
    /// (depth, number or None for a bullet, text)
    List(Vec<(usize, Option<u32>, Line)>),
    Code(String),
    Quote(Line),
    Table {
        head: Vec<Line>,
        rows: Vec<Vec<Line>>,
    },
    Rule,
    /// An explicit anchor (`<a id="..."></a>`) that links point at.
    Anchor(String),
}

/// GitHub's heading anchor: lower case, punctuation dropped, spaces as dashes.
pub fn anchor(text: &str) -> String {
    text.to_lowercase()
        .chars()
        .filter_map(|c| {
            if c.is_alphanumeric() || c == '-' || c == '_' {
                Some(c)
            } else if c == ' ' {
                Some('-')
            } else {
                None
            }
        })
        .collect()
}

pub fn plain(l: &Line) -> String {
    l.iter().map(|s| s.text.as_str()).collect()
}

fn push(out: &mut Line, text: &str, bold: bool, italic: bool, code: bool, link: Option<&str>) {
    if text.is_empty() {
        return;
    }
    if let Some(last) = out.last_mut() {
        if last.bold == bold
            && last.italic == italic
            && last.code == code
            && last.link.as_deref() == link
        {
            last.text.push_str(text);
            return;
        }
    }
    out.push(Span {
        text: text.to_string(),
        bold,
        italic,
        code,
        link: link.map(str::to_string),
    });
}

fn find_close(chars: &[char], from: usize, pat: &[char]) -> Option<usize> {
    (from..chars.len().saturating_sub(pat.len() - 1)).find(|&j| chars[j..j + pat.len()] == *pat)
}

fn inline_into(out: &mut Line, s: &str, bold: bool, italic: bool, link: Option<&str>) {
    let c: Vec<char> = s.chars().collect();
    let mut buf = String::new();
    let mut i = 0;
    let flush = |out: &mut Line, buf: &mut String| {
        push(out, buf, bold, italic, false, link);
        buf.clear();
    };
    while i < c.len() {
        let ch = c[i];
        if ch == '\\' && i + 1 < c.len() && c[i + 1].is_ascii_punctuation() {
            buf.push(c[i + 1]);
            i += 2;
            continue;
        }
        if ch == '`' {
            if let Some(j) = find_close(&c, i + 1, &['`']) {
                flush(out, &mut buf);
                push(
                    out,
                    &c[i + 1..j].iter().collect::<String>(),
                    bold,
                    italic,
                    true,
                    link,
                );
                i = j + 1;
                continue;
            }
        }
        if (ch == '*' || ch == '_') && i + 1 < c.len() && c[i + 1] == ch {
            if let Some(j) = find_close(&c, i + 2, &[ch, ch]) {
                flush(out, &mut buf);
                inline_into(
                    out,
                    &c[i + 2..j].iter().collect::<String>(),
                    true,
                    italic,
                    link,
                );
                i = j + 2;
                continue;
            }
        }
        // Single `_` only counts at a word edge, so snake_case names in the docs are not italicised.
        if (ch == '*' || (ch == '_' && (i == 0 || !c[i - 1].is_alphanumeric())))
            && i + 1 < c.len()
            && !c[i + 1].is_whitespace()
        {
            if let Some(j) = find_close(&c, i + 1, &[ch])
                .filter(|&j| ch == '*' || j + 1 >= c.len() || !c[j + 1].is_alphanumeric())
            {
                flush(out, &mut buf);
                inline_into(
                    out,
                    &c[i + 1..j].iter().collect::<String>(),
                    bold,
                    true,
                    link,
                );
                i = j + 1;
                continue;
            }
        }
        let img = ch == '!' && i + 1 < c.len() && c[i + 1] == '[';
        if ch == '[' || img {
            let start = if img { i + 1 } else { i };
            if let Some(close) = find_close(&c, start + 1, &[']']) {
                if close + 1 < c.len() && c[close + 1] == '(' {
                    if let Some(end) = find_close(&c, close + 2, &[')']) {
                        flush(out, &mut buf);
                        let label: String = c[start + 1..close].iter().collect();
                        let url: String = c[close + 2..end]
                            .iter()
                            .collect::<String>()
                            .split_whitespace()
                            .next()
                            .unwrap_or("")
                            .to_string();
                        // No pictures in this view: an image shows as its alt text, in italics.
                        if img {
                            push(out, &label, bold, true, false, link);
                        } else {
                            inline_into(out, &label, bold, italic, Some(&url));
                        }
                        i = end + 1;
                        continue;
                    }
                }
            }
        }
        if ch == '<' {
            if let Some(j) = find_close(&c, i + 1, &['>']) {
                let inner: String = c[i + 1..j].iter().collect();
                if inner.starts_with("http://") || inner.starts_with("https://") {
                    flush(out, &mut buf);
                    push(out, &inner, bold, italic, false, Some(&inner));
                    i = j + 1;
                    continue;
                }
                if inner
                    .chars()
                    .next()
                    .map(|x| x.is_ascii_alphabetic() || x == '/' || x == '!')
                    .unwrap_or(false)
                {
                    i = j + 1;
                    continue;
                }
            }
        }
        buf.push(ch);
        i += 1;
    }
    flush(out, &mut buf);
}

pub fn inline(s: &str) -> Line {
    let mut out = Line::new();
    inline_into(&mut out, s, false, false, None);
    out
}

fn list_item(line: &str) -> Option<(usize, Option<u32>, &str)> {
    let indent = line.len() - line.trim_start().len();
    let t = line.trim_start();
    for m in ["- ", "* ", "+ "] {
        if let Some(rest) = t.strip_prefix(m) {
            return Some((indent / 2, None, rest));
        }
    }
    let digits: String = t.chars().take_while(|c| c.is_ascii_digit()).collect();
    if !digits.is_empty() && digits.len() < 4 {
        let rest = &t[digits.len()..];
        if let Some(r) = rest.strip_prefix(". ").or_else(|| rest.strip_prefix(") ")) {
            return Some((indent / 2, digits.parse().ok(), r));
        }
    }
    None
}

fn cells(line: &str) -> Vec<String> {
    let t = line.trim().trim_start_matches('|').trim_end_matches('|');
    let mut v = Vec::new();
    let mut cur = String::new();
    let mut in_code = false;
    let mut prev = ' ';
    for ch in t.chars() {
        if ch == '`' {
            in_code = !in_code;
        }
        if ch == '|' && !in_code && prev != '\\' {
            v.push(cur.trim().to_string());
            cur.clear();
        } else {
            cur.push(ch);
        }
        prev = ch;
    }
    v.push(cur.trim().to_string());
    v
}

fn is_rule(t: &str) -> bool {
    let s: String = t.chars().filter(|c| !c.is_whitespace()).collect();
    s.len() >= 3
        && (s.chars().all(|c| c == '-')
            || s.chars().all(|c| c == '*')
            || s.chars().all(|c| c == '_'))
}

pub fn parse(src: &str) -> Vec<Block> {
    let lines: Vec<&str> = src.lines().collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i];
        let t = line.trim();
        if t.is_empty() {
            i += 1;
            continue;
        }
        if t.starts_with("```") || t.starts_with("~~~") {
            let fence = &t[..3];
            let mut code = Vec::new();
            i += 1;
            while i < lines.len() && !lines[i].trim_start().starts_with(fence) {
                code.push(lines[i]);
                i += 1;
            }
            out.push(Block::Code(code.join("\n")));
            i += 1;
            continue;
        }
        if t.starts_with('#') {
            let level = t.chars().take_while(|c| *c == '#').count();
            if level <= 6 && t[level..].starts_with(' ') {
                let text = t[level..].trim().trim_end_matches('#').trim();
                out.push(Block::Heading {
                    level: level as u8,
                    text: inline(text),
                    anchor: anchor(&plain(&inline(text))),
                });
                i += 1;
                continue;
            }
        }
        if is_rule(t) {
            out.push(Block::Rule);
            i += 1;
            continue;
        }
        if t.starts_with('<') && !t.starts_with("<http") {
            if let Some(rest) = t
                .strip_prefix("<a id=\"")
                .or_else(|| t.strip_prefix("<a name=\""))
            {
                out.push(Block::Anchor(
                    rest[..rest.find('"').unwrap_or(0)].to_string(),
                ));
            }
            i += 1;
            continue;
        }
        if t.starts_with('|')
            && i + 1 < lines.len()
            && lines[i + 1].trim().starts_with('|')
            && lines[i + 1].contains("--")
        {
            let head = cells(t).iter().map(|c| inline(c)).collect();
            let mut rows = Vec::new();
            i += 2;
            while i < lines.len() && lines[i].trim().starts_with('|') {
                rows.push(cells(lines[i]).iter().map(|c| inline(c)).collect());
                i += 1;
            }
            out.push(Block::Table { head, rows });
            continue;
        }
        if t.starts_with('>') {
            let mut text = Vec::new();
            while i < lines.len() && lines[i].trim().starts_with('>') {
                text.push(lines[i].trim().trim_start_matches('>').trim());
                i += 1;
            }
            out.push(Block::Quote(inline(&text.join(" "))));
            continue;
        }
        if list_item(line).is_some() {
            let mut items: Vec<(usize, Option<u32>, String)> = Vec::new();
            while i < lines.len() {
                let l = lines[i];
                if let Some((d, n, rest)) = list_item(l) {
                    items.push((d, n, rest.trim().to_string()));
                } else if !l.trim().is_empty() && l.starts_with(' ') && !items.is_empty() {
                    let last = items.last_mut().unwrap();
                    last.2.push(' ');
                    last.2.push_str(l.trim());
                } else if l.trim().is_empty()
                    && i + 1 < lines.len()
                    && list_item(lines[i + 1]).is_some()
                {
                    // A blank line between two items does not end the list.
                } else {
                    break;
                }
                i += 1;
            }
            out.push(Block::List(
                items
                    .into_iter()
                    .map(|(d, n, s)| (d, n, inline(&s)))
                    .collect(),
            ));
            continue;
        }
        let mut text = Vec::new();
        while i < lines.len() {
            let l = lines[i].trim();
            if l.is_empty()
                || l.starts_with('#')
                || l.starts_with("```")
                || l.starts_with('>')
                || (l.starts_with('|') && !text.is_empty())
                || list_item(lines[i]).is_some()
                || is_rule(l)
            {
                break;
            }
            text.push(l);
            i += 1;
        }
        if text.is_empty() {
            text.push(t);
            i += 1;
        }
        out.push(Block::Para(inline(&text.join(" "))));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn blocks_and_inline() {
        let b = parse("# Title\n\nSome **bold** and `code`, a [link](hosting.md#firewall).\nSame para.\n\n- one\n  - two\n1. first\n\n| A | B |\n|---|---|\n| `x|y` | z |\n\n```\nlet x;\n```\n\n> quoted\n\n---\n<a id=\"x-y\"></a>\n");
        assert!(matches!(&b[0], Block::Heading { level: 1, anchor, .. } if anchor == "title"));
        let Block::Para(p) = &b[1] else { panic!() };
        assert_eq!(plain(p), "Some bold and code, a link. Same para.");
        assert!(p.iter().any(|s| s.bold && s.text == "bold"));
        assert!(p.iter().any(|s| s.code && s.text == "code"));
        assert!(p
            .iter()
            .any(|s| s.link.as_deref() == Some("hosting.md#firewall")));
        let Block::List(l) = &b[2] else { panic!() };
        assert_eq!(
            l.iter().map(|x| (x.0, x.1)).collect::<Vec<_>>(),
            vec![(0, None), (1, None), (0, Some(1))]
        );
        let Block::Table { head, rows } = &b[3] else {
            panic!()
        };
        assert_eq!(
            (head.len(), rows[0].len(), plain(&rows[0][0])),
            (2, 2, "x|y".to_string())
        );
        assert_eq!(b[4], Block::Code("let x;".into()));
        assert!(matches!(b[5], Block::Quote(_)));
        assert_eq!(b[6], Block::Rule);
        assert_eq!(b[7], Block::Anchor("x-y".into()));
        assert_eq!(b.len(), 8);
        assert_eq!(anchor("Firewall, ports & VPN"), "firewall-ports--vpn");
    }

    #[test]
    fn every_user_page_parses() {
        for g in crate::core::docs::GROUPS {
            for p in g.2 {
                for t in p.text {
                    assert!(!parse(t).is_empty(), "{}", p.name);
                }
            }
        }
    }
}
