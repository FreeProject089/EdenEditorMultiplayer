    // The pump: capture, transport poll, inbox drain and presence, one unscheduled slice per frame.
    //   [] call EEM_fnc_pump  ->  true (false outside Eden)
    // It must have a single unscheduled caller: a scheduled captureDiff can be suspended between
    // reading and writing the baseline, overwrite an apply's refresh, and re-emit a remote entity
    // as a local create.
    if (!is3DEN) exitWith {
        // During an Eden preview EEM is passive; a frame handler that survives into it does nothing.
        if (!((uiNamespace getVariable ["EEM_pumpOutLogged", false]) isEqualTo true)) then {
            uiNamespace setVariable ["EEM_pumpOutLogged", true];
            diag_log "[EEM] preview: the pump fired outside Eden (preview mission), passive until Eden is back";
            "EEM" callExtension ["preview.state", ["1"]];
            uiNamespace setVariable ["EEM_extPreview", true];
        };
        false
    };
    uiNamespace setVariable ["EEM_pumpOutLogged", false];
    // One time stamp per step boundary for fn_perfFrame (docs/dev/diagnostics.md, "Performance").
    private _pumpStamps = [diag_tickTime];
    // Entity capture first: without it nothing placed or edited locally is ever sent.
    call EEM_fnc_captureTick;
    _pumpStamps pushBack diag_tickTime;
    call EEM_fnc_missionPoll;
    _pumpStamps pushBack diag_tickTime;
    // Mod bridges (tier 3 sheets): export, chunk and send a mod's own state; paced inside.
    ["tick"] call EEM_fnc_compatBridge;
    _pumpStamps pushBack diag_tickTime;
    call EEM_fnc_netPollTick;
    _pumpStamps pushBack diag_tickTime;
    call EEM_fnc_drainInbox;
    // A join that waits for the server's proof leaves here when none came in time.
    ["tick"] call EEM_fnc_seatProof;
    // Entities on ground a terrain import changed: back to their shared position (a few ms a frame).
    ["tick"] call EEM_fnc_reground;
    _pumpStamps pushBack diag_tickTime;
    _pumpStamps pushBack diag_tickTime;
    // Automatic verify / heal / terrain follow: convergence without a click.
    call EEM_fnc_syncWatch;
    _pumpStamps pushBack diag_tickTime;
    // Presence: at most 4 Hz, and only on change (fn_presenceTick decides).
    if (diag_tickTime - (missionNamespace getVariable ["EEM_lastPresence", 0]) > 0.25) then {
        missionNamespace setVariable ["EEM_lastPresence", diag_tickTime];
        if (missionNamespace getVariable ["EEM_joined", false]) then { call EEM_fnc_presenceTick; };
    };
    _pumpStamps pushBack diag_tickTime;
    call EEM_fnc_liveTick;
    _pumpStamps pushBack diag_tickTime;
    call EEM_fnc_memberFollowTick;
    _pumpStamps pushBack diag_tickTime;
    call EEM_fnc_liveSweep;
    _pumpStamps pushBack diag_tickTime;
    call EEM_fnc_activityFlush;
    _pumpStamps pushBack diag_tickTime;
    call EEM_fnc_groupSweep;
    _pumpStamps pushBack diag_tickTime;
    call EEM_fnc_missingNotify;
    _pumpStamps pushBack diag_tickTime;
    // Changes the other editors do not get (unsynced record): tidy-up and one notice per burst, 2 Hz.
    call EEM_fnc_unsyncedTick;
    _pumpStamps pushBack diag_tickTime;
    call EEM_fnc_previewTick;
    _pumpStamps pushBack diag_tickTime;
    call EEM_fnc_launchWatch;
    _pumpStamps pushBack diag_tickTime;
    // Hosting state for the dock (server, tunnel, addresses): paced inside, 1 s at most.
    ["poll"] call EEM_fnc_hostingState;
    _pumpStamps pushBack diag_tickTime;
    // Last, after every sync step: a fault in the measuring cannot stop one.
    _pumpStamps call EEM_fnc_perfFrame;
