    // Redo this client's most recently undone batch: every op in its original order, each
    // as a new op (new id) that keeps its entity uuid, all under one new batch id.
    //   [] call EEM_fnc_redoMyLast      (no useful return value)
    private _redo = missionNamespace getVariable ["EEM_redoStack", []];
    if (_redo isEqualTo []) exitWith { systemChat ("[EEM] " + (["msg.nothingToRedo"] call EEM_fnc_tr)); };
    private _batchOps = _redo deleteAt ((count _redo) - 1);
    missionNamespace setVariable ["EEM_redoStack", _redo];
    private _newBatch = call EEM_fnc_newOpId;
    // Redo re-submissions must have their effect applied when the server echoes them
    // (own transform/attribute echoes are otherwise skipped), and must not clear the redo stack.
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
        _op set ["timestamp", floor (diag_tickTime * 1000)];
        _op set ["payload", (_orig get "payload")];
        // Preimage for undoing this redo is the current (post-undo) state.
        // dumpOfUuid returns [dump, catIndex]; invertOp expects the bare dump for
        // transform/attribute and the pair only for delete. Create has no preimage.
        private _dc = [_orig get "entityId"] call EEM_fnc_dumpOfUuid;
        private _pre = [];
        private _rt = _orig get "type";
        if ((_rt == "entity.transform") || {(_rt == "entity.attribute")}) then {
            if ((count _dc) >= 1) then { _pre = _dc select 0; };
        };
        if (_rt == "entity.delete") then { _pre = _dc; };
        // Generic "a." attribute: the preimage is its current value, as ["a", value].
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
