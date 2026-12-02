    // True while this client must neither send nor apply mission content.
    //   call EEM_fnc_missionHold  ->  bool
    // Held when a mission was loaded or created in Eden during a session (EEM_missionChanged
    // "new" / "load", set by init3DEN or fn_missionTerrainCheck) until the player answers
    // "Sync mission" (fn_missionShare) or "Keep the session's" (fn_missionKeep), and while a
    // mission.replace waits for its answer (EEM_replaceWait, 20 s). Without the hold, remote ops
    // and the automatic heal would merge into or wipe the freshly loaded mission before the
    // player decides. captureTick, missionPoll, drainInbox, syncWatch and healStart honour it.
    private _mc = missionNamespace getVariable ["EEM_missionChanged", ""];
    if (!(_mc isEqualType "")) then { _mc = ""; };
    if (_mc in ["new", "load"]) exitWith { true };
    private _rw = missionNamespace getVariable ["EEM_replaceWait", -1];
    if (!(_rw isEqualType 0)) then { _rw = -1; };
    if ((_rw >= 0) && {((diag_tickTime - _rw) < 20)}) exitWith { true };
    false
