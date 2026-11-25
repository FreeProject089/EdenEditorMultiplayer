    // edenOfUuid for every entity shape. edenOfUuid returns objNull for waypoints and
    // markers because its callers use isNull, which throws on those; test this
    // function's answer with entAlive instead.
    //   [uuid] call EEM_fnc_edenAny  ->  entity, or objNull when unresolved
    params ["_uuid"];
    private _u2e = missionNamespace getVariable ["EEM_uuidToEden", createHashMap];
    private _edenId = _u2e getOrDefault [_uuid, nil];
    if (isNil "_edenId") exitWith { objNull };
    private _e = get3DENEntity _edenId;
    if (isNil "_e") exitWith { objNull };
    private _ra = [_e] call EEM_fnc_resolveAny;
    _ra select 1
