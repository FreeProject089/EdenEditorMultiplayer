    // onLoad of RscDisplayEEMInput: the display is a PARAMETER (findDisplay does not resolve
    // inside onLoad, AGENTS 4.11).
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
    // Outside Eden (main-menu command prompt) the transport is started here in listen mode,
    // and polled while the prompt is open (fn_mainStart).
    if ((!is3DEN) && {(uiNamespace getVariable ["EEM_promptAction", ""]) == "cmd"}) then { [_d] call EEM_fnc_mainStart; };
    diag_log "[EEM] dockPromptLoad: prompt ready";
