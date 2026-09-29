    private _redo = missionNamespace getVariable ["EEM_redoStack", []];
    if (_redo isEqualTo []) exitWith { systemChat ("[EEM] " + (["msg.nothingToRedo"] call EEM_fnc_tr)); };
    private _pair = _redo deleteAt ((count _redo) - 1);
    missionNamespace setVariable ["EEM_redoStack", _redo];
    private _orig = _pair select 0;
    // Fresh forward op with the original effect (new id, current base).
    private _op = createHashMap;
    _op set ["operationId", call EEM_fnc_newOpId];
    _op set ["clientId", missionNamespace getVariable ["EEM_clientId", ""]];
    _op set ["sessionId", missionNamespace getVariable ["EEM_sessionId", ""]];
    _op set ["revision", 0];
    _op set ["entityId", _orig get "entityId"];
    _op set ["baseRevision", missionNamespace getVariable ["EEM_lastApplied", 0]];
    _op set ["type", _orig get "type"];
    _op set ["timestamp", floor diag_tickTime * 1000];
    _op set ["payload", (_orig get "payload")];
    // Preimage for a future undo of this redo = CURRENT state (post-undo).
    _op set ["_pre", ([_orig get "entityId"] call EEM_fnc_dumpOfUuid)];
    [_op] call EEM_fnc_sendOp;
    systemChat ("[EEM] " + (["msg.redoSubmitted"] call EEM_fnc_tr));
    diag_log text format ["[EEM] redo %1", (_op get "operationId")];
