    // Panel action `lobby.create` {title, visibility, password, maxPlayers}.
    //   [args] call EEM_fnc_actLobbyCreate  ->  {ok:true, data:{requested, world, mods}} | {ok:false, error, message}
    // session.create carries the terrain and the mods the placed classes need
    // (vanilla excluded). The server answers session.created, recorded by fn_panelTap.
    params [["_a", createHashMap, [createHashMap]]];
    private _g = [false] call EEM_fnc_actGuard;
    if (_g isEqualType createHashMap) exitWith { _g };
    private _title = [_a, "title", ""] call EEM_fnc_actArg;
    if ((count _title) > 48) then { _title = _title select [0, 48]; };
    private _vis = [_a, "visibility", "public"] call EEM_fnc_actArg;
    if !(_vis in ["public", "private"]) exitWith {
        ["bad-visibility", (["act.badVisibility"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    // Raw: a password is never trimmed or cut (see actLobbyJoin).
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
    // From a launch order (fn_intentRequest): the mods the host listed in the app join the ones the
    // placed classes need, by name; script sharing and enforcement go in as chosen. Nothing here
    // when the panel creates: the server's defaults hold.
    private _xm = _a getOrDefault ["requiredMods", []];
    if (!(_xm isEqualType [])) then { _xm = []; };
    private _have = _mods apply { toLower (_x getOrDefault ["mod", _x getOrDefault ["name", ""]]) };
    {
        if ((_x isEqualType createHashMap) && {!((toLower (_x getOrDefault ["name", ""])) in _have)}) then { _mods pushBack _x; _have pushBack (toLower (_x getOrDefault ["name", ""])); };
    } forEach _xm;
    private _xai = _a getOrDefault ["allowInit", nil];
    private _xen = _a getOrDefault ["enforceMods", nil];
    private _cid = missionNamespace getVariable ["EEM_clientId", ""];
    private _ev = missionNamespace getVariable ["EEM_eemVersion", "0.0.0"];
    private _av = missionNamespace getVariable ["EEM_armaVersion", "0.0.0"];
    // clientId, name, versions, caps and since repeat fn_joinMsg's frame; change one, change
    // both. caps frag: frames over 7000 characters may come back in parts (fn_fragFeed).
    private _m = createHashMapFromArray [
        ["v", 1], ["kind", "session.create"], ["clientId", _cid], ["name", (call EEM_fnc_myName)],
        ["eemVersion", _ev], ["armaVersion", _av], ["caps", ["frag"]], ["since", 0],
        ["title", _title], ["visibility", _vis], ["maxPlayers", _max],
        ["world", _world], ["requiredMods", _mods]
    ];
    if (_pass != "") then { _m set ["password", _pass]; };
    if (!isNil "_xai") then { if (_xai isEqualType true) then { _m set ["allowInit", _xai]; }; };
    if (!isNil "_xen") then { if (_xen isEqualType true) then { _m set ["enforceMods", _xen && {(count _mods) > 0}]; }; };
    // Older servers read `map` in the lobby list; kept equal to `world`.
    _m set ["settings", createHashMapFromArray [["map", _world], ["world", _world]]];
    _m set ["reqId", (call EEM_fnc_actReqId)];
    // This PC asked for a session: only then may session.created start the host's code default (fn_dockTap).
    uiNamespace setVariable ["EEM_createAskedAt", diag_tickTime];
    ["drop", "a new session"] call EEM_fnc_seatProof;
    [_m, ""] call EEM_fnc_identityAttach;
    ["EEM", "send", [([_m] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    diag_log text format ["[EEM] actLobbyCreate: %1 max %2 world=%3 mods=%4 password=%5", _vis, _max, _world, count _mods, _pass != ""];
    [createHashMapFromArray [["requested", true], ["world", _world], ["mods", _mods]]] call EEM_fnc_actOk
