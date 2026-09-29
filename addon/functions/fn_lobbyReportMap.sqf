    // Report the terrain to the server, so the lobby list can answer "which map
    // are we on" before anyone joins.
    //
    // This exists because the host can change terrain AFTER creating the room.
    // The map sent at creation is then a stale claim, and a lobby list that
    // still says Altis while the host is on Livonia is worse than one that says
    // nothing: a joiner reads it as fact. So the value is re-sent on every menu
    // refresh, which is the cheapest moment that is guaranteed to happen.
    //
    // Only sends on a CHANGE, because a frame per menu opening is a frame per
    // menu opening for a value that almost never moves.
    private _map = worldName;
    if !(_map isEqualType "") then { _map = ""; };
    if (_map == (missionNamespace getVariable ["EEM_mapName", "\u0000"])) exitWith {
        // Unchanged. The sentinel above is a byte the engine never produces in a
        // terrain name, so the very first call always sends and an empty terrain
        // does not re-send forever.
    };
    missionNamespace setVariable ["EEM_mapName", _map];
    if ((missionNamespace getVariable ["EEM_sessionId", ""]) == "") exitWith {
        // Not in a session yet: fn_menuHostCreate carries it on creation.
    };
    private _body = format ['{"v":1,"kind":"lobby.settings","settings":{"map":"%1"}}', ([_map] call EEM_fnc_jsonEscape)];
    ["EEM", "send", [_body]] call EEM_fnc_extCall;
    diag_log text format ["[EEM] lobby.settings map sent: %1", if (_map == "") then { "(none)" } else { _map }];
