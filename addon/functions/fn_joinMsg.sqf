    // Build the session.join frame, the ONE place it is assembled (K1).
    //
    //   [sessionId, code, password, since] call EEM_fnc_joinMsg  ->  HashMap
    //
    // It always carries `world` (this Eden's worldName) so the server refuses a
    // joiner on the wrong terrain BEFORE admitting it: no slot held, no presence,
    // no state or ops sent to a client that will only leave again. worldCheck on
    // the answering session.state stays as the second line of defence (an older
    // server that ignores `world`). sessionId / code / password are set only when
    // non-empty. The caller adds identity (fn_identityAttach) and encodes.
    params [["_sid", "", [""]], ["_code", "", [""]], ["_pass", "", [""]], ["_since", 0, [0]]];
    private _m = createHashMapFromArray [
        ["v", 1], ["kind", "session.join"],
        ["clientId", missionNamespace getVariable ["EEM_clientId", ""]],
        ["name", (call EEM_fnc_myName)],
        ["eemVersion", missionNamespace getVariable ["EEM_eemVersion", "0.0.0"]],
        ["armaVersion", missionNamespace getVariable ["EEM_armaVersion", "0.0.0"]],
        ["caps", ["frag"]], ["since", _since], ["world", worldName]
    ];
    if (_sid != "") then { _m set ["sessionId", _sid]; };
    if (_code != "") then { _m set ["code", _code]; };
    if (_pass != "") then { _m set ["password", _pass]; };
    _m
