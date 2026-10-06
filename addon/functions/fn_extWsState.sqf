    // The truth about the SOCKET, once a second.
    //
    //   [] call EEM_fnc_extWsState  ->  true when the websocket is (or may be) up
    //
    // callExtension "connect" answers "ok" the moment the worker thread starts,
    // whether or not a server exists, so EEM_connected only means "transport
    // started". Measured 2026-10-04: with no server listening, a Host click was
    // queued in the extension and went out 11 minutes later, after a reconnect.
    // The extension now reports the socket ("state" -> "up|<queued>|<reason>") and
    // this keeps three variables in step:
    //   EEM_wsUp         false only when the extension says down/stopped
    //   EEM_wsConfirmed  true once the socket was seen up (waited on by intentApply)
    //   EEM_wsErr        the extension's last reason, for the message shown to the person
    // An older DLL without "state" answers a usage string: treated as up, as before.
    private _now = diag_tickTime;
    private _last = missionNamespace getVariable ["EEM_wsStateAt", -10];
    if ((_now - _last) < 1) exitWith { missionNamespace getVariable ["EEM_wsUp", true] };
    missionNamespace setVariable ["EEM_wsStateAt", _now];
    private _r = "EEM" callExtension ["state", []];
    private _raw = "";
    if (_r isEqualType []) then {
        if ((count _r) > 0) then { _raw = _r select 0; };
    };
    if (!(_raw isEqualType "")) then { _raw = ""; };
    private _parts = _raw splitString "|";
    private _st = "";
    if ((count _parts) > 0) then { _st = _parts select 0; };
    if (!(_st in ["up", "down", "stopped"])) exitWith { true };
    private _err = "";
    if ((count _parts) > 2) then { _err = _parts select 2; };
    private _was = missionNamespace getVariable ["EEM_wsUp", true];
    private _up = (_st == "up");
    missionNamespace setVariable ["EEM_wsUp", _up];
    missionNamespace setVariable ["EEM_wsErr", _err];
    if (_up) then { missionNamespace setVariable ["EEM_wsConfirmed", true]; };
    if (!(_was isEqualTo _up)) then {
        diag_log text format ["[EEM] socket %1 (%2)", _st, _err];
        uiNamespace setVariable ["EEM_panelDirtyAt", diag_tickTime];
    };
    _up
