    // Put this client identity on a session.join / session.create frame.
    //
    //   [_map, sessionId] call EEM_fnc_identityAttach   ->  true if a resume token was attached
    //
    // name   EEM_displayName, else the profile name (EEM_fnc_myName)
    // color  EEM_myColor, when set ('#rrggbb', K6; the server validates it)
    // resumeToken  only when the stored token was issued for THIS session and THIS
    //              clientId (see resumeStore). A first join has none, and that is fine.
    params [["_m", createHashMap, [createHashMap]], ["_sid", "", [""]]];
    _m set ["name", call EEM_fnc_myName];
    private _col = missionNamespace getVariable ["EEM_myColor", []];
    // K6: a string colour is sent as '#rrggbb'. A legacy [r,g,b] value (a profile
    // from an older build, before preInit converts it) is passed through untouched.
    if (_col isEqualType []) then { if ((count _col) == 3) then { _m set ["color", _col]; }; };
    if (_col isEqualType "") then { if (_col != "") then { _m set ["color", ([_col] call EEM_fnc_colorToHex)]; }; };
    private _tok = missionNamespace getVariable ["EEM_resumeToken", ""];
    private _ts = missionNamespace getVariable ["EEM_resumeSid", ""];
    private _tc = missionNamespace getVariable ["EEM_resumeCid", ""];
    private _cid = missionNamespace getVariable ["EEM_clientId", ""];
    if !(_tok isEqualType "") exitWith { false };
    if (_tok == "") exitWith { false };
    if ((_sid == "") || {_ts != _sid} || {_cid == ""} || {_tc != _cid}) exitWith {
        // Joining a session this token was not issued for: the extension must not
        // splice it into a replayed join either (an empty token clears it there).
        if (_sid != "") then { ["EEM", "resume", [""]] call EEM_fnc_extCall; };
        false
    };
    _m set ["resumeToken", _tok];
    true
