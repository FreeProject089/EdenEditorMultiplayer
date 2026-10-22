    params ["_op"];
    // D1: detached: the server would refuse it (op.rejected "detached"); it is not even sent.
    if ((missionNamespace getVariable ["EEM_detached", false]) isEqualTo true) exitWith {
        diag_log "[EEM] sendOp: detached (different map), the op is not sent";
        false
    };
    // Stash the undo preimage (maker-attached "_pre", [] = none) OUTSIDE the
    // op so it never goes on the wire, then strip it before encoding.
    // (deleteAt is only called when the key exists — missing-key behavior
    // is not relied upon anywhere in this codebase.)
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
    // Phase 12: tag the op with the branch this client is editing. The server
    // re-attributes it authoritatively (it never trusts a client-supplied
    // branch), but sending it keeps the op log readable and lets a client be
    // honest about intent. See docs/BRANCHES.md.
    _op set ["branch", missionNamespace getVariable ["EEM_branch", "main"]];
    // Record own ids for echo suppression + per-user undo stack. All three
    // structures are BOUNDED: a long session (or one dominated by drag
    // gestures) used to grow them, and every preimage, without limit.
    private _seen = missionNamespace getVariable ["EEM_seenOpIds", []];
    _seen pushBack _opId;
    if ((count _seen) > 500) then { _seen = _seen select [(count _seen) - 500, 500]; };
    missionNamespace setVariable ["EEM_seenOpIds", _seen];
    private _my = missionNamespace getVariable ["EEM_myOps", []];
    _my pushBack _op;
    while { (count _my) > 200 } do {
        private _evicted = _my deleteAt 0;
        private _evId = _evicted getOrDefault ["operationId", ""];
        if (_evId in _preMap) then { _preMap deleteAt _evId; };
    };
    missionNamespace setVariable ["EEM_myOps", _my];
    // A new local edit invalidates the redo stack: a later redo would replay a
    // stale absolute transform or attribute over newer work. Undo and redo
    // themselves are exempt (undoMyLast pushes the redo entry AFTER sending).
    if ((_op get "type") != "undo.inverse") then {
        if (!(missionNamespace getVariable ["EEM_inRedo", false])) then {
            missionNamespace setVariable ["EEM_redoStack", []];
        };
    };
    // The entity this client is editing right now, for the "editing" badge peers
    // draw (K3). Any own entity.* op counts; presenceTick stops reporting it 3 s
    // after the last one.
    private _opType = _op getOrDefault ["type", ""];
    if ((_opType find "entity.") == 0) then {
        missionNamespace setVariable ["EEM_editingUuid", _op getOrDefault ["entityId", ""]];
        missionNamespace setVariable ["EEM_editingAt", diag_tickTime];
    };
    // Not in a session: the op is recorded above (undo bookkeeping) but there is
    // nobody to send it to; with an empty sessionId the server can only answer
    // unknown-session.
    if ((_op getOrDefault ["sessionId", ""]) == "") exitWith {
        diag_log text format ["[EEM] sendOp: not in a session, op %1 kept locally and not sent", _opId];
    };
    // For the Sync check (dock, Settings): the last op this client sent.
    private _plTx = _op getOrDefault ["payload", createHashMap];
    private _keyTx = "";
    if (_plTx isEqualType createHashMap) then { _keyTx = _plTx getOrDefault ["key", ""]; };
    missionNamespace setVariable ["EEM_lastOpTx", [diag_tickTime, _opType, _keyTx]];
    ["EEM", "send", [([_op] call EEM_fnc_opToJson)]] call EEM_fnc_extCall;
