    // Open the EEM web console in a real browser window.
    //
    // The extension does the opening ("openConsole"): it builds the address from
    // the server it is connected to, never from anything SQF passes in, and it
    // opens the launcher page when the launcher answers on this machine, the
    // server's own /admin/ console otherwise. So the button always does
    // something when the game is connected, whether or not the launcher runs.
    // It used to only queue ui.open for a launcher that the player often did not
    // have running, and looked dead.
    //
    // The feedback is a 3DEN notification (BIS_fnc_3DENNotification via
    // EEM_fnc_menuSay). It was systemChat, which Eden does not draw, so nobody
    // ever saw the message and the button looked dead.
    //
    // The view is validated here as well as in the extension (which re-checks it
    // against a bare-token pattern), because a name that ends up in an address
    // handed to the shell should be known-safe before it leaves SQF. (The old check was
    // inverted and overwrote every valid view with "git".)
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
    // Anything else is a failure and is said out loud. An older extension answers
    // with its usage line, which is why that case reads "extension too old".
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
