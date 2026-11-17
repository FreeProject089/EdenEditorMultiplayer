    // Mission files (0.4.8): a session.state was accepted (not detached): note whether I am the
    // host (the host's folder name becomes the session's mission name) and bind the folder.
    //
    //   [msg] call EEM_fnc_mfileOnJoin  ->  bool
    params [["_m", createHashMap, [createHashMap]]];
    private _me = "";
    private _host = false;
    private _cl = [];
    _me = missionNamespace getVariable ["EEM_clientId", ""];
    _cl = _m getOrDefault ["clients", []];
    if (!(_cl isEqualType [])) then { _cl = []; };
    {
        if (_x isEqualType createHashMap) then {
            if (((_x getOrDefault ["clientId", ""]) isEqualTo _me) && {((_x getOrDefault ["role", ""]) isEqualTo "host")}) then { _host = true; };
        };
    } forEach _cl;
    missionNamespace setVariable ["EEM_mfHost", _host];
    diag_log text format ["[EEM] mfileOnJoin: host=%1", _host];
    [] call EEM_fnc_mfileBind
