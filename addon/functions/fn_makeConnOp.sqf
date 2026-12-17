    // Build a connection op.
    //   ["connection.add" | "connection.remove", [type, fromUuid, toUuid]] call EEM_fnc_makeConnOp  ->  op HashMap
    params ["_opType", "_rec"];
    private _op = createHashMap;
    _op set ["operationId", call EEM_fnc_newOpId];
    _op set ["clientId", missionNamespace getVariable ["EEM_clientId", ""]];
    _op set ["sessionId", missionNamespace getVariable ["EEM_sessionId", ""]];
    _op set ["revision", 0];
    // The id the server keys connection ops under (head_key in server-rs/src/operations.rs).
    _op set ["entityId", "connection"];
    _op set ["baseRevision", missionNamespace getVariable ["EEM_lastApplied", 0]];
    _op set ["type", _opType];
    _op set ["timestamp", floor (diag_tickTime * 1000)];
    _op set ["payload", createHashMapFromArray [["connection", _rec select 0], ["from", _rec select 1], ["to", _rec select 2]]];
    _op set ["_pre", []];
    _op
