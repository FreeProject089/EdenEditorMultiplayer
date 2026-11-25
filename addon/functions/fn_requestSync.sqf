    // Ask the server for every op since the last applied revision.
    // At most one request per 2 s: otherwise every parked op in a burst requests a replay
    // and the replays re-park, which snowballs into hundreds of replays.
    private _now = diag_tickTime;
    private _lastReq = missionNamespace getVariable ["EEM_lastSyncReq", -10];
    // A burst of parked ops calls this many times; only the first request is logged and sent.
    if (_now - _lastReq < 2) exitWith { false };
    missionNamespace setVariable ["EEM_lastSyncReq", _now];
    private _last = missionNamespace getVariable ["EEM_lastApplied", 0];
    diag_log text format ["[EEM] sync.request since=%1", _last];
    // numToJson, not format's %1: str writes a revision past a million as 1e+006.
    ["EEM", "send", [format ['{"v":1,"kind":"sync.request","since":%1}', ([_last] call EEM_fnc_numToJson)]]] call EEM_fnc_extCall;
