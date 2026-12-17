    // Panel action `safety.list`: the safety copies kept in the Arma profile, newest first.
    //   [args] call EEM_fnc_actSafetyList
    //       -> {ok, data:{copies:[{id, at, why, world, mission, count, here}], keep:5}}
    // `here`: the copy is for the terrain open now (fn_safetyRestore refuses the others).
    params [["_a", createHashMap, [createHashMap]]];
    private _rows = [];
    // With no id, safetyRestore restores nothing: it only returns the list, oldest first.
    {
        if ((_x isEqualType []) && {(count _x) >= 6}) then {
            _rows pushBack (createHashMapFromArray [["id", _x select 0], ["at", _x select 1], ["why", _x select 2], ["world", _x select 3], ["mission", _x select 4], ["count", _x select 5], ["here", ([_x select 3] call EEM_fnc_safetyHere)]]);
        };
    } forEach ([] call EEM_fnc_safetyRestore);
    reverse _rows;
    [createHashMapFromArray [["copies", _rows], ["keep", 5]]] call EEM_fnc_actOk
