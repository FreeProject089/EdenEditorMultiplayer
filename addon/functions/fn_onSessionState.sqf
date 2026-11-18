    // Join bulk state: the incremental ops tail, plus the snapshot when the tail
    // alone cannot bring this client up to date.
    // Scheduler-safe (queues only); the unscheduled drains apply.
    params ["_m"];
    private _kind = _m getOrDefault ["kind", ""];
    private _rev = _m getOrDefault ["revision", 0];
    private _snap = _m getOrDefault ["snapshot", nil];
    private _snapRev = -1;
    private _haveSnap = false;
    if (!isNil "_snap") then {
        if (_snap isEqualType createHashMap) then {
            _haveSnap = true;
            _snapRev = _snap getOrDefault ["revision", -1];
        };
    };
    private _ops = _m getOrDefault ["ops", []];
    if (!(_ops isEqualType [])) then { _ops = []; };
    private _last = missionNamespace getVariable ["EEM_lastApplied", 0];
    diag_log text format ["[EEM] session.state rev=%1 snapRev=%2 ops=%3 lastApplied=%4", _rev, _snapRev, count _ops, _last];
    // 0.4.9: the answer to a preview resume / Rejoin is BEHIND what this client applied: the
    // session vanished on the server meanwhile (restart) and the join made a new empty one. The
    // verify would "heal" the scene against nothing: skip it, drop the resume record, say so.
    if ((_kind == "session.state") && {(_rev < _last)} && {((missionNamespace getVariable ["EEM_resumeVerifyAt", -1]) >= 0)}) then {
        missionNamespace setVariable ["EEM_resumeVerifyAt", -1];
        uiNamespace setVariable ["EEM_resume", nil];
        diag_log text format ["[EEM] preview: the session came back at rev %1, below lastApplied %2 (it vanished on the server); verify skipped, resume record dropped", _rev, _last];
        [(["msg.resumeGone", _rev, _last] call EEM_fnc_tr), 1] call EEM_fnc_menuSay;
    };

    // First op of the tail, if any.
    private _first = -1;
    if ((count _ops) > 0) then {
        private _o0 = _ops select 0;
        if (_o0 isEqualType createHashMap) then { _first = _o0 getOrDefault ["revision", -1]; };
    };

    // A joiner into a compacted log: the server folded the older ops into the
    // snapshot, so the tail starts after the snapshot revision and its first op
    // is a gap (rev > lastApplied + 1) that no resync can fill - the joiner
    // parked forever and never applied anything. In that case the snapshot IS
    // the state to adopt, and the tail continues from its revision.
    // Only when the tail cannot start the client: with a contiguous tail the
    // ops alone are enough, and nothing is wiped.
    private _needSnap = false;
    if (_haveSnap && {(_snapRev > _last)}) then {
        if (((count _ops) == 0) || {(_first > (_last + 1))}) then { _needSnap = true; };
    };

    if ((count _ops) > 0) then {
        private _box = missionNamespace getVariable ["EEM_inbox", []];
        _box append _ops;
        missionNamespace setVariable ["EEM_inbox", _box];
    };
    // Explicit restore (menu "Restore latest snapshot" / snapshot.restore):
    // wipe + rebuild. Otherwise only the compacted-log case above triggers it.
    if (_haveSnap && {((_m getOrDefault ["restore", false]) || _needSnap)}) then {
        if (_needSnap) then {
            diag_log text format ["[EEM] session.state: the log is compacted (tail starts at %1, this client is at %2); adopting snapshot rev %3", _first, _last, _snapRev];
        };
        systemChat ("[EEM] " + (["msg.snapshotReceived"] call EEM_fnc_tr));
        missionNamespace setVariable ["EEM_restorePending", _snap];
    };
    if ((!_haveSnap) && {((count _ops) > 0)} && {(_first > (_last + 1))}) then {
        diag_log text format ["[EEM] session.state: the tail starts at rev %1 but this client is at %2 and no snapshot came with it; waiting for a resync", _first, _last];
    };

    // K2: a session.state may follow a mission the user just opened with the
    // missing content installed; parked records are retried on the next drain.
    missionNamespace setVariable ["EEM_missingRetry", true];
    // The server has answered a join: capture and presence may run. The
    // baseline is rebuilt in the next drain (BEFORE the ops above are applied),
    // so content that already existed locally is adopted, not announced.
    if (_kind == "session.state") then {
        missionNamespace setVariable ["EEM_joined", true];
        // Rebuild the baseline only when it was not built for THIS session
        // (first join, or a session change: resetSessionState clears
        // EEM_baselineFor). A reconnect to the same session keeps the baseline,
        // so edits made while disconnected are still announced by the next diff
        // instead of being absorbed.
        private _bf = missionNamespace getVariable ["EEM_baselineFor", ""];
        private _sidNow = missionNamespace getVariable ["EEM_sessionId", ""];
        if (_bf != _sidNow) then {
            missionNamespace setVariable ["EEM_rebaselinePending", true];
            missionNamespace setVariable ["EEM_baselineFor", _sidNow];
        } else {
            // Reconnect to the SAME session: the baseline is kept ON PURPOSE so
            // that edits made while offline are diffed and sent, not absorbed.
            // Nothing arms the capture timer when nobody touches Eden again, so
            // arm it now (captureTick waits for EEM_joined and for any pending
            // rebaseline). The ops queued above apply first, in drainInbox.
            if (!(missionNamespace getVariable ["EEM_rebaselinePending", false])) then {
                missionNamespace setVariable ["EEM_captureTimer", diag_tickTime];
            };
        };
    };
