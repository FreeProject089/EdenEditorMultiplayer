    // Runs one panel action (fn_panelAct) and tells the user the outcome.
    //   [name, args, okText] call EEM_fnc_dockCall  ->  the action's answer (HashMap)
    // okText only means the request was sent; the server's verdict arrives later and is
    // reported by fn_dockTap. A local refusal is reported at once.
    params [["_name", "", [""]], ["_args", createHashMap, [createHashMap]], ["_okText", "", [""]]];
    missionNamespace setVariable ["EEM_dockActAt", diag_tickTime];
    private _r = [_name, _args] call EEM_fnc_panelAct;
    private _good = _r getOrDefault ["ok", false];
    if (_good isEqualTo true) then {
        if (_okText != "") then { [_okText] call EEM_fnc_dockNote; };
    } else {
        private _why = _r getOrDefault ["message", "refused"];
        if !(_why isEqualType "") then { _why = "refused"; };
        [_why, 2] call EEM_fnc_dockNote;
    };
    diag_log text format ["[EEM] dockCall: %1 ok=%2", _name, _good];
    _r
