    // Handles the server frames the dock cares about (lobby list, invite code, merge verdict,
    // restore preview, export, errors). fn_panelTap calls it for every decoded message, so
    // high-rate kinds return immediately.
    //   [message] call EEM_fnc_dockTap  ->  true (false for an ignored high-rate kind)
    params [["_m", createHashMap, [createHashMap]]];
    private _kind = _m getOrDefault ["kind", ""];
    if ((_kind == "") || {_kind == "presence.state"} || {_kind == "op.broadcast"} || {_kind == "live.state"}) exitWith { false };
    // A reply clears the busy state. snapsho is not a typo: it is the first 7 characters of the
    // snapshot. kinds, cut to the length of branch. so both prefixes fit one select.
    if ((_kind in ["ui.result", "error", "join.refused", "session.created", "session.state", "session.exported"]) || {(_kind select [0, 7]) in ["branch.", "snapsho"]}) then {
        uiNamespace setVariable ["EEM_dockBusy", []];
        // A reply to a command typed in the command line: what this frame says is its answer.
        ["tap"] call EEM_fnc_cmdOut;
    };
    if (_kind == "ui.result") then {
        // 4242: the fixed reqId fn_dockQuery puts on the dock's ui.query. Not elegant, but fixed.
        if ((_m getOrDefault ["reqId", -1]) isEqualTo 4242) then {
            private _data = _m getOrDefault ["data", createHashMap];
            private _rows = [];
            if ((_m getOrDefault ["ok", false]) isEqualTo true) then {
                if (_data isEqualType createHashMap) then {
                    private _lobbies = _data getOrDefault ["lobbies", []];
                    if (_lobbies isEqualType []) then {
                        {
                            if (_x isEqualType createHashMap) then {
                                private _lock = "";
                                private _pw = 0;
                                if ((_x getOrDefault ["hasPassword", false]) isEqualTo true) then {
                                    _lock = "  [password]";
                                    _pw = 1;
                                };
                                // A private session is listed only to its creator, its members and the
                                // server's admin (creatorToken / adminToken on the query): marked so.
                                if ((_x getOrDefault ["visibility", "public"]) isEqualTo "private") then { _lock = _lock + "  [" + (["dock.sess.private"] call EEM_fnc_tr) + "]"; };
                                // Who may come in (0.7.0): said before anyone knocks. A join is still
                                // allowed: the server answers, and an invite opens a listed one.
                                if ((_x getOrDefault ["locked", false]) isEqualTo true) then { _lock = _lock + "  [" + (["dock.sess.locked"] call EEM_fnc_tr) + "]"; };
                                if ((_x getOrDefault ["allowList", false]) isEqualTo true) then { _lock = _lock + "  [" + (["dock.sess.listed"] call EEM_fnc_tr) + "]"; };
                                private _line = "";
                                _line = format ["%1 - %2 - %3/%4 - %5%6", _x getOrDefault ["title", "?"], _x getOrDefault ["hostName", "?"], _x getOrDefault ["players", 0], _x getOrDefault ["maxPlayers", 0], _x getOrDefault ["world", ""], _lock];
                                _rows pushBack [_line, [], (_x getOrDefault ["sessionId", ""]), _pw, (_x getOrDefault ["world", ""])];
                            };
                        } forEach _lobbies;
                    };
                };
            };
            missionNamespace setVariable ["EEM_dockLobbies", _rows];
            diag_log text format ["[EEM] dockTap: %1 session(s) listed", count _rows];
        };
    };
    if (_kind == "session.created") then {
        // The host's first-start code default is its own consent (fn_setupHostCode): only for a session this PC
        // asked for in the last two minutes, never for a session.created nobody here requested.
        private _askedAt = uiNamespace getVariable ["EEM_createAskedAt", -1000];
        if ((_askedAt isEqualType 0) && {(diag_tickTime - _askedAt) < 120}) then {
            uiNamespace setVariable ["EEM_codeDefaultSid", _m getOrDefault ["sessionId", ""]];
        } else {
            diag_log "[EEM] dockTap: session.created this PC did not ask for, no code default";
        };
        uiNamespace setVariable ["EEM_createAskedAt", -1000];
        private _code = _m getOrDefault ["code", ""];
        if ((_code isEqualType "") && {_code != ""}) then {
            // The whole invite line: fn_panelTap stores the code only after this handler.
            private _inv = ["build", _code, (_m getOrDefault ["sessionId", ""])] call EEM_fnc_dockInvite;
            if (_inv == "") then { _inv = _code; };
            copyToClipboard _inv;
            [(["dock.host.done"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        };
    };
    if (_kind == "lobby.state") then {
        private _ls = _m getOrDefault ["settings", createHashMap];
        if (!(_ls isEqualType createHashMap)) then { _ls = createHashMap; };
        uiNamespace setVariable ["EEM_codeDefaultLobby", [_m getOrDefault ["sessionId", ""], _ls getOrDefault ["visibility", "public"], _ls getOrDefault ["allowInit", false], _m getOrDefault ["hostId", ""]]];
        [] call EEM_fnc_setupHostCode;
        [_m] call EEM_fnc_lobbyCode;
    };
    // Removed by the host (0.7.0): the server closes the socket next. Handled here so the
    // extension does not replay the join into a ban at every reconnect.
    if (_kind == "kicked") then { ["kicked", _m] call EEM_fnc_sessionRefused; };
    if ((_kind == "branch.merged") || {_kind == "branch.mergeFailed"}) then {
        private _good = (_kind == "branch.merged");
        private _from = _m getOrDefault ["from", (_m getOrDefault ["branch", "?"])];
        private _into = _m getOrDefault ["into", "main"];
        private _sum = _m getOrDefault ["summary", ""];
        if !(_sum isEqualType "") then { _sum = ""; };
        private _rep = _m getOrDefault ["report", []];
        private _lines = [];
        if (_rep isEqualType []) then {
            {
                if ((_x isEqualType "") && {(count _lines) < 3}) then { _lines pushBack _x; };
            } forEach _rep;
        };
        private _detail = _lines joinString " ; ";
        private _text = "";
        private _mineNow = missionNamespace getVariable ["EEM_dockMergeMine", false];
        if (_good) then {
            _text = ["tap.merged", _m getOrDefault ["applied", 0], _from, _into, _m getOrDefault ["applied", 0], _sum] call EEM_fnc_trPlural;
            if (_detail != "") then { _text = _text + " " + (["tap.resolved", _detail] call EEM_fnc_tr); };
            [_text] call EEM_fnc_dockNote;
            missionNamespace setVariable ["EEM_dockPending", []];
            if (_mineNow isEqualTo true) then {
                missionNamespace setVariable ["EEM_dockMergeMine", false];
                [_into] spawn {
                    params ["_back"];
                    uiSleep 1.5;
                    private _msg2 = ["tap.back", _back] call EEM_fnc_tr;
                    [_msg2] call EEM_fnc_dockNote;
                    [createHashMapFromArray [["name", _back]]] call EEM_fnc_actBranchSwitch;
                };
            };
        } else {
            private _fc = _m getOrDefault ["conflicts", []];
            if (!(_fc isEqualType [])) then { _fc = []; };
            private _nm = { (_x isEqualType createHashMap) && {(_x getOrDefault ["kind", ""]) isEqualTo "mission"} } count _fc;
            _text = ["dock.merge.breakdown", _from, _into, (count _fc) - _nm, _nm] call EEM_fnc_tr;
            if ((count _fc) == 0) then { _text = ["tap.blocked", _from, _into, _sum, _detail] call EEM_fnc_tr; };
            [(["dock.merge.blocked", _from, _into, count _fc] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
            missionNamespace setVariable ["EEM_dockPending", [_from, _into]];
            missionNamespace setVariable ["EEM_dockMergeCount", count _fc];
            ["merge", 313872] call EEM_fnc_dockCardOpen;
        };
        uiNamespace setVariable ["EEM_dockMergeText", _text];
        missionNamespace setVariable ["EEM_dockMergeLast", createHashMapFromArray [["ok", _good], ["from", _from], ["into", _into], ["text", _text]]];
        diag_log text format ["[EEM] dockTap: merge %1 -> %2 ok=%3 %4", _from, _into, _good, _sum];
    };
    if (_kind == "snapshot.diffState") then {
        private _cn = _m getOrDefault ["counts", createHashMap];
        private _pt = "";
        if (_cn isEqualType createHashMap) then {
            _pt = ["tap.preview", _m getOrDefault ["revision", "?"], _m getOrDefault ["label", ""], _cn getOrDefault ["created", 0], _cn getOrDefault ["deleted", 0], _cn getOrDefault ["modified", 0], _cn getOrDefault ["connections", 0], _cn getOrDefault ["mission", 0]] call EEM_fnc_tr;
        };
        if ((_m getOrDefault ["identical", false]) isEqualTo true) then { _pt = ["tap.identical"] call EEM_fnc_tr; };
        if (_pt != "") then { [_pt] call EEM_fnc_dockNote; };
        diag_log text format ["[EEM] dockTap: preview %1", _pt];
    };
    if (_kind == "snapshot.restored") then {
        private _rl = [_m getOrDefault ["label", ""], 80] call EEM_fnc_netText;
        private _rr = _m getOrDefault ["revision", "?"];
        private _rn = _m getOrDefault ["applied", 0];
        private _rw = "#" + (str _rr);
        if (_rl != "") then { _rw = _rw + " " + _rl; };
        private _rt = ["tap.restored", _rw, _rn] call EEM_fnc_tr;
        if (!((_m getOrDefault ["by", ""]) isEqualTo (missionNamespace getVariable ["EEM_clientId", ""]))) then { _rt = ["tap.restoredBy", [_m getOrDefault ["byName", "?"], 48] call EEM_fnc_netText, _rw, _rn] call EEM_fnc_tr; };
        [_rt] call EEM_fnc_dockNote;
        systemChat ("[EEM] " + _rt);
    };
    if (_kind == "session.exported") then {
        if ((_m getOrDefault ["ok", false]) isEqualTo true) then {
            diag_log text format ["[EEM] dockTap: session.exported %1 bytes", _m getOrDefault ["bytes", 0]];
        } else {
            [(["tap.exportRefused", _m getOrDefault ["error", "?"]] call EEM_fnc_tr), 2] call EEM_fnc_dockNote;
        };
    };
    if (_kind == "error") then {
        if ((diag_tickTime - (missionNamespace getVariable ["EEM_dockActAt", -100])) < 15) then {
            private _e = ["tap.refused", _m getOrDefault ["code", "?"], _m getOrDefault ["detail", ""]] call EEM_fnc_tr;
            if ((_m getOrDefault ["code", ""]) isEqualTo "op-denied") then { _e = ["why", _m] call EEM_fnc_restoreRight; };
            [_e, 2] call EEM_fnc_dockNote;
        };
    };
    true
