    // The session a "Rejoin" would join, or an empty map.
    //
    //   [] call EEM_fnc_lastSession  ->  HashMap {sid, url, title, token, from} | empty
    //
    // In order: the session this Eden is in or was last in (EEM_sessionId, EEM_menuSession, or the
    // session of the resume token, which a Disconnect does not clear), the uiNamespace record of this game process (it
    // survives an Eden preview and holds the resume token), the profile (an earlier game; same
    // terrain only). A session left on purpose (Leave session) is never offered again.
    private _left = uiNamespace getVariable ["EEM_leftSid", ""];
    private _out = createHashMap;
    private _sid = "";
    private _url = "";
    private _title = "";
    private _from = "";
    private _r = uiNamespace getVariable ["EEM_resume", createHashMap];
    private _p = profileNamespace getVariable ["EEM_lastSession", []];
    private _tok = false;
    if (!(_left isEqualType "")) then { _left = ""; };
    if (!(_r isEqualType createHashMap)) then { _r = createHashMap; };
    _sid = missionNamespace getVariable ["EEM_sessionId", ""];
    if ((!(_sid isEqualType "")) || {(_sid == "")}) then { _sid = missionNamespace getVariable ["EEM_menuSession", ""]; };
    if ((!(_sid isEqualType "")) || {(_sid == "")}) then { _sid = missionNamespace getVariable ["EEM_resumeSid", ""]; };
    if (!(_sid isEqualType "")) then { _sid = ""; };
    if (_sid != "") then {
        _url = missionNamespace getVariable ["EEM_menuUrl", ""];
        _title = missionNamespace getVariable ["EEM_sessionTitle", ""];
        _from = "eden";
    };
    if ((_sid == "") && {((_r getOrDefault ["sid", ""]) isEqualType "")} && {((_r getOrDefault ["sid", ""]) != "")}) then {
        _sid = _r getOrDefault ["sid", ""];
        _url = _r getOrDefault ["url", ""];
        _title = _r getOrDefault ["title", ""];
        _from = "process";
    };
    if ((_sid == "") && {(_p isEqualType [])} && {((count _p) >= 4)}) then {
        if (((_p select 3) isEqualTo worldName) && {((_p select 1) isEqualType "")}) then {
            _sid = _p select 1;
            _url = _p select 0;
            _title = _p select 2;
            _from = "profile";
        };
    };
    if ((_sid == "") || {(_sid == _left)}) exitWith { _out };
    if (!(_url isEqualType "")) then { _url = ""; };
    if (!(_title isEqualType "")) then { _title = ""; };
    _tok = ((_r getOrDefault ["tokSid", ""]) isEqualTo _sid) && {((_r getOrDefault ["tok", ""]) != "")};
    if (((missionNamespace getVariable ["EEM_resumeSid", ""]) isEqualTo _sid) && {((missionNamespace getVariable ["EEM_resumeToken", ""]) != "")}) then { _tok = true; };
    _out set ["sid", _sid];
    _out set ["url", _url];
    _out set ["title", _title];
    _out set ["token", _tok];
    _out set ["from", _from];
    _out
