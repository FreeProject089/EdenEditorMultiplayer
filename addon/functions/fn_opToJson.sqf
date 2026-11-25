    // Wrap an op in an op.submit frame (JSON string).
    //   [op] call EEM_fnc_opToJson  ->  string
    params ["_op"];
    format ['{"v":1,"kind":"op.submit","op":%1}', ([_op] call EEM_fnc_hashToJson)]
