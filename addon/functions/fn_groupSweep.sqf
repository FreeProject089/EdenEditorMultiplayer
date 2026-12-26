    // Pump hook for group housekeeping: retry parked leader changes, watch the side cap,
    // clear groups a remote delete left standing, create wanted groups no unit adopted
    // within 3 s (groupMaterialize), and forget pending marks older than 60 s.
    //   call EEM_fnc_groupSweep
    if ((count (missionNamespace getVariable ["EEM_leaderWants", createHashMap])) > 0) then {
        if (!(call EEM_fnc_applyBusy)) then { call EEM_fnc_groupLeaderSweep; };
    };
    // Group cap watch (fn_groupBudget), every 10 s.
    if (diag_tickTime > (missionNamespace getVariable ["EEM_groupBudgetNext", 0])) then {
        missionNamespace setVariable ["EEM_groupBudgetNext", diag_tickTime + 10];
        call EEM_fnc_groupBudget;
    };
    // Groups a remote delete left standing (fn_applyDelete KEPT): removed once empty, and
    // forgotten after 60 s either way.
    private _rdm = missionNamespace getVariable ["EEM_remoteDeleted", createHashMap];
    if (((count _rdm) > 0) && {!(call EEM_fnc_applyBusy)}) then {
        private _drop = [];
        {
            private _ge = [_x] call EEM_fnc_edenAny;
            // A group already gone is left to captureDiff, which consumes the entry instead
            // of sending a delete.
            if ([_ge] call EEM_fnc_entAlive) then {
                if ((_ge isEqualType grpNull) && {({!isNull _x} count (units _ge)) == 0}) then {
                    delete3DENEntities [_ge];
                    diag_log text format ["[EEM] groupSweep: group %1 (deleted remotely) is empty now, removed", _x];
                };
            };
            if ((diag_tickTime - _y) > 60) then { _drop pushBack _x; };
        } forEach _rdm;
        { _rdm deleteAt _x; } forEach _drop;
    };
    private _wants = missionNamespace getVariable ["EEM_groupWants", createHashMap];
    private _rg = missionNamespace getVariable ["EEM_remoteGroups", createHashMap];
    if (((count _wants) == 0) && {((count _rg) == 0)}) exitWith {};
    if (call EEM_fnc_applyBusy) exitWith {};
    // Ops still wait: the unit links that adopt these groups may be among them.
    if ((count (missionNamespace getVariable ["EEM_inbox", []])) > 0) exitWith {};
    private _due = [];
    {
        private _w = _y;
        if (((diag_tickTime - (_w select 0)) > 3) && {!((_w param [2, false]) isEqualTo true)}) then { _due pushBack _x; };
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
