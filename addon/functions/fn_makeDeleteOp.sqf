    params ["_tag", "_old"];
    // _old: [uuid, hash, dump, entity, catIndex] — dump+catIndex become the
    // preimage so per-user undo can recreate the entity exactly.
    private _uuid = _old select 0;
    private _op = createHashMap;
    _op set ["operationId", call EEM_fnc_newOpId];
    _op set ["clientId", missionNamespace getVariable ["EEM_clientId", ""]];
    _op set ["sessionId", missionNamespace getVariable ["EEM_sessionId", ""]];
    _op set ["revision", 0];
    _op set ["entityId", _uuid];
    _op set ["baseRevision", missionNamespace getVariable ["EEM_lastApplied", 0]];
    _op set ["type", "entity.delete"];
    _op set ["timestamp", floor diag_tickTime * 1000];
    _op set ["payload", createHashMap];
    private _ci = 0; // all3DENEntities index 0 = OBJECTS (measured, RPT shape line), not 6
    if ((count _old) >= 5) then { _ci = _old select 4; };
    _op set ["_pre", [_old select 2, _ci]];
    _op
