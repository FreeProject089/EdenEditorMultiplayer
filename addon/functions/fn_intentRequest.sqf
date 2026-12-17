    // Sends the host or join request of the pending launch intent and consumes the intent.
    //   [source] call EEM_fnc_intentRequest -> true when a request was sent
    // Never suspends: fn_intentApply calls it once the socket is up, and fn_launchWatch calls it
    // from the frame pump when scheduled scripts are stalled (AGENTS.md §4.27).
    params [["_src", "apply", [""]]];
    private _i = uiNamespace getVariable ["EEM_intent", createHashMap];
    if (!(_i isEqualType createHashMap)) exitWith { diag_log text format ["[EEM] intentRequest (%1): no intent map", _src]; false };
    if (!((uiNamespace getVariable ["EEM_intentPending", false]) isEqualTo true)) exitWith { diag_log text format ["[EEM] intentRequest (%1): nothing pending, already sent", _src]; false };
    private _role = _i getOrDefault ["role", "host"];
    uiNamespace setVariable ["EEM_worldSwitchTries", 0];
    uiNamespace setVariable ["EEM_intentPending", false];
    uiNamespace setVariable ["EEM_intentStage", "request"];
    if (_role == "solo") exitWith { diag_log text format ["[EEM] intentRequest (%1): role=solo, Eden only, no session requested", _src]; false };
    if (_role == "server") exitWith {
        private _u = _i getOrDefault ["serverUrl", ""];
        if (!(_u isEqualType "")) then { _u = ""; };
        if (_u != "") then { [createHashMapFromArray [["url", _u]]] call EEM_fnc_actServerSet; };
        [] call EEM_fnc_netConnect;
        diag_log text format ["[EEM] intentRequest (%1): role=server, server set to %2", _src, [] call EEM_fnc_serverUrl];
        true
    };
    diag_log text format ["[EEM] intentRequest (%1): role=%2 server=%3", _src, _role, [] call EEM_fnc_serverUrl];
    private _res = createHashMap;
    private _a = createHashMap;
    private _sid = _i getOrDefault ["sessionId", ""];
    private _code = _i getOrDefault ["code", ""];
    if (_role == "join") then {
        _a = createHashMapFromArray [["password", _i getOrDefault ["password", ""]]];
        if (_sid != "") then { _a set ["sessionId", _sid]; };
        if ((_sid == "") && {_code != ""}) then { _a set ["code", _code]; };
        // A list invite from the app's join order (fn_intentParse): kept for the join frame.
        if ((_i getOrDefault ["invite", ""]) isNotEqualTo "") then { ["pend", _i getOrDefault ["invite", ""]] call EEM_fnc_allow; };
        // A host seat the app reserved at import: join as that client, with its resume token.
        ["join", _i] call EEM_fnc_intentSeat;
        _res = [_a] call EEM_fnc_actLobbyJoin;
    } else {
        _a = createHashMapFromArray [["title", _i getOrDefault ["title", ""]], ["visibility", _i getOrDefault ["visibility", "public"]], ["password", _i getOrDefault ["password", ""]], ["maxPlayers", _i getOrDefault ["maxPlayers", 8]]];
        // The app's host settings (fn_intentParse), only when the order carries them.
        { if (_x in _i) then { _a set [_x, _i get _x]; }; } forEach ["allowInit", "enforceMods", "requiredMods"];
        _res = [_a] call EEM_fnc_actLobbyCreate;
    };
    if (!((_res getOrDefault ["ok", false]) isEqualTo true)) exitWith {
        private _em = _res getOrDefault ["message", "request refused"];
        diag_log text format ["[EEM] intentRequest (%1): refused: %2", _src, _em];
        diag_log text format ["[EEM] launch: failed refused | %1", _em];
        [_em, 2] call EEM_fnc_menuSay;
        false
    };
    uiNamespace setVariable ["EEM_intentSentAt", diag_tickTime];
    true
