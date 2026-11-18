    // THE pump: capture, transport poll, inbox drain and presence, in one
    // unscheduled slice per frame.
    //
    // It used to be driven from two places at once (an EachFrame handler and a
    // scheduled spawn loop). A scheduled captureDiff is time-sliced: it can be
    // suspended between reading the baseline and writing it back while an
    // unscheduled apply refreshes that baseline, and on resuming it overwrites
    // the refresh with a stale snapshot, which then re-emits a remote entity as
    // a local create. Now there is one caller at a time (EachFrame when it
    // fires; otherwise a fallback that wraps this in isNil{} to force an
    // unscheduled context) and the whole diff is atomic against apply.
    // 0.4.9: during an Eden preview EEM is passive. Should an Eden frame handler survive into
    // the preview mission, it does nothing there (logged once per preview).
    if (!is3DEN) exitWith {
        if (!((uiNamespace getVariable ["EEM_pumpOutLogged", false]) isEqualTo true)) then {
            uiNamespace setVariable ["EEM_pumpOutLogged", true];
            diag_log "[EEM] preview: the pump fired outside Eden (preview mission), passive until Eden is back";
        };
        false
    };
    uiNamespace setVariable ["EEM_pumpOutLogged", false];
    // Mission attributes (Environment, Scenario, Multiplayer) on their own clock, every 2 s.
    call EEM_fnc_missionPoll;
    call EEM_fnc_netPollTick;
    call EEM_fnc_drainInbox;
    // Presence is at most 4 Hz and only on change (fn_presenceTick decides).
    if (diag_tickTime - (missionNamespace getVariable ["EEM_lastPresence", 0]) > 0.25) then {
        missionNamespace setVariable ["EEM_lastPresence", diag_tickTime];
        // Presence carries a clientId and a session: nothing to say until joined.
        if (missionNamespace getVariable ["EEM_joined", false]) then { call EEM_fnc_presenceTick; };
    };
    // K7: stream the local mouse drag (10 Hz inside) and expire stale ghosts.
    call EEM_fnc_liveTick;
    call EEM_fnc_liveSweep;
    // Toasts: what other authors did (K4, coalesced per author per 2 s) and what
    // content this client is missing (K2). Both return at once when idle.
    call EEM_fnc_activityFlush;
    // A group announced by a peer that no unit adopted is created here after 3 s.
    call EEM_fnc_groupSweep;
    call EEM_fnc_missingNotify;
    // 0.4.9: heartbeat, the 1 Hz mirror for an Eden preview, and the verify after a resume.
    call EEM_fnc_previewTick;
