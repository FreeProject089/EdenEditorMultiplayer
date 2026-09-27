    params ["_uuid"];
    private _u2e = missionNamespace getVariable ["EEM_uuidToEden", createHashMap];
    private _e2u = missionNamespace getVariable ["EEM_edenToUuid", createHashMap];
    private _edenId = _u2e getOrDefault [_uuid, nil];
    _u2e deleteAt _uuid;
    if (!isNil "_edenId") then { _e2u deleteAt (str _edenId); };
    // Write the maps back: this is a writer, and the 2-arg getVariable hands
    // out a throwaway default when the variable is unset.
    missionNamespace setVariable ["EEM_uuidToEden", _u2e];
    missionNamespace setVariable ["EEM_edenToUuid", _e2u];
