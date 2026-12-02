    // Repaints every open EEM display in EEM_lang (after fn_langSet):  [] call EEM_fnc_langApply -> count
    // The dock, the EEM menu and the toolbar (313), the prompt (313832), the credits (313833), the
    // main-menu EEM screen (313834) and the buttons EEM adds to the game's main menu.
    // The texts built at run time are rebuilt by their own refresh (fn_dockRefresh, fn_mainScreenRefresh).
    private _n = 0;
    private _d = displayNull;
    {
        _d = findDisplay _x;
        if (!isNull _d) then { _n = _n + ([_d] call EEM_fnc_uiLabels); };
    } forEach [313, 313832, 313833, 313834];
    _d = findDisplay 313833;
    if (!isNull _d) then { [_d] call EEM_fnc_dockAboutLoad; };
    if (!isNull (findDisplay 313)) then { [] call EEM_fnc_dockRefresh; };
    [] call EEM_fnc_mainScreenRefresh;
    // Main-menu buttons (fn_mainButton): [control, textKey, tipKey] rows, "" = keep.
    private _c = controlNull;
    {
        _c = _x select 0;
        if (!isNull _c) then {
            if ((_x select 1) != "") then { _c ctrlSetText ([_x select 1] call EEM_fnc_tr); };
            if ((_x select 2) != "") then { _c ctrlSetTooltip ([_x select 2] call EEM_fnc_tr); };
            _n = _n + 1;
        };
    } forEach (uiNamespace getVariable ["EEM_mbCtrls", []]);
    private _b3 = uiNamespace getVariable ["EEM_mbEdenStart", controlNull];
    if (!isNull _b3) then { _b3 ctrlSetText ([] call EEM_fnc_edenStartLabel); };
    diag_log text format ["[EEM] langApply: %1 texts in %2", _n, missionNamespace getVariable ["EEM_lang", "en"]];
    _n
