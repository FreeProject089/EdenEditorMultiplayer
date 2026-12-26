    // Automatic convergence, run by the pump (unscheduled): no "resync" click is ever needed.
    //   call EEM_fnc_syncWatch  ->  bool (true = something was sent or started)
    // - follows the session to a new terrain 8 s after mission.replaced unless answered;
    // - shows the "Sync mission" offer again when a mission.replace got no answer in 20 s;
    // - keeps uiNamespace EEM_activeSession fresh (fn_missionTerrainCheck);
    // - verifies the state digest once things are settled: 5 s after a join, then every 60 s
    //   when something changed (sync.ok) or every 15 s doubling to 240 s while mismatches
    //   repeat. A mismatch starts the per-entity heal (fn_healStart), which is quiet unless it
    //   repaired something. Never while ops of this client are in flight (3 s), so a fresh
    //   local edit is not "repaired" back to the server's older value.
    // Host gone on an embedded session: no socket for 20 s (fn_hostGoneWatch, 0.6.0).
    if (call EEM_fnc_hostGoneWatch) exitWith { true };
    if (!(missionNamespace getVariable ["EEM_joined", false])) exitWith { false };
    private _now = diag_tickTime;
    private _fa = missionNamespace getVariable ["EEM_worldFollowAt", -1];
    if (!(_fa isEqualType 0)) then { _fa = -1; };
    if ((_fa >= 0) && {_now >= _fa}) exitWith {
        missionNamespace setVariable ["EEM_worldFollowAt", -1];
        diag_log "[EEM] syncWatch: no answer to the terrain move within 8 s, following the session";
        [(missionNamespace getVariable ["EEM_worldFollowAuto", createHashMap])] call EEM_fnc_worldFollow;
        true
    };
    private _rw = missionNamespace getVariable ["EEM_replaceWait", -1];
    if (!(_rw isEqualType 0)) then { _rw = -1; };
    if ((_rw >= 0) && {(_now - _rw) >= 20}) then {
        missionNamespace setVariable ["EEM_replaceWait", -1];
        missionNamespace setVariable ["EEM_missionChanged", "load"];
        diag_log "[EEM] syncWatch: mission.replace got no answer within 20 s, Sync mission is offered again";
        [(["msg.missionShareNoAnswer"] call EEM_fnc_tr), 1] call EEM_fnc_menuSay;
    };
    if ((missionNamespace getVariable ["EEM_detached", false]) isEqualTo true) exitWith { false };
    if (call EEM_fnc_missionHold) exitWith { false };
    if ((_now - (missionNamespace getVariable ["EEM_syncWatchAt", -100])) < 2) exitWith { false };
    missionNamespace setVariable ["EEM_syncWatchAt", _now];
    private _sid = missionNamespace getVariable ["EEM_sessionId", ""];
    if (!(_sid isEqualType "") || {_sid == ""}) exitWith { false };
    uiNamespace setVariable ["EEM_activeSession", createHashMapFromArray [["sid", _sid], ["world", worldName], ["at", _now], ["tok", missionNamespace getVariable ["EEM_resumeToken", ""]], ["cid", missionNamespace getVariable ["EEM_clientId", ""]]]];
    // Settled only: nothing queued, applied, rebuilt, captured or healing right now.
    if ((count (missionNamespace getVariable ["EEM_inbox", []])) > 0) exitWith { false };
    if ((count (missionNamespace getVariable ["EEM_resyncQueue", []])) > 0) exitWith { false };
    if ((count (missionNamespace getVariable ["EEM_regroundQueue", []])) > 0) exitWith { false };
    if (call EEM_fnc_applyBusy) exitWith { false };
    if (missionNamespace getVariable ["EEM_rebaselinePending", false]) exitWith { false };
    if ((missionNamespace getVariable ["EEM_captureTimer", -1]) >= 0) exitWith { false };
    private _rsp = missionNamespace getVariable ["EEM_restorePending", nil];
    if (!isNil "_rsp") exitWith { false };
    private _rsy = missionNamespace getVariable ["EEM_resyncPending", nil];
    if (!isNil "_rsy") exitWith { false };
    private _hs = missionNamespace getVariable ["EEM_heal", createHashMap];
    if ((_hs isEqualType createHashMap) && {((_hs getOrDefault ["busy", false]) isEqualTo true)} && {((_now - (_hs getOrDefault ["at", -1000])) < 25)}) exitWith { false };
    private _tx = missionNamespace getVariable ["EEM_lastOpTx", [-100, "", ""]];
    if ((_tx isEqualType []) && {(count _tx) > 0} && {((_now - (_tx select 0)) < 3)}) exitWith { false };
    private _ival = missionNamespace getVariable ["EEM_syncVerifyIval", 15];
    if (!(_ival isEqualType 0)) then { _ival = 15; };
    if ((_now - (missionNamespace getVariable ["EEM_syncVerifyAt", -1000])) < _ival) exitWith { false };
    private _rev = missionNamespace getVariable ["EEM_lastApplied", 0];
    private _okNow = (missionNamespace getVariable ["EEM_syncLastOk", false]) isEqualTo true;
    if (_okNow && {_rev isEqualTo (missionNamespace getVariable ["EEM_lastVerifyRev", -1])} && {((_now - (missionNamespace getVariable ["EEM_syncVerifyAt", -1000])) < 300)}) exitWith { false };
    missionNamespace setVariable ["EEM_syncVerifyAt", _now];
    [] call EEM_fnc_sendVerify;
    true
