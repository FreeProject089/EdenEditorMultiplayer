    // Run one panel action (the same K5 actions the old HTML panel used) and tell the user
    // what happened.
    //
    //   [name, args, okText] call EEM_fnc_dockCall   ->  the action's answer (HashMap)
    //
    // name   "lobby.create", "branch.switch", "snapshot.save", ... (fn_panelAct)
    // args   HashMap for the action
    // okText what to say when the server was ASKED (the verdict arrives later as a server
    //        frame and fn_dockTap reports it). A refusal is reported at once, with its message.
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
