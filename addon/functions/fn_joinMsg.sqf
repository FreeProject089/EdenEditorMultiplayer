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
    // The creator token of this session on this server, when this PC holds one (session.created,
    // session.imported, or the app's launch order through fn_intentSeat): a public session that was
    // imported waits for the joiner holding it, who becomes its host. Never logged; the extension's
    // traffic log masks it (logRedact).
    private _ctk = "";
    if (_sid != "") then { _ctk = ["for", _sid] call EEM_fnc_creatorToken; };
    if (_ctk != "") then { _m set ["creatorToken", _ctk]; };
    // An invite pasted in Join by invite or the main menu's code box (fn_allow "pend"): it opens a
    // session or server that lets in listed people only. It needs an identity, so fn_idSecret puts
    // an idToken on this frame whatever it knows of the server ("" makes a new person). Never logged.
    private _inv = ["next"] call EEM_fnc_allow;
    if (_inv != "") then { _m set ["invite", _inv]; };
    // A join is pending: an `unknown-session` or `banned` in the next 30 s answers it
    // (fn_sessionRefused). Every join frame is built here, so every join path is covered.
    if ((_sid != "") || {_code != ""}) then { missionNamespace setVariable ["EEM_joinAsk", [_sid, diag_tickTime]]; };
    _m
