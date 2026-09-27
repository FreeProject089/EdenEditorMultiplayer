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
            systemChat "[EEM] DESYNC detected vs server — open EEM menu to restore a snapshot";
            diag_log text format ["[EEM] mismatch rev=%1 expected=%2", _m getOrDefault ["revision", -1], _m getOrDefault ["expected", "?"]];
            missionNamespace setVariable ["EEM_desyncAt", diag_tickTime];
        };
        case "snapshot.saved": {
            private _cache = missionNamespace getVariable ["EEM_snapshots", []];
            _cache pushBack [_m getOrDefault ["revision", 0], _m getOrDefault ["label", ""], _m getOrDefault ["digest", ""]];
            if ((count _cache) > 10) then { _cache = _cache select [(count _cache) - 10, 10]; };
            missionNamespace setVariable ["EEM_snapshots", _cache];
            systemChat format ["[EEM] snapshot saved rev %1 (%2)", _m getOrDefault ["revision", 0], _m getOrDefault ["label", ""]];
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
            systemChat format ["[EEM] %1 snapshots known (see RPT)", count _norm];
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
                    systemChat format ["[EEM] joined %1 - missing mods: %2", _sid, _miss];
                } else {
                    systemChat format ["[EEM] joined %1 (session %2)", _sid, _m getOrDefault ["code", "no code"]];
                };
            } else {
                diag_log text format ["[EEM] lobby.joined refused: %1 (%2)", _m getOrDefault ["code", "?"], _m getOrDefault ["detail", ""]];
                systemChat format ["[EEM] join refused: %1", _m getOrDefault ["detail", _m getOrDefault ["code", "unknown reason"]]];
            };
            private _d = findDisplay 313831;
            if (isNull _d) exitWith {};
            private _res = _d displayCtrl 63;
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
                systemChat format ["[EEM] session created: %1", _m getOrDefault ["sessionId", "?"]];
            };
            private _res = _d displayCtrl 63;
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
                systemChat format ["[EEM] branch -> %1", _bn];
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
            systemChat format ["[EEM] merged %1 (%2 op(s)%3)", _mn, _m getOrDefault ["applied", 0], if (_mc > 0) then { format [" — %1 conflict(s) resolved to main", _mc] } else { "" }];
            diag_log text format ["[EEM] branch.merged %1 applied=%2 conflicts=%3 entities=%4", _mn, _m getOrDefault ["applied", 0], _mc, _m getOrDefault ["conflictedEntities", []]];
        };
        case "branch.mergeFailed": {
            private _fc = _m getOrDefault ["conflicts", []];
            systemChat format ["[EEM] merge REFUSED — %1 conflict(s); main untouched", count _fc];
            diag_log text format ["[EEM] branch.mergeFailed %1 conflicts=%2", _m getOrDefault ["branch", "?"], _fc];
        };
        case "diff.state": {
            private _df = _m getOrDefault ["diff", createHashMap];
            missionNamespace setVariable ["EEM_lastDiff", _df];
            private _c = _df getOrDefault ["counts", createHashMap];
            diag_log text format ["[EEM] diff %1..%2 created=%3 deleted=%4 modified=%5", _m getOrDefault ["from", 0], _m getOrDefault ["to", 0], _c getOrDefault ["created", 0], _c getOrDefault ["deleted", 0], _c getOrDefault ["modified", 0]];
        };
        case "revert.done": {
            systemChat format ["[EEM] reverted to rev %1 (%2 op(s))", _m getOrDefault ["to", 0], _m getOrDefault ["applied", 0]];
        };
        case "error": {
            diag_log text format ["[EEM] server error: %1 %2", _m getOrDefault ["code", "?"], _m getOrDefault ["detail", ""]];
        };
        default {};
    };
