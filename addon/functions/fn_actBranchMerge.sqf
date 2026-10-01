    // K5 branch.merge {from, into, strategy}
    //   [args] call EEM_fnc_actBranchMerge  ->  {ok, data:{from, into, strategy, requested}} | {ok:false, error, message}
    //
    // `into` defaults to "main". Who may merge where is the SERVER's decision
    // (main: host/admin; another branch: its author or host/admin) and its refusal
    // (role-denied, unknown-branch, ...) is shown as it comes. strategy: 'fail' (default: refuse on conflict, main
    // untouched), 'ours' (main wins) or 'theirs' (the branch wins). The outcome
    // arrives as branch.merged / branch.mergeFailed.
    params [["_a", createHashMap, [createHashMap]]];
    private _g = [true] call EEM_fnc_actGuard;
    if (_g isEqualType createHashMap) exitWith { _g };
    private _from = [_a, "from", ""] call EEM_fnc_actArg;
    private _into = [_a, "into", "main"] call EEM_fnc_actArg;
    private _strategy = [_a, "strategy", "fail"] call EEM_fnc_actArg;
    if (!([_from] call EEM_fnc_actValidName)) exitWith {
        ["bad-name", (["act.badBranchName"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    // Any branch may be merged into any other (main into a branch included); only
    // from == into is refused, below. The server decides who may.
    if (!([_into] call EEM_fnc_actValidName)) exitWith {
        ["bad-name", (["act.badBranchName"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    if (_into == _from) exitWith {
        ["bad-name", (["act.mergeSelf"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    if !(_strategy in ["fail", "ours", "theirs"]) exitWith {
        ["bad-strategy", (["act.badStrategy"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    ["branch.merge", createHashMapFromArray [["from", _from], ["into", _into], ["name", _from], ["strategy", _strategy]]] call EEM_fnc_actSend;
    [createHashMapFromArray [["from", _from], ["into", _into], ["strategy", _strategy], ["requested", true]]] call EEM_fnc_actOk
