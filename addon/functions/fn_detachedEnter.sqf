    // The server accepted us detached (session.state with detached = true).
    //   [session.state message] call EEM_fnc_detachedEnter
    // We are in the session (presence, lobby) but on another terrain, so no ops travel either
    // way: captureTick and sendOp do nothing while EEM_detached is set, and no baseline is built.
    // Cleared by resetSessionState and by every fresh join.
    params [["_m", createHashMap, [createHashMap]]];
    private _sid = _m getOrDefault ["sessionId", ""];
    private _w = _m getOrDefault ["world", ""];
    if (!(_sid isEqualType "")) then { _sid = ""; };
    if (!(_w isEqualType "")) then { _w = ""; };
    missionNamespace setVariable ["EEM_detached", true];
    missionNamespace setVariable ["EEM_detachedWorld", _w];
    missionNamespace setVariable ["EEM_worldNote", ""];
    missionNamespace setVariable ["EEM_worldRefusal", createHashMap];
    missionNamespace setVariable ["EEM_refusedSid", ""];
    missionNamespace setVariable ["EEM_sessionId", _sid];
    missionNamespace setVariable ["EEM_joined", true];
    missionNamespace setVariable ["EEM_listening", false];
    missionNamespace setVariable ["EEM_inbox", []];
    diag_log text format ["[EEM] detached: in session %1 WITHOUT syncing (session terrain %2, this Eden %3)", _sid, _w, worldName];
    [(["act.detached", _w, worldName] call EEM_fnc_tr), 1] call EEM_fnc_notify;
    true
