    // Panel action `safety.restore {id}`: put a safety copy back into this Eden as new entities.
    //   [args] call EEM_fnc_actSafetyRestore  ->  {ok, data:{id, made}} | {ok:false, error, message}
    // Errors: bad-args, no-copy, other-world, nothing-made. Nothing already in the scene is removed.
    params [["_a", createHashMap, [createHashMap]]];
    private _id = _a getOrDefault ["id", ""];
    if (!(_id isEqualType "") || {_id == ""}) exitWith { ["bad-args", (["panel.msg.safetyPick"] call EEM_fnc_tr)] call EEM_fnc_actErr };
    // Called with no id, safetyRestore only lists the copies; with one, it restores it.
    private _list = [] call EEM_fnc_safetyRestore;
    private _i = _list findIf { (_x select 0) isEqualTo _id };
    if (_i < 0) exitWith { ["no-copy", (["panel.msg.safetyGone", _id] call EEM_fnc_tr)] call EEM_fnc_actErr };
    private _cw = (_list select _i) select 3;
    if (!([_cw] call EEM_fnc_safetyHere)) exitWith { ["other-world", (["msg.safetyOtherWorld", _id, _cw] call EEM_fnc_tr)] call EEM_fnc_actErr };
    private _made = [_id] call EEM_fnc_safetyRestore;
    if (_made <= 0) exitWith { ["nothing-made", (["panel.msg.safetyNothing", _id] call EEM_fnc_tr)] call EEM_fnc_actErr };
    [createHashMapFromArray [["id", _id], ["made", _made]]] call EEM_fnc_actOk
