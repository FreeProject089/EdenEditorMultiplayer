    // "Sync check" (dock, Settings): a summary of what this client sees and exchanges,
    // for a multiplayer problem that cannot be located by looking at the scene.
    //
    //   call EEM_fnc_syncCheck      -> the lines (array of strings)
    //
    // It prints, to the RPT (one "[EEM] syncCheck:" line each), to the clipboard and as one
    // line in the dock footer:
    //   * the state of this client: connected, joined, session, branch, code gate, detached;
    //   * WHO I SEE: every member of the last presence.state, how many frames came from them
    //     and how long ago the last one arrived (a member that is in the session but absent
    //     here is a one-way presence);
    //   * what I SENT: presence frames (count, age), the last op (type, key, age);
    //   * what I RECEIVED: the last op from somebody else (type, key, author, age).
    // Nothing here changes any state.
    private _lines = [];
    private _now = diag_tickTime;
    private _s = "";
    private _ver = getText (configFile >> "CfgPatches" >> "EEM" >> "versionStr");
    _s = format ["EEM %1 | arma %2 | profile %3 | server %4", _ver, version, profileName, missionNamespace getVariable ["EEM_menuUrl", "?"]];
    _lines pushBack _s;
    private _joined = (missionNamespace getVariable ["EEM_joined", false]) isEqualTo true;
    private _conn = (missionNamespace getVariable ["EEM_connected", false]) isEqualTo true;
    private _det = (missionNamespace getVariable ["EEM_detached", false]) isEqualTo true;
    private _code = (missionNamespace getVariable ["EEM_allowInit", false]) isEqualTo true;
    _s = format ["me: %1 id=%2 connected=%3 joined=%4 detached=%5 session=%6 branch=%7 rev=%8 codeSync=%9",
        call EEM_fnc_myName,
        missionNamespace getVariable ["EEM_clientId", "?"],
        _conn, _joined, _det,
        missionNamespace getVariable ["EEM_sessionId", "-"],
        missionNamespace getVariable ["EEM_branch", "main"],
        missionNamespace getVariable ["EEM_lastApplied", 0],
        _code];
    _lines pushBack _s;
    _s = format ["draw: showPeers=%1 activeOnly=%2 drawing=%3 peer(s)",
        missionNamespace getVariable ["EEM_showPeers", true],
        missionNamespace getVariable ["EEM_presenceActiveOnly", false],
        count (missionNamespace getVariable ["EEM_peerDraw", createHashMap])];
    _lines pushBack _s;

    // Who I see.
    private _rx = missionNamespace getVariable ["EEM_presRx", createHashMap];
    private _rxAt = missionNamespace getVariable ["EEM_presRxAt", -1];
    private _seen = count _rx;
    if (_rxAt < 0) then {
        _lines pushBack "see: no presence.state received yet (nobody else in the session, or the server does not reach this client)";
    } else {
        _s = format ["see: %1 member(s), last presence.state %2 s ago", _seen, round (_now - _rxAt)];
        _lines pushBack _s;
        {
            private _r = _y;
            if ((count _r) >= 5) then {
                _s = format ["  %1 branch=%2 frames=%3 last=%4 s ago", _r select 0, _r select 1, _r select 3, round (_now - (_r select 2))];
                _lines pushBack _s;
            };
        } forEach _rx;
    };

    // What I sent.
    private _txAt = missionNamespace getVariable ["EEM_presTxAt", -1];
    if (_txAt < 0) then {
        _s = format ["sent presence: none yet (joined=%1)", _joined];
    } else {
        _s = format ["sent presence: %1 frame(s), last %2 s ago", missionNamespace getVariable ["EEM_presTxCount", 0], round (_now - _txAt)];
    };
    _lines pushBack _s;
    private _otx = missionNamespace getVariable ["EEM_lastOpTx", []];
    if ((count _otx) >= 3) then {
        _s = format ["sent op: %1 %2 %3 s ago", _otx select 1, _otx select 2, round (_now - (_otx select 0))];
    } else {
        _s = "sent op: none yet";
    };
    _lines pushBack _s;

    // What I received.
    private _orx = missionNamespace getVariable ["EEM_lastOpRx", []];
    if ((count _orx) >= 5) then {
        private _who = (missionNamespace getVariable ["EEM_peerNames", createHashMap]) getOrDefault [_orx select 3, _orx select 3];
        _s = format ["received op: %1 %2 rev=%3 from %4 %5 s ago", _orx select 1, _orx select 4, _orx select 2, _who, round (_now - (_orx select 0))];
    } else {
        _s = "received op: none from other members yet";
    };
    _lines pushBack _s;

    {
        diag_log text format ["[EEM] syncCheck: %1", _x];
    } forEach _lines;
    private _nl = toString [10];
    copyToClipboard (_lines joinString _nl);
    // The footer gets the short form.
    private _short = "";
    if (_rxAt < 0) then {
        _short = format ["Sync check: sees nobody (no presence received). Sent %1 presence frame(s). Details on the clipboard", missionNamespace getVariable ["EEM_presTxCount", 0]];
    } else {
        _short = format ["Sync check: sees %1 member(s), sent %2 presence frame(s). Details on the clipboard", _seen, missionNamespace getVariable ["EEM_presTxCount", 0]];
    };
    [_short, 0] call EEM_fnc_dockNote;
    _lines
