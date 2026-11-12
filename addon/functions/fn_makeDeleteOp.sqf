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
    // 0.4.6: besides the dump and the category, the preimage keeps what the entity is no longer asked
    // for once it is gone: its generic attributes (genBase), the group it was linked to (connBaseline,
    // still holding the link here) and, for a waypoint, its place in the route (EEM_wpOrderStore).
    private _gpairs = [];
    private _gbm = (missionNamespace getVariable ["EEM_genBase", createHashMap]) getOrDefault [_uuid, nil];
    if (!isNil "_gbm") then {
        if (_gbm isEqualType createHashMap) then {
            {
                _gpairs pushBack [_x, _y];
            } forEach _gbm;
        };
    };
    private _grpU = "";
    {
        private _cr = _y;
        if (((_cr select 0) == "Group") && {((_cr select 1) == _uuid)}) then { _grpU = _cr select 2; };
    } forEach (missionNamespace getVariable ["EEM_connBaseline", createHashMap]);
    private _rank = -1;
    if (([_ci] call EEM_fnc_kindAt) == "Waypoint") then {
        private _wl = (missionNamespace getVariable ["EEM_wpOrderStore", createHashMap]) getOrDefault [_grpU, []];
        _rank = _wl find _uuid;
    };
    _op set ["_pre", [(_old select 2), _ci, _gpairs, _grpU, _rank]];
    _op
