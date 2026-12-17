    // Panel action `branch.create` {name, from?}.
    //   [args] call EEM_fnc_actBranchCreate  ->  {ok, data:{name, requested}} | {ok:false, error, message}
    // `from` is a revision number on main (absent: main's head). A branch name in
    // `from` is refused: the server only forks from main.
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
    // The refusal travels as a flag because exitWith only leaves its own block: called inside
    // the nested if above, it would leave the if and the frame would still go out.
    if ("unsupported" in _extra) exitWith {
        ["unsupported-from", (["act.branchFromUnsupported"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    ["branch.create", _extra] call EEM_fnc_actSend;
    [createHashMapFromArray [["name", _name], ["requested", true]]] call EEM_fnc_actOk
