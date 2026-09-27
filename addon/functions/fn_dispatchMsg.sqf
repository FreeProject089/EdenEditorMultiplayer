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
        case "resync.required": { [] call EEM_fnc_requestSnapshot; };
        case "error": {
            diag_log text format ["[EEM] server error: %1 %2", _m getOrDefault ["code", "?"], _m getOrDefault ["detail", ""]];
        };
        default {};
    };
