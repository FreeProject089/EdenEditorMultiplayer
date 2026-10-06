    // server.set {url}  -  the server address the person typed in the panel.
    //
    //   [args] call EEM_fnc_actServerSet  ->  {ok, data:{url}} | {ok:false, error, message}
    //
    // "" clears it (back to ws://127.0.0.1:8090). Anything else must pass
    // EEM_fnc_urlValid (ws:// or wss://, a plain host, an optional port and path).
    // Kept in the PROFILE, which is right for an address (it is the person's
    // setting) and wrong for an identity (see fn_clientId). The launcher's intent
    // still wins for the launch it describes (fn_serverUrl). Refused while joined:
    // moving the transport under a live session would drop it.
    params [["_a", createHashMap, [createHashMap]]];
    private _u = _a getOrDefault ["url", ""];
    if (!(_u isEqualType "")) then { _u = ""; };
    _u = trim _u;
    if ((_u != "") && {!([_u] call EEM_fnc_urlValid)}) exitWith {
        ["bad-url", (["act.serverBad"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    if (missionNamespace getVariable ["EEM_joined", false]) exitWith {
        ["in-session", (["act.serverInSession"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    profileNamespace setVariable ["EEM_serverUrl", _u];
    saveProfileNamespace;
    private _eff = [] call EEM_fnc_serverUrl;
    missionNamespace setVariable ["EEM_menuUrl", _eff];
    diag_log text format ["[EEM] actServerSet: url=%1 (effective %2)", _u, _eff];
    // Reconnect to the new address now, so the panel shows the real state at once.
    if (missionNamespace getVariable ["EEM_connected", false]) then { [] call EEM_fnc_menuReconnect; };
    [createHashMapFromArray [["url", _eff], ["custom", _u != ""]]] call EEM_fnc_actOk
