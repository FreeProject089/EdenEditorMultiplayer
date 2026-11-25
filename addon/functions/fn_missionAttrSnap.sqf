    // Read the synced mission attributes: "section.key" -> [section, key, value].
    //   call EEM_fnc_missionAttrSnap  ->  HashMap
    // Plain data only (fn_genValid): strings, numbers, booleans and arrays of those (the date
    // and time are arrays). nil and anything else are skipped.
    // Most of the few hundred candidate names are undefined, so the full list is probed only
    // every 30 s; in between only the names that answered are read.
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
        // Mission code is read only while code sync is on, so turning it on later makes it
        // look new and it gets sent.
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
