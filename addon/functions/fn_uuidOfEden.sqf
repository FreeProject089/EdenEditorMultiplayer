    params ["_edenId"];
    private _e2u = missionNamespace getVariable "EEM_edenToUuid";
    _e2u getOrDefault [str _edenId, ""]
