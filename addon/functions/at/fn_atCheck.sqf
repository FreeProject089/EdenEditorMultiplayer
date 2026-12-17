    // Autotest assertion: logs PASS, FAIL or SKIP and updates the counters.
    //   [name, cond, detail, skipReason] call EEM_fnc_atCheck
    // cond true is a PASS, whatever the reason. cond false is a FAIL, or a SKIP when a non-empty
    // skip reason is given: pass one only when the case's precondition is missing here, never to
    // soften a wrong result. The reason must be a string (AGENTS.md 4.8). A boolean there is
    // accepted without a word and ignored, so the SKIP you meant arrives as a FAIL.
    // A cond that is not a boolean is a FAIL with its value: a nil cond would abort this function
    // and the case would be counted nowhere.
    params [["_name", "?"], ["_cond", "<nil>"], ["_detail", ""]];
    private _skip = param [3, ""];
    [_name] call EEM_fnc_atStep;
    if (!(_skip isEqualType "")) then { _skip = ""; };
    private _verdict = "FAIL";
    if (_cond isEqualTo true) then { _verdict = "PASS"; };
    if ((_cond isEqualTo false) && {_skip != ""}) then { _verdict = "SKIP"; };
    if (!(_cond isEqualType true)) then { _detail = format ["condition is not a boolean (%1): %2", _cond, _detail]; };
    if (_verdict == "SKIP") exitWith {
        diag_log text format ["[EEM-AT] SKIP %1 %2 (%3)", _name, _skip, _detail];
        systemChat format ["[EEM-AT] SKIP %1", _name];
        private _skips = missionNamespace getVariable ["EEM_atSkipNames", []];
        _skips pushBack _name;
        missionNamespace setVariable ["EEM_atSkipNames", _skips];
    };
    if (_verdict == "PASS") exitWith {
        diag_log text format ["[EEM-AT] PASS %1 %2", _name, _detail];
        systemChat format ["[EEM-AT] PASS %1", _name];
        missionNamespace setVariable ["EEM_atPass", (missionNamespace getVariable ["EEM_atPass", 0]) + 1];
    };
    diag_log text format ["[EEM-AT] FAIL %1 %2", _name, _detail];
    systemChat format ["[EEM-AT] FAIL %1", _name];
    missionNamespace setVariable ["EEM_atFail", (missionNamespace getVariable ["EEM_atFail", 0]) + 1];
    private _fails = missionNamespace getVariable ["EEM_atFailNames", []];
    _fails pushBack _name;
    missionNamespace setVariable ["EEM_atFailNames", _fails];
