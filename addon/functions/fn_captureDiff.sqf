    // Diff the live mission against EEM_baseline and send the resulting ops as one batch.
    // Not during a remote apply or the short suspend window after one.
    //   call EEM_fnc_captureDiff      from fn_captureTick only (see fn_pump)
    // Expected skips, retried by captureTick: no log line (this runs every debounce).
    if (call EEM_fnc_applyBusy) exitWith { false };
    if (diag_tickTime < (missionNamespace getVariable ["EEM_captureSuspendUntil", 0])) exitWith { false };
    // Reentrancy guard. SQF has no try/finally, so the flag is a start time: one
    // older than 5 s means a previous diff threw, and it is reset (and logged).
    private _since = missionNamespace getVariable ["EEM_capturingSince", -1];
    if ((_since >= 0) && {((diag_tickTime - _since) < 5)}) exitWith {
        if (!(missionNamespace getVariable ["EEM_onceCaptureReenter", false])) then { missionNamespace setVariable ["EEM_onceCaptureReenter", true]; ["warn", "capture", "reentered", ["why", "a diff is running", "then", "skipped, logged once"]] call EEM_fnc_log; };
        false
    };
    if (_since >= 0) then {
        ["warn", "capture", "flag reset", ["agoS", diag_tickTime - _since, "why", "a previous diff never finished"]] call EEM_fnc_log;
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

    // Created or changed. Each processed entity is written into _base, so a pass cut
    // by the cap leaves the rest to be diffed on the next tick.
    {
        private _edenKey = _x;
        private _rec = _y; // [uuid, hash, dump, entity, catIndex]
        private _old = _base get _edenKey;
        if (isNil "_old") then {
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

    // Deleted. Skipped on a truncated pass; picked up on a later tick.
    if (!_limited) then {
        {
            private _edenKey = _x;
            if (!(_edenKey in _now)) then {
                private _old = _y; // [uuid, hash, dump, entity, catIndex]
                // A group a remote delete left standing (fn_applyDelete KEPT) is already
                // deleted on the server: its disappearance here is not sent again.
                private _rdm = missionNamespace getVariable ["EEM_remoteDeleted", createHashMap];
                if ((_old select 0) in _rdm) then {
                    _rdm deleteAt (_old select 0);
                    ["info", "capture", "emptied group not sent", ["uuid", (_old select 0), "why", "remote delete"]] call EEM_fnc_log;
                } else {
                    _ops pushBack (["entity.delete", _old] call EEM_fnc_makeDeleteOp);
                };
                _dead pushBack _edenKey;
                _dRecs pushBack _old;
            };
            if (count _ops >= _maxOps) then { _limited = true; break; };
        } forEach _base;
    };

    // A local class swap shows as a delete + create at the same place: merged into one
    // entity.type for the existing uuid. Skipped on a truncated pass.
    if (!_limited) then { [_ops, _now, _base, _cKeys, _dRecs] call EEM_fnc_coalesceSwaps; };

    if (_limited) then {
        // Keep the partial baseline: taking the full snapshot here would mark
        // everything past the cap as synced and it would never be sent.
        { _base deleteAt _x; } forEach _dead;
        missionNamespace setVariable ["EEM_baseline", _base];
        missionNamespace setVariable ["EEM_captureTimer", diag_tickTime];
        ["warn", "capture", "op cap reached", ["cap", _maxOps, "then", "remainder carried to the next window"]] call EEM_fnc_log;
    } else {
        missionNamespace setVariable ["EEM_baseline", _now];
    };

    // Connections and mission attributes go after the entity ops, so a link never
    // reaches a peer before its endpoints. Skipped on a truncated pass.
    if (!_limited) then {
        // Layers and comments first: an object's a._layer path names a layer that should exist.
        _ops append (["capture"] call EEM_fnc_lcCapture);
        _ops append (call EEM_fnc_genCapture);
        _ops append (call EEM_fnc_wpOrderOps);
        _ops append (call EEM_fnc_captureConns);
        _ops append (call EEM_fnc_captureMission);
    };

    // All ops of this window are one user action and share a batch id, which is what
    // undo/redo work on (a unit, its group and their link undo together).
    private _batch = "";
    if ((count _ops) > 0) then { _batch = call EEM_fnc_newOpId; };
    {
        _x set ["batch", _batch];
        [_x] call EEM_fnc_sendOp;
    } forEach _ops;
    // One line per window that sent something: proves the capture path runs in a real game.
    if ((count _ops) > 0) then { ["info", "capture", "sent", ["ops", count _ops, "batch", _batch]] call EEM_fnc_log; };
    // The count watch of fn_captureTick compares against what this diff saw.
    // The same signature as the count watch (fn_countSig): a different shape here would re-arm the capture every half second.
    missionNamespace setVariable ["EEM_countWatchSig", (call EEM_fnc_countSig)];
    missionNamespace setVariable ["EEM_capturingSince", -1];
