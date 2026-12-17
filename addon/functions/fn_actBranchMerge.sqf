    // Panel action `branch.merge` {from, into, strategy}.
    //   [args] call EEM_fnc_actBranchMerge  ->  {ok, data:{from, into, strategy, requested}} | {ok:false, error, message}
    // `into` defaults to "main". strategy: 'fail' (default, refuse on conflict),
    // 'ours' (target wins) or 'theirs' (source wins). Who may merge is the server's
    // decision; the outcome arrives as branch.merged / branch.mergeFailed.
    params [["_a", createHashMap, [createHashMap]]];
    private _g = [true] call EEM_fnc_actGuard;
    if (_g isEqualType createHashMap) exitWith { _g };
    private _from = [_a, "from", ""] call EEM_fnc_actArg;
    private _into = [_a, "into", "main"] call EEM_fnc_actArg;
    private _strategy = [_a, "strategy", "fail"] call EEM_fnc_actArg;
    if (!([_from] call EEM_fnc_actValidName)) exitWith {
        ["bad-name", (["act.badBranchName"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    // Any branch may be merged into any other, main included; only from == into is refused.
    if (!([_into] call EEM_fnc_actValidName)) exitWith {
        ["bad-name", (["act.badBranchName"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    if (_into == _from) exitWith {
        ["bad-name", (["act.mergeSelf"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    if !(_strategy in ["fail", "ours", "theirs"]) exitWith {
        ["bad-strategy", (["act.badStrategy"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    private _frame = createHashMapFromArray [["from", _from], ["into", _into], ["name", _from], ["strategy", _strategy]];
    // Optional bulk resolution {byKind: {kind: "ours"|"theirs"}, byId: {...}} (fn_mergeResolve).
    private _res = _a getOrDefault ["resolve", nil];
    if (!isNil "_res") then { if (_res isEqualType createHashMap) then { _frame set ["resolve", _res]; }; };
    ["branch.merge", _frame] call EEM_fnc_actSend;
    [createHashMapFromArray [["from", _from], ["into", _into], ["strategy", _strategy], ["requested", true]]] call EEM_fnc_actOk
