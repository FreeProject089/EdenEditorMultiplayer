    // The pump: capture, transport poll, inbox drain and presence, one unscheduled slice per frame.
    // It must have a single unscheduled caller: a scheduled captureDiff can be suspended between
    // reading and writing the baseline, overwrite an apply's refresh, and re-emit a remote entity
    // as a local create.
    if (!is3DEN) exitWith {
        // During an Eden preview EEM is passive; a frame handler that survives into it does nothing.
        if (!((uiNamespace getVariable ["EEM_pumpOutLogged", false]) isEqualTo true)) then {
            uiNamespace setVariable ["EEM_pumpOutLogged", true];
            diag_log "[EEM] preview: the pump fired outside Eden (preview mission), passive until Eden is back";
        };
        false
    };
    uiNamespace setVariable ["EEM_pumpOutLogged", false];
    call EEM_fnc_missionPoll;
    call EEM_fnc_netPollTick;
    call EEM_fnc_drainInbox;
    // Presence: at most 4 Hz, and only on change (fn_presenceTick decides).
    if (diag_tickTime - (missionNamespace getVariable ["EEM_lastPresence", 0]) > 0.25) then {
        missionNamespace setVariable ["EEM_lastPresence", diag_tickTime];
        if (missionNamespace getVariable ["EEM_joined", false]) then { call EEM_fnc_presenceTick; };
    };
    call EEM_fnc_liveTick;
    call EEM_fnc_liveSweep;
    call EEM_fnc_activityFlush;
    call EEM_fnc_groupSweep;
    call EEM_fnc_missingNotify;
    call EEM_fnc_previewTick;
    call EEM_fnc_launchWatch;
