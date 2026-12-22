    // Panel action `server.set` {url}: the server address typed in the panel.
    //   [args] call EEM_fnc_actServerSet  ->  {ok, data:{url, custom}} | {ok:false, error, message}
    // url in the answer is the address now in effect, custom is false when it is the default.
    // "" restores the default (ws://127.0.0.1:8090); anything else must pass
    // EEM_fnc_urlValid. Stored in the profile; a launch intent still wins for its own
    // launch (fn_serverUrl). Refused while joined: it would drop the live session.
    params [["_a", createHashMap, [createHashMap]]];
    private _u = _a getOrDefault ["url", ""];
    if (!(_u isEqualType "")) then { _u = ""; };
    _u = [_u] call EEM_fnc_urlNormal;
    if ((_u != "") && {!([_u] call EEM_fnc_urlValid)}) exitWith {
        ["bad-url", (["act.serverBad"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    if (missionNamespace getVariable ["EEM_joined", false]) exitWith {
        ["in-session", (["act.serverInSession"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    profileNamespace setVariable ["EEM_serverUrl", _u];
    saveProfileNamespace;
    // The person's own choice wins over whatever a launch intent pointed at (fn_serverUrl).
    uiNamespace setVariable ["EEM_intentUrlLive", ""];
    private _ii = uiNamespace getVariable ["EEM_intent", createHashMap];
    if ((_ii isEqualType createHashMap) && {(_ii getOrDefault ["serverUrl", ""]) isNotEqualTo ""}) then {
        _ii set ["serverUrl", ""];
        diag_log "[EEM] actServerSet: the launch intent's server address is dropped, this choice wins";
    };
    private _eff = [] call EEM_fnc_serverUrl;
    missionNamespace setVariable ["EEM_menuUrl", _eff];
    diag_log text format ["[EEM] actServerSet: url=%1 (effective %2)", _u, _eff];
    // Reconnect only when a real address is set, and not when the caller connects itself (reconnect
    // false, fn_srvPick). Clearing to default should not force a failing reconnect.
    if ((_u != "") && {(_a getOrDefault ["reconnect", true]) isEqualTo true} && {missionNamespace getVariable ["EEM_connected", false]}) then { [] call EEM_fnc_menuReconnect; };
    [createHashMapFromArray [["url", _eff], ["custom", _u != ""]]] call EEM_fnc_actOk
