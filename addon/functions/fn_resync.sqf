    // RESYNC: rebuild this Eden from the full state of the server.
    //
    //   [why] call EEM_fnc_resync  ->  bool (true = the request was sent)
    //
    // The button behind it (panel action sync.resync -> EEM_fnc_actResync). Flow, all
    // additive protocol (v:1):
    //   resync          -> sync.full {sessionId}
    //   resyncRecv      <- sync.full.state {revision, state:{entities, connections}}
    //   resyncApply     (unscheduled, from drainInbox) diffs BY UUID against this Eden:
    //                     create what the server has and this Eden lacks (a class of a
    //                     missing mod is parked and the mod is NAMED, as for any create),
    //                     patch position, rotation, name, description, init, x.* and
    //                     a.* attributes that differ, add/remove connections, delete the
    //                     entities the server does not have (never a group, never an
    //                     entity this client edited in the last 6 s);
    //   resyncStep      applies the work in time-sliced pieces through applySingle, the
    //                     same path a remote op takes, so nothing is echoed to the server.
    // The end of the work is the RPT line:  [EEM] resync: done created=N deleted=N ...
    // The server wins: a resync is for a client that has drifted, not for merging.
    // Rate limited here (3 s) and by the server (sync.full min 2 s per client).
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
    systemChat "[EEM] Resync requested: this mission will be rebuilt from the server state.";
    true
