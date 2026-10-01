    // Build the success answer of a K5 action.   [data] call EEM_fnc_actOk
    //   -> {ok:true, data:<data>}
    params [["_data", createHashMap]];
    createHashMapFromArray [["ok", true], ["data", _data]]
