    // Forget a parked record (it materialised, or a remote delete removed it).
    //   [uuid] call EEM_fnc_missingDrop  ->  true when a record was removed
    params [["_uuid", "", [""]]];
    private _map = missionNamespace getVariable ["EEM_missing", createHashMap];
    missionNamespace setVariable ["EEM_missing", _map];
    if !(_uuid in _map) exitWith { false };
    _map deleteAt _uuid;
    missionNamespace setVariable ["EEM_missingDirty", true];
    diag_log text format ["[EEM] missingDrop: %1 no longer parked (%2 left)", _uuid, count _map];
    true
