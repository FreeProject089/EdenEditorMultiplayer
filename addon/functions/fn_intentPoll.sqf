    // Picks up a launch order that arrives while Eden is ALREADY open.
    //
    //   [] spawn EEM_fnc_intentPoll        (scheduled; init3DEN starts it, once per game process)
    //
    // The launcher's "Retry" (and "Join from the open Eden") writes the same order file the
    // game reads at start. The game reads it once at start (EEM_fnc_intentRead), so without
    // this a running Eden would never see it. Every 5 s, and only while no order is pending,
    // the extension is asked for the profile's file; it deletes the file when it hands it over.
    // The order is validated by EEM_fnc_intentParse like the first one, then applied.
    if (!hasInterface) exitWith { diag_log "[EEM] intentPoll: no interface"; };
    // A heartbeat, not a flag: an Eden restart (terrain switch) kills this script, and a flag
    // would stay true forever. A fresh beat (< 15 s) means another copy is alive.
    private _beat = uiNamespace getVariable ["EEM_intentPollBeat", -100];
    if ((diag_tickTime - _beat) < 15) exitWith { diag_log "[EEM] intentPoll: already running"; };
    diag_log "[EEM] intentPoll: watching for a launch order (every 5 s)";
    private _r = [];
    private _raw = "";
    private _out = createHashMap;
    while { true } do {
        uiNamespace setVariable ["EEM_intentPollBeat", diag_tickTime];
        sleep 5;
        // Not gated on EEM_intentPending: an 'ask' outcome keeps the intent pending on purpose,
        // and the launcher's Retry must still be picked up then.
        if (true) then {
            _r = "EEM" callExtension ["intent", [profileName]];
            _raw = "";
            if (_r isEqualType []) then { if ((count _r) > 0) then { _raw = _r select 0; }; };
            if (!(_raw isEqualType "")) then { _raw = ""; };
            if (_raw != "") then {
                _out = [_raw] call EEM_fnc_intentParse;
                if ((count _out) > 0) then {
                    uiNamespace setVariable ["EEM_intent", _out];
                    uiNamespace setVariable ["EEM_intentPending", true];
                    uiNamespace setVariable ["EEM_worldSwitchTries", 0];
                    diag_log "[EEM] intentPoll: a new launch order arrived while Eden is open, applying it";
                    [] spawn EEM_fnc_intentApply;
                };
            };
        };
    };
