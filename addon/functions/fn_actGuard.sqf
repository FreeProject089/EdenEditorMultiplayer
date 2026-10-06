    // Common precondition of the K5 actions.
    //
    //   [needSession] call EEM_fnc_actGuard  ->  [] when fine, else an error answer (a HashMap)
    //
    // "offline": no transport to the server (nothing can be sent).
    // "not-in-session": the action acts on a session and this client is in none.
    // The caller tests `_g isEqualType createHashMap` and returns it as its answer.
    params [["_needSession", true, [true]]];
    private _res = [];
    private _on = missionNamespace getVariable ["EEM_connected", false];
    if !(_on isEqualType true) then { _on = false; };
    // The transport is "started" but the extension reports the socket down (no
    // server there): sending would only park the request in the extension, and an
    // honest error now beats a spinner (measured 2026-10-04, 11 minutes of it).
    private _wsUp = missionNamespace getVariable ["EEM_wsUp", true];
    if (_on && {_wsUp isEqualTo false}) then {
        private _why = missionNamespace getVariable ["EEM_wsErr", ""];
        if (_why == "") then { _why = missionNamespace getVariable ["EEM_menuUrl", "?"]; };
        _res = ["server-unreachable", (["act.unreachable", _why] call EEM_fnc_tr)] call EEM_fnc_actErr;
        _on = false;
    };
    if (!_on) then {
        if (_res isEqualTo []) then {
            _res = ["offline", (["act.offline"] call EEM_fnc_tr)] call EEM_fnc_actErr;
        };
    } else {
        if (_needSession) then {
            private _sid = call EEM_fnc_actSid;
            if (_sid == "") then {
                _res = ["not-in-session", (["act.notInSession"] call EEM_fnc_tr)] call EEM_fnc_actErr;
            };
        };
    };
    _res
