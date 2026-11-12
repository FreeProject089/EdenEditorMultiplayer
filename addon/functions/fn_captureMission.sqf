    // Diff the allowlisted mission attributes against EEM_missionBaseline and
    // return the mission.attribute ops. The first call after a (re)baseline adopts
    // the current values and emits nothing. Remote applies refresh their own key
    // (applyMissionAttr), so they are not echoed.
    private _out = [];
    if (!is3DEN) exitWith { _out };
    if (!(missionNamespace getVariable ["EEM_missionReady", false])) exitWith {
        missionNamespace setVariable ["EEM_missionBaseline", call EEM_fnc_missionAttrSnap];
        missionNamespace setVariable ["EEM_missionReady", true];
        diag_log "[EEM] captureMission: baseline adopted, nothing emitted";
        _out
    };
    private _base = missionNamespace getVariable ["EEM_missionBaseline", createHashMap];
    private _now = call EEM_fnc_missionAttrSnap;
    {
        private _k = _x;
        private _rec = _y;
        private _old = _base getOrDefault [_k, nil];
        private _changed = true;
        if (!isNil "_old") then { _changed = !((_old select 2) isEqualTo (_rec select 2)); };
        if (_changed) then {
            if ([(_rec select 1), (_rec select 2), (_rec select 0)] call EEM_fnc_attrAllowed) then {
                private _mop = [_rec] call EEM_fnc_makeMissionOp;
                // 0.4.6: the value before the change, so undo can put it back (fn_invertOp).
                if (!isNil "_old") then { _mop set ["_pre", ["m", (_old select 2)]]; };
                _out pushBack _mop;
            } else {
                diag_log text format ["[EEM] captureMission: %1 changed locally but not syncable (attrAllowed refused)", _k];
            };
        };
        _base set [_k, _rec];
    } forEach _now;
    missionNamespace setVariable ["EEM_missionBaseline", _base];
    if ((count _out) > 0) then {
        diag_log text format ["[EEM] captureMission: %1 attribute ops", count _out];
    };
    _out
