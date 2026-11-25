    // Called by fn_dispatchMsg for every decoded server message, so it is on the hot path
    // (presence at 2 Hz per peer, every op) and must stay cheap. High-rate kinds only set a
    // timestamp that the pump in fn_panelInit turns into at most two "dirty" pushes a second;
    // only results, errors, the merge verdict and git confirmations are forwarded as content.
    // The session updates at the top run even with no panel open: the session id is set here,
    // on the server's word, so a refused join never leaves the client thinking it is in.
    params [["_m", createHashMap, [createHashMap]]];
    private _kind = _m getOrDefault ["kind", ""];
    if (_kind == "") exitWith { false };
    // Request id echoed by the server; empty on frames that are not direct replies.
    private _rq = _m getOrDefault ["reqId", ""];
    if !(_rq isEqualType "") then { _rq = ""; };

    // The native dock listens to the same frames and does its own filtering.
    if (!isNil "EEM_fnc_dockTap") then { [_m] call EEM_fnc_dockTap; };

    if ((_kind == "session.state") || {_kind == "snapshot.state"} || {_kind == "session.created"}) then {
        private _sid = _m getOrDefault ["sessionId", ""];
        if (_sid isEqualType "") then {
            if (_sid != "") then {
                missionNamespace setVariable ["EEM_sessionId", _sid];
                missionNamespace setVariable ["EEM_menuSession", _sid];
                missionNamespace setVariable ["EEM_listening", false];
                // Join code of a session this client created, bound to that session id.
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

    // Merge verdict. fn_actBranchMerge only answers "requested"; the page waits for this
    // on merge.result before showing success. The conflict list is capped.
    if ((_kind == "branch.merged") || {_kind == "branch.mergeFailed"}) then {
        private _mok = (_kind == "branch.merged");
        private _mcf = _m getOrDefault ["conflicts", []];
        if !(_mcf isEqualType []) then { _mcf = []; };
        if ((count _mcf) > 50) then { _mcf = _mcf select [0, 50]; };
        private _mr = createHashMapFromArray [["ok", _mok], ["from", _m getOrDefault ["from", (_m getOrDefault ["branch", ""])]], ["into", _m getOrDefault ["into", "main"]], ["strategy", _m getOrDefault ["strategy", "fail"]], ["merged", _m getOrDefault ["applied", 0]], ["conflicts", _mcf], ["reqId", _rq]];
        ["merge.result", _mr] call EEM_fnc_panelPush;
    };

    // Server confirmation of a branch create / switch / delete or snapshot save / restore.
    // The page matches these on name / label / revision before it shows success; a refusal
    // arrives as `error` (server.error above).
    if ((_kind == "branch.state") || {_kind == "branch.deleted"} || {_kind == "snapshot.saved"} || {_kind == "snapshot.restored"}) then {
        private _ga = createHashMapFromArray [["kind", _kind], ["branch", _m getOrDefault ["branch", ""]], ["label", _m getOrDefault ["label", ""]], ["revision", _m getOrDefault ["revision", -1]], ["created", _m getOrDefault ["created", false]], ["switched", _m getOrDefault ["switched", false]], ["reqId", _rq]];
        ["git.ack", _ga] call EEM_fnc_panelPush;
    };

    // First session.state of a join: tell the page so Host / Join ends in a visible success.
    // Once per session id; lobby.create / join / leave reset it so a rejoin is reported again.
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
