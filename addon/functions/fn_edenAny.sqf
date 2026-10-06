    // edenOfUuid for every entity shape. edenOfUuid keeps returning objNull for a
    // waypoint or a marker (callers do isNull on it, which throws on those), so the
    // code that must reach them asks here and tests the answer with entAlive.
    //   [uuid] call EEM_fnc_edenAny  ->  entity, or objNull when unresolved
    params ["_uuid"];
    private _u2e = missionNamespace getVariable ["EEM_uuidToEden", createHashMap];
    private _edenId = _u2e getOrDefault [_uuid, nil];
    if (isNil "_edenId") exitWith { objNull };
    private _e = get3DENEntity _edenId;
    if (isNil "_e") exitWith { objNull };
    private _ra = [_e] call EEM_fnc_resolveAny;
    _ra select 1
