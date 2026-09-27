    params ["_name", "_cond", "_detail"];
    if (isNil "_detail") then { _detail = ""; };
    [_name] call EEM_fnc_atStep;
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
