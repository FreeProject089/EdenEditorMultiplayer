    // K5 branch.delete {name}
    //   [args] call EEM_fnc_actBranchDelete  ->  {ok, data:{name, requested}} | {ok:false, error, message}
    //
    // main cannot be deleted, and neither can the branch this client is on (the
    // mission would be left describing a branch that no longer exists). Whether the
    // caller may delete at all is the server's decision.
    params [["_a", createHashMap, [createHashMap]]];
    private _g = [true] call EEM_fnc_actGuard;
    if (_g isEqualType createHashMap) exitWith { _g };
    private _name = [_a, "name", ""] call EEM_fnc_actArg;
    if (!([_name] call EEM_fnc_actValidName)) exitWith {
        ["bad-name", (["act.badBranchName"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    if (_name == "main") exitWith {
        ["protected-branch", (["act.deleteMain"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    if (_name == (missionNamespace getVariable ["EEM_branch", "main"])) exitWith {
        ["current-branch", (["act.deleteCurrent", _name] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    ["branch.delete", createHashMapFromArray [["name", _name]]] call EEM_fnc_actSend;
    [createHashMapFromArray [["name", _name], ["requested", true]]] call EEM_fnc_actOk
