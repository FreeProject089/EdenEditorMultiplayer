    // K5 branch.switch {name}
    //   [args] call EEM_fnc_actBranchSwitch  ->  {ok, data:{name, requested|unchanged}} | {ok:false, error, message}
    //
    // Rebuilds the mission from the branch's state (server answers branch.state,
    // handled by dispatchMsg). There is NO two-press arm here: the page asked the
    // user to confirm before calling, and this is the entry point the page uses.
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
