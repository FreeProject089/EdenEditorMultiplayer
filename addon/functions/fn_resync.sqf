    // Resync: rebuild this Eden from the server's full state. The server wins; this is for
    // a client that has drifted, not for merging.
    //   [why] call EEM_fnc_resync  ->  bool (true = the request was sent)
    // Sends sync.full; the answer goes through resyncRecv, resyncApply and resyncStep.
    // Rate limited here (3 s) and by the server (2 s per client).
    params [["_why", "manual", [""]]];
    private _sid = missionNamespace getVariable ["EEM_sessionId", ""];
    if (!is3DEN) exitWith {
        diag_log "[EEM] resync: refused, not in Eden";
        false
    };
    if (_sid == "") exitWith {
        diag_log "[EEM] resync: refused, not in a session";
        false
    };
    if (!(missionNamespace getVariable ["EEM_joined", false])) exitWith {
        diag_log "[EEM] resync: refused, the join has not completed";
        false
    };
    if ((count (missionNamespace getVariable ["EEM_resyncQueue", []])) > 0) exitWith {
        diag_log "[EEM] resync: refused, one is still being applied";
        false
    };
    if ((diag_tickTime - (missionNamespace getVariable ["EEM_resyncAt", -100])) < 3) exitWith {
        diag_log "[EEM] resync: refused, rate limited (3 s)";
        false
    };
    missionNamespace setVariable ["EEM_resyncAt", diag_tickTime];
    missionNamespace setVariable ["EEM_resyncWant", true];
    private _m = createHashMapFromArray [["v", 1], ["kind", "sync.full"], ["sessionId", _sid], ["clientId", missionNamespace getVariable ["EEM_clientId", ""]], ["reqId", "resync"]];
    ["EEM", "send", [([_m] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    diag_log text format ["[EEM] resync: requested (%1) rev=%2", _why, missionNamespace getVariable ["EEM_lastApplied", 0]];
    systemChat (["msg.resyncRequested"] call EEM_fnc_tr);
    true
