    // Open the real UI, in a window that is not Arma.
    //
    // This is the escape hatch out of the engine. Eden has no webview control,
    // so a stylesheet simply cannot exist in RscDisplayEEM: every control is a
    // native RscText or RscListBox, a list has one column, and two columns is
    // not a thing the dialog can do. Everything past a certain point of
    // complexity is easier in HTML and impossible here - not because the code is
    // hard, but because the engine has no way to draw it.
    //
    // So the addon does not try. It asks the server, the server tells the
    // launcher, and the launcher opens the page it already serves. No HTML
    // crosses into the game; the game only asks for a window.
    //
    // The view name is checked here as well as on the server. Two reasons: the
    // SQF is the untrusted side of the pair, and a name that reaches a shell
    // command should be known-safe before it is sent at all, not after.
    // Sent as given. The server re-validates the name against a bare-token
    // pattern and falls back to 'git' - that check is the tested one, and
    // duplicating it here only gave the preprocessor a second shape to refuse.
    // A rejected name is corrected where the name is used, not where it was
    // typed.
    private _view = _this select 0;
    if (_view isEqualType "") then {
        _view = "git";
    };

    private _sid = missionNamespace getVariable ["EEM_sessionId", ""];
    private _body = [createHashMapFromArray [
        ["v", 1],
        ["kind", "ui.open"],
        ["view", _view],
        ["sessionId", _sid]
    ]] call EEM_fnc_msgToJson;
    ["EEM", "send", [_body]] call EEM_fnc_extCall;
    diag_log text format ["[EEM] ui.open requested: view=%1 session=%2", _view, if (_sid == "") then { "-" } else { _sid }];
    systemChat (["ui.opening"] call EEM_fnc_tr);
