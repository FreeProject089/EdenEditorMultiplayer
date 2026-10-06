    // Polls the extension inbox and hands the frames to onNetFrame, which QUEUES
    // decoded messages. Never applies here - remote apply is drainInbox's job.
    //
    // UNSCHEDULED ONLY. The extension poll is a destructive read and the JSON
    // parser keeps its cursor in missionNamespace (EEM_jp / EEM_jpPos), so it is
    // not reentrant: a scheduled caller preempted mid-parse while the per-frame
    // handler started a second parse would corrupt both. fn_pump is the one
    // caller and it is always unscheduled.
    //
    // THROTTLED TO 10 Hz, which is the second measurable win in this file.
    //
    // It used to poll on every frame - 60 extension round-trips a second, plus
    // four missionNamespace reads and writes each - for a payload that is a
    // presence frame at 2 Hz and a revision at the user's own typing speed.
    // Nobody can see 100 ms, and the extension call is the most expensive thing
    // the addon does per frame. The guard is the same shape drawPresence already
    // uses, for the same reason.
    if (canSuspend) exitWith {};
    private _last = missionNamespace getVariable ["EEM_lastPoll", -1];
    private _now = diag_tickTime;
    if (_last >= 0 && {_now - _last < 0.1}) exitWith {};
    missionNamespace setVariable ["EEM_lastPoll", _now];

    // Not connected means not joined: capture and presence key off EEM_joined.
    if !(missionNamespace getVariable ["EEM_connected", false]) exitWith {
        missionNamespace setVariable ["EEM_joined", false];
    };
    // Is the socket really up? (1 Hz inside; see fn_extWsState.) Done here, in the
    // one place that already talks to the extension on a timer.
    call EEM_fnc_extWsState;
    if (missionNamespace getVariable ["EEM_polling", false]) exitWith {};
    missionNamespace setVariable ["EEM_polling", true];
    private _res = "EEM" callExtension ["poll", ["100"]];
    missionNamespace setVariable ["EEM_polling", false];
    // Incomplete split messages are dropped after 30 s.
    call EEM_fnc_fragSweep;
    private _raw = "";
    if (_res isEqualType []) then {
        if ((count _res) > 0) then { _raw = _res select 0; };
    };
    if (_res isEqualType "") then { _raw = _res; };
    if (!(_raw isEqualType "")) exitWith {};
    if (_raw == "") exitWith {};
    [_raw] call EEM_fnc_onNetFrame;
