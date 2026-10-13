    // Wire the HTML panel (CT_WEBBROWSER, idc 200) of the EEM window.
    //
    //   [_display] call EEM_fnc_panelInit      (from fn_menuOnLoad)
    //
    // Everything about the page's health is decided here, and none of it has been
    // measured inside Eden yet (docs/3DEN_API_AUDIT.md): the arma-webui project
    // proves the control and this bridge in a mission display, not in 3DEN. So the
    // design assumes the panel can fail, and fails visibly:
    //
    //   t = 0     handlers attached, the page starts loading from url= in config
    //   t = 1.2   no HELLO yet: ask again with an explicit LoadFile, in case the
    //             url= load was refused or raced the whitelist
    //   t = 3.0   still no HELLO: fn_panelFallback hides the web control and shows
    //             native controls with a button that opens the launcher window
    //
    // The JSDialog handler is one line on purpose (see fn_panelRecv): it must
    // return a Boolean or the browser stays blocked, so all fallible work is in a
    // spawn.
    params [["_d", displayNull, [displayNull]]];
    if (isNull _d) exitWith {
        diag_log "[EEM] panelInit: no display given, panel not started";
        false
    };
    private _ctrl = _d displayCtrl 200;
    if (isNull _ctrl) exitWith {
        diag_log "[EEM] panelInit: the web control (idc 200) does not exist in RscDisplayEEM";
        [_d, "noControl"] call EEM_fnc_panelFallback;
        false
    };
    uiNamespace setVariable ["EEM_panelCtrl", _ctrl];
    uiNamespace setVariable ["EEM_panelReady", false];
    uiNamespace setVariable ["EEM_panelQueue", []];
    uiNamespace setVariable ["EEM_panelChunks", createHashMap];
    uiNamespace setVariable ["EEM_panelLoadedAt", -1];
    uiNamespace setVariable ["EEM_panelHelloAt", -1];
    uiNamespace setVariable ["EEM_panelDirtyAt", -1];
    uiNamespace setVariable ["EEM_panelFallbackReason", ""];
    uiNamespace setVariable ["EEM_panelOpenAt", diag_tickTime];

    _ctrl ctrlAddEventHandler ["JSDialog", {
        params ["_control", "_isConfirm", "_message"];
        [_control, _message] spawn EEM_fnc_panelRecv;
        true
    }];
    _ctrl ctrlAddEventHandler ["PageLoaded", {
        uiNamespace setVariable ["EEM_panelLoadedAt", diag_tickTime];
        diag_log "[EEM] panel: PageLoaded fired";
    }];
    // THE MOUSE BELONGS TO THE PANEL. Three layers, each one a different way the click
    // could still reach Eden (all UNVERIFIED in an engine run, see docs/3DEN_API_AUDIT.md):
    //   1. the display swallows button down / up / double click and the wheel (true);
    //   2. the page control forwards the wheel to the page (fn_panelWheel) in case the
    //      engine does not deliver it to the HTML itself, and swallows it;
    //   3. idc 8, the full-screen transparent button (config.cpp), catches whatever
    //      lands outside the page (handlers in fn_menuWire).
    _d displayAddEventHandler ["MouseButtonDown", { true }];
    _d displayAddEventHandler ["MouseButtonUp", { true }];
    _d displayAddEventHandler ["MouseButtonDblClick", { true }];
    _d displayAddEventHandler ["MouseZChanged", { true }];
    _ctrl ctrlAddEventHandler ["MouseButtonDblClick", { true }];
    _ctrl ctrlAddEventHandler ["MouseZChanged", {
        _this call EEM_fnc_panelWheel;
        true
    }];
    diag_log "[EEM] panelInit: handlers attached, waiting for the page to say HELLO";

    // Watchdog: retry the load once, then fall back.
    [_d, _ctrl] spawn {
        params ["_disp", "_wc"];
        sleep 1.2;
        if (isNull _disp) exitWith {
            diag_log "[EEM] panel watchdog: the window was closed before the page answered";
        };
        if (!(uiNamespace getVariable ["EEM_panelReady", false])) then {
            diag_log "[EEM] panel watchdog: no HELLO after 1.2 s, retrying with an explicit LoadFile";
            _wc ctrlWebBrowserAction ["LoadFile", "\eem\ui\panel.html"];
        };
        sleep 1.8;
        if (isNull _disp) exitWith {
            diag_log "[EEM] panel watchdog: the window was closed before the fallback deadline";
        };
        if (!(uiNamespace getVariable ["EEM_panelReady", false])) then {
            [_disp, "noHello"] call EEM_fnc_panelFallback;
        };
    };

    // Coalescing pump: the tap only stamps a time; this turns stamps into at most
    // two "dirty" pushes a second while the window is open.
    [_d] spawn {
        params ["_disp2"];
        private _lastSent = -1;
        while { !isNull _disp2 } do {
            sleep 0.5;
            private _at = uiNamespace getVariable ["EEM_panelDirtyAt", -1];
            if ((_at > _lastSent) && {uiNamespace getVariable ["EEM_panelReady", false]}) then {
                _lastSent = _at;
                ["dirty", true] call EEM_fnc_panelPush;
            };
        };
        diag_log "[EEM] panel: pump stopped, the window closed";
    };
    true
