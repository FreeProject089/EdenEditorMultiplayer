    params ["_d"];
    if (isNull _d) exitWith {
        diag_log "[EEM] menuWire: no display handle, controls left unwired";
    };

    // ---- footer: the four actions ---------------------------------------
    if (!isNull (_d displayCtrl 74)) then { (_d displayCtrl 74) ctrlAddEventHandler ["ButtonClick", { closeDialog 0; }]; };
    if (!isNull (_d displayCtrl 75)) then { (_d displayCtrl 75) ctrlAddEventHandler ["ButtonClick", { [] call EEM_fnc_menuReconnect; }]; };
    if (!isNull (_d displayCtrl 76)) then { (_d displayCtrl 76) ctrlAddEventHandler ["ButtonClick", { [] call EEM_fnc_menuRequestLobbies; }]; };
    if (!isNull (_d displayCtrl 77)) then { (_d displayCtrl 77) ctrlAddEventHandler ["ButtonClick", { [] call EEM_fnc_undoMyLast; }]; };

    // ---- tabs -------------------------------------------------------------
    if (!isNull (_d displayCtrl 20)) then { (_d displayCtrl 20) ctrlAddEventHandler ["ButtonClick", { [0] call EEM_fnc_menuTab; }]; };
    if (!isNull (_d displayCtrl 21)) then { (_d displayCtrl 21) ctrlAddEventHandler ["ButtonClick", { [1] call EEM_fnc_menuTab; }]; };
    if (!isNull (_d displayCtrl 22)) then { (_d displayCtrl 22) ctrlAddEventHandler ["ButtonClick", { [2] call EEM_fnc_menuTab; }]; };

    // ---- JOIN --------------------------------------------------------------
    if (!isNull (_d displayCtrl 38)) then { (_d displayCtrl 38) ctrlAddEventHandler ["ButtonClick", { [] call EEM_fnc_menuJoinByCode; }]; };
    if (!isNull (_d displayCtrl 79)) then { (_d displayCtrl 79) ctrlAddEventHandler ["ButtonClick", { [] call EEM_fnc_menuJoinSelected; }]; };
    // LBSelChanged is the listbox event that is reliably supported in Eden.
    // LBSelDblClick raised a script error here (RPT, 2026-09-27) and, more to the
    // point, a double-click is not discoverable: there is an explicit
    // "Join selected" button next to the list instead.
    if (!isNull (_d displayCtrl 32)) then { (_d displayCtrl 32) ctrlAddEventHandler ["LBSelChanged", {}]; };

    // ---- HOST --------------------------------------------------------------
    if (!isNull (_d displayCtrl 62)) then { (_d displayCtrl 62) ctrlAddEventHandler ["ButtonClick", { [] call EEM_fnc_menuHostCreate; }]; };
    if (!isNull (_d displayCtrl 47)) then { (_d displayCtrl 47) ctrlAddEventHandler ["ButtonClick", { ["public"] call EEM_fnc_menuSetVisibility; }]; };
    if (!isNull (_d displayCtrl 78)) then { (_d displayCtrl 78) ctrlAddEventHandler ["ButtonClick", { ["private"] call EEM_fnc_menuSetVisibility; }]; };

    // ---- ABOUT -------------------------------------------------------------
    if (!isNull (_d displayCtrl 52)) then { (_d displayCtrl 52) ctrlAddEventHandler ["ButtonClick", { [] call EEM_fnc_menuOpenDocs; }]; };
    if (!isNull (_d displayCtrl 53)) then { (_d displayCtrl 53) ctrlAddEventHandler ["ButtonClick", { [] call EEM_fnc_menuCopyInfo; }]; };

    // ---- YOU : marker colour + display name -------------------------------
    if (!isNull (_d displayCtrl 23)) then { (_d displayCtrl 23) ctrlAddEventHandler ["ButtonClick", { [3] call EEM_fnc_menuTab; }]; };
    if (!isNull (_d displayCtrl 84)) then { (_d displayCtrl 84) ctrlAddEventHandler ["ButtonClick", { [] call EEM_fnc_menuApplyYou; }]; };
    for "_i" from 0 to 7 do {
        private _c = _d displayCtrl (90 + _i);
        if (!isNull _c) then {
            // `ctrlId` is a COMMAND in SQF, so it reads ctrlId _control, not
            // _control ctrlId. The reversed form is a COMPILE error - "Error ]
            // manquant" - which takes the whole file down with it and leaves
            // every control in it unwired, silently. Measured 2026-09-27 in a
            // real run, on the eight colour swatches.
            _c ctrlAddEventHandler ["ButtonClick", { [_this call ctrlId] call EEM_fnc_colorPick; }];
        };
    };

    diag_log "[EEM] menuWire: controls wired";

    // Select the JOIN tab IMMEDIATELY, before anything can be seen with all three
    // panels stacked on top of each other.
    [0] call EEM_fnc_menuTab;
    [] call EEM_fnc_menuRefresh;
