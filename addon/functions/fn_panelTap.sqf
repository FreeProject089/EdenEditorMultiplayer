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
    //   * only ui.result, session.created, error, the merge verdict and the git confirmations are forwarded as content.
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
    // The request id the server echoed (empty on frames that are not direct replies).
    private _rq = _m getOrDefault ["reqId", ""];
    if !(_rq isEqualType "") then { _rq = ""; };

    // The native EEM UI (dock) listens to the same frames: sessions list, invite code, merge
    // verdict. It does its own cheap filtering and does not need the web panel to be open.
    if (!isNil "EEM_fnc_dockTap") then { [_m] call EEM_fnc_dockTap; };

    if ((_kind == "session.state") || {_kind == "snapshot.state"} || {_kind == "session.created"}) then {
        private _sid = _m getOrDefault ["sessionId", ""];
        if (_sid isEqualType "") then {
            if (_sid != "") then {
                missionNamespace setVariable ["EEM_sessionId", _sid];
                missionNamespace setVariable ["EEM_menuSession", _sid];
                missionNamespace setVariable ["EEM_listening", false];
                // The code of a session this client CREATED, bound to that session: the panel
                // offers it as "copy join code" and never shows it for another session.
                if (_kind == "session.created") then {
                    missionNamespace setVariable ["EEM_joinCode", _m getOrDefault ["code", ""]];
                    missionNamespace setVariable ["EEM_joinCodeSid", _sid];
                };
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
        private _c = createHashMapFromArray [["sessionId", _m getOrDefault ["sessionId", ""]], ["code", _m getOrDefault ["code", ""]], ["reqId", _rq]];
        ["session.created", _c] call EEM_fnc_panelPush;
        uiNamespace setVariable ["EEM_panelDirtyAt", diag_tickTime];
        true
    };
    if ((_kind == "error") || {_kind == "join.refused"}) exitWith {
        private _e = createHashMapFromArray [["code", _m getOrDefault ["code", "?"]], ["detail", _m getOrDefault ["detail", ""]], ["reqId", _rq]];
        ["server.error", _e] call EEM_fnc_panelPush;
        true
    };

    // The outcome of a merge. fn_actBranchMerge only SENT the request and answered
    // "requested"; the verdict is these two frames, and the page waits for it on the
    // merge.result channel (it used to show "merged" at once, then never learn that the
    // server had refused). Conflicts are capped: the page lists at most 40.
    if ((_kind == "branch.merged") || {_kind == "branch.mergeFailed"}) then {
        private _mok = (_kind == "branch.merged");
        private _mcf = _m getOrDefault ["conflicts", []];
        if !(_mcf isEqualType []) then { _mcf = []; };
        if ((count _mcf) > 50) then { _mcf = _mcf select [0, 50]; };
        private _mr = createHashMapFromArray [["ok", _mok], ["from", _m getOrDefault ["from", (_m getOrDefault ["branch", ""])]], ["into", _m getOrDefault ["into", "main"]], ["strategy", _m getOrDefault ["strategy", "fail"]], ["merged", _m getOrDefault ["applied", 0]], ["conflicts", _mcf], ["reqId", _rq]];
        ["merge.result", _mr] call EEM_fnc_panelPush;
    };

    // The confirmation of a branch create / switch / delete and of a snapshot save /
    // restore. The act answered "requested" at once; these frames are the server's
    // word, and the page matches them on name / label / revision (git.ack channel)
    // before it shows any success. A refusal arrives as `error` (server.error above).
    if ((_kind == "branch.state") || {_kind == "branch.deleted"} || {_kind == "snapshot.saved"} || {_kind == "snapshot.restored"}) then {
        private _ga = createHashMapFromArray [["kind", _kind], ["branch", _m getOrDefault ["branch", ""]], ["label", _m getOrDefault ["label", ""]], ["revision", _m getOrDefault ["revision", -1]], ["created", _m getOrDefault ["created", false]], ["switched", _m getOrDefault ["switched", false]], ["reqId", _rq]];
        ["git.ack", _ga] call EEM_fnc_panelPush;
    };

    // The first session.state of a join: tell the page, so a Host / Join request
    // ends in a visible success (session id, branch, number of players) instead
    // of a message that says "request sent" forever. Once per session id;
    // lobby.create / join / leave clear the memory so a rejoin tells it again.
    if (_kind == "session.state") then {
        private _sid2 = _m getOrDefault ["sessionId", ""];
        if (_sid2 isEqualType "") then {
            if ((_sid2 != "") && {_sid2 != (uiNamespace getVariable ["EEM_panelJoinedSid", ""])}) then {
                uiNamespace setVariable ["EEM_panelJoinedSid", _sid2];
                private _cl = _m getOrDefault ["clients", []];
                private _n = 1;
                if (_cl isEqualType []) then { _n = count _cl; };
                private _jn = createHashMapFromArray [["sessionId", _sid2], ["branch", _m getOrDefault ["branch", "main"]], ["peers", _n], ["reqId", _rq]];
                ["session.joined", _jn] call EEM_fnc_panelPush;
            };
        };
    };

    private _dirty = false;
    if ((_kind == "session.state") || {_kind == "presence.state"} || {_kind == "lock.state"} || {_kind == "op.broadcast"}) then { _dirty = true; };
    if ((_kind find "branch.") == 0) then { _dirty = true; };
    if ((_kind find "snapshot.") == 0) then { _dirty = true; };
    if (_dirty) then {
        uiNamespace setVariable ["EEM_panelDirtyAt", diag_tickTime];
    };
    _dirty
