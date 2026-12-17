//! The steps shown on Play while the game starts from here, each one read from a signal this PC
//! really has, never from a timer:
//!
//! 1. Arma is running: the game's process is seen (sys, every 4.5 s).
//! 2. The game read the launch order: the order file is gone. The extension deletes it as it reads
//!    it (eem_extension.cpp, "intent consumed"), at the main menu or when Eden opens.
//! 3. In the session: this PC's server lists the player connected in the session the order named.
//!    Only this PC's server can be asked; on another server the step is shown as not visible from
//!    here, and the EEM panel in Eden is where to look.
//!
//! Playing alone has steps 1 and 2 only: the order opens Eden, and nothing outside the game says
//! when it is open.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum State {
    Done,
    /// The step being waited for now.
    Now,
    /// Comes after the current one.
    Later,
    /// No signal reaches the app for this step.
    Unseen,
}

/// One launch from the app, as the order was written.
#[derive(Clone, Debug, PartialEq)]
pub struct Launch {
    /// "host", "join" or "solo".
    pub role: String,
    pub session_id: String,
    pub code: String,
    /// The player's name the order carries: how they show in the session's member list.
    pub name: String,
    /// The order goes to this PC's server, whose sessions the app can list.
    pub local: bool,
    /// The order went to an Arma that was already running (no start step to wait for).
    pub to_running: bool,
    pub at_ms: i64,
}

/// What the app sees now.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Seen {
    pub arma_running: bool,
    /// The order file is still there, waiting for the game.
    pub order_pending: bool,
    /// The player is connected in the session (None: the session is on another server).
    pub in_session: Option<bool>,
}

/// The steps in order, as (i18n key, state).
pub fn steps(l: &Launch, s: &Seen) -> Vec<(&'static str, State)> {
    let started = s.arma_running || l.to_running;
    let read = started && !s.order_pending;
    let mut v = vec![
        ("app.progress.arma", if started { State::Done } else { State::Now }),
        (
            "app.progress.order",
            if read {
                State::Done
            } else if started {
                State::Now
            } else {
                State::Later
            },
        ),
    ];
    if l.role != "solo" {
        let st = match (l.local, s.in_session) {
            (_, Some(true)) => State::Done,
            (false, _) | (_, None) => State::Unseen,
            _ if read => State::Now,
            _ => State::Later,
        };
        v.push(("app.progress.session", st));
    }
    v
}

/// Every step the app can see is done.
pub fn finished(l: &Launch, s: &Seen) -> bool {
    steps(l, s).iter().all(|(_, st)| matches!(st, State::Done | State::Unseen))
}

/// A line under the steps when one takes long or cannot be seen from here, as an i18n key.
pub fn hint(l: &Launch, s: &Seen, now_ms: i64) -> Option<&'static str> {
    let waited = now_ms - l.at_ms;
    let st = steps(l, s);
    let now = st.iter().find(|(_, x)| *x == State::Now).map(|(k, _)| *k);
    match now {
        Some("app.progress.arma") if waited > 90_000 => Some("app.progress.slowArma"),
        Some("app.progress.order") if waited > 180_000 => Some("app.progress.slowOrder"),
        None if st.iter().any(|(_, x)| *x == State::Unseen) => Some("app.progress.remote"),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn host(local: bool) -> Launch {
        Launch { role: "host".into(), session_id: "s1".into(), code: "ABC".into(), name: "Pat".into(), local, to_running: false, at_ms: 0 }
    }
    fn seen(arma: bool, pending: bool, ins: Option<bool>) -> Seen {
        Seen { arma_running: arma, order_pending: pending, in_session: ins }
    }
    use State::*;

    #[test]
    fn each_step_follows_its_own_signal() {
        let h = host(true);
        let keys = |v: Vec<(&str, State)>| v.into_iter().map(|(_, s)| s).collect::<Vec<_>>();
        assert_eq!(keys(steps(&h, &seen(false, true, Some(false)))), vec![Now, Later, Later]);
        assert_eq!(keys(steps(&h, &seen(true, true, Some(false)))), vec![Done, Now, Later]);
        assert_eq!(keys(steps(&h, &seen(true, false, Some(false)))), vec![Done, Done, Now]);
        assert_eq!(keys(steps(&h, &seen(true, false, Some(true)))), vec![Done, Done, Done]);
        assert!(finished(&h, &seen(true, false, Some(true))));
        // No order file before Arma shows up is not "read": the game cannot have read it yet.
        assert_eq!(keys(steps(&h, &seen(false, false, Some(false)))), vec![Now, Later, Later]);
        // Another server: the last step is not claimed either way.
        let r = host(false);
        assert_eq!(keys(steps(&r, &seen(true, false, None))), vec![Done, Done, Unseen]);
        assert!(finished(&r, &seen(true, false, None)));
        assert_eq!(hint(&r, &seen(true, false, None), 1000), Some("app.progress.remote"));
        // Alone: two steps.
        let solo = Launch { role: "solo".into(), ..host(true) };
        assert_eq!(steps(&solo, &seen(true, false, None)).len(), 2);
        // Sent to a running Arma: nothing to start.
        let again = Launch { to_running: true, ..host(true) };
        assert_eq!(keys(steps(&again, &seen(false, true, Some(false)))), vec![Done, Now, Later]);
    }

    #[test]
    fn a_long_wait_says_what_to_look_at() {
        let h = host(true);
        assert_eq!(hint(&h, &seen(false, true, Some(false)), 30_000), None);
        assert_eq!(hint(&h, &seen(false, true, Some(false)), 120_000), Some("app.progress.slowArma"));
        assert_eq!(hint(&h, &seen(true, true, Some(false)), 120_000), None);
        assert_eq!(hint(&h, &seen(true, true, Some(false)), 200_000), Some("app.progress.slowOrder"));
        assert_eq!(hint(&h, &seen(true, false, Some(true)), 999_000), None);
    }
}
