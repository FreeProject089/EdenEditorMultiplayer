    // Pump hook (fn_groupSweep): retry the parked leader changes of fn_groupLeader.
    //   call EEM_fnc_groupLeaderSweep
    // A wish is dropped once applied, when its group is gone, or after 60 s.
    private _lw = missionNamespace getVariable ["EEM_leaderWants", createHashMap];
    if ((count _lw) == 0) exitWith {};
    private _gone = [];
    {
        private _key = _x;
        private _w = _y;
        private _g = get3DENEntity (parseNumber _key);
        private _done = false;
        if (isNil "_g") then { _done = true; };
        if (!_done) then {
            if ((diag_tickTime - (_w select 1)) > 60) then { _done = true; };
        };
        if (!_done) then {
            if (_g isEqualType grpNull) then {
                if (!isNull _g) then {
                    private _u = [(_w select 0)] call EEM_fnc_edenAny;
                    if (_u isEqualType objNull) then {
                        if (!isNull _u) then {
                            if (_u in (units _g)) then {
                                _done = true;
                                [_g, (_w select 0)] call EEM_fnc_groupLeader;
                                private _gu = [(parseNumber _key)] call EEM_fnc_uuidOfEden;
                                if (_gu != "") then { [_gu, "Group"] call EEM_fnc_baselineSet; };
                                missionNamespace setVariable ["EEM_captureSuspendUntil", diag_tickTime + 0.25];
                            };
                        };
                    };
                };
            };
        };
        if (_done) then { _gone pushBack _key; };
    } forEach _lw;
    { _lw deleteAt _x; } forEach _gone;
    missionNamespace setVariable ["EEM_leaderWants", _lw];
