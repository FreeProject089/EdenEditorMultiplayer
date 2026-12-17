//! The one sentence at the top of "Start a game": what pressing the button will do, in plain words.
//! Built from plain facts so it can be tested without a window. Each kind and network has a whole
//! sentence of its own in i18n: glued fragments would break French agreement.
use super::tr::{t, tf};
use super::{HostMode, PlayKind};

#[derive(Clone, Debug)]
pub struct Facts<'a> {
    pub kind: PlayKind,
    /// The network a Host launch really uses (the running server's when one runs).
    pub mode: HostMode,
    pub title: &'a str,
    pub public: bool,
    pub max_players: u32,
    pub password: bool,
    /// What the user pasted in Join, untrimmed.
    pub invite: &'a str,
    /// Where Eden opens: a terrain for a new mission, or a saved mission by name.
    pub world: Option<&'a str>,
    pub mission: Option<&'a str>,
    pub mods_on: usize,
    pub mods_missing: usize,
}

/// (address, code) of an invite, or None when it holds no session code.
pub fn invite(input: &str) -> Option<(Option<String>, String)> {
    let (addr, code) = super::jobs::parse_invite(input);
    code.map(|c| (addr, c))
}

fn mods(l: usize, on: usize, missing: usize) -> String {
    let n = on.to_string();
    match (on, missing) {
        (0, _) => t(l, "app.sum.mods.0").to_string(),
        (1, 0) => t(l, "app.sum.mods.1").to_string(),
        (_, 0) => tf(l, "app.sum.mods.n", &[&n]),
        (1, _) => t(l, "app.sum.mods.1missing").to_string(),
        (_, 1) => tf(l, "app.sum.mods.missing1", &[&n]),
        (_, m) => tf(l, "app.sum.mods.missingN", &[&n, &m.to_string()]),
    }
}

fn place(l: usize, f: &Facts) -> String {
    match (f.mission, f.world) {
        (Some(m), _) => tf(l, "app.sum.where.mission", &[m]),
        (None, Some(w)) if !w.is_empty() => tf(l, "app.sum.where.new", &[w]),
        _ => t(l, "app.sum.where.none").to_string(),
    }
}

