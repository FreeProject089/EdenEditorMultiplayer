    // Position of a waypoint in the route of its group, as Eden enumerates the waypoints.
    //
    //   [waypoint] call EEM_fnc_wpRouteIndex  ->  index (0 = first), or -1 when it cannot be told
    //
    // Counts the waypoints of the SAME group that come before it in all3DENEntities select 4.
    // UNVERIFIED in the engine (0.4.5, nothing has run in Arma): if Eden lists waypoints in
    // creation order rather than route order the result is simply "last", which the server reads as
    // "append", so the worst case is the old behaviour. The create op carries it as payload wpIndex.
    params ["_wp"];
    private _mine = grpNull;
    {
        if ((_x isEqualType []) && {((count _x) >= 2)} && {((_x select 0) isEqualTo "Group")}) then { _mine = _x select 1; };
    } forEach (get3DENConnections _wp);
    if (isNull _mine) exitWith {
        diag_log "[EEM] wpRouteIndex: the waypoint has no Group link, no route index";
        -1
    };
    private _n = 0;
    private _found = false;
    {
        private _w = _x;
        if (!_found) then {
            if (_w isEqualTo _wp) then {
                _found = true;
            } else {
                private _og = grpNull;
                {
                    if ((_x isEqualType []) && {((count _x) >= 2)} && {((_x select 0) isEqualTo "Group")}) then { _og = _x select 1; };
                } forEach (get3DENConnections _w);
                if (_og isEqualTo _mine) then { _n = _n + 1; };
            };
        };
    } forEach (all3DENEntities select 4);
    private _res = -1;
    if (_found) then { _res = _n; };
    diag_log text format ["[EEM] wpRouteIndex: index=%1 (found=%2)", _res, _found];
    _res
