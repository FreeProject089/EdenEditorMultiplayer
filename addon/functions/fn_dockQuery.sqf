    // Asks the server for a read-only view (ui.query); the ui.result reply (reqId 4242) is
    // stored by fn_dockTap.
    //   ["sessions"] call EEM_fnc_dockQuery  ->  true when asked, false when not connected
    params [["_view", "sessions", [""]]];
    private _on = missionNamespace getVariable ["EEM_connected", false];
    if !(_on isEqualTo true) exitWith {
        diag_log "[EEM] dockQuery: not connected, nothing asked";
        false
    };
    private _qp = createHashMap;
    // Who sees a session in the list (0.7.0): the creator's token shows this PC its own private
    // sessions; "@local" asks the extension to put in this PC's server admin token (only when the
    // socket is on the server the game owns or adopted), so the server's owner sees every session.
    // Neither value is logged; the extension masks both in its traffic log.
    if (_view == "sessions") then {
        private _ctq = ["get"] call EEM_fnc_creatorToken;
        if (_ctq != "") then { _qp set ["creatorToken", _ctq]; };
        private _cu = uiNamespace getVariable ["EEM_connUrl", ""];
        if ((_cu isEqualType "") && {((toLower _cu) find "://127.0.0.1:") >= 0 || {((toLower _cu) find "://localhost:") >= 0}}) then { _qp set ["adminToken", "@local"]; };
    };
    private _cid = missionNamespace getVariable ["EEM_clientId", ""];
    private _qm = createHashMapFromArray [["v", 1], ["kind", "ui.query"], ["reqId", 4242], ["view", _view], ["params", _qp], ["clientId", _cid], ["caps", ["frag"]]];
    ["EEM", "send", [([_qm] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    true
