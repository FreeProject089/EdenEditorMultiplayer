    // Tools > History > Undo my last change, with a RESULT THE USER CAN SEE.
    //
    // fn_undoMyLast only wrote systemChat, which Eden does not draw, so the menu
    // entry looked dead. This wrapper runs it and reports the outcome through
    // fn_menuSay (an Eden notification, the RPT and the panel toast). The outcome
    // is read from the redo stack: a submitted undo pushes one entry onto it, a
    // refusal (nothing to undo, op not invertible) does not.
    if (!(missionNamespace getVariable ["EEM_connected", false])) exitWith {
        diag_log "[EEM] menuUndo: refused, not connected";
        [(["ui.notConnected"] call EEM_fnc_tr), 1] call EEM_fnc_menuSay;
        false
    };
    private _before = count (missionNamespace getVariable ["EEM_redoStack", []]);
    call EEM_fnc_undoMyLast;
    private _after = count (missionNamespace getVariable ["EEM_redoStack", []]);
    if (_after > _before) exitWith {
        diag_log "[EEM] menuUndo: submitted";
        [(["msg.undoSubmitted"] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
        true
    };
    diag_log "[EEM] menuUndo: nothing was undone";
    [(["msg.nothingToUndo"] call EEM_fnc_tr), 1] call EEM_fnc_menuSay;
    false
