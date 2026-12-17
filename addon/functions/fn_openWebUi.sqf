    // Open the EEM web console in a browser window.
    //   [view] call EEM_fnc_openWebUi  ->  true when a page was opened
    // The extension ("openConsole") builds the address from the connected server, never from
    // SQF input: the launcher page if the launcher answers locally, else the server's /admin/.
    // Feedback goes through EEM_fnc_menuSay because Eden does not draw systemChat.
    // The view name ends up in an address handed to the shell, so it is validated here as
    // well as in the extension.
    params [["_view", "git", [""]]];
    if !(_view in ["git", "activity", "clients", "status", "sessions"]) then { _view = "git"; };

    private _on = missionNamespace getVariable ["EEM_connected", false];
    if !(_on isEqualType false) then { _on = false; };
    if (!_on) exitWith {
        diag_log "[EEM] openWebUi: refused, not connected to an EEM server";
        [(["ui.notConnected"] call EEM_fnc_tr), 1] call EEM_fnc_menuSay;
        false
    };

    private _sid = missionNamespace getVariable ["EEM_sessionId", ""];
    private _res = ["EEM", "openConsole", [_view]] call EEM_fnc_extCall;
    private _st = "";
    if (_res isEqualType []) then {
        if ((count _res) > 0) then { _st = _res select 0; };
    };
    if (_res isEqualType "") then { _st = _res; };
    if !(_st isEqualType "") then { _st = ""; };
    diag_log text format ["[EEM] openConsole: view=%1 session=%2 result=%3", _view, _sid, _st];

    private _msg = "";
    if (_st == "launcher") exitWith {
        _msg = ["ui.openedLauncher"] call EEM_fnc_tr;
        [_msg, 0] call EEM_fnc_menuSay;
        true
    };
    if (_st == "server") exitWith {
        _msg = ["ui.openedServer"] call EEM_fnc_tr;
        [_msg, 0] call EEM_fnc_menuSay;
        true
    };
    // Anything else is a failure. An older extension answers with its usage line,
    // hence "extension too old".
    private _why = _st;
    if (_st == "") then { _why = "no extension"; };
    if ((count _st) > 24) then { _why = "extension too old"; };
    if (_st == "error:rate-limited") exitWith {
        _msg = ["ui.openBusy"] call EEM_fnc_tr;
        [_msg, 1] call EEM_fnc_menuSay;
        false
    };
    _msg = ["ui.openFailed"] call EEM_fnc_tr;
    _msg = format [_msg, _why];
    [_msg, 2] call EEM_fnc_menuSay;
    false
