    // Contract C3: fn_dispatchMsg calls this for EVERY decoded server message,
    //
    //     if (!isNil "EEM_fnc_panelTap") then { [_msg] call EEM_fnc_panelTap; };
    //
    // so it runs on the hot path (presence at 2 Hz per peer, every op) and has to
    // cost close to nothing. Three rules follow:
    //   * the first thing after the two state updates is "is a panel open and
    //     ready?", and the answer is usually no, which returns immediately;
    //   * high-rate kinds only set a timestamp; a pump in fn_panelInit turns that
    //     into at most two "dirty" pushes a second, and the page re-queries what
    //     it is showing. Nothing is serialised per message;
    //   * only ui.result, session.created and error are forwarded as content.
    //
    // The two updates before the panel check are NOT panel work. They keep
    // addon state right even when the window is closed:
    //   session.created / session.state   which session this client is in. Set
    //                                     here, on the server's word, so a join
    //                                     that was refused never leaves the
    //                                     client believing it is in a room.
    params [["_m", createHashMap, [createHashMap]]];
    private _kind = _m getOrDefault ["kind", ""];
    if (_kind == "") exitWith { false };

    if ((_kind == "session.state") || {_kind == "snapshot.state"} || {_kind == "session.created"}) then {
        private _sid = _m getOrDefault ["sessionId", ""];
        if (_sid isEqualType "") then {
            if (_sid != "") then {
                missionNamespace setVariable ["EEM_sessionId", _sid];
                missionNamespace setVariable ["EEM_menuSession", _sid];
                missionNamespace setVariable ["EEM_listening", false];
            };
        };
    };

    private _ctrl = uiNamespace getVariable ["EEM_panelCtrl", controlNull];
    if (isNull _ctrl) exitWith { false };
    if (!(uiNamespace getVariable ["EEM_panelReady", false])) exitWith { false };

    if (_kind == "ui.result") exitWith {
        ["ui.result", _m] call EEM_fnc_panelPush;
        true
    };
    if (_kind == "session.created") exitWith {
        private _c = createHashMapFromArray [["sessionId", _m getOrDefault ["sessionId", ""]], ["code", _m getOrDefault ["code", ""]]];
        ["session.created", _c] call EEM_fnc_panelPush;
        uiNamespace setVariable ["EEM_panelDirtyAt", diag_tickTime];
        true
    };
    if ((_kind == "error") || {_kind == "join.refused"}) exitWith {
        private _e = createHashMapFromArray [["code", _m getOrDefault ["code", "?"]], ["detail", _m getOrDefault ["detail", ""]]];
        ["server.error", _e] call EEM_fnc_panelPush;
        true
    };

    private _dirty = false;
    if ((_kind == "session.state") || {_kind == "presence.state"} || {_kind == "lock.state"} || {_kind == "op.broadcast"}) then { _dirty = true; };
    if ((_kind find "branch.") == 0) then { _dirty = true; };
    if ((_kind find "snapshot.") == 0) then { _dirty = true; };
    if (_dirty) then {
        uiNamespace setVariable ["EEM_panelDirtyAt", diag_tickTime];
    };
    _dirty
