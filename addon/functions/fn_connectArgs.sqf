    // The identity a transport connect may carry.
    //
    //   [sessionId, clientId] call EEM_fnc_connectArgs  ->  [sessionId, clientId]
    //
    // "" or "default" as a session id means LISTEN mode (""): "default" is not a session
    // (measured 2026-10-06: connecting with it made the server answer join-missing-ids /
    // unknown-session). An empty or non-string clientId becomes this process's id
    // (fn_clientId): the server refuses a join without one. Pure apart from the log lines.
    params [["_sid", "", [""]], ["_cid", "", [""]]];
    if (_sid == "default") then {
        diag_log "[EEM] connectArgs: session id 'default' refused, listen mode";
        _sid = "";
    };
    if (_cid == "") then {
        _cid = call EEM_fnc_clientId;
        diag_log text format ["[EEM] connectArgs: empty clientId replaced by this process id %1", _cid];
    };
    [_sid, _cid]
