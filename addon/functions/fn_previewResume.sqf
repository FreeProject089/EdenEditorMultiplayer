    // The return-from-preview decision (UNSCHEDULED: called through fn_previewEnsure).
    //
    //   [source] call EEM_fnc_previewResume  ->  true when something was re-armed
    //
    // Measured in the RPT of 0.4.8 (two players, 2026-11-18): after Play, the preview mission
    // ran preInit in a FRESH namespace; back in Eden nothing of EEM ran (no init3DEN line, the
    // EachFrame pump and every spawned loop were gone, EEM_connected read false), while the
    // extension's socket was still in the session. The Connect click that followed opened
    // listen mode and that is what dropped the session. Whether the Eden namespace is wiped or
    // is the preview's own is not distinguishable from that log; both are handled here:
    //
    //   Eden runtime present (EEM_edenInitAt set in THIS namespace)
    //     - no preview seen  -> nothing (the hot path of every dock click; nothing logged)
    //     - preview seen     -> light resume: re-baseline (entity handles are new), rejoin on
    //                           the same socket when not joined, verify once the inbox is drained
    //   Eden runtime absent (init3DEN did not run in this namespace)
    //     - a mirrored record or a preview flag -> full resume: init3DEN again in resume
    //       mode (fn_previewRestore puts the session back, the transport is kept if it is up)
    //     - neither -> nothing; Eden's own init event will run init3DEN
    params [["_src", "?", [""]]];
    private _init = missionNamespace getVariable ["EEM_edenInitAt", -1];
    private _flag = (uiNamespace getVariable ["EEM_previewActive", false]) isEqualTo true;
    private _r = uiNamespace getVariable ["EEM_resume", createHashMap];
    private _live = false;
    private _hasRec = false;
    private _sid = "";
    private _st = "";
    private _rs = createHashMap;
    if (!(_r isEqualType createHashMap)) then { _r = createHashMap; };
    _hasRec = (count _r) > 0;
    // A marker is not proof of a live runtime: a namespace kept across a preview may hold it while
    // its frame handler is gone. Live = the marker AND (the pump beat in the last 5 s, or the
    // marker itself is under 5 s old: init3DEN just ran and the pump has not beaten yet).
    if (_init isEqualType 0) then { _live = (_init >= 0) && {(((diag_tickTime - (uiNamespace getVariable ["EEM_pumpBeat", -100])) < 5) || {((diag_tickTime - _init) < 5)})}; };
    if ((_init isEqualType 0) && {(_init >= 0)} && {!_live}) then {
        diag_log text format ["[EEM] preview: %1 finds an init marker but a silent pump (last beat %2 s ago): the runtime is treated as gone", _src, round (diag_tickTime - (uiNamespace getVariable ["EEM_pumpBeat", -100]))];
    };
    if (!is3DEN) exitWith {
        diag_log text format ["[EEM] preview: resume from %1 skipped, not in Eden (still in the preview?)", _src];
        false
    };
    if (_live && {!_flag}) exitWith { false };
    if (_live) exitWith {
        uiNamespace setVariable ["EEM_previewActive", false];
        _sid = missionNamespace getVariable ["EEM_sessionId", ""];
        _st = [] call EEM_fnc_previewExtState;
        diag_log text format ["[EEM] preview: back in Eden (%1), the Eden state survived; session=%2 joined=%3 socket=%4: re-baseline, rejoin if needed, verify", _src, _sid, missionNamespace getVariable ["EEM_joined", false], _st];
        missionNamespace setVariable ["EEM_rebaselinePending", true];
        missionNamespace setVariable ["EEM_missingRetry", true];
        if ((_sid != "") && {!((missionNamespace getVariable ["EEM_joined", false]) isEqualTo true)}) then {
            [missionNamespace getVariable ["EEM_menuUrl", ""], _sid, call EEM_fnc_clientId, call EEM_fnc_myName, true] call EEM_fnc_netConnect;
        };
        missionNamespace setVariable ["EEM_resumeVerifyAt", diag_tickTime + 3];
        true
    };
    if ((!_hasRec) && {!_flag}) exitWith {
        diag_log text format ["[EEM] preview: %1 in an Eden without EEM runtime, but no preview was seen and nothing is mirrored; left to Eden's init event", _src];
        false
    };
    if ((_src == "dockLoad") && {!_flag}) exitWith {
        diag_log "[EEM] preview: dock loaded without a preview flag, left to Eden's init event";
        false
    };
    _rs = _r;
    _rs set ["src", _src];
    _rs set ["previewSeen", _flag];
    uiNamespace setVariable ["EEM_resumeNow", _rs];
    diag_log text format ["[EEM] preview: back in Eden (%1), the EEM runtime is gone (preview flag=%2, record session=%3 lastApplied=%4); running init3DEN in resume mode", _src, _flag, _r getOrDefault ["sid", ""], _r getOrDefault ["lastApplied", 0]];
    call compile preprocessFileLineNumbers "\eem\scripts\init3DEN.sqf";
    uiNamespace setVariable ["EEM_resumeNow", nil];
    uiNamespace setVariable ["EEM_previewActive", false];
    diag_log text format ["[EEM] preview: resume done, runtime marker=%1", missionNamespace getVariable ["EEM_edenInitAt", -1]];
    true
