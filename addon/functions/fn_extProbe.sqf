    // Learn whether the extension is loaded. Called on user actions only, never on a
    // timer, so a blocked extension is not hammered.
    // Skipped when connected: a "poll" would eat frames the pump has not read yet.
    if (missionNamespace getVariable ["EEM_connected", false]) exitWith {
        missionNamespace getVariable ["EEM_extState", "ok"]
    };
    private _r = "EEM" callExtension ["poll", ["0"]];
    [_r] call EEM_fnc_extState
