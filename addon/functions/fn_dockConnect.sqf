    // "Connect to a server" (dock, menu, command line): tries the effective address, then, for a
    // server on this PC, the server this game started and the two local defaults (8090, 8091).
    //   [] call EEM_fnc_dockConnect  ->  true when the flow started
    // Scheduled inside (uiSleep, AGENTS.md §4.27); one flow at a time. Success is the socket seen
    // up (§4.21); the status line names every address tried; every exit leaves a trace (§4.7).
    if ((uiNamespace getVariable ["EEM_dockFlow", ""]) != "") exitWith {
        [(["dock.flow.busy"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
        diag_log "[EEM] dockConnect: a host, join or connect flow is already running";
        false
    };
    if ((missionNamespace getVariable ["EEM_joined", false]) isEqualTo true) exitWith {
        [(["msg.alreadyConnected"] call EEM_fnc_tr), 0] call EEM_fnc_dockNote;
        diag_log "[EEM] dockConnect: already in a session, nothing to connect";
        false
    };
    private _primary = [] call EEM_fnc_serverUrl;
    private _local = "";
    if (!isNil "EEM_fnc_localServer") then {
        private _r = [createHashMapFromArray [["op", "status"]]] call EEM_fnc_localServer;
        private _d = _r getOrDefault ["data", createHashMap];
        if ((_d isEqualType createHashMap) && {(_d getOrDefault ["state", ""]) == "running"}) then { _local = _d getOrDefault ["url", ""]; };
    };
    private _list = [_primary, _local] call EEM_fnc_dockUrlCandidates;
    diag_log text format ["[EEM] dockConnect: candidates %1 (effective %2, this game's server %3)", _list, _primary, _local];
    uiNamespace setVariable ["EEM_dockFlow", (["dock.host.connecting", _primary] call EEM_fnc_tr)];
    uiNamespace setVariable ["EEM_dockFlowAt", diag_tickTime];
    [_list, _primary] spawn {
        params ["_list", "_primary"];
        private _ok = false;
        private _tried = [];
        private _r = [];
        {
            if (!_ok) then {
                uiNamespace setVariable ["EEM_dockFlow", (["dock.host.connecting", _x] call EEM_fnc_tr)];
                _tried pushBack _x;
                _r = [_x, 6] call EEM_fnc_dockReach;
                _ok = (_r select 0) isEqualTo true;
            };
        } forEach _list;
        uiNamespace setVariable ["EEM_dockFlow", ""];
        if (!_ok) exitWith {
            missionNamespace setVariable ["EEM_menuUrl", _primary];
            diag_log text format ["[EEM] dockConnect: failed, tried %1", _tried];
            [(["dock.conn.fail", _tried joinString ", "] call EEM_fnc_tr), 2] call EEM_fnc_dockNote;
        };
        // The address that answered becomes the saved one when it differs from the effective one,
        // so the next Connect and the invite use it (a launch intent still wins for its launch).
        private _url = missionNamespace getVariable ["EEM_menuUrl", ""];
        if (!(_url isEqualTo _primary)) then {
            profileNamespace setVariable ["EEM_serverUrl", _url];
            saveProfileNamespace;
            diag_log text format ["[EEM] dockConnect: %1 answered instead of %2, saved as the server address", _url, _primary];
        };
        diag_log text format ["[EEM] dockConnect: connected to %1", _url];
        [(["dock.conn.done", _url] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        [0] call EEM_fnc_dockTab;
    };
    true
