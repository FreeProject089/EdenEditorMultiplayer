    // Redo my most recently undone BATCH: every op of that action, in its
    // original order, each as a fresh op (new id) that KEEPS its entity uuid,
    // all sharing one new batch id.
    private _redo = missionNamespace getVariable ["EEM_redoStack", []];
    if (_redo isEqualTo []) exitWith { systemChat ("[EEM] " + (["msg.nothingToRedo"] call EEM_fnc_tr)); };
    private _batchOps = _redo deleteAt ((count _redo) - 1);
    missionNamespace setVariable ["EEM_redoStack", _redo];
    private _newBatch = call EEM_fnc_newOpId;
    // Undo/redo re-submissions must have their EFFECT applied when the server
    // echoes them back (an own transform/attribute echo is otherwise skipped),
    // and must not clear the redo stack they came from.
    missionNamespace setVariable ["EEM_inRedo", true];
    {
        private _orig = _x;
        private _op = createHashMap;
        _op set ["operationId", call EEM_fnc_newOpId];
        _op set ["clientId", missionNamespace getVariable ["EEM_clientId", ""]];
        _op set ["sessionId", missionNamespace getVariable ["EEM_sessionId", ""]];
        _op set ["revision", 0];
        _op set ["entityId", _orig get "entityId"];
        _op set ["baseRevision", missionNamespace getVariable ["EEM_lastApplied", 0]];
        _op set ["type", _orig get "type"];
        _op set ["batch", _newBatch];
        _op set ["timestamp", floor diag_tickTime * 1000];
        _op set ["payload", (_orig get "payload")];
        // Preimage for a future undo of this redo = CURRENT state (post-undo).
        //
        // SHAPE MATTERS. dumpOfUuid returns [dump, catIndex]. invertOp reads the
        // preimage as the bare dump [pos, rot, class, name, desc, init] for
        // transform/attribute, and as [dump, catIndex] only for delete. Storing
        // the pair for a transform made "undo the redo" write the whole pair as
        // the position. Create has no preimage.
        private _dc = [_orig get "entityId"] call EEM_fnc_dumpOfUuid;
        private _pre = [];
        private _rt = _orig get "type";
        if ((_rt == "entity.transform") || {(_rt == "entity.attribute")}) then {
            if ((count _dc) >= 1) then { _pre = _dc select 0; };
        };
        if (_rt == "entity.delete") then { _pre = _dc; };
        // A generic attribute ("a." key): the preimage is the CURRENT value of that
        // property, read from the entity, in the ["a", value] shape invertOp expects.
        if (_rt == "entity.attribute") then {
            private _rk = (_orig get "payload") getOrDefault ["key", ""];
            if ((_rk isEqualType "") && {((_rk select [0, 2]) == "a.")}) then {
                private _re = [_orig get "entityId"] call EEM_fnc_edenAny;
                private _rv = [];
                if ([_re] call EEM_fnc_entAlive) then { _rv = [_re, (_rk select [2]), []] call EEM_fnc_attrOr; };
                _pre = [];
                if (!(_rv isEqualTo [])) then { _pre = ["a", _rv]; };
            };
        };
        _op set ["_pre", _pre];
        private _eff = missionNamespace getVariable ["EEM_effectOps", createHashMap];
        _eff set [(_op get "operationId"), true];
        missionNamespace setVariable ["EEM_effectOps", _eff];
        [_op] call EEM_fnc_sendOp;
        diag_log text format ["[EEM] redo %1 (%2) batch=%3", (_op get "operationId"), _rt, _newBatch];
    } forEach _batchOps;
    missionNamespace setVariable ["EEM_inRedo", false];
    systemChat ("[EEM] " + (["msg.redoSubmitted"] call EEM_fnc_tr));
    diag_log text format ["[EEM] redo batch %1: %2 op(s)", _newBatch, count _batchOps];
