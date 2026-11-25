    // uuid registered for an Eden id, or "".
    params ["_edenId"];
    private _e2u = missionNamespace getVariable ["EEM_edenToUuid", createHashMap];
    _e2u getOrDefault [str _edenId, ""]
