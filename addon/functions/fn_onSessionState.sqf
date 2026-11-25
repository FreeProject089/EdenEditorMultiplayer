    // Join bulk state: the ops tail, plus the snapshot when the tail alone cannot
    // bring this client up to date. Only queues; the unscheduled drains apply.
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
    // A resume / Rejoin answer behind what this client applied means the server lost the
    // session (restart) and the join made a new empty one. Verifying would heal the scene
    // against nothing: skip it and drop the resume record.
    if ((_kind == "session.state") && {(_rev < _last)} && {((missionNamespace getVariable ["EEM_resumeVerifyAt", -1]) >= 0)}) then {
        missionNamespace setVariable ["EEM_resumeVerifyAt", -1];
        uiNamespace setVariable ["EEM_resume", nil];
        diag_log text format ["[EEM] preview: the session came back at rev %1, below lastApplied %2 (it vanished on the server); verify skipped, resume record dropped", _rev, _last];
        [(["msg.resumeGone", _rev, _last] call EEM_fnc_tr), 1] call EEM_fnc_menuSay;
    };

    private _first = -1;
    if ((count _ops) > 0) then {
        private _o0 = _ops select 0;
        if (_o0 isEqualType createHashMap) then { _first = _o0 getOrDefault ["revision", -1]; };
    };

    // In a compacted log the tail starts after the snapshot revision, a gap no resync
    // can fill. Then the snapshot is the state to adopt and the tail continues from it.
    // With a contiguous tail the ops alone are enough and nothing is wiped.
    private _needSnap = false;
    if (_haveSnap && {(_snapRev > _last)}) then {
        if (((count _ops) == 0) || {(_first > (_last + 1))}) then { _needSnap = true; };
    };

    if ((count _ops) > 0) then {
        private _box = missionNamespace getVariable ["EEM_inbox", []];
        _box append _ops;
        missionNamespace setVariable ["EEM_inbox", _box];
    };
    // Wipe and rebuild on an explicit restore, or in the compacted-log case.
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

    // The missing content may be installed now: retry parked records on the next drain.
    missionNamespace setVariable ["EEM_missingRetry", true];
    // Joined: capture and presence may run. The baseline is rebuilt in the next drain,
    // before the ops above apply, so existing local content is adopted, not announced.
    if (_kind == "session.state") then {
        missionNamespace setVariable ["EEM_joined", true];
        // Rebuild the baseline only on a first join or a session change
        // (resetSessionState clears EEM_baselineFor).
        private _bf = missionNamespace getVariable ["EEM_baselineFor", ""];
        private _sidNow = missionNamespace getVariable ["EEM_sessionId", ""];
        if (_bf != _sidNow) then {
            missionNamespace setVariable ["EEM_rebaselinePending", true];
            missionNamespace setVariable ["EEM_baselineFor", _sidNow];
        } else {
            // Reconnect to the same session: the baseline is kept so edits made
            // offline are diffed and sent, not absorbed. Arm the capture timer,
            // since nothing else will if Eden is not touched again.
            if (!(missionNamespace getVariable ["EEM_rebaselinePending", false])) then {
                missionNamespace setVariable ["EEM_captureTimer", diag_tickTime];
            };
        };
    };
