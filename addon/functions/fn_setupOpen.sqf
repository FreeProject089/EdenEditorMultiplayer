    // Opens the first-start setup screen (also Settings, First-start setup).
    //   [] call EEM_fnc_setupOpen  ->  true when it is open
    private _d = findDisplay 313835;
    if (!isNull _d) exitWith { diag_log "[EEM] setupOpen: already open"; true };
    // On the main menu it goes above the EEM screen or display 0 (see fn_mainOpen); in Eden a dialog.
    private _p = findDisplay 313834;
    if ((isNull _p) && {!is3DEN}) then { _p = findDisplay 0; };
    if (!isNull _p) then { _d = _p createDisplay "RscDisplayEEMSetup"; };
    if (isNull _d) then {
        // createDialog answers true or false, never the display (AGENTS.md 4.11): fetch it after.
        private _ok = createDialog "RscDisplayEEMSetup";
        if (_ok isEqualTo true) then { _d = findDisplay 313835; };
    };
    if (isNull _d) exitWith { diag_log "[EEM] setupOpen: could not open the setup screen"; false };
    diag_log "[EEM] setupOpen: setup screen open";
    true
