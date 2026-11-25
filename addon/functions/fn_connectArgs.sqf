    // The identity a transport connect may carry.
    //   [sessionId, clientId] call EEM_fnc_connectArgs  ->  [sessionId, clientId]
    // "default" is not a session (the server answers unknown-session), so it becomes
    // listen mode (""). An empty clientId becomes this process's id: the server
    // refuses a join without one.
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
