    // The host left, closed the session, or the server inside the host's game is gone (0.6.0: no
    // handoff). fn_hostGoneDecide said yes; called by fn_dispatchMsg (session.closed) and
    // fn_hostGoneWatch (socket lost 20 s).
    //   [event, why] call EEM_fnc_hostGone  ->  true
    // 1. the copy on this PC is saved now when allowed (fn_localCopyRun "closed"), and the target
    //    name is read, before anything of the session is reset;
    // 2. one message: where the mission is, and that anyone can host it again;
    // 3. the session is left on this side only (no session.leave: the server is closing or gone),
    //    never offered as Rejoin, and the socket is closed so the old join is not replayed;
    // 4. the dock shows Host session as the next step (uiNamespace EEM_hostGone, fn_dockStatus).
    params [["_ev", "", [""]], ["_why", "", [""]]];
    private _sid = missionNamespace getVariable ["EEM_sessionId", ""];
    if (!(_sid isEqualType "")) then { _sid = ""; };
    uiNamespace setVariable ["EEM_hostGoneSid", _sid];
    private _tg = call EEM_fnc_localCopyTarget;
    private _tn = _tg select 0;
    private _tw = _tg select 1;
    private _nw = format ["%1.%2", _tn, _tw];
    private _act = "skip";
    if (is3DEN) then { _act = ["closed"] call EEM_fnc_localCopyRun; };
    // Saved now, or already saved under the session's name before.
    private _saved = (_act == "save") || {(missionName != "") && {(toLower missionName) isEqualTo (toLower _tn)} && {(toLower worldName) isEqualTo (toLower _tw)}};
    diag_log text format ["[EEM] hostGone: %1 (%2), session %3, copy on this PC: %4, saved as %5: %6", _ev, _why, _sid, _act, _nw, _saved];
    private _txt = ["msg.hostGoneUnsaved", _nw] call EEM_fnc_tr;
    if (_saved) then { _txt = ["msg.hostGone", _nw] call EEM_fnc_tr; };
    [_txt, 1] call EEM_fnc_menuSay;
    uiNamespace setVariable ["EEM_hostGone", _nw];
    uiNamespace setVariable ["EEM_hostGoneFocus", true];
    // Left on this side, as fn_actLobbyLeave does, without sending session.leave.
    uiNamespace setVariable ["EEM_panelJoinedSid", ""];
    uiNamespace setVariable ["EEM_leftSid", _sid];
    profileNamespace setVariable ["EEM_lastSession", []];
    ["session"] call EEM_fnc_resetSessionState;
    "EEM" callExtension ["mfile.unbind", ["the host left the session"]];
    missionNamespace setVariable ["EEM_joined", false];
    missionNamespace setVariable ["EEM_sessionId", ""];
    missionNamespace setVariable ["EEM_menuSession", ""];
    missionNamespace setVariable ["EEM_listening", true];
    missionNamespace setVariable ["EEM_peerDraw", createHashMap];
    missionNamespace setVariable ["EEM_ghosts", createHashMap];
    call EEM_fnc_liveEnd;
    missionNamespace setVariable ["EEM_presenceCache", []];
    missionNamespace setVariable ["EEM_wsDownAt", -1];
    ["EEM", "disconnect", []] call EEM_fnc_extCall;
    missionNamespace setVariable ["EEM_connected", false];
    uiNamespace setVariable ["EEM_panelDirtyAt", diag_tickTime];
    diag_log text format ["[EEM] hostGone: session %1 left on this PC, socket closed, Host session offered", _sid];
    true
