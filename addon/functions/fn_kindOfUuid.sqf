    // The kind ("Object", "Group", "Waypoint", ...) of a registered entity:
    // from its baseline record, else from the shape of the live entity.
    //   [uuid] call EEM_fnc_kindOfUuid  ->  kind string, "" when unknown
    params ["_uuid"];
    private _dc = [_uuid] call EEM_fnc_dumpOfUuid;
    if ((count _dc) >= 2) exitWith { [(_dc select 1)] call EEM_fnc_kindAt };
    private _e = [_uuid] call EEM_fnc_edenAny;
    private _ra = [_e] call EEM_fnc_resolveAny;
    _ra select 0
