    // Build the session.join frame; the only place it is assembled.
    //   [sessionId, code, password, since] call EEM_fnc_joinMsg  ->  HashMap
    // `world` lets the server refuse a joiner on the wrong terrain before admitting it.
    // worldCheck on the answering session.state is the fallback for a server that
    // ignores it. The caller adds identity (fn_identityAttach) and encodes.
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
