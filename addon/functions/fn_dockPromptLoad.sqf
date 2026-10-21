    // onLoad of RscDisplayEEMInput. Uses the display parameter: findDisplay does not
    // resolve inside onLoad (AGENTS.md §4.11).
    params [["_d", displayNull, [displayNull]]];
    if (isNull _d) exitWith { diag_log "[EEM] dockPromptLoad: no display"; };
    private _t = _d displayCtrl 313942;
    private _h = _d displayCtrl 313943;
    private _e = _d displayCtrl 313944;
    if (!isNull _t) then { _t ctrlSetText (uiNamespace getVariable ["EEM_promptTitle", "EEM"]); };
    if (!isNull _h) then { _h ctrlSetText (uiNamespace getVariable ["EEM_promptHint", ""]); };
    if (!isNull _e) then {
        _e ctrlSetText (uiNamespace getVariable ["EEM_promptDefault", ""]);
        ctrlSetFocus _e;
    } else {
        diag_log "[EEM] dockPromptLoad: the edit box (idc 313944) is missing";
    };
    // On the main-menu command prompt, start the transport in listen mode (fn_mainStart).
    if ((!is3DEN) && {(uiNamespace getVariable ["EEM_promptAction", ""]) == "cmd"}) then { [_d] call EEM_fnc_mainStart; };
    diag_log "[EEM] dockPromptLoad: prompt ready";
