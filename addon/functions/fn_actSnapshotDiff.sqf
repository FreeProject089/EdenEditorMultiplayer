    // K5 snapshot.diff {rev}
    //   [args] call EEM_fnc_actSnapshotDiff
    //       -> {ok, data:{rev, pending:true}}                         first call: asked the server
    //       -> {ok, data:{rev, from, to, counts, entries:[...]}}     once the answer has arrived
    //
    // The diff is between revision `rev` and the head, on this client's branch
    // (server side). The answer (diff.state) is summarised by fn_diffSummary into
    // EEM_lastDiffSummary and pushed to the panel on the "diff.state" channel; a
    // second call with the same rev returns it directly. entries is capped at 200.
    params [["_a", createHashMap, [createHashMap]]];
    private _g = [true] call EEM_fnc_actGuard;
    if (_g isEqualType createHashMap) exitWith { _g };
    private _rev = [_a, "rev", -1] call EEM_fnc_actArg;
    _rev = floor _rev;
    if (_rev < 0) exitWith {
        ["bad-revision", (["act.badRevision"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    private _cached = missionNamespace getVariable ["EEM_lastDiffSummary", createHashMap];
    if ((_cached isEqualType createHashMap) && {(_cached getOrDefault ["from", -1]) == _rev}) exitWith {
        [_cached] call EEM_fnc_actOk
    };
    ["diff.get", createHashMapFromArray [["from", _rev]]] call EEM_fnc_actSend;
    [createHashMapFromArray [["rev", _rev], ["pending", true]]] call EEM_fnc_actOk
