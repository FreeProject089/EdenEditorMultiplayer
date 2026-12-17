    // Poll the extension inbox and hand the frames to onNetFrame, which queues them;
    // drainInbox applies them.
    //   call EEM_fnc_netPollTick
    // Unscheduled only: the poll is a destructive read and the JSON parser is not
    // reentrant. fn_pump is the only caller.
    // Throttled to 10 Hz: the extension call is the most expensive per-frame work,
    // and the traffic is a 2 Hz presence frame plus edits.
    // Guards on this per-frame path: a normal skip (throttle, empty poll) returns false without
    // a log line; a wrong context logs once, so the RPT shows it without being flooded.
    if (canSuspend) exitWith {
        if (!(missionNamespace getVariable ["EEM_onceNetPollSched", false])) then { missionNamespace setVariable ["EEM_onceNetPollSched", true]; ["error", "transport", "scheduled poll skipped", ["then", "logged once"]] call EEM_fnc_log; };
        false
    };
    private _last = missionNamespace getVariable ["EEM_lastPoll", -1];
    private _now = diag_tickTime;
    if (_last >= 0 && {_now - _last < 0.1}) exitWith { false };
    missionNamespace setVariable ["EEM_lastPoll", _now];

    // Not connected means not joined: capture and presence key off EEM_joined.
    if !(missionNamespace getVariable ["EEM_connected", false]) exitWith {
        missionNamespace setVariable ["EEM_joined", false];
    };
    // Check the real socket state (1 Hz inside, fn_extWsState).
    call EEM_fnc_extWsState;
    if (missionNamespace getVariable ["EEM_polling", false]) exitWith {
        if (!(missionNamespace getVariable ["EEM_onceNetPollBusy", false])) then { missionNamespace setVariable ["EEM_onceNetPollBusy", true]; ["warn", "transport", "poll busy", ["why", "EEM_polling stuck true?", "then", "skipped, logged once"]] call EEM_fnc_log; };
        false
    };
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
    if (!(_raw isEqualType "")) exitWith {
        ["ext.fail", "poll"] call EEM_fnc_diagCount;
        if (!(missionNamespace getVariable ["EEM_onceNetPollType", false])) then { missionNamespace setVariable ["EEM_onceNetPollType", true]; ["error", "transport", "poll not a string", ["then", "dropped, logged once"]] call EEM_fnc_log; };
        false
    };
    if (_raw == "") exitWith { false };
    [_raw] call EEM_fnc_onNetFrame;
