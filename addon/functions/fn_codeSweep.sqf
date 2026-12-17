    // When code sync is switched on mid-session, send the init text this client holds.
    //   call EEM_fnc_codeSweep  ->  number of ops sent
    // The baseline always carries init text, so turning the gate on makes no diff for
    // captureDiff to find; every non-empty one is sent here (at most 100). "x." and "a."
    // code attributes need no sweep: they were not read while the gate was off.
    if (!is3DEN) exitWith { 0 };
    if (!(missionNamespace getVariable ["EEM_joined", false])) exitWith { 0 };
    if (!(missionNamespace getVariable ["EEM_allowInit", false])) exitWith { 0 };
    private _base = missionNamespace getVariable ["EEM_baseline", createHashMap];
    private _ops = [];
    private _total = 0;
    {
        private _rec = _y;
        if ((_rec isEqualType []) && {((count _rec) >= 5)}) then {
            private _dump = _rec select 2;
            if ((_dump isEqualType []) && {((count _dump) >= 6)}) then {
                private _init = _dump select 5;
                if ((_init isEqualType "") && {(_init != "")}) then {
                    _total = _total + 1;
                    if ((count _ops) < 100) then {
                        _ops pushBack ([(_rec select 0), "init", _init] call EEM_fnc_makeAttrOp);
                        [(_rec select 0), "init"] call EEM_fnc_unsyncedClear;
                    };
                };
            };
        };
    } forEach _base;
    private _batch = "";
    if ((count _ops) > 0) then { _batch = call EEM_fnc_newOpId; };
    {
        _x set ["batch", _batch];
        [_x] call EEM_fnc_sendOp;
    } forEach _ops;
    diag_log text format ["[EEM] codeSweep: %1 init field(s) sent, %2 held in all", count _ops, _total];
    count _ops
