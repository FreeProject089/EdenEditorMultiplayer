    // Ask the server to create a session with this client as host.
    //   [title, visibility ("public"|"private"), password, maxPlayers] call EEM_fnc_panelHost  ->  {ok:true} | {ok:false, error, msg}
    // The server answers session.created {sessionId, code}, which fn_panelTap turns into
    // the local session variables and fn_dockTap into the invite line. A private session is not
    // listed: its code is the only way in.
    params [["_title", "", [""]], ["_vis", "public", [""]], ["_pass", "", [""]], ["_max", 8, [0]]];
    private _on = missionNamespace getVariable ["EEM_connected", false];
    if !(_on isEqualType false) then { _on = false; };
    if (!_on) exitWith {
        [(["panel.msg.needConnection"] call EEM_fnc_tr), 1] call EEM_fnc_menuSay;
        createHashMapFromArray [["ok", false], ["error", "offline"], ["msg", (["panel.msg.needConnection"] call EEM_fnc_tr)]]
    };
    if !(_vis in ["public", "private"]) then { _vis = "public"; };
    if (_max < 1) then { _max = 1; };
    if (_max > 64) then { _max = 64; };
    if ((count _title) > 48) then { _title = _title select [0, 48]; };
    private _name = call EEM_fnc_myName;
    private _cid = missionNamespace getVariable ["EEM_clientId", ""];
    private _ev = missionNamespace getVariable ["EEM_eemVersion", "0.0.0"];
    private _av = missionNamespace getVariable ["EEM_armaVersion", "0.0.0"];
    private _settings = createHashMapFromArray [["visibility", _vis], ["title", _title], ["map", worldName]];
    private _m = createHashMapFromArray [["v", 1], ["kind", "session.create"], ["clientId", _cid], ["name", _name], ["eemVersion", _ev], ["armaVersion", _av], ["caps", ["frag"]], ["since", 0], ["maxPlayers", _max], ["settings", _settings]];
    if (_pass != "") then { _m set ["password", _pass]; };
    // Name and colour ride along; there is no session yet, so no resume token.
    ["drop", "a new session"] call EEM_fnc_seatProof;
    [_m, ""] call EEM_fnc_identityAttach;
    ["EEM", "send", [([_m] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    uiNamespace setVariable ["EEM_createAskedAt", diag_tickTime];
    diag_log text format ["[EEM] panelHost: create requested (%1, max %2, password=%3)", _vis, _max, _pass != ""];
    [(["panel.msg.hosting"] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
    createHashMapFromArray [["ok", true]]
