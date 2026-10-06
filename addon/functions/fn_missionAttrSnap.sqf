    // Read the allowlisted mission attributes: "section.key" -> [section, key, value].
    // Only scalar values (string, number, boolean) are synced; nil (unknown
    // attribute) and anything else is skipped.
    private _res = createHashMap;
    if (!is3DEN) exitWith { _res };
    private _list = call EEM_fnc_missionAttrList;
    {
        private _sec = _x select 0;
        private _key = _x select 1;
        private _v = _sec get3DENMissionAttribute _key;
        if (!isNil "_v") then {
            private _ok = (_v isEqualType "") || {(_v isEqualType 0)} || {(_v isEqualType true)};
            if (_ok) then {
                private _ik = _sec + "." + _key;
                _res set [_ik, [_sec, _key, _v]];
            };
        };
    } forEach _list;
    _res
