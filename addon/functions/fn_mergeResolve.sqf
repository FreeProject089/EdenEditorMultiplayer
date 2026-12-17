    // Merge again, settling conflicts in bulk (after a refused merge, fn_mergeConflictsNote).
    //   [from, into, side, kinds] call EEM_fnc_mergeResolve  ->  action result (fn_actBranchMerge)
    //     side   "ours" (keep the target, e.g. main) | "theirs" (keep the merged branch)
    //     kinds  [] = every conflict takes that side; ["Object", "mission", ...] = only those
    //            kinds take it, any other conflict still refuses the merge
    // The server decides; nothing changes here until branch.merged arrives.
    params [["_from", "", [""]], ["_into", "main", [""]], ["_side", "", [""]], ["_kinds", [], [[]]]];
    if (!(_side in ["ours", "theirs"])) exitWith {
        diag_log text format ["[EEM] mergeResolve REFUSED side=%1 (ours or theirs)", _side];
        ["bad-strategy", (["act.badStrategy"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    private _a = createHashMapFromArray [["from", _from], ["into", _into]];
    if ((count _kinds) == 0) then {
        _a set ["strategy", _side];
    } else {
        private _bk = createHashMap;
        { if ((_x isEqualType "") && {_x != ""}) then { _bk set [_x, _side]; }; } forEach _kinds;
        _a set ["strategy", "fail"];
        _a set ["resolve", createHashMapFromArray [["byKind", _bk]]];
    };
    diag_log text format ["[EEM] mergeResolve: %1 -> %2 keep %3 for %4", _from, _into, _side, ["every conflict", _kinds] select ((count _kinds) > 0)];
    [_a] call EEM_fnc_actBranchMerge
