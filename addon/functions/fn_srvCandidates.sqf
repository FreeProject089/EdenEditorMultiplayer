    // The addresses to try when the game is on no server yet, best first: the one address the panel
    // shows, then, when that is this PC, the server that really runs here whatever its port.
    //   [] call EEM_fnc_srvCandidates  ->  ["ws://...", ...] (never empty)
    // Connect, join by code, join from the list and the server card all read this list.
    private _primary = [] call EEM_fnc_serverUrl;
    private _hosted = "";
    private _local = "";
    private _st = uiNamespace getVariable ["EEM_hosting", createHashMap];
    if (_st isEqualType createHashMap) then {
        // hosting.json, as fn_hostingState last read it: written by the app and by the game.
        private _p = _st getOrDefault ["port", 0];
        if (((_st getOrDefault ["srv", ""]) isEqualTo "running") && {_p isEqualType 0} && {_p > 0}) then { _hosted = format ["ws://127.0.0.1:%1", _p]; };
    };
    if ((_hosted == "") && {(count _this) == 0}) then {
        private _r = [createHashMapFromArray [["op", "status"]]] call EEM_fnc_localServer;
        private _d = _r getOrDefault ["data", createHashMap];
        if ((_d isEqualType createHashMap) && {(_d getOrDefault ["state", ""]) == "running"}) then { _local = _d getOrDefault ["url", ""]; };
    };
    [_primary, _local, _hosted] call EEM_fnc_dockUrlCandidates
