    // The session this client is in ('' when none): EEM_sessionId, which panelTap
    // sets on the server's word, falling back to EEM_menuSession.
    private _sid = missionNamespace getVariable ["EEM_sessionId", ""];
    if !(_sid isEqualType "") then { _sid = ""; };
    if (_sid == "") then {
        _sid = missionNamespace getVariable ["EEM_menuSession", ""];
        if !(_sid isEqualType "") then { _sid = ""; };
    };
    _sid
