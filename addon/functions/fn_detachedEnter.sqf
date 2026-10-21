    // D1: the server accepted us DETACHED (session.state with detached = true).
    //
    //   [session.state message] call EEM_fnc_detachedEnter
    //
    // We are in the session (presence, lobby, people list) but this Eden is on another terrain,
    // so nothing crosses the wire in either direction: the server refuses our ops and sends us
    // no op.broadcast, and this side never diffs the scene (fn_captureTick) nor submits
    // (fn_sendOp) while EEM_detached is set. No baseline is built, no op is queued.
    // The state is dropped by resetSessionState and by every fresh join (actLobbyJoin).
    params [["_m", createHashMap, [createHashMap]]];
    private _sid = _m getOrDefault ["sessionId", ""];
    private _w = _m getOrDefault ["world", ""];
    if (!(_sid isEqualType "")) then { _sid = ""; };
    if (!(_w isEqualType "")) then { _w = ""; };
    missionNamespace setVariable ["EEM_detached", true];
    missionNamespace setVariable ["EEM_detachedWorld", _w];
    missionNamespace setVariable ["EEM_worldRefusal", createHashMap];
    missionNamespace setVariable ["EEM_refusedSid", ""];
    missionNamespace setVariable ["EEM_sessionId", _sid];
    missionNamespace setVariable ["EEM_joined", true];
    missionNamespace setVariable ["EEM_listening", false];
    missionNamespace setVariable ["EEM_inbox", []];
    diag_log text format ["[EEM] detached: in session %1 WITHOUT syncing (session terrain %2, this Eden %3)", _sid, _w, worldName];
    if (is3DEN) then { [(["act.detached", _w, worldName] call EEM_fnc_tr), 1] call BIS_fnc_3DENNotification; };
    true
