    // Pump hook: a wanted group that no unit adopted within 3 s is created
    // explicitly (groupMaterialize); stale pending marks (> 60 s) are dropped.
    // Returns at once when nothing is waiting, which is the normal case.
    // Parked leader changes (fn_groupLeader) are retried first.
    if ((count (missionNamespace getVariable ["EEM_leaderWants", createHashMap])) > 0) then {
        if (!(call EEM_fnc_applyBusy)) then { call EEM_fnc_groupLeaderSweep; };
    };
    private _wants = missionNamespace getVariable ["EEM_groupWants", createHashMap];
    private _rg = missionNamespace getVariable ["EEM_remoteGroups", createHashMap];
    if (((count _wants) == 0) && {((count _rg) == 0)}) exitWith {};
    if (call EEM_fnc_applyBusy) exitWith {};
    private _due = [];
    {
        private _w = _y;
        if ((diag_tickTime - (_w select 0)) > 3) then { _due pushBack _x; };
    } forEach _wants;
    {
        [_x] call EEM_fnc_groupMaterialize;
        missionNamespace setVariable ["EEM_captureSuspendUntil", diag_tickTime + 0.25];
    } forEach _due;
    private _old = [];
    {
        if ((diag_tickTime - _y) > 60) then { _old pushBack _x; };
    } forEach _rg;
    {
        _rg deleteAt _x;
    } forEach _old;
    missionNamespace setVariable ["EEM_remoteGroups", _rg];
