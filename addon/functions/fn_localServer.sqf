    // server.local {op, port}: "Host on this PC", the server bundled in @EEM\bin, run by the extension.
    //   [args] call EEM_fnc_localServer  ->  {ok:true, data:{...}} | {ok:false, error, message}
    //   op "start"   starts bin\eem-server.exe as a child of the game (default port 8090). State stays
    //                "starting" until the server answers /v1/health, so the panel polls "status".
    //   op "stop"    stops it, off the game thread: state "stopping" until "status" says "stopped".
    //                It also dies with the game (Job Object).
    //   op "status"  data = {state: stopped|starting|running|stopping|exited, port, pid, url, share:[...]}.
    // data.url is what this game connects to; data.share lists the LAN addresses for other players.
    // The admin token never reaches SQF: it stays in %LOCALAPPDATA%\EEM\local-server.token and the
    // child's environment.
    // callExtension is used directly because EEM_fnc_extCall treats every answer as transport state.
    // Messages are English literals; the panel localises state and error codes itself.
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
        // error:<code>[|owner]; a busy port no longer errors (the extension moves to the next
        // free one, or answers error:no-free-port). The sentence comes from fn_hostingState, in
        // the player's language, with its fix.
        private _ep = (_raw select [6]) splitString "|";
        if ((count _ep) == 0) then { _ep = ["unknown"]; };
        private _code = _ep select 0;
        private _msg = ["err", _code, "server", _port] call EEM_fnc_hostingState;
        if ((_code == "not-owner") && {(count _ep) > 1} && {(_ep select 1) == "game"}) then { _msg = ["dock.hs.byGame"] call EEM_fnc_tr; };
        diag_log text format ["[EEM] localServer %1: %2 (%3)", _op, _raw, _msg];
        [_code, _msg] call EEM_fnc_actErr
    };
    private _state = "stopped";
    private _p = 0;
    private _pid = 0;
    private _parts = _raw splitString "|";
    if (_op == "stop") then {
        // "stopping|<port>|<pid>": the extension stops it off the game thread and "status" says
        // "stopped" once the process is gone. "not-running" (nothing to stop) or "ok" (an older DLL) is final.
        diag_log text format ["[EEM] localServer stop: %1", _raw];
        _state = "stopped";
        if ((_parts select 0) == "stopping") then { _state = "stopping"; };
    } else {
        // start -> starting|port|pid  or already|port|pid ; status -> running|port|pid|healthy|starting
        private _head = _parts select 0;
        _state = "starting";
        if (_head == "stopped") then { _state = "stopped"; };
        if (_head == "exited") then { _state = "exited"; };
        if (_head == "stopping") then { _state = "stopping"; };
        if ((count _parts) > 1) then { _p = parseNumber (_parts select 1); };
        if ((count _parts) > 2) then { _pid = parseNumber (_parts select 2); };
        if (_head == "running") then {
            _state = "starting";
            if ((count _parts) > 3) then {
                if ((_parts select 3) == "healthy") then { _state = "running"; };
            };
        };
        if (_head == "already") then { _state = "running"; };
        // attached|<port>|<pid>|app|game|other: an EEM server already answers on that port.
        if (_head == "attached") then { _state = "running"; };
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
