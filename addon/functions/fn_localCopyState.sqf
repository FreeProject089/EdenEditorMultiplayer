    // State of "Copy on this PC" (the local mission.sqm kept by fn_localCopyRun), per session.
    //   [] call EEM_fnc_localCopyState  ->  hashmap (live; reset when the session id changes)
    // Kept in uiNamespace: an Eden preview replaces missionNamespace (AGENTS.md 4.26) and the
    // ask count, the last save and the failure-reported flag must survive it.
    private _sid = missionNamespace getVariable ["EEM_sessionId", ""];
    if (!(_sid isEqualType "")) then { _sid = ""; };
    private _s = uiNamespace getVariable ["EEM_lc", createHashMap];
    if (!(_s isEqualType createHashMap)) then { _s = createHashMap; };
    if (!((_s getOrDefault ["sid", "?"]) isEqualTo _sid)) then {
        _s = createHashMapFromArray [["sid", _sid], ["asks", 0], ["askAt", -100000], ["savedAt", -1], ["savedName", ""], ["reqAt", -100000], ["failLogged", false], ["lastWhy", ""], ["pending", ""], ["dialog", false]];
        uiNamespace setVariable ["EEM_lc", _s];
    };
    _s
