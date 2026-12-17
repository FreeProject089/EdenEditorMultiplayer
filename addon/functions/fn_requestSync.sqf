    // Ask the server for every op since the last applied revision.
    //   [] call EEM_fnc_requestSync  ->  false when throttled
    // At most one request per 2 s: otherwise every parked op in a burst requests a replay
    // and the replays re-park, which snowballs into hundreds of replays.
    private _now = diag_tickTime;
    private _lastReq = missionNamespace getVariable ["EEM_lastSyncReq", -10];
    if (_now - _lastReq < 2) exitWith { false };
    missionNamespace setVariable ["EEM_lastSyncReq", _now];
    private _last = missionNamespace getVariable ["EEM_lastApplied", 0];
    // The same gap asked for again, with proof that the replay came and still did not fill it: the
    // server replays in order from since, so the gap's op is the first frame of the answer. If ops
    // arrived after the previous request (EEM_opsInCount moved) or a frame failed to decode
    // (EEM_netBadFrames moved) and the gap is still open, that op was not readable. Such a round
    // counts; a round with no frame at all (a slow replay, a big catch-up) does not. After
    // EEM_GAP_TRIES counted rounds the gap is skipped (fn_gapSkip) rather than freezing every later
    // op behind it, as on 2026-12-14 (63 replays of the same unreadable frame).
    private _mark = [missionNamespace getVariable ["EEM_opsInCount", 0], missionNamespace getVariable ["EEM_netBadFrames", 0]];
    private _prevMark = missionNamespace getVariable ["EEM_gapMark", []];
    private _tries = missionNamespace getVariable ["EEM_gapTries", 0];
    private _came = (_prevMark isEqualType []) && {(count _prevMark) == 2} && {((_mark select 0) > (_prevMark select 0)) || {(_mark select 1) > (_prevMark select 1)}};
    if ((missionNamespace getVariable ["EEM_gapAt", -1]) isEqualTo _last) then {
        if (_came) then { _tries = _tries + 1; };
    } else {
        _tries = 0;
    };
    missionNamespace setVariable ["EEM_gapAt", _last];
    missionNamespace setVariable ["EEM_gapMark", _mark];
    missionNamespace setVariable ["EEM_gapTries", _tries];
    if (_tries >= (missionNamespace getVariable ["EEM_GAP_TRIES", 6])) exitWith {
        diag_log text format ["[EEM] sync.request since=%1: %2 replays came without filling the gap, it is skipped", _last, _tries];
        missionNamespace setVariable ["EEM_gapTries", 0];
        [] call EEM_fnc_gapSkip;
        true
    };
    diag_log text format ["[EEM] sync.request since=%1 (unfilled replays so far %2, frames came since the last ask %3)", _last, _tries, _came];
    // numToJson, not format's %1: str writes a revision past a million as 1e+006.
    ["EEM", "send", [format ['{"v":1,"kind":"sync.request","since":%1}', ([_last] call EEM_fnc_numToJson)]]] call EEM_fnc_extCall;
