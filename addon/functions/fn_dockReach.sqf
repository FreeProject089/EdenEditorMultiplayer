    // Points the game at one server address and waits for the real socket (AGENTS.md §4.21).
    //   [url, seconds] call EEM_fnc_dockReach  ->  [true, ""] | [false, reason]
    // SCHEDULED only (uiSleep, §4.27): called from the host / connect / join flows, which spawn.
    // "connect" answers ok as soon as the extension thread starts, so success here is
    // EEM_wsConfirmed (the extension saw the socket up), never EEM_connected alone.
    // The address is set for this game process only (EEM_menuUrl); the caller decides whether to
    // save it. Every exit leaves a trace (§4.7).
    if ((count _this) < 2) exitWith { diag_log "[EEM] dockReach: needs [url, seconds]"; [false, "bad call"] };
    if (!canSuspend) exitWith { diag_log "[EEM] dockReach: called unscheduled, nothing tried"; [false, "unscheduled"] };
    private _url = _this select 0;
    private _max = _this select 1;
    if (!(_url isEqualType "")) then { _url = ""; };
    if (!(_max isEqualType 0)) then { _max = 10; };
    _url = [_url] call EEM_fnc_urlNormal;
    if (!([_url] call EEM_fnc_urlValid)) exitWith {
        diag_log text format ["[EEM] dockReach: %1 is not a server address", _url];
        [false, "not a server address"]
    };
    if ((missionNamespace getVariable ["EEM_connected", false]) isEqualTo true) then {
        diag_log text format ["[EEM] dockReach: closing the current transport (%1) first", missionNamespace getVariable ["EEM_menuUrl", ""]];
        [] call EEM_fnc_menuDisconnect;
        uiSleep 0.5;
    };
    missionNamespace setVariable ["EEM_menuUrl", _url];
    uiNamespace setVariable ["EEM_dockLastTry", [_url, ""]];
    diag_log text format ["[EEM] dockReach: trying %1 (up to %2 s)", _url, _max];
    [_url] call EEM_fnc_menuConnect;
    private _t0 = diag_tickTime;
    private _up = false;
    private _seenDown = 0;
    while { (!_up) && {(diag_tickTime - _t0) < _max} } do {
        uiSleep 0.5;
        [] call EEM_fnc_extWsState;
        _up = (missionNamespace getVariable ["EEM_wsConfirmed", false]) isEqualTo true;
        if ((!_up) && {(missionNamespace getVariable ["EEM_wsUp", true]) isEqualTo false}) then { _seenDown = _seenDown + 1; };
        // Seen down on three polls (counted, not necessarily in a row) once 1.5 s have passed:
        // nobody listens there. A transport that dropped stops it too. Pushing _t0 into the
        // past is how the wait ends early.
        if ((!_up) && {_seenDown >= 3} && {(diag_tickTime - _t0) > 1.5}) then { _t0 = -1000; };
        if (!((missionNamespace getVariable ["EEM_connected", false]) isEqualTo true)) then { _t0 = -1000; };
    };
    if (_up) exitWith {
        diag_log text format ["[EEM] dockReach: %1 answered", _url];
        [true, ""]
    };
    private _why = missionNamespace getVariable ["EEM_wsErr", ""];
    if ((!(_why isEqualType "")) || {_why == ""}) then { _why = "no answer"; };
    uiNamespace setVariable ["EEM_dockLastTry", [_url, _why]];
    diag_log text format ["[EEM] dockReach: %1 did not answer (%2)", _url, _why];
    if ((missionNamespace getVariable ["EEM_connected", false]) isEqualTo true) then { [] call EEM_fnc_menuDisconnect; };
    [false, _why]
