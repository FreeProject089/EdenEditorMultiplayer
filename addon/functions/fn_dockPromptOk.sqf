    // OK button of the text prompt: closes it and runs the pending action with the typed text.
    private _d = findDisplay 313832;
    if (isNull _d) exitWith { diag_log "[EEM] dockPromptOk: no prompt is open"; false };
    private _e = _d displayCtrl 313944;
    private _text = "";
    if (!isNull _e) then { _text = ctrlText _e; };
    private _act = uiNamespace getVariable ["EEM_promptAction", ""];
    uiNamespace setVariable ["EEM_promptAction", ""];
    closeDialog 1;
    if (_act == "") exitWith { diag_log "[EEM] dockPromptOk: no action pending"; false };
    diag_log text format ["[EEM] dockPromptOk: %1 (%2 chars)", _act, count _text];
    [_act, _text] call EEM_fnc_dockAct;
    true
