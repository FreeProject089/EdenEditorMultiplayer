    // Does something on the server of the moment, connecting first when the game is on none.
    //   ["sessions"] call EEM_fnc_srvThen                 the public list
    //   ["join", HashMap args] call EEM_fnc_srvThen       lobby.join with those args
    //   ->  true when it ran or the connection started
    // The list was on screen and Join answered "server unreachable" (2026-12-18): the row was there,
    // the connection was not. In a session, or on a server, the action simply runs.
    params [["_what", "", [""]], ["_args", createHashMap, [createHashMap]]];
    private _run = {
        params ["_what", "_args"];
        if (_what == "join") exitWith { [ "lobby.join", _args, (["act.joining"] call EEM_fnc_tr) ] call EEM_fnc_dockCall; true };
        [0] call EEM_fnc_dockTab;
        [(["act.asking"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        ["sessions"] call EEM_fnc_dockQuery;
        true
    };
    if (!(_what in ["sessions", "join"])) exitWith { diag_log text format ["[EEM] srvThen: unknown action %1", _what]; false };
    if (([] call EEM_fnc_srvUp) || {(missionNamespace getVariable ["EEM_joined", false]) isEqualTo true}) exitWith { [_what, _args] call _run };
    if ((uiNamespace getVariable ["EEM_dockFlow", ""]) != "") exitWith {
        [(["dock.flow.busy"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
        diag_log text format ["[EEM] srvThen: %1 asked while a host, join or connect flow runs", _what];
        false
    };
    uiNamespace setVariable ["EEM_dockFlow", (["dock.host.connecting", [] call EEM_fnc_serverUrl] call EEM_fnc_tr)];
    uiNamespace setVariable ["EEM_dockFlowAt", diag_tickTime];
    diag_log text format ["[EEM] srvThen: no server yet, connecting before %1", _what];
    [_what, _args, _run] spawn {
        params ["_what", "_args", "_run"];
        private _r = [false] call EEM_fnc_srvReach;
        uiNamespace setVariable ["EEM_dockFlow", ""];
        if ((_r select 0) == "") exitWith { [(["dock.conn.fail", _r select 1] call EEM_fnc_tr), 2] call EEM_fnc_dockNote; };
        isNil { [_what, _args] call _run; };
    };
    true
