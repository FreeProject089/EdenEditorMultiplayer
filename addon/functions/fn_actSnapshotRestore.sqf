    // Panel action `snapshot.restore` {rev}: wipe the local mission and rebuild it
    // from a server snapshot. The page confirms with the user first.
    //   [args] call EEM_fnc_actSnapshotRestore  ->  {ok, data:{rev, requested}} | {ok:false, error, message}
    // rev = -1 (or absent) means the latest. Restore is a privileged permission; a
    // refusal reaches the page on the server.error channel.
    params [["_a", createHashMap, [createHashMap]]];
    private _g = [true] call EEM_fnc_actGuard;
    if (_g isEqualType createHashMap) exitWith { _g };
    private _rev = [_a, "rev", -1] call EEM_fnc_actArg;
    _rev = floor _rev;
    if (_rev < -1) exitWith {
        ["bad-revision", (["act.badRevision"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    private _extra = createHashMap;
    if (_rev >= 0) then { _extra set ["revision", _rev]; };
    diag_log text format ["[EEM] actSnapshotRestore: restore requested (revision %1)", _rev];
    ["snapshot.restore", _extra] call EEM_fnc_actSend;
    [createHashMapFromArray [["rev", _rev], ["requested", true]]] call EEM_fnc_actOk
