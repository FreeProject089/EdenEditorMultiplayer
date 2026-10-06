    // Like EEM_fnc_resolveEnt, but for EVERY Eden entity shape.
    //
    //   [raw] call EEM_fnc_resolveAny  ->  [kind, entity]
    //
    // kind is "Object" (objNull-typed), "Group" (grpNull-typed), "Waypoint" (an
    // array [group, index], BIS fn_3DENEntityMenu tests typename []), "Marker"
    // (a string, same source) or "" for anything else (layers, comments, a stale
    // id). A raw Number goes through get3DENEntity first, as in resolveEnt.
    // The type is tested BEFORE isNull: isNull on an array or a string throws.
    params ["_raw"];
    private _kind = "";
    private _ent = objNull;
    private _e = _raw;
    if (_raw isEqualType 0) then {
        _e = get3DENEntity _raw;
    };
    if (isNil "_e") then { _e = objNull; };
    if (_e isEqualType objNull) then {
        if (!isNull _e) then { _ent = _e; _kind = "Object"; };
    };
    if (_e isEqualType grpNull) then {
        if (!isNull _e) then { _ent = _e; _kind = "Group"; };
    };
    if (_e isEqualType []) then {
        if ((count _e) == 2) then { _ent = _e; _kind = "Waypoint"; };
    };
    if (_e isEqualType "") then {
        if (_e != "") then { _ent = _e; _kind = "Marker"; };
    };
    [_kind, _ent]
