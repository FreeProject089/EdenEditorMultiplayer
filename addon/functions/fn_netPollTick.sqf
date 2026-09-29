    // Scheduler-safe: polls the extension inbox and QUEUES decoded messages.
    // Never applies here — remote apply is unscheduled-only (drainInbox).
    // Reentrancy-guarded: the extension poll is destructive-read, and this
    // runs from both the scheduled loop and EachFrame.
    //
    // THROTTLED TO 10 Hz, which is the second measurable win in this file.
    //
    // It used to poll on every frame - 60 extension round-trips a second, plus
    // four missionNamespace reads and writes each - for a payload that is a
    // presence frame at 2 Hz and a revision at the user's own typing speed.
    // Nobody can see 100 ms, and the extension call is the most expensive thing
    // the addon does per frame. The guard is the same shape drawPresence already
    // uses, for the same reason.
    private _last = missionNamespace getVariable ["EEM_lastPoll", -1];
    private _now = diag_tickTime;
    if (_last >= 0 && {_now - _last < 0.1}) exitWith {};
    missionNamespace setVariable ["EEM_lastPoll", _now];

    if !(missionNamespace getVariable ["EEM_connected", false]) exitWith {};
    if (missionNamespace getVariable ["EEM_polling", false]) exitWith {};
    missionNamespace setVariable ["EEM_polling", true];
    private _res = "EEM" callExtension ["poll", ["100"]];
    missionNamespace setVariable ["EEM_polling", false];
    private _raw = "";
    if (_res isEqualType []) then {
        if ((count _res) > 0) then { _raw = _res select 0; };
    };
    if (_res isEqualType "") then { _raw = _res; };
    if (!(_raw isEqualType "")) exitWith {};
    if (_raw == "") exitWith {};
    [_raw] call EEM_fnc_onNetFrame;
