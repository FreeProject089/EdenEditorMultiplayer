    // Keep the resume token the server issued to this client.
    //   [session.created | session.state message] call EEM_fnc_resumeStore  ->  true if a token was kept
    // Read from resumeToken or you.resumeToken. Bound to the (session, clientId) pair it was
    // issued for, and to the server it came from (fn_resumeAt); identityAttach only sends it there. The extension gets it too, since it
    // rejoins by itself after a dropped socket. Never logged: it is a credential.
    params [["_m", createHashMap, [createHashMap]]];
    private _tok = _m getOrDefault ["resumeToken", ""];
    private _you = _m getOrDefault ["you", createHashMap];
    if (_you isEqualType createHashMap) then {
        private _t2 = _you getOrDefault ["resumeToken", ""];
        if (_t2 isEqualType "") then { if (_t2 != "") then { _tok = _t2; }; };
    };
    if !(_tok isEqualType "") exitWith { false };
    if (_tok == "") exitWith { false };
    private _sid = _m getOrDefault ["sessionId", ""];
    if !(_sid isEqualType "") then { _sid = ""; };
    if (_sid == "") then { _sid = missionNamespace getVariable ["EEM_sessionId", ""]; };
    missionNamespace setVariable ["EEM_resumeToken", _tok];
    missionNamespace setVariable ["EEM_resumeSid", _sid];
    missionNamespace setVariable ["EEM_resumeCid", missionNamespace getVariable ["EEM_clientId", ""]];
    private _from = uiNamespace getVariable ["EEM_connUrl", ""];
    if (_from isEqualType "") then { ["set", _tok, _from] call EEM_fnc_resumeAt; };
    ["EEM", "resume", [_tok]] call EEM_fnc_extCall;
    diag_log text format ["[EEM] resume token kept for session %1 (not logged)", _sid];
    true
