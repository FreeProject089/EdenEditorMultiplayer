    // Connections whose endpoint had not arrived yet are parked by applyConnAdd.
    // Nothing ever read them back, so a connection whose endpoint was created
    // later was lost. Called after every remote create: each parked connection
    // is retried, and applyConnAdd re-parks the ones still unresolved.
    // Parked waypoint creates (their group had not arrived): retried first, then
    // dropped after 60 s so a group that never comes cannot pile up forever.
    private _pw = missionNamespace getVariable ["EEM_parkedWps", []];
    if ((count _pw) > 0) then {
        missionNamespace setVariable ["EEM_parkedWps", []];
        {
            if ((diag_tickTime - (_x select 2)) > 60) then {
                diag_log text format ["[EEM] replayParked: waypoint %1 dropped (its group never arrived in 60 s)", _x select 0];
            } else {
                [(_x select 0), (_x select 1)] call EEM_fnc_applyCreateWaypoint;
            };
        } forEach _pw;
    };
    private _parked = missionNamespace getVariable ["EEM_parkedConns", []];
    if ((count _parked) == 0) exitWith { true };
    missionNamespace setVariable ["EEM_parkedConns", []];
    {
        [_x] call EEM_fnc_applyConnAdd;
    } forEach _parked;
    true
