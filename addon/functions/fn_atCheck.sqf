    // Autotest assertion: logs PASS, FAIL or SKIP and updates the counters.
    //   [name, cond, detail, skipReason?] call EEM_fnc_atCheck
    params ["_name", "_cond", "_detail"];
    if (isNil "_detail") then { _detail = ""; };
    [_name] call EEM_fnc_atStep;
    // The skip reason must be a string: a boolean is ignored and the check is
    // judged on _cond instead (AGENTS.md §4.8).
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
