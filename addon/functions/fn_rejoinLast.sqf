    // Rejoin the last session (dock Rejoin, EEM menu, Connect while not in a session).
    //   [source] call EEM_fnc_rejoinLast  ->  true when a join was sent
    // The socket is reused when it points at the same server: a fresh connect would drop the slot.
    // This process's resume token is put back when it matches the session and clientId, so a host
    // slot or a password session is re-entered without asking; otherwise it is a normal join.
    params [["_src", "dock", [""]]];
    private _ls = [] call EEM_fnc_lastSession;
    private _sid = _ls getOrDefault ["sid", ""];
    private _url = _ls getOrDefault ["url", ""];
    private _title = _ls getOrDefault ["title", ""];
    private _r = uiNamespace getVariable ["EEM_resume", createHashMap];
    private _cid = call EEM_fnc_clientId;
    private _bf = missionNamespace getVariable ["EEM_baselineFor", ""];
    private _cur = missionNamespace getVariable ["EEM_sessionId", ""];
    private _msg = "";
    private _was = missionNamespace getVariable ["EEM_menuUrl", ""];
    private _reuse = false;
    if (_sid == "") exitWith {
        diag_log text format ["[EEM] rejoin (%1): no last session known", _src];
        [(["msg.rejoinNone"] call EEM_fnc_tr), 1] call EEM_fnc_menuSay;
        false
    };
    // A record kept by an older version can carry a route (/v1/health): same cleaning as everywhere.
    _url = [_url] call EEM_fnc_urlNormal;
    if (_url == "") then { _url = [] call EEM_fnc_serverUrl; };
    if (!(_r isEqualType createHashMap)) then { _r = createHashMap; };
    if (((_r getOrDefault ["tokSid", ""]) isEqualTo _sid) && {((_r getOrDefault ["tokCid", ""]) isEqualTo _cid)} && {((missionNamespace getVariable ["EEM_resumeToken", ""]) isEqualTo "")}) then {
        missionNamespace setVariable ["EEM_resumeToken", _r getOrDefault ["tok", ""]];
        missionNamespace setVariable ["EEM_resumeSid", _sid];
        missionNamespace setVariable ["EEM_resumeCid", _cid];
        diag_log "[EEM] rejoin: resume token of this game process put back (not logged)";
    };
    // The watermark and identity belong to another session: start clean, as a session switch does.
    if ((_bf != "") && {(_bf != _sid)} && {(_cur != _sid)}) then {
        diag_log text format ["[EEM] rejoin: state belongs to %1, reset before joining %2", _bf, _sid];
        ["session"] call EEM_fnc_resetSessionState;
    };
    // A record for another server needs a new connection, not the current socket.
    _reuse = (_was isEqualTo _url);
    missionNamespace setVariable ["EEM_menuUrl", _url];
    missionNamespace setVariable ["EEM_menuSession", _sid];
    missionNamespace setVariable ["EEM_clientId", _cid];
    diag_log text format ["[EEM] rejoin (%1): session=%2 from=%3 token=%4 lastApplied=%5 reuseSocket=%6", _src, _sid, _ls getOrDefault ["from", ""], _ls getOrDefault ["token", false], missionNamespace getVariable ["EEM_lastApplied", 0], _reuse];
    [_url, _sid, _cid, (call EEM_fnc_myName), _reuse] call EEM_fnc_netConnect;
    if (_title == "") then { _title = _sid; };
    _msg = format [(["msg.rejoining"] call EEM_fnc_tr), _title];
    [_msg, 0] call EEM_fnc_menuSay;
    true
