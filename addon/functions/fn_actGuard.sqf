    // Common precondition of the panel actions.
    //   [needSession] call EEM_fnc_actGuard  ->  [] when fine, else an error answer (a HashMap)
    // The caller tests `_g isEqualType createHashMap` and returns it as its answer.
    params [["_needSession", true, [true]]];
    private _res = [];
    private _on = missionNamespace getVariable ["EEM_connected", false];
    if !(_on isEqualType true) then { _on = false; };
    // Transport started but the socket is down: a send would only park the request
    // in the extension, so fail now instead of leaving the page waiting (AGENTS.md §4.21).
    private _wsUp = missionNamespace getVariable ["EEM_wsUp", true];
    if (_on && {_wsUp isEqualTo false}) then {
        private _why = missionNamespace getVariable ["EEM_wsErr", ""];
        // Always name the address actually tried, then the extension's reason.
        if (_why == "") then { _why = missionNamespace getVariable ["EEM_menuUrl", "?"]; } else { _why = format ["%1: %2", missionNamespace getVariable ["EEM_menuUrl", "?"], _why]; };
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
