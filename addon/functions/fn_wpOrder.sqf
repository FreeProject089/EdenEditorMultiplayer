    // The waypoints of one group, in route order.
    //   [group] call EEM_fnc_wpOrder  ->  [[uuid, edenId], ...]   (uuid "" when not registered yet)
    // Sorted by the index of the [group, index] pair; only the relative order matters.
    // Unmeasured in the engine: that this index is the route position. If it is not,
    // wpEnsureRank's read-back catches it.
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
