    // The three native buttons. The panel wires itself (fn_panelInit); these are
    // the ones that must work even when the panel does not.
    //
    //   74  Close                 always visible
    //   96  Open control window   fallback body, opens the launcher window
    //   95  Copy diagnostics      fallback body, puts the version line on the clipboard
    //
    // The display is passed in (findDisplay is null during onLoad). A control
    // that is missing is LOGGED rather than skipped in silence: a button that
    // renders and does nothing is the defect this dialog was rebuilt to remove,
    // and tools/check_dialog.cjs fails the build if one has no handler here.
    params [["_d", displayNull, [displayNull]]];
    if (isNull _d) then { _d = findDisplay 313831; };
    if (isNull _d) exitWith {
        diag_log "[EEM] menuWire: dialog not found";
    };
    private _wired = 0;

    // idc 8 is the full-screen mouse catcher (config.cpp EEM_Catch): a click, a double
    // click or a wheel turn outside the page ends here and never reaches Eden's 3D view.
    private _b8 = _d displayCtrl 8;
    if (!isNull _b8) then {
        _b8 ctrlAddEventHandler ["ButtonClick", { true }];
        _b8 ctrlAddEventHandler ["MouseButtonDblClick", { true }];
        _b8 ctrlAddEventHandler ["MouseZChanged", { true }];
        _wired = _wired + 1;
    } else {
        diag_log "[EEM] menuWire: idc 8 (mouse catcher) is missing, Eden would receive the mouse";
    };

    private _b74 = _d displayCtrl 74;
    if (!isNull _b74) then {
        _b74 ctrlAddEventHandler ["ButtonClick", { [] call EEM_fnc_menuClose; }];
        _wired = _wired + 1;
    } else {
        diag_log "[EEM] menuWire: idc 74 (Close) is missing";
    };

    private _b96 = _d displayCtrl 96;
    if (!isNull _b96) then {
        _b96 ctrlAddEventHandler ["ButtonClick", { ["git"] call EEM_fnc_openWebUi; }];
        _b96 ctrlSetTooltip (["ui.tooltip"] call EEM_fnc_tr);
        _wired = _wired + 1;
    } else {
        diag_log "[EEM] menuWire: idc 96 (Open control window) is missing";
    };

    private _b95 = _d displayCtrl 95;
    if (!isNull _b95) then {
        _b95 ctrlAddEventHandler ["ButtonClick", { [] call EEM_fnc_menuCopyInfo; }];
        _wired = _wired + 1;
    } else {
        diag_log "[EEM] menuWire: idc 95 (Copy diagnostics) is missing";
    };
    diag_log text format ["[EEM] menuWire: %1 native button(s) wired", _wired];
