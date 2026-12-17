    // Send sync.verify with the local state digest, for the server to compare with its own.
    //   [] call EEM_fnc_sendVerify      (fn_syncWatch, fn_menuVerify, fn_previewTick, resync, restore)
    // The revision is kept so fn_syncWatch can skip the next verify while nothing changed
    // since a sync.ok.
    private _rev = missionNamespace getVariable ["EEM_lastApplied", 0];
    private _dig = call EEM_fnc_stateDigest;
    missionNamespace setVariable ["EEM_lastVerifyRev", _rev];
    missionNamespace setVariable ["EEM_lastVerifyDigest", _dig];
    ["EEM", "send", [([createHashMapFromArray [["v", 1], ["kind", "sync.verify"], ["sessionId", missionNamespace getVariable ["EEM_sessionId", ""]], ["revision", _rev], ["digest", _dig], ["attrs", ["name", "description"]]]] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    diag_log text format ["[EEM] verify sent rev=%1 digest=%2", _rev, _dig];
