    // Picks up a launch order written while Eden is already open (the app's Retry, or "Join
    // from the open Eden"). On the main menu fn_mainButton reads new orders the same way.
    //   [] spawn EEM_fnc_intentPoll   (init3DEN starts it, one copy per game process)
    if (!hasInterface) exitWith { diag_log "[EEM] intentPoll: no interface"; };
    // A heartbeat rather than a flag: an Eden restart kills this script, a flag would stay set.
    private _beat = uiNamespace getVariable ["EEM_intentPollBeat", -100];
    if ((diag_tickTime - _beat) < 15) exitWith { diag_log "[EEM] intentPoll: already running"; };
    diag_log "[EEM] intentPoll: watching for a launch order (every 5 s)";
    private _r = [];
    private _raw = "";
    private _out = createHashMap;
    while { true } do {
        uiNamespace setVariable ["EEM_intentPollBeat", diag_tickTime];
        uiSleep 5;
        // Not gated on EEM_intentPending: an "ask" outcome keeps the intent pending, and Retry
        // must still be picked up then.
        _r = "EEM" callExtension ["intent", [profileName]];
        _raw = "";
        if (_r isEqualType []) then { if ((count _r) > 0) then { _raw = _r select 0; }; };
        if (!(_raw isEqualType "")) then { _raw = ""; };
        if (_raw != "") then {
            _out = [_raw] call EEM_fnc_intentParse;
            if ((count _out) > 0) then {
                uiNamespace setVariable ["EEM_intent", _out];
                ["take", _out] call EEM_fnc_intentSeat;
                uiNamespace setVariable ["EEM_intentPending", true];
                uiNamespace setVariable ["EEM_intentStage", ""];
                uiNamespace setVariable ["EEM_lwEdenAt", -1];
                uiNamespace setVariable ["EEM_worldSwitchTries", 0];
                diag_log "[EEM] intentPoll: a new launch order arrived while Eden is open, applying it";
                [] spawn EEM_fnc_intentApply;
            };
        };
    };
