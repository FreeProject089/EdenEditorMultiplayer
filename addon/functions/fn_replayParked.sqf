    // Connections whose endpoint had not arrived yet are parked by applyConnAdd.
    // Nothing ever read them back, so a connection whose endpoint was created
    // later was lost. Called after every remote create: each parked connection
    // is retried, and applyConnAdd re-parks the ones still unresolved.
    private _parked = missionNamespace getVariable ["EEM_parkedConns", []];
    if ((count _parked) == 0) exitWith { true };
    missionNamespace setVariable ["EEM_parkedConns", []];
    {
        [_x] call EEM_fnc_applyConnAdd;
    } forEach _parked;
    true
