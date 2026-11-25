    // Build a mission.attribute op.
    //   [[section, key, value]] call EEM_fnc_makeMissionOp  ->  op HashMap
    params ["_rec"];
    private _op = createHashMap;
    _op set ["operationId", call EEM_fnc_newOpId];
    _op set ["clientId", missionNamespace getVariable ["EEM_clientId", ""]];
    _op set ["sessionId", missionNamespace getVariable ["EEM_sessionId", ""]];
    _op set ["revision", 0];
    _op set ["entityId", "mission"];
    _op set ["baseRevision", missionNamespace getVariable ["EEM_lastApplied", 0]];
    _op set ["type", "mission.attribute"];
    _op set ["timestamp", floor (diag_tickTime * 1000)];
    _op set ["payload", createHashMapFromArray [["section", _rec select 0], ["key", _rec select 1], ["value", _rec select 2]]];
    _op set ["_pre", []];
    _op
