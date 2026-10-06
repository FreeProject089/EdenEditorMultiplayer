    // K5 lobby.create {title, visibility, password, maxPlayers}
    //
    //   [args] call EEM_fnc_actLobbyCreate  ->  {ok:true, data:{requested, world, mods}} | {ok:false, error, message}
    //
    // Sends session.create with K1 metadata: the terrain this Eden is on (worldName)
    // and the extra content the mission uses (requiredMods, computed from the
    // classes actually placed, vanilla excluded). The server answers session.created
    // {sessionId, code}, which fn_panelTap records; nothing is assumed here.
    params [["_a", createHashMap, [createHashMap]]];
    private _g = [false] call EEM_fnc_actGuard;
    if (_g isEqualType createHashMap) exitWith { _g };
    private _title = [_a, "title", ""] call EEM_fnc_actArg;
    if ((count _title) > 48) then { _title = _title select [0, 48]; };
    private _vis = [_a, "visibility", "public"] call EEM_fnc_actArg;
    if !(_vis in ["public", "private"]) exitWith {
        ["bad-visibility", (["act.badVisibility"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    // Raw: a password is never trimmed or cut silently (see actLobbyJoin).
    private _pass = [_a, "password", "", true] call EEM_fnc_actArg;
    if ((count _pass) > 128) exitWith {
        ["bad-password", (["act.passwordTooLong"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    private _max = [_a, "maxPlayers", 8] call EEM_fnc_actArg;
    if (_max < 1) then { _max = 1; };
    if (_max > 64) then { _max = 64; };
    _max = floor _max;
    if (_title == "") then { _title = ["act.defaultTitle", (call EEM_fnc_myName)] call EEM_fnc_tr; };
    private _world = worldName;
    private _mods = call EEM_fnc_requiredMods;
    private _cid = missionNamespace getVariable ["EEM_clientId", ""];
    private _ev = missionNamespace getVariable ["EEM_eemVersion", "0.0.0"];
    private _av = missionNamespace getVariable ["EEM_armaVersion", "0.0.0"];
    private _m = createHashMapFromArray [
        ["v", 1], ["kind", "session.create"], ["clientId", _cid], ["name", (call EEM_fnc_myName)],
        ["eemVersion", _ev], ["armaVersion", _av], ["caps", ["frag"]], ["since", 0],
        ["title", _title], ["visibility", _vis], ["maxPlayers", _max],
        ["world", _world], ["requiredMods", _mods]
    ];
    if (_pass != "") then { _m set ["password", _pass]; };
    // The lobby list of older servers reads `map`; kept in step with `world`.
    _m set ["settings", createHashMapFromArray [["map", _world], ["world", _world]]];
    uiNamespace setVariable ["EEM_panelJoinedSid", ""];
    _m set ["reqId", (call EEM_fnc_actReqId)];
    [_m, ""] call EEM_fnc_identityAttach;
    ["EEM", "send", [([_m] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    diag_log text format ["[EEM] actLobbyCreate: %1 max %2 world=%3 mods=%4 password=%5", _vis, _max, _world, count _mods, _pass != ""];
    [createHashMapFromArray [["requested", true], ["world", _world], ["mods", _mods]]] call EEM_fnc_actOk
