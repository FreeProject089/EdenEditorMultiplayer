    // Panel action `snapshot.list`.
    //   [args] call EEM_fnc_actSnapshotList
    //       -> {ok, data:{snapshots:[{revision,label,digest}], requested:true}} | {ok:false, error, message}
    // Answers at once from the cached list (kept by dispatchMsg) and asks the server
    // for a fresh one; the page is told by the usual "dirty" push and calls again.
    params [["_a", createHashMap, [createHashMap]]];
    private _g = [true] call EEM_fnc_actGuard;
    if (_g isEqualType createHashMap) exitWith { _g };
    private _rows = missionNamespace getVariable ["EEM_snapshots", []];
    if !(_rows isEqualType []) then { _rows = []; };
    private _out = [];
    {
        if ((_x isEqualType []) && {(count _x) >= 3}) then {
            _out pushBack (createHashMapFromArray [["revision", _x select 0], ["label", _x select 1], ["digest", _x select 2]]);
        };
    } forEach _rows;
    ["snapshot.list", createHashMap] call EEM_fnc_actSend;
    [createHashMapFromArray [["snapshots", _out], ["requested", true]]] call EEM_fnc_actOk
