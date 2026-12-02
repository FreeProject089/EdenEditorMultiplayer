    // "Keep the session's mission": drop the mission loaded in this Eden and rebuild the
    // session's state from the server (sync.full through fn_resync, the server wins).
    //   [] call EEM_fnc_missionKeep  ->  bool (true = the resync was requested)
    // Called by the dock (fn_dockMissionShare "keep"). Lifts the hold of fn_missionHold.
    missionNamespace setVariable ["EEM_missionChanged", ""];
    missionNamespace setVariable ["EEM_replaceWait", -1];
    missionNamespace setVariable ["EEM_inbox", []];
    if (!(missionNamespace getVariable ["EEM_joined", false])) exitWith {
        diag_log "[EEM] missionKeep: not joined, nothing to reload";
        false
    };
    if ((missionNamespace getVariable ["EEM_detached", false]) isEqualTo true) exitWith {
        diag_log "[EEM] missionKeep: detached (this Eden is on another terrain), use Switch to reopen the session terrain";
        [(["msg.missionKeepDetached"] call EEM_fnc_tr), 1] call EEM_fnc_menuSay;
        false
    };
    missionNamespace setVariable ["EEM_resyncAt", -100];
    private _ok = ["missionKeep"] call EEM_fnc_resync;
    diag_log text format ["[EEM] missionKeep: session state requested=%1 (the mission loaded here is replaced)", _ok];
    [(["msg.missionKeep"] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
    _ok
