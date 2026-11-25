    // Remove a uuid from both identity maps.
    //   [uuid] call EEM_fnc_forgetEntity
    params ["_uuid"];
    private _u2e = missionNamespace getVariable ["EEM_uuidToEden", createHashMap];
    private _e2u = missionNamespace getVariable ["EEM_edenToUuid", createHashMap];
    private _edenId = _u2e getOrDefault [_uuid, nil];
    _u2e deleteAt _uuid;
    if (!isNil "_edenId") then { _e2u deleteAt (str _edenId); };
    // Write back: when unset, getVariable handed out a throwaway default map.
    missionNamespace setVariable ["EEM_uuidToEden", _u2e];
    missionNamespace setVariable ["EEM_edenToUuid", _e2u];
