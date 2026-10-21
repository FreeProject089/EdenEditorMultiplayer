    // Panel action `sync.resync`: rebuild this Eden from the server state.
    //   [args] call EEM_fnc_actResync  ->  {ok, data:{requested}} | {ok:false, error, message}
    // Thin wrapper over EEM_fnc_resync in the K5 action contract. The panel button calls
    // this (or EEM_fnc_resync directly); the answer of the server is applied later, in
    // pieces, by fn_resyncStep, and the RPT ends with "[EEM] resync: done ...".
    params [["_a", createHashMap, [createHashMap]]];
    private _g = [true] call EEM_fnc_actGuard;
    if (_g isEqualType createHashMap) exitWith { _g };
    private _ok = call EEM_fnc_resync;
    if (!_ok) exitWith { ["resync-refused", "resync was not started (see the RPT)"] call EEM_fnc_actErr };
    [createHashMapFromArray [["requested", true]]] call EEM_fnc_actOk
