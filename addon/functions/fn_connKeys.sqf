    // Every connection between two REGISTERED entities, as
    // key -> [type, fromUuid, toUuid]. Shape of get3DENConnections is the one
    // stateDigest already relies on: [[type, otherEntity], ...] (the other end
    // may be a group; groups have no uuid yet, so Group links are skipped).
    // Eden-only; outside Eden the result is an empty map.
    private _res = createHashMap;
    if (!is3DEN) exitWith { _res };
    private _raw = [];
    private _allEnts = all3DENEntities;
    {
        {
            private _cent = [_x] call EEM_fnc_resolveEnt;
            if ((_cent isEqualType objNull) && {!isNull _cent}) then {
                private _cc = get3DENConnections _cent;
                if (!isNil "_cc") then { _raw pushBack [get3DENEntityID _cent, _cc]; };
            };
        } forEach _x;
    } forEach _allEnts;
    {
        private _fromUuid = [(_x select 0)] call EEM_fnc_uuidOfEden;
        private _list = _x select 1;
        if (_fromUuid != "") then {
            {
                if ((_x isEqualType []) && {(count _x) >= 2}) then {
                    private _ctype = _x select 0;
                    private _toEnt = [_x select 1] call EEM_fnc_resolveEnt;
                    private _toUuid = "";
                    if (!isNull _toEnt) then { _toUuid = [get3DENEntityID _toEnt] call EEM_fnc_uuidOfEden; };
                    if ((_ctype isEqualType "") && {(_toUuid != "")}) then {
                        private _kv = [_ctype, _fromUuid, _toUuid] call EEM_fnc_connKey;
                        _res set [(_kv select 0), [(_kv select 1), (_kv select 2), (_kv select 3)]];
                    };
                };
            } forEach _list;
        };
    } forEach _raw;
    _res
