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
        [findDisplay 313831] call EEM_fnc_menuWire;
    };
