    // The server address this client talks to, in order of authority:
    //   1. the launch intent (the launcher's choice: local, LAN host, remote)
    //   2. the address the person typed in the panel (profile, EEM_serverUrl)
    //   3. the mission attribute EEM_url (a shared mission can carry one)
    //   4. ws://127.0.0.1:8090
    //
    //   [] call EEM_fnc_serverUrl  ->  string
    private _u = "";
    private _i = uiNamespace getVariable ["EEM_intent", createHashMap];
    if (_i isEqualType createHashMap) then { _u = _i getOrDefault ["serverUrl", ""]; };
    if (!(_u isEqualType "")) then { _u = ""; };
    if (_u == "") then { _u = profileNamespace getVariable ["EEM_serverUrl", ""]; };
    if (!(_u isEqualType "")) then { _u = ""; };
    if (_u != "") then {
        if (!([_u] call EEM_fnc_urlValid)) then { _u = ""; };
    };
    if ((_u == "") && {is3DEN}) then {
        private _m = "Scenario" get3DENMissionAttribute "EEM_url";
        if (!isNil "_m") then {
            if (_m isEqualType "") then {
                if ([_m] call EEM_fnc_urlValid) then { _u = _m; };
            };
        };
    };
    if (_u == "") then { _u = "ws://127.0.0.1:8090"; };
    _u