pub fn sentence(l: usize, f: &Facts) -> String {
    let mods = mods(l, f.mods_on, f.mods_missing);
    match f.kind {
        PlayKind::Host => {
            let title = f.title.trim();
            let who = if title.is_empty() {
                t(l, "app.sum.untitled").to_string()
            } else {
                tf(l, "app.sum.quoted", &[title])
            };
            let key = match f.mode {
                HostMode::Lan => "app.sum.host.lan",
                HostMode::Tunnel => "app.sum.host.tunnel",
                HostMode::Forward => "app.sum.host.forward",
                HostMode::Shared => "app.sum.host.shared",
            };
            let seats = match (f.public, f.password) {
                (false, false) => "app.sum.seats.private",
                (false, true) => "app.sum.seats.privatePw",
                (true, false) => "app.sum.seats.public",
                (true, true) => "app.sum.seats.publicPw",
            };
            let seats = tf(l, seats, &[&f.max_players.to_string()]);
            tf(l, key, &[&who, &place(l, f), &mods, &seats])
        }
        PlayKind::Join => {
            if f.invite.trim().is_empty() {
                return t(l, "app.sum.join.empty").to_string();
            }
            match invite(f.invite) {
                None => t(l, "app.sum.join.bad").to_string(),
                Some((Some(addr), code)) => tf(l, "app.sum.join.addr", &[&code, &addr, &mods]),
                Some((None, code)) => tf(l, "app.sum.join.local", &[&code, &mods]),
            }
        }
        PlayKind::Alone => tf(l, "app.sum.alone", &[&place(l, f), &mods]),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn host() -> Facts<'static> {
        Facts {
            kind: PlayKind::Host,
            mode: HostMode::Lan,
            title: "Operation Harbor",
            public: false,
            max_players: 8,
            password: false,
            invite: "",
            world: Some("Altis"),
            mission: None,
            mods_on: 5,
            mods_missing: 0,
        }
    }

    // No sentence may leak a key name, a placeholder or an empty slot, in any language.
    fn clean(s: &str) {
        assert!(!s.contains("app.") && !s.contains('%') && !s.contains("  ") && !s.contains(" ,"), "{}", s);
        assert!(s.ends_with('.'), "a full sentence: {}", s);
    }

    #[test]
    fn host_names_title_network_place_mods_and_seats() {
        let s = sentence(0, &host());
        assert_eq!(s, "Host “Operation Harbor” on your local network: a new mission on Altis, 5 mods, private, up to 8 players.");
        let fr = sentence(1, &host());
        assert_eq!(fr, "Héberger « Operation Harbor » sur votre réseau local : nouvelle mission sur Altis, 5 mods, privée, jusqu’à 8 joueurs.");
    }

    #[test]
    fn every_network_has_its_own_sentence() {
        let mut seen = std::collections::HashSet::new();
        for l in 0..2 {
            for mode in [HostMode::Lan, HostMode::Tunnel, HostMode::Forward, HostMode::Shared] {
                let s = sentence(l, &Facts { mode, ..host() });
                clean(&s);
                assert!(seen.insert(s.clone()), "two networks read the same: {}", s);
            }
        }
        assert!(sentence(0, &Facts { mode: HostMode::Tunnel, ..host() }).contains("tunnel"));
        assert!(sentence(0, &Facts { mode: HostMode::Shared, ..host() }).contains("shared server"));
        assert!(sentence(1, &Facts { mode: HostMode::Forward, ..host() }).contains("port"));
    }

    #[test]
    fn untitled_public_password_and_saved_mission() {
        let f = Facts { title: "  ", public: true, password: true, world: None, mission: Some("Harbor raid"), ..host() };
        let s = sentence(0, &f);
        assert!(s.starts_with("Host an untitled session"), "{}", s);
        assert!(s.contains("the mission Harbor raid") && s.contains("public, with a password"), "{}", s);
        let fr = sentence(1, &f);
        assert!(fr.contains("la mission Harbor raid") && fr.contains("mot de passe"), "{}", fr);
        clean(&s);
        clean(&fr);
    }

    #[test]
    fn mod_counts_agree_and_name_what_is_missing() {
        let n = |on, missing, l| sentence(l, &Facts { kind: PlayKind::Alone, mods_on: on, mods_missing: missing, ..host() });
        assert!(n(0, 0, 0).contains("no mods"));
        assert!(n(1, 0, 0).contains(", 1 mod."));
        assert!(n(1, 1, 0).contains("1 mod, missing on this PC"));
        assert!(n(5, 1, 0).contains("5 mods, 1 missing on this PC"));
        assert!(n(5, 2, 0).contains("5 mods, 2 missing on this PC"));
        assert!(n(0, 0, 1).contains("aucun mod"));
        assert!(n(5, 1, 1).contains("dont 1 absent de ce PC"));
        assert!(n(5, 2, 1).contains("dont 2 absents de ce PC"));
        for l in 0..2 {
            for (a, b) in [(0, 0), (1, 0), (1, 1), (3, 0), (3, 1), (3, 3)] {
                clean(&n(a, b, l));
            }
        }
    }

    #[test]
    fn alone_opens_eden_without_a_session() {
        let f = Facts { kind: PlayKind::Alone, ..host() };
        assert_eq!(sentence(0, &f), "Open Eden on your own: a new mission on Altis, 5 mods.");
        assert_eq!(sentence(1, &f), "Ouvrir Eden seul : nouvelle mission sur Altis, 5 mods.");
    }

    #[test]
    fn join_reads_the_invite_as_the_launch_will() {
        let j = |invite, l| sentence(l, &Facts { kind: PlayKind::Join, invite, ..host() });
        assert!(j("", 0).contains("paste the invite"));
        // Every word is too short or has a character no code has: nothing here is a session code.
        assert!(j("see you at 8pm!", 0).contains("not an invite"), "{}", j("see you at 8pm!", 0));
        assert!(j("ws://192.168.1.24:8090 K7Q-42M", 0).starts_with("Join session K7Q-42M on ws://192.168.1.24:8090"));
        assert!(j("K7Q-42M", 0).contains("this PC"));
        assert!(j("wss://quiet-river.trycloudflare.com/K7Q42M", 1).starts_with("Rejoindre la session K7Q42M sur wss://quiet-river.trycloudflare.com"));
        for l in 0..2 {
            for i in ["", "???", "K7Q-42M", "ws://10.0.0.2:8090 ABCD"] {
                clean(&j(i, l));
            }
        }
    }
}
