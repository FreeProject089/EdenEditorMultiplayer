    if (!is3DEN) exitWith {};

    // createDialog returns a BOOLEAN, not the display.
    // ENGINE-VERIFIED 2026-09-27: assuming otherwise gave
    //   Error isnull: Type Booléen, Objet, ..., Display (dialog) ... attendu
    // at `isNull _d`, because _d was true.
    //
    // Getting the display afterwards takes one deferred step: the display is
    // not registered while this function is still running, but it is one tick
    // later. That deferred lookup is what makes the buttons work, and it is
    // also why wiring from the config `onLoad` attribute used to fail silently.
    private _ok = createDialog "RscDisplayEEM";
    if (!_ok) then {
        diag_log "[EEM] menuStatus: createDialog returned false, dialog not shown";
    } else {
        diag_log "[EEM] menuStatus: dialog created, wiring on the next tick";
    };

    [] spawn {
        waitUntil { !isNull (findDisplay 313831) };
        // Localize BEFORE wiring. A label is only ever read by a click, so the
        // order is not observable in a screenshot, but it is observable in a
        // log: wiring first means the About tab could be opened in French
        // against labels still showing the config defaults for one frame.
        [findDisplay 313831] call EEM_fnc_menuLocalize;
        [findDisplay 313831] call EEM_fnc_menuWire;
        // Select a tab, or every panel stays visible: the config cannot express
        // "hidden" for these controls in a way that survives, and without this
        // the dialog opened with the Join, Host, About and You panels stacked on
        // top of each other. Visible in a screenshot, 2026-09-27. menuLocalize
        // and menuWire both leave visibility untouched, so this is the only
        // place that has to do it.
        private _open = missionNamespace getVariable ["EEM_menuTab", -1];
        if (!(_open isEqualType 0) || {_open < 0} || {_open > 3}) then { _open = 0; };
        [_open] call EEM_fnc_menuTab;
    };
