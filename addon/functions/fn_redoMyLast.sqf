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
    //
    // SHAPE MATTERS. dumpOfUuid returns [dump, catIndex]. invertOp reads the
    // preimage as the bare dump [pos, rot, class, name, desc, init] for
    // transform/attribute, and as [dump, catIndex] only for delete. Storing the
    // pair for a transform made "undo the redo" write the whole pair as the
    // position. Create has no preimage.
    private _dc = [_orig get "entityId"] call EEM_fnc_dumpOfUuid;
    private _pre = [];
    private _rt = _orig get "type";
    if ((_rt == "entity.transform") || {(_rt == "entity.attribute")}) then {
        if ((count _dc) >= 1) then { _pre = _dc select 0; };
    };
    if (_rt == "entity.delete") then { _pre = _dc; };
    _op set ["_pre", _pre];
    // Undo/redo re-submissions must have their EFFECT applied when the server
    // echoes them back (an own transform/attribute echo is otherwise skipped),
    // and must not clear the redo stack they came from.
    private _eff = missionNamespace getVariable ["EEM_effectOps", createHashMap];
    _eff set [(_op get "operationId"), true];
    missionNamespace setVariable ["EEM_effectOps", _eff];
    missionNamespace setVariable ["EEM_inRedo", true];
    [_op] call EEM_fnc_sendOp;
    missionNamespace setVariable ["EEM_inRedo", false];
    systemChat ("[EEM] " + (["msg.redoSubmitted"] call EEM_fnc_tr));
    diag_log text format ["[EEM] redo %1", (_op get "operationId")];
