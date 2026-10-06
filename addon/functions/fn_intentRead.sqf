    // The launcher's launch intent, read ONCE per game process.
    //
    //   [] call EEM_fnc_intentRead  ->  HashMap (empty when there is none)
    //
    // The launcher writes %LOCALAPPDATA%\EEM\intents\<profile>.json (profile = the -name it
    // gives Arma; default.json without -name) before it starts Arma. The extension gets
    // profileName so two instances on one PC each read their own file:
    //   {"v":1,"role":"host"|"join","serverUrl":"ws://host:port","sessionId":"sess_x"|"code":"ABC123",
    //    "password":"","name":"Alice","color":"#33ccff","world":"Stratis","autoEden":true,
    //    "title":"","visibility":"public","maxPlayers":8}
    // The extension ("intent") validates size and freshness and DELETES the file, so
    // a crashed run cannot replay it. Every field is checked again here; a field
    // that fails is dropped, the rest is kept. The result lives in uiNamespace
    // (EEM_intent), which survives the main menu -> Eden mission change.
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
        uiNamespace setVariable ["EEM_intentPending", true];
    };
    _out
