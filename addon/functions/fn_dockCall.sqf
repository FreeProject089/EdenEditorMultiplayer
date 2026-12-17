    // Runs one panel action (fn_panelAct) and tells the user the outcome.
    //   [name, args, okText] call EEM_fnc_dockCall  ->  the action's answer (HashMap)
    // okText only means the request was sent; the server's verdict arrives later and is
    // reported by fn_dockTap. A local refusal is reported at once. While the verdict is awaited
    // (at most 15 s), the footer shows a progress bar (flag "busy" of fn_dockRefresh).
    params [["_name", "", [""]], ["_args", createHashMap, [createHashMap]], ["_okText", "", [""]]];
    missionNamespace setVariable ["EEM_dockActAt", diag_tickTime];
    private _r = [_name, _args] call EEM_fnc_panelAct;
    private _good = _r getOrDefault ["ok", false];
    if (_good isEqualTo true) then {
        uiNamespace setVariable ["EEM_dockBusy", [_name, diag_tickTime]];
        // Typed in the command line: the verdict lands in its answer area too (fn_cmdOut).
        ["pend", _name] call EEM_fnc_cmdOut;
        if (_okText != "") then { [_okText] call EEM_fnc_dockNote; };
    } else {
        uiNamespace setVariable ["EEM_dockBusy", []];
        private _why = _r getOrDefault ["message", ""];
        if (!(_why isEqualType "") || {_why == ""}) then { _why = ["act.refused"] call EEM_fnc_tr; };
        [_why, 2] call EEM_fnc_dockNote;
    };
    diag_log text format ["[EEM] dockCall: %1 ok=%2", _name, _good];
    _r
