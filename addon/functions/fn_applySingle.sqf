    params ["_op"];
    private _depth = missionNamespace getVariable ["EEM_applyDepth", 0];
    if (_depth <= 0) then { missionNamespace setVariable ["EEM_applyDepthSince", diag_tickTime]; };
    missionNamespace setVariable ["EEM_applyDepth", _depth + 1];
    private _type = _op get "type";
    private _payload = _op getOrDefault ["payload", createHashMap];
    private _uuid = _op get "entityId";
    if (!(_payload isEqualType createHashMap)) then { _payload = createHashMap; };
    // Collaborative-undo wrapper: apply the INNER effect under the OUTER
    // entity id (the inner op carries type+payload only).
    if (_type == "undo.inverse") then {
        private _inner = _payload getOrDefault ["inverse", nil];
        private _innerOk = false;
        if (!isNil "_inner") then { _innerOk = (_inner isEqualType createHashMap); };
        if (_innerOk) then {
            _type = _inner getOrDefault ["type", ""];
            _payload = _inner getOrDefault ["payload", createHashMap];
            if (!(_payload isEqualType createHashMap)) then { _payload = createHashMap; };
        } else {
            diag_log text format ["[EEM] applySingle: undo.inverse without a usable inverse uuid=%1", _uuid];
            _type = "";
        };
    };

    // One remote op = one local undo step with recognizable label.
    // Plain form (no custom label/icon): candidate icon paths failed to load
    // in-engine (ENGINE-VERIFIED 2026-09-27: "Cannot load texture"); grouping
    // (the actual requirement - one undo step per remote op) is what matters.
    //
    // WHY A QUEUE, AND WHAT WAS TRIED FIRST
    // ------------------------------------
    // collect3DENHistory takes CODE and (per the measurements below) runs it
    // DEFERRED. Three designs were tried and the log distinguishes all of them,
    // because the failure is invisible: the entity is re-created under a
    // plausible uuid that belongs to something else, and nothing complains.
    //
    //   1. A SHARED missionNamespace key, written before the block and read
    //      inside it. The next op overwrites the key before the block runs:
    //
    //        [EEM] apply rev=2 type=entity.create uuid=ent_0637abe1e9583792
    //        [EEM] applyCreate ok uuid=ent_17bb303520df3dba
    //
    //   2. A closure over this function's locals. Better: it fixed AT6 and
    //      AT14c, which had been quietly wrong all along, but the redo still
    //      ran with no matching case and applyCreate never logged at all.
    //
    //   3. One dispatcher call with the values as ARGUMENTS, so SQF evaluates
    //      them where they are written. Fixed nothing: AT15c still
    //      "mapHas=false", with no applyCreate line in the log.
    //
    // A QUEUE is the shape that survives deferral. The block pops the FRONT of a
    // list rather than reading a slot, and the invariant is that history blocks
    // run in the order they were opened - so the n-th block consumes the n-th
    // pushed op, and there is nothing to go stale.
    //
    // CONSEQUENCE FOR EVERYTHING AROUND IT: nothing may assume the mutation has
    // happened when this function returns. So idempotency (applyCreate) and the
    // baseline refresh (fn_baselineSet) live in applyDispatch, at execution
    // time, not here at ordering time.
    //
    // EEM_debug logs a push/pop sequence number on both sides. Set
    // EEM_debug = true and read the RPT for one create/undo/redo to settle
    // "synchronous or deferred" with a measurement instead of an argument.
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
        // Only meaningful when the block ran synchronously: under deferral the
        // queue has not shrunk yet, and that is the normal case, not a defect.
        private _left = missionNamespace getVariable ["EEM_applyQueue", []];
        diag_log text format ["[EEM-DBG] applySingle after collect3DENHistory: queued=%1 left=%2", _queued, count _left];
    };

    missionNamespace setVariable ["EEM_applyDepth", (missionNamespace getVariable ["EEM_applyDepth", 1]) - 1];
    // Short suspend so the history handler fired by our own scripted edit is
    // ignored. Short because captureTick keeps the trigger armed through it, and
    // continuous incoming traffic re-suspends on every op.
    missionNamespace setVariable ["EEM_captureSuspendUntil", diag_tickTime + 0.25];
