    // K5 content.missing {}
    //   [args] call EEM_fnc_actContentMissing
    //       -> {ok, data:{world, total, byMod:[{mod,count,classes}], items:[{uuid,kind,class,mod}]}}
    //
    // The K2 list: every entity this client could not create because the class is
    // not in its config, grouped by mod (byMod is largest first) and listed (at
    // most 200 items). `total` is the number of parked entities. world is this
    // Eden's terrain, so the page can show "3 objects from @RHSUSAF missing on
    // Tanoa" without a second call. Never fails: an empty list is a valid answer.
    params [["_a", createHashMap, [createHashMap]]];
    private _s = call EEM_fnc_missingSummary;
    _s set ["world", worldName];
    [_s] call EEM_fnc_actOk
