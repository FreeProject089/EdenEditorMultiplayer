    params ["_uuid"];
    private _u2e = missionNamespace getVariable "EEM_uuidToEden";
    private _e2u = missionNamespace getVariable "EEM_edenToUuid";
    private _edenId = _u2e get _uuid;
    _u2e deleteAt _uuid;
    if (!isNil "_edenId") then { _e2u deleteAt (str _edenId); };
