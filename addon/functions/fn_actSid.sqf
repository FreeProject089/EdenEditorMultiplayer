    // The session this client is in ('' when none).
    //   call EEM_fnc_actSid  ->  String
    // EEM_sessionId is set from the server's answer; EEM_menuSession is the fallback.
    private _sid = missionNamespace getVariable ["EEM_sessionId", ""];
    if !(_sid isEqualType "") then { _sid = ""; };
    if (_sid == "") then {
        _sid = missionNamespace getVariable ["EEM_menuSession", ""];
        if !(_sid isEqualType "") then { _sid = ""; };
    };
    _sid
