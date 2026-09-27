    params ["_name", "_cond", "_detail"];
    if (isNil "_detail") then { _detail = ""; };
    [_name] call EEM_fnc_atStep;
    // Optional 4th param: a skip reason, and it must be a STRING. A boolean
    // here is silently ignored, because the test is isEqualType "": passing
    // `true` produces a FAIL that looks like a real defect. Cost a run cycle
    // on 2026-09-27, so it is spelled out.
    private _skip = "";
    if ((_this select 3) isEqualType "") then { _skip = _this select 3; };
    if (_skip != "") then {
        diag_log text format ["[EEM-AT] SKIP %1 %2", _name, _detail];
        systemChat format ["[EEM-AT] SKIP %1", _name];
        private _skips = missionNamespace getVariable ["EEM_atSkipNames", []];
        _skips pushBack _name;
        missionNamespace setVariable ["EEM_atSkipNames", _skips];
    } else {
        if (_cond) then {
            diag_log text format ["[EEM-AT] PASS %1 %2", _name, _detail];
            systemChat format ["[EEM-AT] PASS %1", _name];
            missionNamespace setVariable ["EEM_atPass", (missionNamespace getVariable ["EEM_atPass", 0]) + 1];
        } else {
            diag_log text format ["[EEM-AT] FAIL %1 %2", _name, _detail];
            systemChat format ["[EEM-AT] FAIL %1", _name];
            missionNamespace setVariable ["EEM_atFail", (missionNamespace getVariable ["EEM_atFail", 0]) + 1];
            private _fails = missionNamespace getVariable ["EEM_atFailNames", []];
            _fails pushBack _name;
            missionNamespace setVariable ["EEM_atFailNames", _fails];
        };
    };
