    // Every connection between two REGISTERED entities, as
    // key -> [type, fromUuid, toUuid]. Shape of get3DENConnections is the one
    // stateDigest already relies on: [[type, otherEntity], ...] (the other end
    // may be a group; a group carries a uuid like any entity).
    // Eden-only; outside Eden the result is an empty map.
    private _res = createHashMap;
    if (!is3DEN) exitWith { _res };
    // Sources: objects and waypoints (fn_connRaw). A Group link ends at a group
    // entity, which carries its own uuid since groups are synced.
    private _raw = call EEM_fnc_connRaw;
    {
        private _fromUuid = [(_x select 0)] call EEM_fnc_uuidOfEden;
        private _list = _x select 1;
        if (_fromUuid != "") then {
            {
                if ((_x isEqualType []) && {(count _x) >= 2}) then {
                    private _ctype = _x select 0;
                    // resolveAny, not resolveEnt: the target of a link can be a waypoint (array) or a marker (string).
                    private _toRa = [_x select 1] call EEM_fnc_resolveAny;
                    private _toEnt = _toRa select 1;
                    private _toUuid = "";
                    if ([_toEnt] call EEM_fnc_entAlive) then { _toUuid = [get3DENEntityID _toEnt] call EEM_fnc_uuidOfEden; };
                    if ((_ctype isEqualType "") && {(_toUuid != "")}) then {
                        private _kv = [_ctype, _fromUuid, _toUuid] call EEM_fnc_connKey;
                        _res set [(_kv select 0), [(_kv select 1), (_kv select 2), (_kv select 3)]];
                    };
                };
            } forEach _list;
        };
    } forEach _raw;
    _res
