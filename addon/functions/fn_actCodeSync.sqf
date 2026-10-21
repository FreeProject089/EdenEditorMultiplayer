    // Panel action `session.codeSync` {on: bool}: the host toggle of code sync.
    //   [args] call EEM_fnc_actCodeSync  ->  {ok, data:{on, requested}} | {ok:false, error, message}
    // Thin wrapper over EEM_fnc_codeSyncSet in the K5 action contract (fn_actGuard /
    // fn_actOk), so the panel can wire a switch to it. Without `on` it reports the
    // current state and sends nothing.
    params [["_a", createHashMap, [createHashMap]]];
    private _g = [true] call EEM_fnc_actGuard;
    if (_g isEqualType createHashMap) exitWith { _g };
    private _cur = missionNamespace getVariable ["EEM_allowInit", false];
    private _want = _a getOrDefault ["on", nil];
    if (isNil "_want") exitWith {
        [createHashMapFromArray [["on", _cur], ["requested", false]]] call EEM_fnc_actOk
    };
    if (!(_want isEqualType true)) exitWith {
        ["bad-argument", "on must be true or false"] call EEM_fnc_actErr
    };
    [_want] call EEM_fnc_codeSyncSet;
    [createHashMapFromArray [["on", _want], ["requested", true]]] call EEM_fnc_actOk
