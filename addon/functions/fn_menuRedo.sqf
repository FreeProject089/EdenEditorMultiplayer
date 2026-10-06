    // Tools > History > Redo my last change, with a visible result (see menuUndo).
    // A submitted redo pops one entry off the redo stack; a refusal does not.
    if (!(missionNamespace getVariable ["EEM_connected", false])) exitWith {
        diag_log "[EEM] menuRedo: refused, not connected";
        [(["ui.notConnected"] call EEM_fnc_tr), 1] call EEM_fnc_menuSay;
        false
    };
    private _before = count (missionNamespace getVariable ["EEM_redoStack", []]);
    call EEM_fnc_redoMyLast;
    private _after = count (missionNamespace getVariable ["EEM_redoStack", []]);
    if (_after < _before) exitWith {
        diag_log "[EEM] menuRedo: submitted";
        [(["msg.redoSubmitted"] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
        true
    };
    diag_log "[EEM] menuRedo: nothing was redone";
    [(["msg.nothingToRedo"] call EEM_fnc_tr), 1] call EEM_fnc_menuSay;
    false
