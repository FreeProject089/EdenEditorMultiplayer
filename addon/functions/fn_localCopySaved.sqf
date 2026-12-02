    // OnMissionSave (init3DEN): the only place that records a successful "Copy on this PC" save.
    //   [] call EEM_fnc_localCopySaved  ->  true
    // Also counts a save made by hand (Ctrl+S), which is just as good a local copy.
    private _s = call EEM_fnc_localCopyState;
    _s set ["savedAt", diag_tickTime];
    _s set ["savedName", missionName];
    _s set ["failLogged", false];
    diag_log text format ["[EEM] missionAutoSave: saved %1.%2 (OnMissionSave)", missionName, worldName];
    [] spawn { uiSleep 1.5; isNil { [] call EEM_fnc_refPublish; }; };
    true
