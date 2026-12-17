    // Panel action `lobby.leave`: leave the session and go back to listening
    // (connected, in no session). Per-session state is dropped by resetSessionState.
    //   [args] call EEM_fnc_actLobbyLeave  ->  {ok, data:{left:sessionId}} | {ok:false, error, message}
    params [["_a", createHashMap, [createHashMap]]];
    private _g = [true] call EEM_fnc_actGuard;
    if (_g isEqualType createHashMap) exitWith { _g };
    private _sid = call EEM_fnc_actSid;
    // The isNil blocks below are not tests whose answer got lost. isNil with code runs that code
    // unscheduled, so the engine cannot suspend it halfway (as in fn_dockInit).
    // Local copy of the session before it is forgotten (backupNow keeps the last 5).
    isNil { ["leave"] call EEM_fnc_backupNow; };
    // And the mission.sqm on this PC, before the session state is dropped (fn_localCopyRun).
    isNil { ["leave"] call EEM_fnc_localCopyRun; };
    // Left on purpose: never offered again as "Rejoin" (fn_lastSession).
    uiNamespace setVariable ["EEM_leftSid", _sid];
    profileNamespace setVariable ["EEM_lastSession", []];
    ["session.leave", createHashMap] call EEM_fnc_actSend;
    ["session"] call EEM_fnc_resetSessionState;
    ["clear", "left the session"] call EEM_fnc_hostingState;
    // Stop syncing the mission folder for this session.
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
