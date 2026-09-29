    params ["_m"];
    if (!(_m isEqualType createHashMap)) exitWith {};
    private _kind = _m getOrDefault ["kind", ""];
    switch (_kind) do {
        case "op.broadcast": {
            private _op = _m getOrDefault ["op", nil];
            if (!isNil "_op") then {
                private _box = missionNamespace getVariable ["EEM_inbox", []];
                _box pushBack _op;
                missionNamespace setVariable ["EEM_inbox", _box];
            };
        };
        // "You are being put into this session." The browser decided; the game
        // obeys. This is the whole point of the listen mode in fn_netConnect:
        // the client is already on the wire, so a join needs no dialog and no
        // user gesture inside Eden.
        //
        // via is checked, not trusted blindly: only the server may place a
        // client. A relayed or replayed join.request from anywhere else is
        // ignored rather than obeyed, because obeying one would mean a client
        // could be moved into a session by something that is not the authority.
        case "join.request": {
            private _via = _m getOrDefault ["via", ""];
            if (_via isEqualTo "server") then {
                private _sid = _m getOrDefault ["sessionId", ""];
                private _cd = _m getOrDefault ["code", ""];
                if (_sid isEqualType "") then {
                    if (_sid != "") then {
                        // Ask the server for the whole state, exactly as the
                        // dialog used to. One code path for joining, whoever
                        // asked for it: a second one here would be a second
                        // set of things to forget on reconnect.
                        missionNamespace setVariable ["EEM_sessionId", _sid];
                        private _cid = missionNamespace getVariable ["EEM_clientId", ""];
                        private _nm = profileName;
                        private _ev = missionNamespace getVariable ["EEM_eemVersion", "0.0.0"];
                        private _av = missionNamespace getVariable ["EEM_armaVersion", "0.0.0"];
                        private _body = [createHashMapFromArray [
                            ["v", 1], ["kind", "session.join"],
                            ["sessionId", _sid], ["clientId", _cid],
                            ["name", _nm], ["eemVersion", _ev], ["armaVersion", _av],
                            ["code", _cd],
                            ["since", missionNamespace getVariable ["EEM_lastApplied", 0]]
                        ]] call EEM_fnc_msgToJson;
                        ["EEM", "send", [_body]] call EEM_fnc_extCall;
                        missionNamespace setVariable ["EEM_listening", false];
                        diag_log text format ["[EEM] join.request: joining %1", _sid];
                    } else {
                        diag_log "[EEM] join.request: no sessionId, ignored";
                    };
                };
            } else {
                diag_log text format ["[EEM] join.request: via=%1 is not the server, ignored", _via];
            };
        };
        // Refusal is logged, not chat: the browser asked, so the browser is
        // where the answer belongs, and a systemChat line in Eden is the wrong
        // place to explain a password that was wrong on the other screen.
        case "join.refused": {
            private _code2 = _m getOrDefault ["code", "?"];
            diag_log text format ["[EEM] join refused: %1", _code2];
        };
        case "session.state";
        case "snapshot.state": { [_m] call EEM_fnc_onSessionState; };
        case "presence.state": { [_m getOrDefault ["clients", []]] call EEM_fnc_onPresenceState; };
        case "lock.state": { [_m getOrDefault ["locks", []]] call EEM_fnc_onLockState; };
        case "op.ack": {};
        case "sync.ok": {
            missionNamespace setVariable ["EEM_lastVerifyOk", _m getOrDefault ["revision", 0]];
            diag_log text format ["[EEM] verify ok rev=%1", _m getOrDefault ["revision", 0]];
        };
        case "sync.mismatch": {
            // Diverged: warn loudly, keep editing (gap-fill continues), offer
            // restore — NEVER auto-wipe a live scenario.
            systemChat ("[EEM] " + (["msg.desync"] call EEM_fnc_tr));
            diag_log text format ["[EEM] mismatch rev=%1 expected=%2", _m getOrDefault ["revision", -1], _m getOrDefault ["expected", "?"]];
            missionNamespace setVariable ["EEM_desyncAt", diag_tickTime];
        };
        case "snapshot.saved": {
            private _cache = missionNamespace getVariable ["EEM_snapshots", []];
            _cache pushBack [_m getOrDefault ["revision", 0], _m getOrDefault ["label", ""], _m getOrDefault ["digest", ""]];
            if ((count _cache) > 10) then { _cache = _cache select [(count _cache) - 10, 10]; };
            missionNamespace setVariable ["EEM_snapshots", _cache];
            systemChat (["msg.snapshotSaved", _m getOrDefault ["revision", 0], _m getOrDefault ["label", ""]] call EEM_fnc_tr);
        };
        case "snapshot.list": {
            // Normalize to [revision, label, digest] rows (same as .saved).
            private _norm = [];
            {
                if (_x isEqualType createHashMap) then {
                    _norm pushBack [_x getOrDefault ["revision", 0], _x getOrDefault ["label", ""], _x getOrDefault ["digest", ""]];
                };
            } forEach (_m getOrDefault ["snapshots", []]);
            missionNamespace setVariable ["EEM_snapshots", _norm];
            diag_log text format ["[EEM] snapshots: %1", _norm];
            systemChat (["msg.snapshotsKnown", count _norm] call EEM_fnc_tr);
        };
        // ---- lobby discovery / hosting (three-tab dialog) ----------------
        // Normalized to positional rows for the listbox: [title, host, players,
        // max, hasPassword, eemVersion, sessionId]. The sessionId is kept
        // out-of-band in a parallel array by fn_menuShowLobbies, because the
        // listbox only carries display text.
        case "lobby.list": {
            private _rows = [];
            {
                private _l = _x;
                if (_l isEqualType createHashMap) then {
                    _rows pushBack [
                        _l getOrDefault ["title", ""],
                        _l getOrDefault ["hostName", "?"],
                        _l getOrDefault ["players", 0],
                        _l getOrDefault ["maxPlayers", 0],
                        _l getOrDefault ["hasPassword", false],
                        _l getOrDefault ["eemVersion", ""],
                        _l getOrDefault ["sessionId", ""]
                    ];
                };
            } forEach (_m getOrDefault ["lobbies", []]);
            [_rows] call EEM_fnc_menuShowLobbies;
        };
        case "lobby.joined": {
            if (_m getOrDefault ["ok", false]) then {
                private _sid = _m getOrDefault ["sessionId", ""];
                missionNamespace setVariable ["EEM_menuSession", _sid];
                if ((_m getOrDefault ["code", ""]) != "") then {
                    missionNamespace setVariable ["EEM_menuJoinCode", _m getOrDefault ["code", ""]];
                };
                private _miss = _m getOrDefault ["missing", []];
                diag_log text format ["[EEM] lobby.joined ok sid=%1 via=%2 missingMods=%3", _sid, _m getOrDefault ["via", "?"], count _miss];
                if ((count _miss) > 0) then {
                    systemChat (["msg.joinedMissingMods", _sid, _miss] call EEM_fnc_tr);
                } else {
                    systemChat (["msg.joined", _sid, _m getOrDefault ["code", "no code"]] call EEM_fnc_tr);
                };
            } else {
                diag_log text format ["[EEM] lobby.joined refused: %1 (%2)", _m getOrDefault ["code", "?"], _m getOrDefault ["detail", ""]];
                systemChat (["msg.joinRefused", _m getOrDefault ["detail", _m getOrDefault ["code", "unknown reason"]]] call EEM_fnc_tr);
            };
            private _d = findDisplay 313831;
            if (isNull _d) exitWith {};
            private _res = controlNull;
            if (!isNull _res) then {
                if (_m getOrDefault ["ok", false]) then {
                    _res ctrlSetTextColor [0.435, 0.749, 0.290, 1];
                    _res ctrlSetText format ["joined %1", _m getOrDefault ["sessionId", ""]];
                } else {
                    _res ctrlSetTextColor [0.851, 0.380, 0.306, 1];
                    _res ctrlSetText (_m getOrDefault ["detail", "join refused"]);
                };
            };
        };
        case "lobby.created": {
            private _ok = _m getOrDefault ["ok", false];
            private _d = findDisplay 313831;
            if (isNull _d) exitWith {
                systemChat (["msg.sessionCreated", _m getOrDefault ["sessionId", "?"]] call EEM_fnc_tr);
            };
            private _res = controlNull;
            if (!isNull _res) then {
                if (_ok) then {
                    _res ctrlSetTextColor [0.435, 0.749, 0.290, 1];
                    _res ctrlSetText format ["session %1  -  code %2   (share this code)", _m getOrDefault ["sessionId", ""], _m getOrDefault ["code", ""]];
                    missionNamespace setVariable ["EEM_menuSession", _m getOrDefault ["sessionId", ""]];
                } else {
                    _res ctrlSetTextColor [0.851, 0.380, 0.306, 1];
                    _res ctrlSetText (_m getOrDefault ["detail", "create refused"]);
                };
            };
            diag_log text format ["[EEM] lobby.created ok=%1 sid=%2", _ok, _m getOrDefault ["sessionId", ""]];
        };

        case "resync.required": { [] call EEM_fnc_requestSnapshot; };
        // ---- Phase 12: git-like history (docs/BRANCHES.md) ----
        case "branch.state": {
            // A branch handover carries that branch's WHOLE folded state, not
            // a tail: the client is leaving whatever it was on, so a replay
            // from `since` would be wrong. Rebuild exactly like a restore.
            private _bn = _m getOrDefault ["branch", "main"];
            private _bs = _m getOrDefault ["state", nil];
            if (isNil "_bs") then {
                diag_log text format ["[EEM] branch %1 state missing", _bn];
            } else {
                diag_log text format ["[EEM] switching to branch %1 (rev %2)", _bn, _m getOrDefault ["revision", 0]];
                systemChat (["msg.branchSwitched", _bn] call EEM_fnc_tr);
                [_bs] call EEM_fnc_restoreSnapshot;
                missionNamespace setVariable ["EEM_branch", _bn];
                missionNamespace setVariable ["EEM_lastSeq", _m getOrDefault ["seq", 0]];
            };
        };
        case "branch.list": {
            private _rows = [];
            {
                if (_x isEqualType createHashMap) then {
                    _rows pushBack [_x getOrDefault ["name", "?"], _x getOrDefault ["base", 0], _x getOrDefault ["seq", 0], _x getOrDefault ["merged", false]];
                };
            } forEach (_m getOrDefault ["branches", []]);
            missionNamespace setVariable ["EEM_branches", _rows];
            diag_log text format ["[EEM] branches: %1 (current %2)", _rows, _m getOrDefault ["current", "main"]];
        };
        case "branch.merged": {
            private _mn = _m getOrDefault ["branch", "?"];
            private _mc = count (_m getOrDefault ["conflicts", []]);
            systemChat (["msg.merged", _mn, _m getOrDefault ["applied", 0], if (_mc > 0) then { format [" — %1 conflict(s) resolved to main", _mc] } else { "" }] call EEM_fnc_tr);
            diag_log text format ["[EEM] branch.merged %1 applied=%2 conflicts=%3 entities=%4", _mn, _m getOrDefault ["applied", 0], _mc, _m getOrDefault ["conflictedEntities", []]];
        };
        case "branch.mergeFailed": {
            private _fc = _m getOrDefault ["conflicts", []];
            systemChat (["msg.mergeRefused", count _fc] call EEM_fnc_tr);
            diag_log text format ["[EEM] branch.mergeFailed %1 conflicts=%2", _m getOrDefault ["branch", "?"], _fc];
        };
        case "diff.state": {
            private _df = _m getOrDefault ["diff", createHashMap];
            missionNamespace setVariable ["EEM_lastDiff", _df];
            private _c = _df getOrDefault ["counts", createHashMap];
            diag_log text format ["[EEM] diff %1..%2 created=%3 deleted=%4 modified=%5", _m getOrDefault ["from", 0], _m getOrDefault ["to", 0], _c getOrDefault ["created", 0], _c getOrDefault ["deleted", 0], _c getOrDefault ["modified", 0]];
        };
        case "revert.done": {
            systemChat (["msg.reverted", _m getOrDefault ["to", 0], _m getOrDefault ["applied", 0]] call EEM_fnc_tr);
        };
        case "error": {
            diag_log text format ["[EEM] server error: %1 %2", _m getOrDefault ["code", "?"], _m getOrDefault ["detail", ""]];
        };
        default {};
    };
