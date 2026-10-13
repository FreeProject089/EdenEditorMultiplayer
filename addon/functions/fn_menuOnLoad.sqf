    // THE ONE INITIALISATION PATH of the EEM window. The config onLoad calls it
    // with the display it is handed:
    //
    //     onLoad = "[_this select 0] call EEM_fnc_menuOnLoad;";
    //
    // The display is a PARAMETER because findDisplay does not resolve inside a
    // display's own onLoad (AGENTS 4.11). The old code worked around that with a
    // spawn + waitUntil (findDisplay), which left a window between "dialog
    // visible" and "dialog wired", and a second copy of the same sequence in
    // fn_menuStatus that raced it. Neither exists now.
    //
    // Order matters:
    //   1. hide the whole native card (frame, header, LED, buttons, fallback text):
    //      it belongs to the failure path only. The web path shows the backdrop
    //      (idc 9) and the page (idc 200) and nothing else;
    //   2. localise the native chrome and wire its three buttons;
    //   3. paint the connection LED and word;
    //   4. hide the Eden icons and lines so no 3D label draws over the window
    //      (restored by the display's onUnload);
    //   5. start the web panel, which arms its own 3 s fallback.
    params [["_d", displayNull, [displayNull]]];
    if (isNull _d) exitWith {
        diag_log "[EEM] menuOnLoad: called without a display, nothing was initialised";
    };
    missionNamespace setVariable ["EEM_menuInitialised", true];
    diag_log "[EEM] menuOnLoad: begin";
    // Observability for the input question (does Eden's display sit under this one?).
    diag_log text format ["[EEM] menuOnLoad: edenDisplay=%1 displays=%2 is3DEN=%3", !isNull (findDisplay 313), count allDisplays, is3DEN];

    {
        private _c = _d displayCtrl _x;
        if (!isNull _c) then { _c ctrlShow false; };
    } forEach [10, 11, 12, 13, 14, 15, 19, 74, 95, 96, 97, 98];

    [_d] call EEM_fnc_menuLocalize;
    [_d] call EEM_fnc_menuWire;
    [_d] call EEM_fnc_menuRefresh;
    if (!isNil "EEM_fnc_menuScene") then { [true] call EEM_fnc_menuScene; };

    private _open = missionNamespace getVariable ["EEM_menuTab", -1];
    if (!(_open isEqualType 0) || {_open < 0} || {_open > 6}) then { _open = 0; };
    missionNamespace setVariable ["EEM_menuTab", _open];

    // Outside Eden (opened from the main menu) init3DEN never ran: start the
    // transport here, in listen mode, and run a poll-only pump while open.
    if (!is3DEN) then { [_d] call EEM_fnc_mainStart; };

    [_d] call EEM_fnc_panelInit;
    diag_log text format ["[EEM] menuOnLoad: window initialised, view %1", _open];
