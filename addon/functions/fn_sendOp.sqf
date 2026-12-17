    // Record an own op (echo suppression, undo bookkeeping) and send it.
    //   [op] call EEM_fnc_sendOp
    params ["_op"];
    // Detached (different map): the server would reject it, so it is not sent.
    if ((missionNamespace getVariable ["EEM_detached", false]) isEqualTo true) exitWith {
        diag_log "[EEM] sendOp: detached (different map), the op is not sent";
        false
    };
    // Keep the undo preimage ("_pre", [] = none) outside the op so it never goes on the wire.
    private _opId = _op get "operationId";
    private _pre = [];
    private _hasPre = false;
    {
        if (_x == "_pre") then {
            _hasPre = true;
            _pre = _y;
            if (isNil "_pre") then { _pre = []; };
        };
    } forEach _op;
    private _preMap = missionNamespace getVariable ["EEM_myPreimages", createHashMap];
    _preMap set [_opId, _pre];
    missionNamespace setVariable ["EEM_myPreimages", _preMap];
    if (_hasPre) then { _op deleteAt "_pre"; };
    // The server assigns the branch itself; this only states intent (docs/dev/sync.md).
    _op set ["branch", missionNamespace getVariable ["EEM_branch", "main"]];
    // Own ids for echo suppression and the undo stack, all bounded: drag gestures in a
    // long session would otherwise grow them, with every preimage, without limit.
    private _seen = missionNamespace getVariable ["EEM_seenOpIds", []];
    _seen pushBack _opId;
    if ((count _seen) > 500) then { _seen = _seen select [(count _seen) - 500, 500]; };
    missionNamespace setVariable ["EEM_seenOpIds", _seen];
    // "_noUndo" (local key, never sent): an op that must stay off the undo stack (fn_lcCapture's
    // announce of a layer / comment the server never heard of, and their deletes). Undo would
    // otherwise delete a pre-existing layer, or stall on an op it cannot invert (fn_undoMyLast).
    private _noUndo = (_op getOrDefault ["_noUndo", false]) isEqualTo true;
    if ("_noUndo" in _op) then { _op deleteAt "_noUndo"; };
    if (_noUndo) then { _preMap deleteAt _opId; };
    private _my = missionNamespace getVariable ["EEM_myOps", []];
    if (!_noUndo) then { _my pushBack _op; };
    while { (count _my) > 200 } do {
        private _evicted = _my deleteAt 0;
        private _evId = _evicted getOrDefault ["operationId", ""];
        if (_evId in _preMap) then { _preMap deleteAt _evId; };
    };
    missionNamespace setVariable ["EEM_myOps", _my];
    // A new local edit clears the redo stack, or a redo would replay a stale absolute value
    // over newer work. Undo and redo are exempt (undoMyLast pushes its redo entry after sending),
    // and so is the tail of an earlier create (fn_genCapture): it is not a new edit.
    private _isTail = (_pre isEqualType []) && {(count _pre) == 2} && {((_pre select 0) isEqualTo "tail")};
    if (((_op get "type") != "undo.inverse") && {!_isTail}) then {
        if (!(missionNamespace getVariable ["EEM_inRedo", false])) then {
            missionNamespace setVariable ["EEM_redoStack", []];
        };
    };
    // Entity under edit, for the badge peers draw; presenceTick drops it 3 s after the last op.
    private _opType = _op getOrDefault ["type", ""];
    if ((_opType find "entity.") == 0) then {
        missionNamespace setVariable ["EEM_editingUuid", _op getOrDefault ["entityId", ""]];
        missionNamespace setVariable ["EEM_editingAt", diag_tickTime];
    };
    if ((_op getOrDefault ["sessionId", ""]) == "") exitWith {
        diag_log text format ["[EEM] sendOp: not in a session, op %1 kept locally and not sent", _opId];
    };
    // Read by the Sync check (dock, Settings).
    private _plTx = _op getOrDefault ["payload", createHashMap];
    private _keyTx = "";
    if (_plTx isEqualType createHashMap) then { _keyTx = _plTx getOrDefault ["key", ""]; };
    missionNamespace setVariable ["EEM_lastOpTx", [diag_tickTime, _opType, _keyTx]];
    ["op", "out"] call EEM_fnc_diagCount;
    ["EEM", "send", [([_op] call EEM_fnc_opToJson)]] call EEM_fnc_extCall;
