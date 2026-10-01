    // K5 branch.create {name, from?}
    //   [args] call EEM_fnc_actBranchCreate  ->  {ok, data:{name, requested}} | {ok:false, error, message}
    //
    // `from` is optional and is a REVISION number on main (the server forks from
    // main's head when it is absent). A branch name in `from` is refused with
    // "unsupported-from": the server can only fork from main, and pretending
    // otherwise would put the new branch on a base the user did not choose.
    params [["_a", createHashMap, [createHashMap]]];
    private _g = [true] call EEM_fnc_actGuard;
    if (_g isEqualType createHashMap) exitWith { _g };
    private _name = [_a, "name", ""] call EEM_fnc_actArg;
    if (!([_name] call EEM_fnc_actValidName)) exitWith {
        ["bad-name", (["act.badBranchName"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    private _extra = createHashMapFromArray [["name", _name]];
    private _from = _a getOrDefault ["from", ""];
    if (_from isEqualType 0) then {
        if (_from >= 0) then { _extra set ["from", floor _from]; };
    };
    if (_from isEqualType "") then {
        if ((_from != "") && {_from != "main"}) then {
            _extra set ["unsupported", true];
        };
    };
    if ("unsupported" in _extra) exitWith {
        ["unsupported-from", (["act.branchFromUnsupported"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    ["branch.create", _extra] call EEM_fnc_actSend;
    [createHashMapFromArray [["name", _name], ["requested", true]]] call EEM_fnc_actOk
