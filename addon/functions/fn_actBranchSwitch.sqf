    // Panel action `branch.switch` {name}: rebuild the mission from that branch's
    // state (the server answers branch.state). The page confirms with the user first.
    //   [args] call EEM_fnc_actBranchSwitch  ->  {ok, data:{name, requested|unchanged}} | {ok:false, error, message}
    params [["_a", createHashMap, [createHashMap]]];
    private _g = [true] call EEM_fnc_actGuard;
    if (_g isEqualType createHashMap) exitWith { _g };
    private _name = [_a, "name", ""] call EEM_fnc_actArg;
    if (!([_name] call EEM_fnc_actValidName)) exitWith {
        ["bad-name", (["act.badBranchName"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    if (_name == (missionNamespace getVariable ["EEM_branch", "main"])) exitWith {
        [createHashMapFromArray [["name", _name], ["unchanged", true]]] call EEM_fnc_actOk
    };
    ["branch.switch", createHashMapFromArray [["name", _name]]] call EEM_fnc_actSend;
    [createHashMapFromArray [["name", _name], ["requested", true]]] call EEM_fnc_actOk
