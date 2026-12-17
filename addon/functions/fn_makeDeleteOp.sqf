    // Builds the entity.delete op for an entity that just left Eden (fn_captureDiff, autotests).
    //   ["entity.delete", oldRecord] call EEM_fnc_makeDeleteOp  ->  op (HashMap)
    params ["_tag", "_old"];
    // _old: [uuid, hash, dump, entity, catIndex]
    // The preimage keeps what can no longer be read once the entity is gone, so undo
    // can recreate it: dump, category, generic attributes (genBase), its group
    // (connBaseline still holds the link) and, for a waypoint, its rank in the route.
    private _uuid = _old select 0;
    private _op = createHashMap;
    _op set ["operationId", call EEM_fnc_newOpId];
    _op set ["clientId", missionNamespace getVariable ["EEM_clientId", ""]];
    _op set ["sessionId", missionNamespace getVariable ["EEM_sessionId", ""]];
    _op set ["revision", 0];
    _op set ["entityId", _uuid];
    _op set ["baseRevision", missionNamespace getVariable ["EEM_lastApplied", 0]];
    _op set ["type", "entity.delete"];
    _op set ["timestamp", floor (diag_tickTime * 1000)];
    _op set ["payload", createHashMap];
    private _ci = 0; // Objects; see AGENTS.md §4.20.
    if ((count _old) >= 5) then { _ci = _old select 4; };
    private _gpairs = [];
    private _gbm = (missionNamespace getVariable ["EEM_genBase", createHashMap]) getOrDefault [_uuid, nil];
    if (!isNil "_gbm") then {
        if (_gbm isEqualType createHashMap) then {
            {
                _gpairs pushBack [_x, _y];
            } forEach _gbm;
        };
    };
    // Values of attributes this installation does not define (a mod it lacks) were kept by
    // fn_genWrite: they go into the preimage too, so an undo gives them back to the session.
    private _hm = (missionNamespace getVariable ["EEM_genHeld", createHashMap]) getOrDefault [_uuid, createHashMap];
    {
        private _hk = _x;
        if (({(_x select 0) isEqualTo _hk} count _gpairs) == 0) then { _gpairs pushBack [_hk, _y]; };
    } forEach _hm;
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
