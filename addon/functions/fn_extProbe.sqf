    // Ask the extension for nothing, to learn whether it is loaded. Only ever
    // called on a user action (panel open, Connect): never on a timer, so a
    // blocked extension is not hammered every few seconds.
    //
    // "poll" is harmless when not connected (the inbox is empty and the call
    // ignores its argument); when connected it is skipped, because a poll would
    // eat frames the pump has not read yet.
    if (missionNamespace getVariable ["EEM_connected", false]) exitWith {
        missionNamespace getVariable ["EEM_extState", "ok"]
    };
    private _r = "EEM" callExtension ["poll", ["0"]];
    [_r] call EEM_fnc_extState
