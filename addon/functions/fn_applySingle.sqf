    params ["_op"];
    private _depth = missionNamespace getVariable ["EEM_applyDepth", 0];
    missionNamespace setVariable ["EEM_applyDepth", _depth + 1];
    private _type = _op get "type";
    private _payload = _op get "payload";
    private _uuid = _op get "entityId";
    // Collaborative-undo wrapper: apply the INNER effect under the OUTER
    // entity id (the inner op carries type+payload only).
    if (_type == "undo.inverse") then {
        private _inner = _payload getOrDefault ["inverse", nil];
        if (!isNil "_inner") then {
            _type = _inner getOrDefault ["type", ""];
            _payload = _inner getOrDefault ["payload", createHashMap];
        } else {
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
    // collect3DENHistory takes CODE and runs it DEFERRED. Three designs were
    // tried and the log distinguishes all of them, because the failure is
    // invisible: the entity is re-created under a plausible uuid that belongs
    // to something else, and nothing complains.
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
    // pushed op, and there is nothing to go stale. The queue is drained one entry
    // per block, and the drain is logged when it is not exactly one, because an
    // imbalance here would silently apply the wrong operation to the wrong entity
    // and that is the failure this whole comment exists to describe.
    private _q = missionNamespace getVariable ["EEM_applyQueue", []];
    _q pushBack [_type, _uuid, _payload];
    missionNamespace setVariable ["EEM_applyQueue", _q];
    private _queued = count _q;
    collect3DENHistory { [] call EEM_fnc_applyDispatch; };
    private _left = missionNamespace getVariable ["EEM_applyQueue", []];
    if ((count _left) != (_queued - 1)) then {
        diag_log text format ["[EEM] applySingle: QUEUE IMBALANCE pushed=%1 left=%2 type=%3 uuid=%4", _queued, count _left, _type, _uuid];
    };

    missionNamespace setVariable ["EEM_applyDepth", (missionNamespace getVariable ["EEM_applyDepth", 1]) - 1];
    // Short suspend so the history handler fired by our own scripted edit is ignored
    missionNamespace setVariable ["EEM_captureSuspendUntil", diag_tickTime + 0.5];
