    // Create a waypoint in an existing group.
    //   [group, class, position] call EEM_fnc_createWaypoint -> waypoint or objNull
    // Only the binary form `group create3DENEntity [mode, class, pos]` works: the unary
    // forms create nothing and the [group, ...] forms raise type errors.
    // Classes tried in order: the wire class, "Move", "MOVE", "", unless EEM_wpClass
    // already holds one that worked. A create that returns nothing but adds an entry
    // to all3DENEntities (index 4) still counts: the new entry is the waypoint.
    params ["_grp", "_class", "_pos"];
    private _res = objNull;
    if (!(_grp isEqualType grpNull)) exitWith {
        diag_log text format ["[EEM] createWaypoint REFUSED (group argument is %1, not a group)", typeName _grp];
        _res
    };
    if (isNull _grp) exitWith {
        diag_log "[EEM] createWaypoint REFUSED (null group)";
        _res
    };
    private _list = [_class, "Move", "MOVE", ""];
    private _known = missionNamespace getVariable ["EEM_wpClass", nil];
    if (!isNil "_known") then { _list = [_known]; };
    private _tried = [];
    {
        private _cl = _x;
        if (!(_cl in _tried) && {!([_res] call EEM_fnc_entAlive)}) then {
            _tried pushBack _cl;
            private _before = all3DENEntities select 4;
            private _r = _grp create3DENEntity ["Waypoint", _cl, _pos];
            private _after = all3DENEntities select 4;
            if (!isNil "_r") then {
                if ([_r] call EEM_fnc_entAlive) then { _res = _r; };
            };
            if (!([_res] call EEM_fnc_entAlive)) then {
                {
                    if (!(_x in _before) && {!([_res] call EEM_fnc_entAlive)}) then { _res = _x; };
                } forEach _after;
            };
            diag_log text format ["[EEM] createWaypoint class='%1' waypoints %2->%3 ok=%4", _cl, count _before, count _after, [_res] call EEM_fnc_entAlive];
        };
    } forEach _list;
    if (!([_res] call EEM_fnc_entAlive)) then {
        diag_log text format ["[EEM] createWaypoint FAILED (tried %1)", _tried];
    };
    _res
