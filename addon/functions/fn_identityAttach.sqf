    // Put this client's identity on a session.join / session.create frame.
    //   [_map, sessionId] call EEM_fnc_identityAttach   ->  true if a resume token was attached
    // name         EEM_displayName, else the profile name (EEM_fnc_myName)
    // color        EEM_myColor when set ('#rrggbb'; the server validates it)
    // resumeToken  only when issued for this session and this clientId (resumeStore), by this server (resumeAt)
    // idToken      the server's identity secret, "" to ask for one; nothing to a server
    //              that answered without announcing "identity" (fn_idSecret)
    params [["_m", createHashMap, [createHashMap]], ["_sid", "", [""]]];
    _m set ["name", call EEM_fnc_myName];
    ["attach", _m] call EEM_fnc_idSecret;
    private _col = missionNamespace getVariable ["EEM_myColor", []];
    // A legacy [r,g,b] colour from an old profile is passed through untouched.
    if (_col isEqualType []) then { if ((count _col) == 3) then { _m set ["color", _col]; }; };
    if (_col isEqualType "") then { if (_col != "") then { _m set ["color", ([_col] call EEM_fnc_colorToHex)]; }; };
    private _tok = missionNamespace getVariable ["EEM_resumeToken", ""];
    private _ts = missionNamespace getVariable ["EEM_resumeSid", ""];
    private _tc = missionNamespace getVariable ["EEM_resumeCid", ""];
    private _cid = missionNamespace getVariable ["EEM_clientId", ""];
    if !(_tok isEqualType "") exitWith { false };
    if (_tok == "") exitWith { false };
    if ((_sid == "") || {_ts != _sid} || {_cid == ""} || {_tc != _cid}) exitWith {
        // Not this token's session: clear it in the extension too, so a replayed join
        // does not carry it.
        if (_sid != "") then { ["EEM", "resume", [""]] call EEM_fnc_extCall; };
        false
    };
    if (!(["ok", _tok] call EEM_fnc_resumeAt)) exitWith {
        // Same session id on another server: the seat is not there, and the token would be given away.
        ["EEM", "resume", [""]] call EEM_fnc_extCall;
        diag_log text format ["[EEM] identityAttach: the resume token of session %1 came from another server, not sent", _sid];
        false
    };
    _m set ["resumeToken", _tok];
    true
