//! App shortcuts: every command with its default key, the user's own bindings (stored in app-native.json), and the
//! text a tooltip shows. A binding is written as the user reads it: "Ctrl+Shift+O", "F5".
use eframe::egui::{Key, Modifiers};
use std::collections::BTreeMap;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Cmd {
    Play,
    Sessions,
    Mods,
    Server,
    Compat,
    Docs,
    Settings,
    Help,
    Reload,
    OpenPreset,
    CopyInvite,
}

impl Cmd {
    pub const ALL: [Cmd; 11] = [
        Cmd::Play,
        Cmd::Sessions,
        Cmd::Mods,
        Cmd::Server,
        Cmd::Compat,
        Cmd::Docs,
        Cmd::Settings,
        Cmd::Help,
        Cmd::Reload,
        Cmd::OpenPreset,
        Cmd::CopyInvite,
    ];

    /// The id stored in the settings file.
    pub fn id(self) -> &'static str {
        match self {
            Cmd::Play => "page.play",
            Cmd::Sessions => "page.sessions",
            Cmd::Mods => "page.mods",
            Cmd::Server => "page.server",
            Cmd::Compat => "page.compat",
            Cmd::Docs => "page.docs",
            Cmd::Settings => "page.settings",
            Cmd::Help => "page.help",
            Cmd::Reload => "reload",
            Cmd::OpenPreset => "preset.open",
            Cmd::CopyInvite => "invite.copy",
        }
    }

    pub fn label_key(self) -> &'static str {
        match self {
            Cmd::Play => "app.nav.play",
            Cmd::Sessions => "app.nav.sessions",
            Cmd::Mods => "app.nav.mods",
            Cmd::Server => "app.nav.server",
            Cmd::Compat => "app.nav.compat",
            Cmd::Docs => "app.nav.docs",
            Cmd::Settings => "app.nav.settings",
            Cmd::Help => "app.nav.help",
            Cmd::Reload => "app.keys.reload",
            Cmd::OpenPreset => "app.preset.open",
            Cmd::CopyInvite => "app.invite.copy",
        }
    }

    pub fn default_binding(self) -> &'static str {
        match self {
            Cmd::Play => "Ctrl+1",
            Cmd::Sessions => "Ctrl+2",
            Cmd::Mods => "Ctrl+3",
            Cmd::Server => "Ctrl+4",
            Cmd::Compat => "Ctrl+5",
            Cmd::Docs => "Ctrl+6",
            Cmd::Settings => "Ctrl+7",
            Cmd::Help => "Ctrl+8",
            Cmd::Reload => "F5",
            Cmd::OpenPreset => "Ctrl+O",
            Cmd::CopyInvite => "Ctrl+Shift+C",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Combo {
    pub ctrl: bool,
    pub shift: bool,
    pub alt: bool,
    pub key: Key,
}

impl Combo {
    /// None unless the combination has Ctrl or Alt, or is an F key: a bare letter, or Shift plus
    /// a letter, would fire while the user types in a field.
    pub fn parse(s: &str) -> Option<Combo> {
        let mut c = Combo {
            ctrl: false,
            shift: false,
            alt: false,
            key: Key::F24,
        };
        let parts: Vec<&str> = s.split('+').map(str::trim).collect();
        let (last, mods) = parts.split_last()?;
        for m in mods {
            match m.to_ascii_lowercase().as_str() {
                "ctrl" | "cmd" | "control" => c.ctrl = true,
                "shift" => c.shift = true,
                "alt" => c.alt = true,
                _ => return None,
            }
        }
        c.key = Key::from_name(last).or_else(|| Key::from_name(&last.to_ascii_uppercase()))?;
        let fkey = c.key.name().starts_with('F')
            && c.key.name().len() > 1
            && c.key.name()[1..].bytes().all(|b| b.is_ascii_digit());
        (c.ctrl || c.alt || fkey).then_some(c)
    }

    pub fn text(&self) -> String {
        let mut s = String::new();
        if self.ctrl {
            s.push_str("Ctrl+");
        }
        if self.shift {
            s.push_str("Shift+");
        }
        if self.alt {
            s.push_str("Alt+");
        }
        s.push_str(self.key.name());
        s
    }

    /// A key press as a binding. It goes through parse() on purpose, so a key the user presses in
    /// the editor obeys the same rule as one typed in the settings file.
    pub fn from_event(key: Key, m: Modifiers) -> Option<Combo> {
        Combo::parse(
            &Combo {
                ctrl: m.command || m.ctrl,
                shift: m.shift,
                alt: m.alt,
                key,
            }
            .text(),
        )
    }

    pub fn matches(&self, key: Key, m: Modifiers) -> bool {
        self.key == key
            && self.ctrl == (m.command || m.ctrl)
            && self.shift == m.shift
            && self.alt == m.alt
    }
}

#[derive(Clone, Debug, PartialEq, Default)]
pub struct Keymap {
    /// Only the bindings the user changed, by command id.
    pub custom: BTreeMap<String, String>,
}

impl Keymap {
    /// The saved bindings, minus the ones that do not parse. If what is left has a conflict, the
    /// whole map falls back to the defaults: two commands on one key would leave one unreachable.
    pub fn from_saved(saved: &BTreeMap<String, String>) -> Keymap {
        let mut k = Keymap::default();
        for c in Cmd::ALL {
            if let Some(b) = saved.get(c.id()).and_then(|b| Combo::parse(b)) {
                if b.text() != c.default_binding() {
                    k.custom.insert(c.id().to_string(), b.text());
                }
            }
        }
        if k.conflict_free() {
            k
        } else {
            Keymap::default()
        }
    }

    pub fn combo(&self, c: Cmd) -> Combo {
        self.custom
            .get(c.id())
            .and_then(|b| Combo::parse(b))
            .or_else(|| Combo::parse(c.default_binding()))
            .expect("default binding")
    }

    pub fn text(&self, c: Cmd) -> String {
        self.combo(c).text()
    }

    pub fn is_default(&self, c: Cmd) -> bool {
        !self.custom.contains_key(c.id())
    }

    /// The other command that already uses this combination.
    pub fn conflict(&self, c: Cmd, combo: Combo) -> Option<Cmd> {
        Cmd::ALL
            .into_iter()
            .find(|o| *o != c && self.combo(*o) == combo)
    }

    pub fn set(&mut self, c: Cmd, combo: Combo) -> Result<(), Cmd> {
        if let Some(o) = self.conflict(c, combo) {
            return Err(o);
        }
        if combo.text() == c.default_binding() {
            self.custom.remove(c.id());
        } else {
            self.custom.insert(c.id().to_string(), combo.text());
        }
        Ok(())
    }

    pub fn reset(&mut self, c: Cmd) -> Result<(), Cmd> {
        let d = Combo::parse(c.default_binding()).expect("default binding");
        if let Some(o) = self.conflict(c, d) {
            return Err(o);
        }
        self.custom.remove(c.id());
        Ok(())
    }

    fn conflict_free(&self) -> bool {
        Cmd::ALL
            .iter()
            .all(|c| self.conflict(*c, self.combo(*c)).is_none())
    }

    /// The command whose binding this key press is.
    pub fn hit(&self, key: Key, m: Modifiers) -> Option<Cmd> {
        Cmd::ALL
            .into_iter()
            .find(|c| self.combo(*c).matches(key, m))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bindings() {
        assert_eq!(Combo::parse("ctrl+shift+o").unwrap().text(), "Ctrl+Shift+O");
        assert_eq!(Combo::parse("F5").unwrap().text(), "F5");
        assert!(
            Combo::parse("O").is_none(),
            "a bare letter would fire while typing"
        );
        assert!(Combo::parse("Ctrl+Nope").is_none());
        let mut k = Keymap::default();
        assert_eq!(k.text(Cmd::Mods), "Ctrl+3");
        assert_eq!(
            k.set(Cmd::Mods, Combo::parse("Ctrl+1").unwrap()),
            Err(Cmd::Play)
        );
        assert!(k.set(Cmd::Mods, Combo::parse("Ctrl+M").unwrap()).is_ok());
        assert!(!k.is_default(Cmd::Mods));
        assert!(k.reset(Cmd::Mods).is_ok() && k.is_default(Cmd::Mods));
        let mut saved = BTreeMap::new();
        saved.insert("page.mods".to_string(), "Ctrl+1".to_string());
        assert_eq!(
            Keymap::from_saved(&saved),
            Keymap::default(),
            "a saved map with a conflict is ignored"
        );
        saved.insert("page.mods".to_string(), "Alt+M".to_string());
        assert_eq!(Keymap::from_saved(&saved).text(Cmd::Mods), "Alt+M");
        assert_eq!(k.hit(Key::F5, Modifiers::NONE), Some(Cmd::Reload));
        assert_eq!(k.hit(Key::Num3, Modifiers::COMMAND), Some(Cmd::Mods));
    }
}
