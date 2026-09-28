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
        // fn_menuOnLoad owns the initialisation: the config `onLoad` attribute
        // fires for EVERY route into this dialog, including the one from
        // createDialog, and it runs the same localize / wire / select-tab
        // sequence. Doing it here as well meant whichever path lost the race won.
        if (!(missionNamespace getVariable ["EEM_menuInitialised", false])) then {
            missionNamespace setVariable ["EEM_menuInitialised", true];
            [findDisplay 313831] call EEM_fnc_menuLocalize;
            [findDisplay 313831] call EEM_fnc_menuWire;
            private _open = missionNamespace getVariable ["EEM_menuTab", -1];
            if (!(_open isEqualType 0) || {_open < 0} || {_open > 3}) then { _open = 0 };
            missionNamespace setVariable ["EEM_menuTab", -1];
            [_open] call EEM_fnc_menuTab;
                };
    };
