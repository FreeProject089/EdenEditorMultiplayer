    // One click back into the last session: "Rejoin" in the dock, the EEM menu, and Connect
    // while not in a session.
    //
    //   [source] call EEM_fnc_rejoinLast  ->  true when a join was sent
    //
    // The socket is KEPT when the extension still has one to the same server (netConnect reuse mode): the server
    // takes a second join on the connection that holds the slot, and a connect would only drop
    // it. The resume token of this game process is put back when it belongs to this session and
    // this clientId, so a host slot is re-entered and a password session asks for nothing.
    // Without the token (another game, a profile record) the server decides like for any join.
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
    // The socket the extension holds is only the right one when it points at THIS server: a
    // profile record of another server must open a new connection (connect), not reuse it.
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
