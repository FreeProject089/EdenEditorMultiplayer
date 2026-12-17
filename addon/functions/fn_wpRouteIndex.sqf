    // Dense rank of a waypoint in its group's route, sent as wpIndex on its create op.
    //   [waypoint] call EEM_fnc_wpRouteIndex  ->  rank (0 = first), or -1 when it cannot be told
    // The rank is its place in fn_wpOrder, so it does not matter whether Eden counts from 0 or 1;
    // the server turns it into the authoritative rank (docs/dev/protocol.md).
    // The raw shape is logged once, to be measured (AGENTS.md §4.20). A waypoint that is not a
    // [group, index] pair falls back to counting earlier waypoints with the same Group link.
    params ["_wp"];
    if (!(missionNamespace getVariable ["EEM_wpShapeLogged", false])) then {
        missionNamespace setVariable ["EEM_wpShapeLogged", true];
        diag_log text format ["[EEM] wpRouteIndex: raw waypoint shape type=%1 value=%2 (first use, to be measured)", typeName _wp, _wp];
    };
    if ((_wp isEqualType []) && {((count _wp) == 2)} && {((_wp select 0) isEqualType grpNull)} && {((_wp select 1) isEqualType 0)}) exitWith {
        private _ord = [(_wp select 0)] call EEM_fnc_wpOrder;
        private _myId = get3DENEntityID _wp;
        private _pos = -1;
        {
            if ((_x select 1) isEqualTo _myId) then { _pos = _forEachIndex; };
        } forEach _ord;
        diag_log text format ["[EEM] wpRouteIndex: rank=%1 of %2 (raw index %3)", _pos, count _ord, _wp select 1];
        _pos
    };
    diag_log text format ["[EEM] wpRouteIndex: the waypoint is not a [group, index] pair (%1), falling back to the Group link and the enumeration order", typeName _wp];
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
    diag_log text format ["[EEM] wpRouteIndex: fallback index=%1 (found=%2)", _res, _found];
    _res
