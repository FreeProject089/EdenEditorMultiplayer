    // Rate-limited: at most one catch-up request per 2 s. Without this, every
    // parked op in a burst requests a full replay and the replays re-park —
    // an amplifying storm (ENGINE-OBSERVED 2026-09-27: hundreds of replays).
    private _now = diag_tickTime;
    private _lastReq = missionNamespace getVariable ["EEM_lastSyncReq", -10];
    if (_now - _lastReq < 2) exitWith {};
    missionNamespace setVariable ["EEM_lastSyncReq", _now];
    private _last = missionNamespace getVariable ["EEM_lastApplied", 0];
    diag_log text format ["[EEM] sync.request since=%1", _last];
    ["EEM", "send", [format ['{"v":1,"kind":"sync.request","since":%1}', _last]]] call EEM_fnc_extCall;
