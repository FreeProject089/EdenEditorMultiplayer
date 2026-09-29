    // Two handlers. That is the whole dialog.
    //
    // This file was 98 lines and wired twenty controls across five panels. Every
    // screenshot of that dialog showed the panels drawn on top of each other
    // over an unwired one, and the reason is worth recording so nobody rebuilds
    // it: ctrlShow on a flat list of flat controls is not a container, and the
    // dialog needed a container. Eden has none, so the container moved to the
    // browser and what is left is a door.
    private _d = findDisplay 313831;
    if (isNull _d) exitWith {
        diag_log "[EEM] menuWire: dialog not found";
    };

    // The control window. Tested end to end: the addon sends ui.open, the server
    // queues it, the launcher polls and opens the page it already serves.
    if (!isNull (_d displayCtrl 96)) then { (_d displayCtrl 96) ctrlAddEventHandler ["ButtonClick", { ["git"] call EEM_fnc_openWebUi; }]; };
    (_d displayCtrl 96) ctrlSetTooltip (["ui.tooltip"] call EEM_fnc_tr);

    // Close. A dialog you cannot close is a bug report.
    if (!isNull (_d displayCtrl 74)) then { (_d displayCtrl 74) ctrlAddEventHandler ["ButtonClick", { [] call EEM_fnc_menuClose; }]; };

    diag_log "[EEM] menuWire: 2 controls wired (web ui, close)";
