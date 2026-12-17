    // Compact a server diff (diff.state) for the panel.
    //   [diff, from, to] call EEM_fnc_diffSummary
    //       -> {from, to, counts:{created,deleted,modified,...}, entries:[{entityId,change,fields}], total}
    // The server diff carries full before/after states (can be megabytes); the panel only
    // lists changes, so keep id, change kind and field names, capped at 200 entries.
    // `counts` is the server's own tally, passed through.
    params [["_df", createHashMap, [createHashMap]], ["_from", 0, [0]], ["_to", 0, [0]]];
    private _counts = _df getOrDefault ["counts", createHashMap];
    if !(_counts isEqualType createHashMap) then { _counts = createHashMap; };
    private _src = _df getOrDefault ["entities", []];
    if !(_src isEqualType []) then { _src = []; };
    private _entries = [];
    {
        if ((_x isEqualType createHashMap) && {(count _entries) < 200}) then {
            _entries pushBack (createHashMapFromArray [
                ["entityId", _x getOrDefault ["entityId", "?"]],
                ["change", _x getOrDefault ["change", "modified"]],
                ["fields", _x getOrDefault ["fields", []]]
            ]);
        };
    } forEach _src;
    createHashMapFromArray [["from", _from], ["to", _to], ["counts", _counts], ["entries", _entries], ["total", count _src]]
