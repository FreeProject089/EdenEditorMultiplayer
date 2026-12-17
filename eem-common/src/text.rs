//! Text that came from elsewhere (a server, a session file, a zip) and is about to be shown on one
//! line. One cleaner for every such place, so a name cannot hide what it is: no control character
//! (C0 and C1 alike, U+0080 to U+009F), nothing that reorders the text (the bidi overrides and
//! isolates: "a\u{202E}b" would show the end of a name in front), nothing invisible that makes two
//! names look the same ("Ho\u{200B}st" is not "Host"), and a length cap.

/// A character that is never shown from outside text.
pub fn hidden(c: char) -> bool {
    c.is_control() // Cc: U+0000-001F, U+007F-009F
        || matches!(c,
            '\u{00AD}'                  // soft hyphen
            | '\u{061C}'                // Arabic letter mark
            | '\u{180E}'                // Mongolian vowel separator
            | '\u{200B}'..='\u{200F}'   // zero-width space, joiners, LRM, RLM
            | '\u{2028}' | '\u{2029}'   // line and paragraph separators
            | '\u{202A}'..='\u{202E}'   // bidi embeddings and overrides
            | '\u{2060}'..='\u{2064}'   // word joiner, invisible operators
            | '\u{2066}'..='\u{2069}'   // bidi isolates
            | '\u{FEFF}'                // BOM, zero-width no-break space
            | '\u{FFF9}'..='\u{FFFB}')  // interlinear annotations
}

/// One line to show: hidden characters dropped, ends trimmed, at most `max` characters.
pub fn line(s: &str, max: usize) -> String {
    s.chars().filter(|c| !hidden(*c)).collect::<String>().trim().chars().take(max).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hidden_characters_never_reach_the_screen() {
        assert_eq!(line("Ho\u{200B}st", 80), "Host");
        assert_eq!(line("a\u{202E}b", 80), "ab");
        assert_eq!(line("\u{0085}x", 80), "x");
        assert_eq!(line("\u{2066}Alpha\u{2069}\u{FEFF}\u{00AD}", 80), "Alpha");
        assert_eq!(line(" new\nline\t", 80), "newline");
        assert_eq!(line("Opération Ünïcödé 作戦", 80), "Opération Ünïcödé 作戦", "ordinary letters stay");
        assert_eq!(line(&"x".repeat(500), 64).chars().count(), 64);
        assert_eq!(line("\u{009B}31m", 10), "31m", "a C1 CSI is dropped");
    }
}
