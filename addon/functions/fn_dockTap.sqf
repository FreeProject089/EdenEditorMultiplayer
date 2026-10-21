    // Server frames the native UI cares about. Called by fn_panelTap for EVERY decoded
    // message, so it must stay cheap: it looks at the kind first and returns at once for
    // the high-rate ones (presence, ops).
    //
    //   ui.result (reqId 4242)           the public sessions list      -> EEM_dockLobbies
    //   session.created                  the invite code               -> clipboard + footer
    //   branch.merged / mergeFailed      the merge verdict, conflicts  -> footer, Branch page
    //   error                            a refusal of something the user just clicked
    params [["_m", createHashMap, [createHashMap]]];
    private _kind = _m getOrDefault ["kind", ""];
    if ((_kind == "") || {_kind == "presence.state"} || {_kind == "op.broadcast"} || {_kind == "live.state"}) exitWith { false };
    if (_kind == "ui.result") then {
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
                                private _line = "";
                                _line = format ["%1 - %2 - %3/%4 - %5%6", _x getOrDefault ["title", "?"], _x getOrDefault ["hostName", "?"], _x getOrDefault ["players", 0], _x getOrDefault ["maxPlayers", 0], _x getOrDefault ["world", ""], _lock];
                                _rows pushBack [_line, [], (_x getOrDefault ["sessionId", ""]), _pw];
                            };
                        } forEach _lobbies;
                    };
                };
            };
            missionNamespace setVariable ["EEM_dockLobbies", _rows];
            diag_log text format ["[EEM] dockTap: %1 public session(s)", count _rows];
        };
    };
    if (_kind == "session.created") then {
        private _code = _m getOrDefault ["code", ""];
        if ((_code isEqualType "") && {_code != ""}) then {
            copyToClipboard _code;
            private _msg = format ["Session created. Invite code %1 (copied). Give it to your friends: Join by code", _code];
            [_msg] call EEM_fnc_dockNote;
        };
    };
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
            _text = format ["Merged %1 into %2: %3 change(s) applied. %4", _from, _into, _m getOrDefault ["applied", 0], _sum];
            if (_detail != "") then { _text = _text + " Resolved: " + _detail; };
            [_text] call EEM_fnc_dockNote;
            missionNamespace setVariable ["EEM_dockPending", []];
            if (_mineNow isEqualTo true) then {
                missionNamespace setVariable ["EEM_dockMergeMine", false];
                [_into] spawn {
                    params ["_back"];
                    sleep 1.5;
                    private _msg2 = format ["Going back to %1 to show the merged result", _back];
                    [_msg2] call EEM_fnc_dockNote;
                    [createHashMapFromArray [["name", _back]]] call EEM_fnc_actBranchSwitch;
                };
            };
        } else {
            _text = format ["Merge of %1 into %2 BLOCKED: %3. Nothing was changed. %4", _from, _into, _sum, _detail];
            [_text, 1] call EEM_fnc_dockNote;
            missionNamespace setVariable ["EEM_dockPending", [_from, _into]];
        };
        uiNamespace setVariable ["EEM_dockMergeText", _text];
        missionNamespace setVariable ["EEM_dockMergeLast", createHashMapFromArray [["ok", _good], ["from", _from], ["into", _into], ["text", _text]]];
        diag_log text format ["[EEM] dockTap: merge %1 -> %2 ok=%3 %4", _from, _into, _good, _sum];
    };
    if (_kind == "snapshot.diffState") then {
        private _cn = _m getOrDefault ["counts", createHashMap];
        private _pt = "";
        if (_cn isEqualType createHashMap) then {
            _pt = format ["Restoring #%1 (%2) would: create %3, delete %4, change %5 object(s), %6 link(s), %7 mission setting(s)", _m getOrDefault ["revision", "?"], _m getOrDefault ["label", ""], _cn getOrDefault ["created", 0], _cn getOrDefault ["deleted", 0], _cn getOrDefault ["modified", 0], _cn getOrDefault ["connections", 0], _cn getOrDefault ["mission", 0]];
        };
        if ((_m getOrDefault ["identical", false]) isEqualTo true) then { _pt = "That version is identical to the mission now: restoring changes nothing"; };
        if (_pt != "") then { [_pt] call EEM_fnc_dockNote; };
        diag_log text format ["[EEM] dockTap: preview %1", _pt];
    };
    if (_kind == "session.exported") then {
        if ((_m getOrDefault ["ok", false]) isEqualTo true) then {
            diag_log text format ["[EEM] dockTap: session.exported %1 bytes", _m getOrDefault ["bytes", 0]];
        } else {
            [format ["Export refused: %1", _m getOrDefault ["error", "?"]], 2] call EEM_fnc_dockNote;
        };
    };
    if (_kind == "error") then {
        if ((diag_tickTime - (missionNamespace getVariable ["EEM_dockActAt", -100])) < 15) then {
            private _e = format ["Refused by the server: %1 %2", _m getOrDefault ["code", "?"], _m getOrDefault ["detail", ""]];
            [_e, 2] call EEM_fnc_dockNote;
        };
    };
    true
