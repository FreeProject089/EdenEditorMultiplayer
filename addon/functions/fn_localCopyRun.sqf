    // "Copy on this PC": keep the session's mission saved in this Eden (mission.sqm on disk).
    //   [reason] call EEM_fnc_localCopyRun  ->  action ("save" | "ask" | "wait" | "skip")
    // reason: interval (the 20 s loop of fn_autoSaveStart) | version (snapshot.saved) |
    // leave (fn_actLobbyLeave) | closed (session.closed). A version / closed request that arrives
    // while busy waits in the state's "pending" and is done by the next loop tick.
    // The .sqm is never sent: each Eden writes its own from the synced content. Distinct from
    // fn_autoSaveTick, which asks the SERVER for a version (a snapshot).
    if (!is3DEN) exitWith { "skip" };
    private _reason = "interval";
    if (((count _this) > 0) && {((_this select 0) isEqualType "")}) then { _reason = _this select 0; };
    private _s = call EEM_fnc_localCopyState;
    private _pend = _s getOrDefault ["pending", ""];
    if ((_reason == "interval") && {_pend != ""}) then { _reason = _pend; };
    private _now = diag_tickTime;
    private _min = profileNamespace getVariable ["EEM_localCopyMin", 5];
    if (!(_min in [0, 2, 5, 10])) then { _min = 5; };
    private _tg = call EEM_fnc_localCopyTarget;
    private _tName = _tg select 0;
    private _tWorld = _tg select 1;
    // The session's name can change only before file sync is locked (the host saves under another
    // name first). The two asks count per name: a new name is asked again.
    private _askName = _s getOrDefault ["askName", ""];
    if ((_tName != "") && {!(_askName isEqualTo (toLower _tName))}) then {
        if (_askName != "") then { diag_log text format ["[EEM] missionAutoSave: the session's mission name changed from %1 to %2, asks reset", _askName, _tName]; };
        _s set ["asks", 0];
        _s set ["askAt", -100000];
        _s set ["askName", toLower _tName];
    };
    // Settled, as fn_syncWatch: nothing queued, applied, restored, healed or being seeded, and
    // not within 30 s after a mission replace or a restore (deletes then seed in flight).
    private _busy = false;
    if ((count (missionNamespace getVariable ["EEM_inbox", []])) > 0) then { _busy = true; };
    if ((count (missionNamespace getVariable ["EEM_resyncQueue", []])) > 0) then { _busy = true; };
    if (call EEM_fnc_applyBusy) then { _busy = true; };
    if ((missionNamespace getVariable ["EEM_rebaselinePending", false]) isEqualTo true) then { _busy = true; };
    if ((missionNamespace getVariable ["EEM_seedPending", false]) isEqualTo true) then { _busy = true; };
    private _rsp = missionNamespace getVariable ["EEM_restorePending", nil];
    if (!isNil "_rsp") then { _busy = true; };
    private _rsy = missionNamespace getVariable ["EEM_resyncPending", nil];
    if (!isNil "_rsy") then { _busy = true; };
    private _hs = missionNamespace getVariable ["EEM_heal", createHashMap];
    if ((_hs isEqualType createHashMap) && {((_hs getOrDefault ["busy", false]) isEqualTo true)}) then { _busy = true; };
    if (_now < (uiNamespace getVariable ["EEM_lcGraceUntil", -1])) then { _busy = true; };
    private _nameOk = (missionName != "") && {(toLower missionName) isEqualTo (toLower _tName)} && {(toLower worldName) isEqualTo (toLower _tWorld)};
    private _f = createHashMapFromArray [
        ["min", _min], ["reason", _reason], ["now", _now],
        ["savedAt", _s getOrDefault ["savedAt", -1]], ["reqAt", _s getOrDefault ["reqAt", -100000]],
        ["joined", (missionNamespace getVariable ["EEM_joined", false]) isEqualTo true],
        ["detached", (missionNamespace getVariable ["EEM_detached", false]) isEqualTo true],
        ["worldOk", (_tWorld == "") || {(toLower _tWorld) isEqualTo (toLower worldName)}],
        ["hold", call EEM_fnc_missionHold], ["busy", _busy],
        ["preview", (uiNamespace getVariable ["EEM_previewActive", false]) isEqualTo true],
        ["dialog", (_s getOrDefault ["dialog", false]) isEqualTo true],
        ["target", _tName], ["nameOk", _nameOk], ["owned", [missionName, worldName] call EEM_fnc_localCopyOwned],
        ["asks", _s getOrDefault ["asks", 0]], ["askAt", _s getOrDefault ["askAt", -100000]]
    ];
    private _d = [_f] call EEM_fnc_localCopyDecide;
    private _act = _d select 0;
    private _why = _d select 1;
    // A version or close that could not be done now is remembered for the next tick.
    if ((_act == "wait") && {_reason in ["version", "closed"]}) then { _s set ["pending", _reason]; };
    if (_act in ["save", "ask", "skip"]) then { _s set ["pending", ""]; };
    if ((_act in ["save", "ask"]) || {!(_why isEqualTo (_s getOrDefault ["lastWhy", ""]))}) then {
        diag_log text format ["[EEM] missionAutoSave: %1 (%2, reason %3, target %4.%5, loaded '%6')", _act, _why, _reason, _tName, _tWorld, missionName];
    };
    _s set ["lastWhy", _why];
    // State for the UI (read only): uiNamespace EEM_localCopyNeed = "" | "needs-name" | "not-ours".
    uiNamespace setVariable ["EEM_localCopyNeed", ["", _why] select (_why in ["needs-name", "not-ours"])];
    if (_act == "ask") exitWith { [_tName, _tWorld] call EEM_fnc_localCopyAsk; "ask" };
    if (_act != "save") exitWith { _act };
    _s set ["reqAt", _now];
    do3DENAction "MissionSave";
    // Success is recorded only by OnMissionSave (fn_localCopySaved); no event in 5 s is a failure.
    [_now] spawn {
        params ["_at"];
        uiSleep 5;
        private _st = call EEM_fnc_localCopyState;
        if ((_st getOrDefault ["savedAt", -1]) >= _at) exitWith { diag_log "[EEM] missionAutoSave: save confirmed by OnMissionSave"; };
        if ((_st getOrDefault ["failLogged", false]) isEqualTo true) exitWith { diag_log "[EEM] missionAutoSave: still no OnMissionSave after MissionSave (already reported)"; };
        _st set ["failLogged", true];
        diag_log text format ["[EEM] missionAutoSave: MissionSave asked, no OnMissionSave within 5 s (loaded '%1'); reported once", missionName];
        [(["msg.localCopyFailed"] call EEM_fnc_tr), 1] call EEM_fnc_menuSay;
    };
    "save"
