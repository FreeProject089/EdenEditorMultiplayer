    // Asks the server for a read-only view (ui.query); the ui.result reply (reqId 4242) is
    // stored by fn_dockTap.   ["sessions"] call EEM_fnc_dockQuery
    params [["_view", "sessions", [""]]];
    private _on = missionNamespace getVariable ["EEM_connected", false];
    if !(_on isEqualTo true) exitWith {
        diag_log "[EEM] dockQuery: not connected, nothing asked";
        false
    };
    private _qp = createHashMap;
    private _cid = missionNamespace getVariable ["EEM_clientId", ""];
    private _qm = createHashMapFromArray [["v", 1], ["kind", "ui.query"], ["reqId", 4242], ["view", _view], ["params", _qp], ["clientId", _cid], ["caps", ["frag"]]];
    ["EEM", "send", [([_qm] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    true
