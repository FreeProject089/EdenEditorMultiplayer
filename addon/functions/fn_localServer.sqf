    // server.local {op, port}  -  "Host on this PC": the server bundled in @EEM\bin, run by the extension.
    //
    //   [args] call EEM_fnc_localServer  ->  {ok:true, data:{...}} | {ok:false, error, message}
    //
    //   op "start"   starts bin\eem-server.exe as a child of the game (LAN, TCP <port>, default 8090).
    //                The extension answers at once ("starting"); data.state is "starting" until the
    //                server answers /v1/health, so the panel polls op "status" (about every second).
    //   op "stop"    stops it. It also dies by itself when the game exits (Job Object).
    //   op "status"  data = {state: stopped|starting|running|exited, port, pid, url, share:[...]}.
    //
    // data.url is what THIS game connects to (ws://127.0.0.1:<port>); data.share lists the
    // ws://<lan ip>:<port> addresses to give to the other players. The admin token never reaches
    // SQF or the panel: it lives in %LOCALAPPDATA%\EEM\local-server.token and in the child's
    // environment only (the extension command server.token exists for the launcher and for tests).
    //
    // The extension is called directly, not through EEM_fnc_extCall: that wrapper treats every
    // answer as transport state, and these are not transport frames.
    // Messages are English literals on purpose (fn_tr belongs to the UI); the panel shows
    // data.state / error codes through its own strings when it has them.
    params [["_a", createHashMap, [createHashMap]]];
    private _op = _a getOrDefault ["op", "status"];
    if (!(_op isEqualType "")) then { _op = "status"; };
    if !(_op in ["start", "stop", "status"]) exitWith {
        ["bad-op", "unknown server.local op (start, stop or status)"] call EEM_fnc_actErr
    };
    private _port = _a getOrDefault ["port", 8090];
    if (!(_port isEqualType 0)) then { _port = 8090; };
    _port = floor _port;
    if ((_port < 1024) || (_port > 65535)) exitWith {
        ["bad-port", "the port must be between 1024 and 65535"] call EEM_fnc_actErr
    };
    private _raw = "";
    private _rv = [];
    if (_op == "start") then {
        _rv = "EEM" callExtension ["server.start", [str _port]];
    };
    if (_op == "stop") then {
        _rv = "EEM" callExtension ["server.stop", []];
    };
    if (_op == "status") then {
        _rv = "EEM" callExtension ["server.status", []];
    };
    if (_rv isEqualType []) then {
        if ((count _rv) > 0) then { _raw = _rv select 0; };
    };
    if (!(_raw isEqualType "")) then { _raw = ""; };
    if (_raw == "") exitWith {
        ["no-extension", "the EEM extension did not answer (is EEM_x64.dll loaded? the game must run without BattlEye)"] call EEM_fnc_actErr
    };
    if ((_raw select [0, 6]) == "error:") exitWith {
        private _code = _raw select [6];
        private _msg = "the local server could not start";
        _msg = format ["the local server could not start (%1)", _code];
        if (_code == "no-server-binary") then { _msg = "this copy of EEM has no bundled server (bin\eem-server.exe is missing)"; };
        if (_code == "port-in-use") then { _msg = format ["port %1 is already used by another program", _port]; };
        [_code, _msg] call EEM_fnc_actErr
    };
    private _state = "stopped";
    private _p = 0;
    private _pid = 0;
    private _parts = _raw splitString "|";
    if (_op == "stop") then {
        diag_log text format ["[EEM] localServer stop: %1", _raw];
        _state = "stopped";
    } else {
        // start -> starting|port|pid  or already|port|pid ; status -> running|port|pid|healthy|starting
        private _head = _parts select 0;
        _state = "starting";
        if (_head == "stopped") then { _state = "stopped"; };
        if (_head == "exited") then { _state = "exited"; };
        if ((count _parts) > 1) then { _p = parseNumber (_parts select 1); };
        if ((count _parts) > 2) then { _pid = parseNumber (_parts select 2); };
        if (_head == "running") then {
            _state = "starting";
            if ((count _parts) > 3) then {
                if ((_parts select 3) == "healthy") then { _state = "running"; };
            };
        };
        if (_head == "already") then { _state = "running"; };
    };
    private _url = "";
    private _share = [];
    if (_p > 0) then {
        _url = format ["ws://127.0.0.1:%1", _p];
        private _addrRv = "EEM" callExtension ["server.addrs", []];
        private _addrRaw = "";
        if (_addrRv isEqualType []) then {
            if ((count _addrRv) > 0) then { _addrRaw = _addrRv select 0; };
        };
        if (_addrRaw isEqualType "") then {
            {
                _share pushBack (format ["ws://%1:%2", _x, _p]);
            } forEach (_addrRaw splitString ",");
        };
    };
    diag_log text format ["[EEM] localServer %1: %2 state=%3 port=%4 pid=%5", _op, _raw, _state, _p, _pid];
    [createHashMapFromArray [["state", _state], ["port", _p], ["pid", _pid], ["url", _url], ["share", _share]]] call EEM_fnc_actOk
