    // Mouse wheel -> page scroll.
    //
    //   [_control, _z] call EEM_fnc_panelWheel      (from the MouseZChanged handler of idc 200)
    //
    // WHY. Eden's UI is not a browser: whether CT_WEBBROWSER hands the wheel to the page
    // is not measured (docs/3DEN_API_AUDIT.md). The page already scrolls natively if the
    // engine delivers a "wheel" event; this forwards the turn so that it scrolls EITHER
    // way. The page de-duplicates: once it has seen a native wheel event it ignores
    // this call (window.EEM_wheel in addon/ui-src/app.js), so there is no double step.
    //
    // _z is the engine's wheel value (the sign is the direction, the size is not
    // relied on). The number goes into the script through format, so it cannot carry
    // text: it is a Number or the call is dropped.
    params [["_c", controlNull, [controlNull]], ["_z", 0, [0]]];
    if (isNull _c) exitWith { false };
    if (!(uiNamespace getVariable ["EEM_panelReady", false])) exitWith { false };
    _c ctrlWebBrowserAction ["ExecJS", format ["window.EEM_wheel && window.EEM_wheel(%1);", _z]];
    true
