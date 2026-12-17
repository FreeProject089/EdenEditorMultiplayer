    // Diff the allowlisted mission attributes against EEM_missionBaseline and return
    // the mission.attribute ops. The first call after a (re)baseline only adopts the
    // current values. Remote applies refresh their own key, so they are not echoed.
    //   call EEM_fnc_captureMission  ->  [op, ...]
    private _out = [];
    if (!is3DEN) exitWith { _out };
    if (!(missionNamespace getVariable ["EEM_missionReady", false])) exitWith {
        missionNamespace setVariable ["EEM_missionBaseline", call EEM_fnc_missionAttrSnap];
        ["mission", "Mission", "", (missionNamespace getVariable ["EEM_missionDrops", createHashMap]), createHashMap, nil, true] call EEM_fnc_unsyncedSeen;
        missionNamespace setVariable ["EEM_missionReady", true];
        ["info", "capture", "mission baseline adopted", []] call EEM_fnc_log;
        _out
    };
    private _base = missionNamespace getVariable ["EEM_missionBaseline", createHashMap];
    private _now = call EEM_fnc_missionAttrSnap;
    ["mission", "Mission", "", (missionNamespace getVariable ["EEM_missionDrops", createHashMap]), _now, _base, true] call EEM_fnc_unsyncedSeen;
    {
        private _k = _x;
        private _rec = _y;
        private _old = _base getOrDefault [_k, nil];
        private _changed = true;
        if (!isNil "_old") then { _changed = !((_old select 2) isEqualTo (_rec select 2)); };
        if (_changed) then {
            if ([(_rec select 1), (_rec select 2), (_rec select 0)] call EEM_fnc_attrAllowed) then {
                private _mop = [_rec] call EEM_fnc_makeMissionOp;
                // Previous value, so undo can restore it (fn_invertOp).
                if (!isNil "_old") then { _mop set ["_pre", ["m", (_old select 2)]]; };
                _out pushBack _mop;
                if (missionNamespace getVariable ["EEM_compatDiag", false]) then { diag_log text format ["[EEM] compatDiag SEEN+SENT kind=Mission key=%1 size=%2", _k, count (str (_rec select 2))]; };
            } else {
                ["warn", "capture", "mission attribute not syncable", ["attr", _k, "why", "attrAllowed refused"]] call EEM_fnc_log;
                private _oldFp = "";
                if (!isNil "_old") then { _oldFp = [(_old select 2)] call EEM_fnc_unsyncedFp; };
                ["mission", _k, "not_allowed", [(_rec select 2)] call EEM_fnc_unsyncedFp, _oldFp, "Mission", "", ""] call EEM_fnc_unsyncedNote;
            };
        };
        _base set [_k, _rec];
    } forEach _now;
    missionNamespace setVariable ["EEM_missionBaseline", _base];
    if ((count _out) > 0) then {
        ["info", "capture", "mission ops", ["ops", count _out]] call EEM_fnc_log;
    };
    _out
