    // When code sync is switched ON in the middle of a session, send the init text this
    // client already holds.
    //
    //   call EEM_fnc_codeSweep  ->  number of ops sent
    //
    // The baseline dump always carries the init text of an entity (it is read whether or
    // not code may travel), so turning the gate on creates no difference for captureDiff
    // to find and the existing init fields would never be announced. Every non-empty one is
    // sent once here (at most 100; the rest is logged). The "x." and "a." code attributes
    // need no sweep: they were left out of the reads while the gate was off, so the next
    // genCapture / extRead pass sees them as new.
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
