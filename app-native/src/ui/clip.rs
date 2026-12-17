//! egui's copy and paste, wired to the system clipboard (core::clip).
//!
//! eframe is built without its "clipboard" feature (it brings arboard and smithay-clipboard, outside the
//! closed crate list), so egui-winit keeps a private string: every Copy button and every Ctrl+C wrote
//! there and nowhere else. Two hooks fix it:
//! - after each frame (eframe's output_hook), every CopyText command goes to the system clipboard and
//!   is taken out of the output, so egui-winit's private string never changes;
//! - before each frame (raw_input_hook), a Paste event gets the system clipboard's text.
//!
//! egui-winit only sends Paste on Ctrl+V when its private string is not empty, so the first frame
//! leaves one command in place: a one-character placeholder that egui-winit keeps for good, and that
//! is replaced by the real text on every paste.
use crate::core::clip;
use eframe::egui;

const PLACEHOLDER: &str = "\u{1}";

pub struct Bridge {
    primed: bool,
    /// The last text copied in the app: what Ctrl+V gives when the system clipboard cannot be read
    /// (Linux without wl-paste, xclip or xsel).
    last: String,
    write: fn(&str) -> Result<(), String>,
    read: fn() -> Option<String>,
}

impl Default for Bridge {
    fn default() -> Self {
        Bridge::with(clip::set_text, clip::get_text)
    }
}

impl Bridge {
    pub fn with(write: fn(&str) -> Result<(), String>, read: fn() -> Option<String>) -> Bridge {
        Bridge {
            primed: false,
            last: String::new(),
            write,
            read,
        }
    }

    /// Before the frame: Paste carries the system clipboard's text; an empty paste is dropped.
    pub fn input(&mut self, raw: &mut egui::RawInput) {
        if !raw.events.iter().any(|e| matches!(e, egui::Event::Paste(_))) {
            return;
        }
        let text = (self.read)().unwrap_or_else(|| self.last.clone());
        for e in raw.events.iter_mut() {
            if let egui::Event::Paste(t) = e {
                *t = text.clone();
            }
        }
        raw.events
            .retain(|e| !matches!(e, egui::Event::Paste(t) if t.is_empty()));
    }

    /// After the frame: copies go to the system clipboard. Returns the last write's error, if any.
    pub fn output(&mut self, out: &mut egui::PlatformOutput) -> Option<String> {
        let mut err = None;
        let mut copies = Vec::new();
        out.commands.retain(|c| match c {
            egui::OutputCommand::CopyText(t) => {
                copies.push(t.clone());
                false
            }
            _ => true,
        });
        for t in copies {
            self.last = t.clone();
            err = (self.write)(&t).err();
        }
        if !self.primed {
            self.primed = true;
            out.commands
                .push(egui::OutputCommand::CopyText(PLACEHOLDER.into()));
        }
        err
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    static WROTE: Mutex<Vec<String>> = Mutex::new(Vec::new());
    fn write_ok(s: &str) -> Result<(), String> {
        WROTE.lock().unwrap().push(s.to_string());
        Ok(())
    }
    fn read_some() -> Option<String> {
        Some("from the system".into())
    }
    fn write_none(_: &str) -> Result<(), String> {
        Err("no clipboard".into())
    }
    fn read_none() -> Option<String> {
        None
    }

    #[test]
    fn copies_reach_the_system_and_pastes_come_from_it() {
        let mut b = Bridge::with(write_ok, read_some);
        let mut out = egui::PlatformOutput::default();
        out.commands
            .push(egui::OutputCommand::CopyText("invite".into()));
        out.commands
            .push(egui::OutputCommand::OpenUrl(egui::OpenUrl::same_tab("https://example.org")));
        assert_eq!(b.output(&mut out), None);
        assert_eq!(WROTE.lock().unwrap().last().map(String::as_str), Some("invite"));
        // The copy is gone from what egui-winit sees; the URL stays; the placeholder is left once.
        assert!(matches!(out.commands[0], egui::OutputCommand::OpenUrl(_)));
        assert!(matches!(&out.commands[1], egui::OutputCommand::CopyText(t) if t == PLACEHOLDER));
        let mut again = egui::PlatformOutput::default();
        b.output(&mut again);
        assert!(again.commands.is_empty(), "the placeholder goes out once");

        let mut raw = egui::RawInput::default();
        raw.events.push(egui::Event::Paste(PLACEHOLDER.into()));
        b.input(&mut raw);
        assert!(matches!(&raw.events[0], egui::Event::Paste(t) if t == "from the system"));
    }

    #[test]
    fn without_a_system_clipboard_the_app_keeps_its_own() {
        let mut b = Bridge::with(write_none, read_none);
        let mut out = egui::PlatformOutput::default();
        out.commands.push(egui::OutputCommand::CopyText("code".into()));
        assert_eq!(b.output(&mut out).as_deref(), Some("no clipboard"));
        let mut raw = egui::RawInput::default();
        raw.events.push(egui::Event::Paste(PLACEHOLDER.into()));
        b.input(&mut raw);
        assert!(matches!(&raw.events[0], egui::Event::Paste(t) if t == "code"));
        // Nothing copied yet and nothing to read: the paste is dropped, not the placeholder pasted.
        let mut fresh = Bridge::with(write_none, read_none);
        let mut raw = egui::RawInput::default();
        raw.events.push(egui::Event::Paste(PLACEHOLDER.into()));
        fresh.input(&mut raw);
        assert!(raw.events.is_empty());
    }
}
