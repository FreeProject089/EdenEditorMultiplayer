    // Connections whose endpoint had not arrived yet are parked by applyConnAdd.
    // Nothing ever read them back, so a connection whose endpoint was created
    // later was lost. Called after every remote create: each parked connection
    // is retried, and applyConnAdd re-parks the ones still unresolved.
    // Parked waypoint creates (their group had not arrived): retried first, then
    // dropped after 60 s so a group that never comes cannot pile up forever.
    // Seats waiting for their vehicle (crewApply parks them): retried now, dropped after 60 s.
    private _pc = missionNamespace getVariable ["EEM_parkedCrew", []];
    if ((count _pc) > 0) then {
        missionNamespace setVariable ["EEM_parkedCrew", []];
        {
            if ((diag_tickTime - (_x select 2)) > 60) then {
                diag_log text format ["[EEM] replayParked: seat of %1 dropped (its vehicle never arrived in 60 s)", _x select 0];
            } else {
                private _cu = [(_x select 0)] call EEM_fnc_edenAny;
                if ([_cu] call EEM_fnc_entAlive) then {
                    [_cu, (_x select 1)] call EEM_fnc_crewApply;
                } else {
                    diag_log text format ["[EEM] replayParked: seat of %1 not applied (the unit is gone)", _x select 0];
                };
            };
        } forEach _pc;
    };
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
