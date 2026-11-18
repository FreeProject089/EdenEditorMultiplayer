    // K5 lobby.leave {}
    //   [args] call EEM_fnc_actLobbyLeave  ->  {ok, data:{left:sessionId}} | {ok:false, error, message}
    //
    // Tells the server, then goes back to LISTENING (connected, in no session), so
    // the browser can place this client again. Parked missing-content records and
    // per-session state are dropped by resetSessionState: they belong to the
    // session that was left.
    params [["_a", createHashMap, [createHashMap]]];
    private _g = [true] call EEM_fnc_actGuard;
    if (_g isEqualType createHashMap) exitWith { _g };
    private _sid = call EEM_fnc_actSid;
    // A local copy of the session before it is forgotten (kept: the last 5, see backupNow).
    isNil { ["leave"] call EEM_fnc_backupNow; };
    uiNamespace setVariable ["EEM_panelJoinedSid", ""];
    // Left on purpose: never offered again as "Rejoin" (fn_lastSession).
    uiNamespace setVariable ["EEM_leftSid", _sid];
    profileNamespace setVariable ["EEM_lastSession", []];
    ["session.leave", createHashMap] call EEM_fnc_actSend;
    ["session"] call EEM_fnc_resetSessionState;
    // Mission files (0.4.8): nothing more is read from or written to the folder for this session.
    "EEM" callExtension ["mfile.unbind", ["left the session"]];
    missionNamespace setVariable ["EEM_joined", false];
    missionNamespace setVariable ["EEM_sessionId", ""];
    missionNamespace setVariable ["EEM_menuSession", ""];
    missionNamespace setVariable ["EEM_listening", true];
    missionNamespace setVariable ["EEM_peerDraw", createHashMap];
    missionNamespace setVariable ["EEM_ghosts", createHashMap];
    call EEM_fnc_liveEnd;
    missionNamespace setVariable ["EEM_presenceCache", []];
    diag_log text format ["[EEM] actLobbyLeave: left %1", _sid];
    [createHashMapFromArray [["left", _sid]]] call EEM_fnc_actOk
