    // The launcher's launch intent, read once per game process.
    //   [] call EEM_fnc_intentRead  ->  HashMap (empty when there is none)
    // File: %LOCALAPPDATA%\EEM\intents\<profile>.json (AGENTS.md §4.25). The extension checks size
    // and age and deletes it on read, so a crashed run cannot replay it. The result lives in
    // uiNamespace, which survives the main menu -> Eden mission change.
    if (uiNamespace getVariable ["EEM_intentRead", false]) exitWith {
        uiNamespace getVariable ["EEM_intent", createHashMap]
    };
    uiNamespace setVariable ["EEM_intentRead", true];
    uiNamespace setVariable ["EEM_intent", createHashMap];
    private _r = "EEM" callExtension ["intent", [profileName]];
    private _raw = "";
    if (_r isEqualType []) then {
        if ((count _r) > 0) then { _raw = _r select 0; };
    };
    if (!(_raw isEqualType "")) then { _raw = ""; };
    if (_raw == "") exitWith {
        diag_log "[EEM] intent: none (the game was not started by the launcher with a session)";
        createHashMap
    };
    private _out = [_raw] call EEM_fnc_intentParse;
    if ((count _out) > 0) then {
        uiNamespace setVariable ["EEM_intent", _out];
        ["take", _out] call EEM_fnc_intentSeat;
        uiNamespace setVariable ["EEM_intentPending", true];
        uiNamespace setVariable ["EEM_intentStage", ""];
    };
    _out
