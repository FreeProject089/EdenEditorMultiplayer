    // Guard 1: remote apply in progress (self-healing, see applyBusy) or inside
    // the short suspend window that follows one.
    if (call EEM_fnc_applyBusy) exitWith {};
    if (diag_tickTime < (missionNamespace getVariable ["EEM_captureSuspendUntil", 0])) exitWith {};
    // Guard 2: reentrancy. SQF has no try/finally, so a throw between the set
    // and the clear below would leave a boolean flag true forever and every
    // later capture would exit silently. The flag is a start time instead: one
    // older than 5 s cannot be a diff in progress, so it is healed, loudly.
    private _since = missionNamespace getVariable ["EEM_capturingSince", -1];
    if ((_since >= 0) && {((diag_tickTime - _since) < 5)}) exitWith {};
    if (_since >= 0) then {
        diag_log text format ["[EEM] captureDiff: a previous diff never finished (%1 s ago, it threw), flag reset", diag_tickTime - _since];
    };
    missionNamespace setVariable ["EEM_capturingSince", diag_tickTime];

    private _base = missionNamespace getVariable ["EEM_baseline", createHashMap];
    missionNamespace setVariable ["EEM_baseline", _base];
    private _now = call EEM_fnc_snapshotLocal;
    private _ops = [];
    private _maxOps = missionNamespace getVariable ["EEM_maxOpsPerWindow", 200];
    private _limited = false;
    private _dead = [];
    private _cKeys = [];
    private _dRecs = [];

    // Created or changed. Each processed entity is also written into _base, so
    // if the cap below truncates the pass the baseline holds exactly what was
    // emitted and the rest is diffed again on the next tick.
    {
        private _edenKey = _x;
        private _rec = _y; // [uuid, hash, dump, entity, catIndex]
        private _old = _base get _edenKey;
        if (isNil "_old") then {
            // created (or adopted)
            _ops pushBack (["entity.create", _rec] call EEM_fnc_makeCreateOp);
            _cKeys pushBack _edenKey;
        } else {
            if ((_old select 1) != (_rec select 1)) then {
                _ops append (["entity.attribute-or-transform", _old, _rec] call EEM_fnc_makeUpdateOps);
            };
        };
        _base set [_edenKey, _rec];
        if (count _ops >= _maxOps) then { _limited = true; break; };
    } forEach _now;

    // Deleted (`in` - never get-on-missing). Skipped when the pass above was
    // already truncated: deletions are picked up on a later tick.
    if (!_limited) then {
        {
            private _edenKey = _x;
            if (!(_edenKey in _now)) then {
                private _old = _y; // [uuid, hash, dump, entity, catIndex]
                _ops pushBack (["entity.delete", _old] call EEM_fnc_makeDeleteOp);
                _dead pushBack _edenKey;
                _dRecs pushBack _old;
            };
            if (count _ops >= _maxOps) then { _limited = true; break; };
        } forEach _base;
    };

    // A local class swap (Eden replaced the object) is a delete + a create at the
    // same place: merged into one entity.type for the existing uuid. Skipped on a
    // truncated pass, where one half may not have been seen yet.
    if (!_limited) then { [_ops, _now, _base, _cKeys, _dRecs] call EEM_fnc_coalesceSwaps; };

    if (_limited) then {
        // Cap reached. The old code replaced the baseline with the FULL
        // snapshot here, so everything past the cap (a big paste, a large
        // multi-select move) counted as already synced and was never sent.
        { _base deleteAt _x; } forEach _dead;
        missionNamespace setVariable ["EEM_baseline", _base];
        missionNamespace setVariable ["EEM_captureTimer", diag_tickTime];
        diag_log text format ["[EEM] captureDiff: cap of %1 ops reached, remainder carried to the next window", _maxOps];
    } else {
        missionNamespace setVariable ["EEM_baseline", _now];
    };

    // Connections and mission attributes ride after the entity ops, so a link
    // never reaches a peer before its endpoints. Skipped on a truncated pass.
    if (!_limited) then {
        // Generic attributes of the selected / unread / rotating-slice entities.
        _ops append (call EEM_fnc_genCapture);
        _ops append (call EEM_fnc_wpOrderOps);
        _ops append (call EEM_fnc_captureConns);
        _ops append (call EEM_fnc_captureMission);
    };

    // Idempotency is enforced inside EEM_fnc_sendOp / the seen-op filter.
    // Every op of this window is ONE user action: they share a batch id, which is
    // what undo/redo operate on (a unit, its auto group and their link are three
    // ops but a single "undo my last change").
    private _batch = "";
    if ((count _ops) > 0) then { _batch = call EEM_fnc_newOpId; };
    {
        _x set ["batch", _batch];
        [_x] call EEM_fnc_sendOp;
    } forEach _ops;
    missionNamespace setVariable ["EEM_capturingSince", -1];
