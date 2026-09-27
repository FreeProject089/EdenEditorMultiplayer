    // Scheduler-safe: polls the extension inbox and QUEUES decoded messages.
    // Never applies here — remote apply is unscheduled-only (drainInbox).
    // Reentrancy-guarded: the extension poll is destructive-read, and this
    // runs from both the scheduled loop and EachFrame.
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
