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
        // Mission code (Scenario / Init) is read only while code sync is on, so turning it on
        // later makes it look new and it is sent (like the x. / a. code attributes).
        if (!isNil "_v") then { if ([_key] call EEM_fnc_isCodeKey) then { if (!(missionNamespace getVariable ["EEM_allowInit", false])) then { _v = nil; }; }; };
        if (!isNil "_v") then {
            private _ok = (_v isEqualType "") || {(_v isEqualType 0)} || {(_v isEqualType true)};
            if (_ok) then {
                private _ik = _sec + "." + _key;
                _res set [_ik, [_sec, _key, _v]];
            };
        };
    } forEach _list;
    _res
