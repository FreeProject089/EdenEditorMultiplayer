    // The server address this client talks to, in order of authority:
    //   1. a launch intent still being carried out (the launcher's or the main menu's choice)
    //   2. the server a finished launch intent reached (EEM_intentUrlLive), until the person
    //      picks another one (fn_actServerSet clears it)
    //   3. the address typed in the panel (profile, EEM_serverUrl)
    //   4. the mission attribute EEM_url (a shared mission can carry one)
    //   5. ws://127.0.0.1:8090
    //   [] call EEM_fnc_serverUrl  ->  string
    // A failed intent does not count (fn_intentApply clears it): on 2026-12-14 a launch intent
    // that never reached ws://127.0.0.1:8091 kept overriding the address the person then chose,
    // and the game swapped between 8090 and 8091 every few seconds, dropping queued frames.
    // Every address goes through fn_urlNormal (no /v1/health or other path left from an old
    // launcher, no trailing slash).
    private _u = "";
    private _i = uiNamespace getVariable ["EEM_intent", createHashMap];
    if ((_i isEqualType createHashMap) && {(uiNamespace getVariable ["EEM_intentPending", false]) isEqualTo true}) then { _u = _i getOrDefault ["serverUrl", ""]; };
    if (!(_u isEqualType "")) then { _u = ""; };
    if (_u == "") then { _u = uiNamespace getVariable ["EEM_intentUrlLive", ""]; };
    if (!(_u isEqualType "")) then { _u = ""; };
    if (_u == "") then { _u = profileNamespace getVariable ["EEM_serverUrl", ""]; };
    if (!(_u isEqualType "")) then { _u = ""; };
    _u = [_u] call EEM_fnc_urlNormal;
    if (_u != "") then {
        if (!([_u] call EEM_fnc_urlValid)) then { _u = ""; };
    };
    if ((_u == "") && {is3DEN}) then {
        private _m = "Scenario" get3DENMissionAttribute "EEM_url";
        if (!isNil "_m") then {
            if (_m isEqualType "") then {
                _m = [_m] call EEM_fnc_urlNormal;
                if ([_m] call EEM_fnc_urlValid) then { _u = _m; };
            };
        };
    };
    if (_u == "") then { _u = "ws://127.0.0.1:8090"; };
    _u
