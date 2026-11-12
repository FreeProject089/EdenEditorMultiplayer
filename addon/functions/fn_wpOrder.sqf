    // The waypoints of ONE group, in route order.
    //
    //   [group] call EEM_fnc_wpOrder  ->  [[uuid, edenId], ...]
    //
    // Route order = the index of the [group, index] pair Eden hands out for a waypoint (a
    // waypoint IS that array, see fn_resolveAny); only the relative order matters, so a first
    // index of 0 or 1 makes no difference. uuid is "" for a waypoint this client has not
    // registered yet (placed locally, not captured yet). Waypoints of other groups are skipped.
    // UNMEASURED in the engine (0.4.6): that the second element is the route position. If Eden
    // numbers them otherwise the order is wrong, wpEnsureRank notices (read-back) and stops.
    params ["_grp"];
    private _rows = [];
    private _out = [];
    {
        private _w = _x;
        if ((_w isEqualType []) && {((count _w) == 2)}) then {
            if ((_w select 0) isEqualTo _grp) then {
                private _ix = _w select 1;
                if (!(_ix isEqualType 0)) then { _ix = 0; };
                private _id = get3DENEntityID _w;
                _rows pushBack [_ix, _id];
            };
        };
    } forEach (all3DENEntities select 4);
    _rows sort true;
    {
        private _id2 = _x select 1;
        _out pushBack [([_id2] call EEM_fnc_uuidOfEden), _id2];
    } forEach _rows;
    _out
