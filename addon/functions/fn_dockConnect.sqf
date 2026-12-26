    // "Connect to a server" (dock, menu, command line): tries the effective address, then, for a
    // server on this PC, whatever runs here (fn_srvCandidates, fn_srvReach).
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
    uiNamespace setVariable ["EEM_dockFlow", (["dock.host.connecting", [] call EEM_fnc_serverUrl] call EEM_fnc_tr)];
    uiNamespace setVariable ["EEM_dockFlowAt", diag_tickTime];
    [] spawn {
        private _r = [true] call EEM_fnc_srvReach;
        uiNamespace setVariable ["EEM_dockFlow", ""];
        if ((_r select 0) == "") exitWith { [(["dock.conn.fail", _r select 1] call EEM_fnc_tr), 2] call EEM_fnc_dockNote; };
        diag_log text format ["[EEM] dockConnect: connected to %1", _r select 0];
        [(["dock.conn.done", _r select 0] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        [0] call EEM_fnc_dockTab;
    };
    true
