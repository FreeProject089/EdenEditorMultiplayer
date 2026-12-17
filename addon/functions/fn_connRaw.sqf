    // Every entity that can be the source of a synced connection, with its raw
    // get3DENConnections list.
    //   call EEM_fnc_connRaw  ->  [[edenId, [[type, other], ...]], ...]
    // Objects and waypoints only: a group's "Group" links are its units' links seen
    // from the other side. Shared by connKeys and stateDigest so both see one set.
    private _raw = [];
    if (!is3DEN) exitWith { _raw };
    private _allEnts = all3DENEntities;
    {
        {
            private _ra = [_x] call EEM_fnc_resolveAny;
            private _k = _ra select 0;
            if ((_k == "Object") || {_k == "Waypoint"}) then {
                private _cent = _ra select 1;
                private _cc = get3DENConnections _cent;
                if (!isNil "_cc") then { _raw pushBack [get3DENEntityID _cent, _cc]; };
            };
        } forEach _x;
    } forEach _allEnts;
    _raw
