    // uuid registered for an Eden id, or "".
    //   [edenId] call EEM_fnc_uuidOfEden  ->  string
    params ["_edenId"];
    private _e2u = missionNamespace getVariable ["EEM_edenToUuid", createHashMap];
    _e2u getOrDefault [str _edenId, ""]
