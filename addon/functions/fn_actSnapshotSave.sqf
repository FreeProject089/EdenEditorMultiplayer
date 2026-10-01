    // K5 snapshot.save {label}
    //   [args] call EEM_fnc_actSnapshotSave  ->  {ok, data:{label, requested}} | {ok:false, error, message}
    // The label is optional (at most 80 characters); without one the snapshot is
    // named after the author and the time. The server answers snapshot.saved.
    params [["_a", createHashMap, [createHashMap]]];
    private _g = [true] call EEM_fnc_actGuard;
    if (_g isEqualType createHashMap) exitWith { _g };
    private _label = [_a, "label", ""] call EEM_fnc_actArg;
    if ((count _label) > 80) then { _label = _label select [0, 80]; };
    if (_label == "") then {
        _label = format ["%1 %2", (call EEM_fnc_myName), round diag_tickTime];
    };
    ["snapshot.create", createHashMapFromArray [["label", _label]]] call EEM_fnc_actSend;
    [createHashMapFromArray [["label", _label], ["requested", true]]] call EEM_fnc_actOk
