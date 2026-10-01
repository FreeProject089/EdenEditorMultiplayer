    // Keep the per-client resume secret the server issued.
    //
    //   [session.created | session.state message] call EEM_fnc_resumeStore  ->  true if a token was kept
    //
    // The token arrives in session.created.resumeToken and in
    // session.state.you.resumeToken, on the handshake frames only. It is bound
    // to the (session, clientId) pair it was issued for: identityAttach sends it
    // only to that pair, so a token can never travel to another session or
    // survive a change of clientId. It is handed to the extension too, which
    // rejoins by itself after a dropped socket and would otherwise present the
    // (token-less) first join. NEVER logged: it is a credential.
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
    ["EEM", "resume", [_tok]] call EEM_fnc_extCall;
    diag_log text format ["[EEM] resume token kept for session %1 (not logged)", _sid];
    true
