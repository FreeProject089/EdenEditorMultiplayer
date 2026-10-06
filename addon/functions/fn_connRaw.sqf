    // Every entity that can be the FROM end of a synced connection, with its raw
    // get3DENConnections list: [[edenId, [[type, other], ...]], ...].
    // Objects and waypoints only. A group is never a source: its "Group" links to
    // its units are the same links seen from the other side, and listing both
    // directions would make one membership two links. A marker has no links.
    // Shared by connKeys (capture) and stateDigest, so both see the same set.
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
