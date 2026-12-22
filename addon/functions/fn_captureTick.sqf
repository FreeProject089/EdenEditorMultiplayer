    // Per-frame capture driver: runs captureDiff once the history has been quiet for
    // the debounce time and nothing blocks it.
    //   call EEM_fnc_captureTick      from fn_pump, every frame
    // Entity-count watch, twice a second while joined: an entity created or deleted without a
    // history event still arms the capture. The fourth 0.6.0 run (2026-12-02 11:28) measured
    // that do3DENAction "PasteUnitOrig" / "PasteItems" fire neither OnHistoryChange nor a
    // selection the capture knew: the pasted soldier was only sent 14 s later, by the next
    // attribute edit (run 3 passed by luck: a Save As dialog closed right after the paste).
    if ((missionNamespace getVariable ["EEM_joined", false]) isEqualTo true) then {
        if ((diag_tickTime - (missionNamespace getVariable ["EEM_countWatchAt", -10])) >= (missionNamespace getVariable ["EEM_countWatchGap", 0.5])) then {
            private _cw0 = diag_tickTime;
            missionNamespace setVariable ["EEM_countWatchAt", _cw0];
            // Layers (index 6) and comments (index 7) too, measured in the third 0.6.0 run (fn_lcCapture):
            // a layer removed by a tool with no history entry (3den Enhanced "Delete empty layers") or a
            // comment made from a script arms the capture like an object does. AT358 checks it.
            private _sig = call EEM_fnc_countSig;
            // all3DENEntities grows with the mission: on a large one the watch backs off so it
            // never takes more than about 2% of the time (camera stutter on big scenes).
            missionNamespace setVariable ["EEM_countWatchGap", (((diag_tickTime - _cw0) * 50) max 0.5) min 5];
            private _was = missionNamespace getVariable ["EEM_countWatchSig", []];
            missionNamespace setVariable ["EEM_countWatchSig", _sig];
            if (((count _was) > 0) && {!(_sig isEqualTo _was)} && {(missionNamespace getVariable ["EEM_captureTimer", -1]) < 0}) then {
                missionNamespace setVariable ["EEM_captureTimer", diag_tickTime];
                missionNamespace setVariable ["EEM_countWatchArms", (missionNamespace getVariable ["EEM_countWatchArms", 0]) + 1];
                ["info", "capture", "count watch armed", ["was", _was, "now", _sig]] call EEM_fnc_log;
            };
        };
        call EEM_fnc_loadoutWatch;
    };
    private _t = missionNamespace getVariable ["EEM_captureTimer", -1];
    // Per-frame: the normal skips below (idle, debounce, apply in progress) return false without
    // a log line; only a wrong calling context is logged, once.
    if (_t < 0) exitWith { false };
    private _deb = missionNamespace getVariable ["EEM_debounceSec", 0.25];
    // Adaptive debounce: a diff that costs X seconds runs at most every 4X, capped at 2 s.
    private _lastDiff = missionNamespace getVariable ["EEM_perfDiffLast", 0];
    if ((_lastDiff * 4) > _deb) then { _deb = _lastDiff * 4; };
    if (_deb > 2) then { _deb = 2; };
    if (diag_tickTime - _t < _deb) exitWith { false };
    // Unscheduled only: a scheduled diff is time-sliced and not atomic against a
    // remote apply (see fn_pump).
    if (canSuspend) exitWith {
        if (!(missionNamespace getVariable ["EEM_onceCaptureSched", false])) then { missionNamespace setVariable ["EEM_onceCaptureSched", true]; ["error", "capture", "scheduled call skipped", ["then", "logged once"]] call EEM_fnc_log; };
        false
    };
    // Out of a session, diffing would advance the baseline over edits never sent.
    // The baseline is rebuilt when the join completes.
    if (!(missionNamespace getVariable ["EEM_joined", false])) exitWith {
        missionNamespace setVariable ["EEM_captureTimer", -1];
    };
    // Detached (this Eden is on another terrain than the session): nothing is sent.
    if ((missionNamespace getVariable ["EEM_detached", false]) isEqualTo true) exitWith {
        missionNamespace setVariable ["EEM_captureTimer", -1];
    };
    // A baseline rebuild is queued: diffing now would announce every entity as a
    // create. The trigger stays armed until drainInbox has rebuilt it.
    if (missionNamespace getVariable ["EEM_rebaselinePending", false]) exitWith { false };
    // Mission changed during the session and not answered yet (fn_missionHold): nothing is sent.
    if (call EEM_fnc_missionHold) exitWith { missionNamespace setVariable ["EEM_captureTimer", -1]; false };
    // Checked before the timer is cleared, so an edit made during a remote apply's
    // suspend window is retried instead of lost.
    if (call EEM_fnc_applyBusy) exitWith { false };
    // A restore or a merge arrives as hundreds of ops, applied a few per frame. Between two of them
    // the mission is half built (units in groups of their own, objects on old ground): captured
    // then, every PC sent its half back as edits, and the next restore counted them (2026-12-18).
    // So the capture waits for what was received, 120 s at most, then says so and goes on.
    if ((count (missionNamespace getVariable ["EEM_regroundQueue", []])) > 0) exitWith { false };
    private _inN = count (missionNamespace getVariable ["EEM_inbox", []]);
    private _hs = missionNamespace getVariable ["EEM_captureHeldAt", -1];
    if ((_inN == 0) && {_hs >= 0}) then { missionNamespace setVariable ["EEM_captureHeldAt", -1]; };
    if ((_inN > 0) && {_hs < 0}) then { _hs = diag_tickTime; missionNamespace setVariable ["EEM_captureHeldAt", _hs]; };
    if ((_inN > 0) && {(diag_tickTime - _hs) < 120}) exitWith { false };
    if (_inN > 0) then { ["warn", "capture", "not held any longer", ["waiting", _inN, "why", "received ops still queued after 120 s"]] call EEM_fnc_log; };
    if (diag_tickTime < (missionNamespace getVariable ["EEM_captureSuspendUntil", 0])) exitWith { false };
    missionNamespace setVariable ["EEM_captureTimer", -1];
    private _p0 = diag_tickTime;
    call EEM_fnc_captureDiff;
    ["capture", (diag_tickTime - _p0), (count (missionNamespace getVariable ["EEM_baseline", createHashMap]))] call EEM_fnc_perfNote;
