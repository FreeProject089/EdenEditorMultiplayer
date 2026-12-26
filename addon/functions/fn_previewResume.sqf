    // Decide how to bring EEM back after an Eden preview (AGENTS.md §4.26). Unscheduled, called
    // through fn_previewEnsure.
    //   [source] call EEM_fnc_previewResume  ->  true when something was re-armed
    //
    //   runtime alive, no preview seen   -> nothing (hot path of every dock click)
    //   runtime alive, preview seen      -> re-baseline, rejoin on the same socket if needed, verify
    //   runtime gone, record or flag     -> run init3DEN again in resume mode
    //   runtime gone, neither            -> nothing; Eden's own init event runs init3DEN
    //   EEM on its way to another session -> init3DEN as on a first start, the record is dropped
    // The choice itself is fn_resumePlan (pure, AT434).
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
    // The init marker alone is not proof: a namespace kept across a preview may hold it after its
    // frame handler died. Alive = marker plus a pump beat in the last 5 s (or a marker under 5 s old).
    if (_init isEqualType 0) then { _live = (_init >= 0) && {(((diag_tickTime - (uiNamespace getVariable ["EEM_pumpBeat", -100])) < 5) || {((diag_tickTime - _init) < 5)})}; };
    if ((_init isEqualType 0) && {(_init >= 0)} && {!_live}) then {
        diag_log text format ["[EEM] preview: %1 finds an init marker but a silent pump (last beat %2 s ago): the runtime is treated as gone", _src, round (diag_tickTime - (uiNamespace getVariable ["EEM_pumpBeat", -100]))];
    };
    if (!is3DEN) exitWith {
        diag_log text format ["[EEM] preview: resume from %1 skipped, not in Eden (still in the preview?)", _src];
        false
    };
    private _do = [_live, _flag, _hasRec, [] call EEM_fnc_switching, _src] call EEM_fnc_resumePlan;
    if (_do == "apply") exitWith {
        // The state survived File > New: only the old session has to go. Its record with the host
        // token is kept, a move of the same session needs it (fn_worldSwitch wrote it).
        private _as = uiNamespace getVariable ["EEM_activeSession", createHashMap];
        uiNamespace setVariable ["EEM_switchAt", -1000];
        uiNamespace setVariable ["EEM_previewActive", false];
        ["session"] call EEM_fnc_resetSessionState;
        uiNamespace setVariable ["EEM_activeSession", _as];
        missionNamespace setVariable ["EEM_joined", false];
        missionNamespace setVariable ["EEM_sessionId", ""];
        missionNamespace setVariable ["EEM_menuSession", ""];
        diag_log text format ["[EEM] switch: Eden is on a new scenario (%1), the runtime survived; carrying the pending order out", _src];
        [] spawn EEM_fnc_intentApply;
        true
    };
    if (_do == "fresh") exitWith {
        diag_log text format ["[EEM] switch: Eden is back (%1) on the way to another session; the record of %2 is dropped, init3DEN runs as on a first start", _src, _r getOrDefault ["sid", ""]];
        uiNamespace setVariable ["EEM_resume", createHashMap];
        uiNamespace setVariable ["EEM_resumeNow", nil];
        uiNamespace setVariable ["EEM_previewActive", false];
        call compile preprocessFileLineNumbers "\eem\scripts\init3DEN.sqf";
        true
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
    if (_do != "resume") exitWith {
        diag_log text format ["[EEM] preview: %1 found no runtime and nothing to resume for it", _src];
        false
    };
    // A shallow copy: hashmaps are references, and the mirrored record must not pick up
    // this call's keys.
    { _rs set [_x, _y]; } forEach _r;
    _rs set ["src", _src];
    _rs set ["previewSeen", _flag];
    uiNamespace setVariable ["EEM_resumeNow", _rs];
    diag_log text format ["[EEM] preview: back in Eden (%1), the EEM runtime is gone (preview flag=%2, record session=%3 lastApplied=%4); running init3DEN in resume mode", _src, _flag, _r getOrDefault ["sid", ""], _r getOrDefault ["lastApplied", 0]];
    call compile preprocessFileLineNumbers "\eem\scripts\init3DEN.sqf";
    uiNamespace setVariable ["EEM_resumeNow", nil];
    uiNamespace setVariable ["EEM_previewActive", false];
    diag_log text format ["[EEM] preview: resume done, runtime marker=%1", missionNamespace getVariable ["EEM_edenInitAt", -1]];
    true
