    // FALLBACK ONLY. The real wiring happens in EEM_fnc_menuStatus, right after
    // createDialog, because it returns the display handle and the config
    // `onLoad` attribute does NOT: findDisplay 313831 is null there, so wiring
    // from onLoad silently did nothing. That was the "buttons do nothing" bug,
    // and the autotest missed it by calling functions directly instead of
    // clicking. What is left here is a safety net for a dialog opened by any
    // other route.
    private _d = findDisplay 313831;
    if (isNull _d) exitWith {
        diag_log "[EEM] menuOnLoad: findDisplay null in onLoad (expected; menuStatus wires it)";
    };
    [_d] call EEM_fnc_menuWire;
