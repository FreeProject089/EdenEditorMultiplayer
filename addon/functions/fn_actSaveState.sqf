    // Panel action `save.state`: the saving state for the panel and the dock (fn_saveState).
    //   [args] call EEM_fnc_actSaveState  ->  {ok, data:<fn_saveState map>}
    params [["_a", createHashMap, [createHashMap]]];
    [(call EEM_fnc_saveState)] call EEM_fnc_actOk
