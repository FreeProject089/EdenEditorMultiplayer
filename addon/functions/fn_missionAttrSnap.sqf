    // Read the synced mission attributes: "section.key" -> [section, key, value].
    //
    // Plain data only (fn_genValid): a string, a number, a boolean, or an array of those
    // (0.4.4: the date and the time of the Environment dialog are arrays, and were dropped when
    // only scalars were accepted). nil (an attribute the engine does not know) and anything
    // else is skipped.
    //
    // Cost: the candidate list (fn_missionAttrList) holds a few hundred names, most of which a
    // given installation does not define. The whole list is probed on the first call and again
    // every 30 s; in between only the names that answered are read, so the poll that runs
    // every 2 s (fn_missionPoll) stays at a few dozen reads.
    private _res = createHashMap;
    if (!is3DEN) exitWith { _res };
    private _list = call EEM_fnc_missionAttrList;
    private _live = missionNamespace getVariable ["EEM_missionAttrLive", []];
    private _probeAt = missionNamespace getVariable ["EEM_missionAttrProbeAt", -100];
    private _full = (((count _live) == 0) || {((diag_tickTime - _probeAt) > 30)});
    private _src = _list;
    if (!_full) then { _src = _live; };
    private _answered = [];
    private _allowCode = (missionNamespace getVariable ["EEM_allowInit", false]) isEqualTo true;
    {
        private _sec = _x select 0;
        private _key = _x select 1;
        private _v = _sec get3DENMissionAttribute _key;
        if (!isNil "_v") then { _answered pushBack _x; };
        // Mission code (Scenario / Init) is read only while code sync is on, so turning it on
        // later makes it look new and it is sent (like the x. / a. code attributes).
        if (!isNil "_v") then { if ([_key] call EEM_fnc_isCodeKey) then { if (!_allowCode) then { _v = nil; }; }; };
        if (!isNil "_v") then {
            if ([_v] call EEM_fnc_genValid) then {
                private _ik = _sec + "." + _key;
                _res set [_ik, [_sec, _key, _v]];
            };
        };
    } forEach _src;
    if (_full) then {
        missionNamespace setVariable ["EEM_missionAttrLive", _answered];
        missionNamespace setVariable ["EEM_missionAttrProbeAt", diag_tickTime];
        diag_log text format ["[EEM] missionAttrSnap: probed %1 candidates, %2 answered", count _list, count _answered];
    };
    _res
