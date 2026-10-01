    // The panel could not start: hide the web control, show native controls.
    //
    //   [_display, "noHello" | "noControl"] call EEM_fnc_panelFallback
    //
    // The native card (frame 10, header 11..15, accent 19, Close 74, headline 98,
    // detail 97, open control window 96, copy diagnostics 95) is shown ONLY here,
    // after the web control is hidden, so the two never overlap. In the web path
    // none of it is visible: the page owns the chrome.
    // The main button opens the launcher window through fn_openWebUi, the same
    // interface in a real browser.
    //
    // The reason is written to the RPT with what was measured (did PageLoaded
    // fire? how long has the window been open?) because "the panel does not
    // show" has three different causes (whitelist, control not rendering in
    // 3DEN, page error) and the RPT line is what tells them apart.
    params [["_d", displayNull, [displayNull]], ["_reason", "unknown", [""]]];
    if (isNull _d) exitWith {
        diag_log "[EEM] panelFallback: display gone, nothing to show";
        false
    };
    uiNamespace setVariable ["EEM_panelFallbackReason", _reason];
    private _loaded = uiNamespace getVariable ["EEM_panelLoadedAt", -1];
    private _open = uiNamespace getVariable ["EEM_panelOpenAt", diag_tickTime];
    private _age = diag_tickTime - _open;
    diag_log text format ["[EEM] panel FALLBACK: reason=%1 pageLoadedAt=%2 openFor=%3 s -> showing native controls. If pageLoadedAt is -1 the page never loaded (check allowedHTMLLoadURIs and that the control renders in 3DEN); if it is set but there was no HELLO, A3API was not injected.", _reason, _loaded, _age];

    private _web = _d displayCtrl 200;
    if (!isNull _web) then { _web ctrlShow false; };

    private _why = ["panel.fb.noHello"] call EEM_fnc_tr;
    if (_reason == "noControl") then { _why = ["panel.fb.noControl"] call EEM_fnc_tr; };
    private _body = ["panel.fb.body"] call EEM_fnc_tr;
    private _detail = format ["%1 %2", _body, (["panel.fb.reason", _why] call EEM_fnc_tr)];

    // The whole native card, the exact list fn_menuOnLoad hid. check_dialog.cjs
    // compares the two lists, so a control cannot be hidden and never shown.
    {
        private _c = _d displayCtrl _x;
        if (!isNull _c) then { _c ctrlShow true; };
    } forEach [10, 11, 12, 13, 14, 15, 19, 74, 95, 96, 97, 98];

    private _head = _d displayCtrl 98;
    if (!isNull _head) then {
        _head ctrlSetText (["panel.fb.title"] call EEM_fnc_tr);
    };
    private _det = _d displayCtrl 97;
    if (!isNull _det) then {
        _det ctrlSetText _detail;
    };
    true
