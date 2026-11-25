    // Panel action `content.missing`: entities this client could not create because
    // their class is not in its config, grouped by mod (largest first, at most 200 items).
    //   [args] call EEM_fnc_actContentMissing
    //       -> {ok, data:{world, total, byMod:[{mod,count,classes}], items:[{uuid,kind,class,mod}]}}
    // world is included so the page needs no second call. An empty list is a valid answer.
    params [["_a", createHashMap, [createHashMap]]];
    private _s = call EEM_fnc_missingSummary;
    _s set ["world", worldName];
    [_s] call EEM_fnc_actOk
