    // The Eden object or group of a uuid. Waypoints and markers also come back as
    // objNull: use EEM_fnc_edenAny for those.
    //   [uuid] call EEM_fnc_edenOfUuid  ->  object or group, objNull when unresolved
    params ["_uuid"];
    // Logs are debug-only: this runs for every op and presence tick, and each RPT
    // line is a synchronous disk write on the frame thread.
    private _dbg = missionNamespace getVariable ["EEM_debug", false];
    private _u2e = missionNamespace getVariable ["EEM_uuidToEden", createHashMap];
    private _edenId = _u2e getOrDefault [_uuid, nil];
    if (isNil "_edenId") exitWith {
        if (_dbg) then { diag_log text format ["[EEM] edenOfUuid %1: not registered (map size %2)", _uuid, count _u2e]; };
        objNull
    };
    private _ent = get3DENEntity _edenId;
    if (_dbg) then { diag_log text format ["[EEM] edenOfUuid %1: edenId=%2 rawType=%3", _uuid, _edenId, typeName _ent]; };
    if (isNil "_ent") exitWith { objNull };
    [_ent] call EEM_fnc_resolveEnt
