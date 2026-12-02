    // Host gone, the socket path: on a session whose server runs inside the host's game, no
    // socket for 20 s (the host quit the game, the server died with it, no session.closed could
    // be sent) is handled like session.closed. Run by fn_syncWatch on every pump frame.
    //   call EEM_fnc_hostGoneWatch  ->  bool (true = this member was told, the session is left)
    // Per-frame path: a normal skip returns false without a log line; the start of an outage is
    // logged once.
    if (!((missionNamespace getVariable ["EEM_joined", false]) isEqualTo true)) exitWith {
        missionNamespace setVariable ["EEM_wsDownAt", -1];
        false
    };
    private _now = diag_tickTime;
    if ((missionNamespace getVariable ["EEM_wsUp", true]) isEqualTo true) exitWith {
        missionNamespace setVariable ["EEM_wsDownAt", -1];
        false
    };
    private _at = missionNamespace getVariable ["EEM_wsDownAt", -1];
    if (!(_at isEqualType 0)) then { _at = -1; };
    private _emb = (uiNamespace getVariable ["EEM_serverEmbedded", false]) isEqualTo true;
    if (_at < 0) then {
        _at = _now;
        missionNamespace setVariable ["EEM_wsDownAt", _now];
        diag_log text format ["[EEM] hostGoneWatch: socket down (server inside the host's game: %1); after 20 s the host counts as gone", _emb];
    };
    private _sid = missionNamespace getVariable ["EEM_sessionId", ""];
    private _isHost = (missionNamespace getVariable ["EEM_myRole", ""]) isEqualTo "host";
    private _told = (uiNamespace getVariable ["EEM_hostGoneSid", ""]) isEqualTo _sid;
    private _d = ["socketLost", _emb, _isHost, true, _now - _at, _told, ""] call EEM_fnc_hostGoneDecide;
    if (!(_d select 0)) exitWith { false };
    diag_log text format ["[EEM] hostGoneWatch: no socket for %1 s on an embedded session (%2), the host is gone", floor (_now - _at), _d select 1];
    ["socketLost", (_d select 1)] call EEM_fnc_hostGone;
    true
