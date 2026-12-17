    // Queue one remote op and apply it inside a collect3DENHistory block, so each
    // remote op is one local undo step. The work happens in fn_applyDispatch.
    //   [op] call EEM_fnc_applySingle      from fn_applyOrdered, the heal and the resync
    params ["_op"];
    private _depth = missionNamespace getVariable ["EEM_applyDepth", 0];
    if (_depth <= 0) then { missionNamespace setVariable ["EEM_applyDepthSince", diag_tickTime]; };
    missionNamespace setVariable ["EEM_applyDepth", _depth + 1];
    private _type = _op get "type";
    private _payload = _op getOrDefault ["payload", createHashMap];
    private _uuid = _op get "entityId";
    if (!(_payload isEqualType createHashMap)) then { _payload = createHashMap; };
    // undo.inverse: apply the inner effect under the outer entity id (the inner op
    // carries only type and payload).
    if (_type == "undo.inverse") then {
        private _inner = _payload getOrDefault ["inverse", nil];
        private _innerOk = false;
        if (!isNil "_inner") then { _innerOk = (_inner isEqualType createHashMap); };
        if (_innerOk) then {
            _type = _inner getOrDefault ["type", ""];
            _payload = _inner getOrDefault ["payload", createHashMap];
            if (!(_payload isEqualType createHashMap)) then { _payload = createHashMap; };
        } else {
            ["warn", "apply", "inverse unusable", ["uuid", _uuid, "why", "undo.inverse without a usable inverse"]] call EEM_fnc_log;
            _type = "";
        };
    };

    // No custom label or icon on the history entry: the icon paths tried did not load.
    //
    // collect3DENHistory may run its block deferred, after the next op has been
    // queued. A shared variable or a closure over locals then reads the wrong op and
    // re-creates an entity under another uuid without any error. So the block pops
    // the front of a FIFO: blocks run in the order they were opened, and the n-th
    // block takes the n-th op. It looks over-built for what it does; it is the smallest
    // thing that kept every uuid on the right entity.
    // Nothing may assume the change has happened when this function returns:
    // idempotency (applyCreate) and the baseline refresh run in applyDispatch.
    // EEM_debug = true logs push/pop sequence numbers on both sides.
    private _q = missionNamespace getVariable ["EEM_applyQueue", []];
    _q pushBack [_type, _uuid, _payload];
    missionNamespace setVariable ["EEM_applyQueue", _q];
    private _queued = count _q;
    private _dbg = missionNamespace getVariable ["EEM_debug", false];
    if (_dbg) then {
        private _seqPush = (missionNamespace getVariable ["EEM_applySeqPush", 0]) + 1;
        missionNamespace setVariable ["EEM_applySeqPush", _seqPush];
        diag_log text format ["[EEM-DBG] applySingle push seq=%1 type=%2 uuid=%3 queued=%4", _seqPush, _type, _uuid, _queued];
    };
    collect3DENHistory { [] call EEM_fnc_applyDispatch; };
    if (_dbg) then {
        // Under deferral the queue has not shrunk yet; that is normal.
        private _left = missionNamespace getVariable ["EEM_applyQueue", []];
        diag_log text format ["[EEM-DBG] applySingle after collect3DENHistory: queued=%1 left=%2", _queued, count _left];
    };

    missionNamespace setVariable ["EEM_applyDepth", (missionNamespace getVariable ["EEM_applyDepth", 1]) - 1];
    // Short suspend so the history handler fired by our own edit is ignored;
    // captureTick keeps its trigger armed through it.
    missionNamespace setVariable ["EEM_captureSuspendUntil", diag_tickTime + 0.25];
