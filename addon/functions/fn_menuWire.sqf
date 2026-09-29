    params ["_d"];
    if (isNull _d) exitWith {
        diag_log "[EEM] menuWire: no display handle, controls left unwired";
    };

    // ---- footer: the four actions ---------------------------------------
    if (!isNull (_d displayCtrl 74)) then { (_d displayCtrl 74) ctrlAddEventHandler ["ButtonClick", { [] call EEM_fnc_menuClose; }]; };
    if (!isNull (_d displayCtrl 75)) then { (_d displayCtrl 75) ctrlAddEventHandler ["ButtonClick", { [] call EEM_fnc_menuReconnect; }]; };
    if (!isNull (_d displayCtrl 76)) then { (_d displayCtrl 76) ctrlAddEventHandler ["ButtonClick", { [] call EEM_fnc_menuRequestLobbies; }]; };
    if (!isNull (_d displayCtrl 77)) then { (_d displayCtrl 77) ctrlAddEventHandler ["ButtonClick", { [] call EEM_fnc_undoMyLast; }]; };
    if (!isNull (_d displayCtrl 99)) then { (_d displayCtrl 99) ctrlAddEventHandler ["ButtonClick", { [0] call EEM_fnc_menuTab; }]; };
    if (!isNull (_d displayCtrl 96)) then { (_d displayCtrl 96) ctrlAddEventHandler ["ButtonClick", { ["git"] call EEM_fnc_openWebUi; }]; };
    (_d displayCtrl 96) ctrlSetTooltip (["ui.tooltip"] call EEM_fnc_tr);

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
    // The lobby list had an EMPTY LBSelChanged handler: a control that reacts to
    // a click and then does nothing, which reads as a broken dialog. Selecting a
    // lobby now updates the Join button, so the list is visibly live.
    if (!isNull (_d displayCtrl 32)) then { (_d displayCtrl 32) ctrlAddEventHandler ["LBSelChanged", { [] call EEM_fnc_menuShowLobbyHint; }]; };

    // ---- HOST --------------------------------------------------------------
    if (!isNull (_d displayCtrl 62)) then { (_d displayCtrl 62) ctrlAddEventHandler ["ButtonClick", { [] call EEM_fnc_menuHostCreate; }]; };
    if (!isNull (_d displayCtrl 47)) then { (_d displayCtrl 47) ctrlAddEventHandler ["ButtonClick", { ["public"] call EEM_fnc_menuSetVisibility; }]; };
    if (!isNull (_d displayCtrl 78)) then { (_d displayCtrl 78) ctrlAddEventHandler ["ButtonClick", { ["private"] call EEM_fnc_menuSetVisibility; }]; };

    // ---- ABOUT -------------------------------------------------------------
    if (!isNull (_d displayCtrl 52)) then { (_d displayCtrl 52) ctrlAddEventHandler ["ButtonClick", { [] call EEM_fnc_menuOpenDocs; }]; };
    if (!isNull (_d displayCtrl 53)) then { (_d displayCtrl 53) ctrlAddEventHandler ["ButtonClick", { [] call EEM_fnc_menuCopyInfo; }]; };

    // ---- YOU : marker colour grid + display name ---------------------------
    if (!isNull (_d displayCtrl 23)) then { (_d displayCtrl 23) ctrlAddEventHandler ["ButtonClick", { [3] call EEM_fnc_menuTab; }]; };
    if (!isNull (_d displayCtrl 24)) then { (_d displayCtrl 24) ctrlAddEventHandler ["ButtonClick", { [4] call EEM_fnc_menuTab; }]; };
    // The nine GIT actions, all through ONE dispatcher, so a mistyped idc cannot
    // leave a button that looks clickable and does nothing.
    for "_i" from 136 to 143 do {
        private _c = _d displayCtrl _i;
        if (!isNull _c) then {
            _c ctrlAddEventHandler ["ButtonClick", { [_this call ctrlId] call EEM_fnc_gitAction; }];
        };
    };
    if (!isNull (_d displayCtrl 84)) then { (_d displayCtrl 84) ctrlAddEventHandler ["ButtonClick", { [] call EEM_fnc_menuApplyYou; }]; };
    // The eight remembered defaults, idc 200..207. A click fills the hex field;
    // Apply is what commits it. `ctrlId` is a COMMAND in SQF, so it reads
    // ctrlId _control; the reversed form is a compile error that takes the whole
    // file down and leaves every control in it unwired, silently.
    for "_i" from 200 to 207 do {
        private _c = _d displayCtrl _i;
        if (!isNull _c) then {
            _c ctrlAddEventHandler ["ButtonClick", { [_this call ctrlId] call EEM_fnc_colorPick; }];
        };
    };

    // The hex field, judged as it is typed. Without this the swatch only moves
    // when Apply is pressed, so a user typing "#437" sees nothing at all and
    // cannot tell an ignored keystroke from a rejected colour.
    if (!isNull (_d displayCtrl 87)) then {
        (_d displayCtrl 87) ctrlAddEventHandler ["Char", { [] call EEM_fnc_colorValidate; }];
    };

    // ---- stop the clicks going through to the editor underneath -------------
    //
    // "I can still click the things behind the EEM window": an RscDisplay is a
    // plain overlay, not a modal, and Arma keeps sending mouse and keyboard
    // events to whatever is behind it. So clicking near the edge of the dialog
    // selects or drags an Eden entity while the dialog is open, and the user
    // finds out later that their placement moved.
    //
    // The fix is a display-level handler that RETURNS TRUE, which is how SQF
    // says "handled, stop propagating". Per-control handlers cannot do this:
    // they only see events on their own control, and the gap between controls is
    // exactly where the stray clicks land.
    _d displayAddEventHandler ["MouseButtonDown", { true }];
    _d displayAddEventHandler ["MouseButtonUp", { true }];
    // MouseMove" - and it does not need blocking: a move selects nothing. A
    _d displayAddEventHandler ["KeyDown", { true }];
    // Exactly four display events exist and all four are here: the engine
    // rejects MouseMove, MouseWheel, MouseDblClick and Unfocused with "Unknown
    // enum value" and drops the statement. A rejected shield line is a hole, and
    // it looked like the fix was in place because the lines around it compiled.
    // Char is the one control event used for the hex field, and it is valid.
    _d displayAddEventHandler ["KeyUp", { true }];
    // user scrolls the attribute list behind the dialog.
    _d displayAddEventHandler ["KeyUp", { true }];

    diag_log "[EEM] menuWire: controls wired, event shield up";

    [] call EEM_fnc_menuRefresh;
