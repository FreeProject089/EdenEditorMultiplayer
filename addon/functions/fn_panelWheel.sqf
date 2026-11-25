    // Forward a mouse wheel turn to the page.
    //   [_control, _z] call EEM_fnc_panelWheel      (MouseZChanged handler of idc 200)
    // Whether CT_WEBBROWSER passes the wheel to the page itself is not measured, so it is
    // forwarded too; the page ignores this once it has seen a native wheel event.
    // Only the sign of _z is used. The params type check keeps text out of the format[].
    params [["_c", controlNull, [controlNull]], ["_z", 0, [0]]];
    if (isNull _c) exitWith { false };
    if (!(uiNamespace getVariable ["EEM_panelReady", false])) exitWith { false };
    _c ctrlWebBrowserAction ["ExecJS", format ["window.EEM_wheel && window.EEM_wheel(%1);", _z]];
    true
