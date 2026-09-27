    params ["_uuid", "_edenId"];
    private _u2e = missionNamespace getVariable "EEM_uuidToEden";
    private _e2u = missionNamespace getVariable "EEM_edenToUuid";
    _u2e set [_uuid, _edenId];
    _e2u set [str _edenId, _uuid];
