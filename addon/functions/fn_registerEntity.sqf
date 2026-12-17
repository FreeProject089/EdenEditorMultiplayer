    // Record the uuid <-> Eden id mapping in both identity maps.
    //   [uuid, edenId] call EEM_fnc_registerEntity
    params ["_uuid", "_edenId"];
    // getVariable with a default returns a throwaway map when the variable is unset,
    // so the maps must be written back or every registration is lost.
    private _u2e = missionNamespace getVariable ["EEM_uuidToEden", createHashMap];
    private _e2u = missionNamespace getVariable ["EEM_edenToUuid", createHashMap];
    missionNamespace setVariable ["EEM_uuidToEden", _u2e];
    missionNamespace setVariable ["EEM_edenToUuid", _e2u];
    if (missionNamespace getVariable ["EEM_debug", false]) then {
        diag_log text format ["[EEM] register uuid=%1 edenId=%2 idType=%3", _uuid, _edenId, typeName _edenId];
    };
    _u2e set [_uuid, _edenId];
    _e2u set [str _edenId, _uuid];
