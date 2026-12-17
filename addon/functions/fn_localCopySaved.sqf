    // OnMissionSave (init3DEN): the only place that records a successful "Copy on this PC" save.
    //   [] call EEM_fnc_localCopySaved  ->  true
    // Also counts a save made by hand (Ctrl+S), which is just as good a local copy.
    private _s = call EEM_fnc_localCopyState;
    // A save made through EEM's Save As window during this session makes that folder this
    // session's: later plain saves may overwrite it. Any other save (Ctrl+S on a mission the
    // player opened) does not, so EEM never keeps writing over the player's own mission.
    private _sid = missionNamespace getVariable ["EEM_sessionId", ""];
    if ((_sid != "") && {missionName != ""} && {(_s getOrDefault ["dialog", false]) isEqualTo true}) then {
        private _own = uiNamespace getVariable ["EEM_lcOwned", createHashMap];
        if (!((_own getOrDefault [toLower (missionName + "." + worldName), ""]) isEqualTo _sid)) then {
            _own set [toLower (missionName + "." + worldName), _sid];
            uiNamespace setVariable ["EEM_lcOwned", _own];
            ["mark", missionName, worldName] call EEM_fnc_folderOwn;
            diag_log text format ["[EEM] missionAutoSave: %1.%2 is this session's copy from now on", missionName, worldName];
        };
    };
    _s set ["savedAt", diag_tickTime];
    _s set ["savedName", missionName];
    _s set ["failLogged", false];
    diag_log text format ["[EEM] missionAutoSave: saved %1.%2 (OnMissionSave)", missionName, worldName];
    [] spawn { uiSleep 1.5; isNil { [] call EEM_fnc_refPublish; }; };
    true
