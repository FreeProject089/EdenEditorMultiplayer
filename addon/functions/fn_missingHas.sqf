    // Is this uuid a parked (missing-content) entity?  [uuid] call EEM_fnc_missingHas
    params [["_uuid", "", [""]]];
    private _map = missionNamespace getVariable ["EEM_missing", createHashMap];
    (_uuid in _map)
