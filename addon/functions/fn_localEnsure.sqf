    // A running EEM server on THIS PC, whoever started it (the game or the EEM app), and the game
    // pointed at it: one server, two doors.
    //   [startIfNone, preferUrl] call EEM_fnc_localEnsure  ->  [url, ""] | ["", why]
    // SCHEDULED only (uiSleep and fn_dockReach, AGENTS.md 4.27). Tried in order, each one through
    // fn_dockReach (the real socket, 4.21):
    //   1. preferUrl, when it is a loopback address (the intent's or the saved one: the app wrote
    //      8091 on older machines, the game's own server takes the first free port from 8090);
    //   2. the server hosting.json says runs on this PC (hosting.read: written by the app and by
    //      the game, owner app|game), so a server the app started is adopted, never doubled;
    //   3. the server this game started (extension server.status);
    //   4. both local defaults, 8090 and 8091;
    //   5. with startIfNone, the server bundled in @EEM, started on the first free port (server.start
    //      answers "attached" when an EEM server already listens there: adopted too).
    // A remote preferUrl is never replaced by a local one: that would join someone else's server.
    if (!canSuspend) exitWith { diag_log "[EEM] localEnsure: called unscheduled, nothing tried"; ["", "unscheduled"] };
    params [["_start", false, [false]], ["_pref", "", [""]]];
    private _cands = [];
    private _r = createHashMap;
    private _d = createHashMap;
    private _hc = [];
    private _j = createHashMap;
    private _srv = createHashMap;
    private _port = 0;
    private _url = "";
    private _t0 = 0;
    private _why = "";
    private _lp = toLower _pref;
    private _loop = (_pref == "") || {(_lp find "://127.0.0.1") >= 0} || {(_lp find "://localhost") >= 0};
    if (!_loop) exitWith {
        diag_log text format ["[EEM] localEnsure: %1 is not on this PC, left as it is", _pref];
        ["", "remote"]
    };
    if (_pref != "") then { _cands pushBack _pref; };
    // 2. hosting.json, through the extension (the same file the app reads and writes).
    _hc = ["hosting.read", []] call EEM_fnc_hostingCall;
    if ((_hc select 0) == "ok") then {
        _j = [_hc select 2] call EEM_fnc_jsonParse;
        if ((!isNil "_j") && {_j isEqualType createHashMap}) then {
            _srv = _j getOrDefault ["server", createHashMap];
            if (!(_srv isEqualType createHashMap)) then { _srv = createHashMap; };
            _port = _srv getOrDefault ["port", 0];
            if (((_srv getOrDefault ["state", ""]) isEqualTo "running") && {_port isEqualType 0} && {_port > 0}) then {
                _cands pushBackUnique (format ["ws://127.0.0.1:%1", _port]);
                diag_log text format ["[EEM] localEnsure: hosting.json says a server runs on port %1 (owner %2)", _port, _j getOrDefault ["owner", "?"]];
            };
        };
    };
    // 3. the server this game started.
    if (!isNil "EEM_fnc_localServer") then {
        _r = [createHashMapFromArray [["op", "status"]]] call EEM_fnc_localServer;
        _d = _r getOrDefault ["data", createHashMap];
        if (!(_d isEqualType createHashMap)) then { _d = createHashMap; };
        if (((_d getOrDefault ["state", ""]) isEqualTo "running") && {(_d getOrDefault ["url", ""]) != ""}) then { _cands pushBackUnique (_d getOrDefault ["url", ""]); };
    };
    // 4. the two local defaults.
    _cands pushBackUnique "ws://127.0.0.1:8090";
    _cands pushBackUnique "ws://127.0.0.1:8091";
    diag_log text format ["[EEM] localEnsure: trying %1 (start if none: %2)", _cands, _start];
    {
        if (_url == "") then {
            if (([_x, 4] call EEM_fnc_dockReach) select 0) then { _url = _x; };
        };
    } forEach _cands;
    // 5. nothing answers: start the bundled server.
    if ((_url == "") && {_start}) then {
        _hc = ["server.start", []] call EEM_fnc_hostingCall;
        diag_log text format ["[EEM] localEnsure: server.start -> %1", _hc select 2];
        if ((_hc select 0) == "none") then { _why = ["dock.hs.na"] call EEM_fnc_tr; };
        if ((_hc select 0) == "error") then { _why = ["err", (_hc select 1) select 0, "server", 8090] call EEM_fnc_hostingState; };
        _port = 0;
        if ((_why == "") && {(count (_hc select 1)) > 1}) then { _port = parseNumber ((_hc select 1) select 1); };
        if ((_why == "") && {_port <= 0}) then { _why = ["main.local.noPort"] call EEM_fnc_tr; };
        if (_why == "") then {
            // Up to 30 s for a cold start; dockReach below proves the socket.
            _t0 = diag_tickTime;
            _d = createHashMap;
            while { (!((_d getOrDefault ["state", ""]) in ["running", "exited"])) && {(diag_tickTime - _t0) < 30} && {!(((_hc select 1) select 0) in ["attached", "already"])} } do {
                uiSleep 1;
                _r = [createHashMapFromArray [["op", "status"]]] call EEM_fnc_localServer;
                _d = _r getOrDefault ["data", createHashMap];
                if (!(_d isEqualType createHashMap)) then { _d = createHashMap; };
            };
            if ((_d getOrDefault ["state", ""]) isEqualTo "exited") then { _why = ["main.local.exited"] call EEM_fnc_tr; };
        };
        if (_why == "") then {
            if (([format ["ws://127.0.0.1:%1", _port], 15] call EEM_fnc_dockReach) select 0) then {
                _url = format ["ws://127.0.0.1:%1", _port];
            } else {
                _why = ["dock.conn.fail", format ["ws://127.0.0.1:%1", _port]] call EEM_fnc_tr;
            };
        };
    };
    if ((_url == "") && {_why == ""}) then { _why = ["main.local.none"] call EEM_fnc_tr; };
    if (_url == "") exitWith {
        diag_log text format ["[EEM] localEnsure: no server on this PC: %1", _why];
        ["", _why]
    };
    // Kept: the next start dials the server that really answered, not the stale port. Written
    // directly, not through actServerSet: that would reconnect, and fn_serverUrl puts a launch
    // intent's address first, so the intent's stale port is replaced too.
    profileNamespace setVariable ["EEM_serverUrl", _url];
    saveProfileNamespace;
    _j = uiNamespace getVariable ["EEM_intent", createHashMap];
    if ((_j isEqualType createHashMap) && {(_j getOrDefault ["serverUrl", ""]) != ""}) then { _j set ["serverUrl", _url]; };
    missionNamespace setVariable ["EEM_menuUrl", _url];
    diag_log text format ["[EEM] localEnsure: using %1", _url];
    [_url, ""]
