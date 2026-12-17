    // The ONLY place the dock's Hosting block talks to the extension (hosting contract v1: server.*,
    // tunnel.*, hosting.*). Every answer is checked against the heads the contract lists, so a DLL
    // that does not have a command yet (it answers "", or its usage line "EEM v1: ...") reads as
    // "not available in this build" and nothing above it guesses.
    //   [fn, args] call EEM_fnc_hostingCall  ->  [kind, parts, raw]
    //   kind: "ok" (a known answer) | "error" (error:<code>[|owner]) | "none" (not available)
    //   parts: the answer split on "|" (for "error", parts select 0 is the code without "error:")
    // callExtension is used directly: EEM_fnc_extCall treats an empty answer as a lost transport.
    params [["_fn", "", [""]], ["_args", [], [[]]]];
    private _known = createHashMapFromArray [
        ["server.start", ["starting", "already", "attached"]],
        ["server.stop", ["stopping", "ok", "not-running"]],
        ["server.status", ["running", "starting", "stopping", "stopped", "exited"]],
        ["tunnel.start", ["starting", "already", "attached"]],
        ["tunnel.stop", ["stopped", "not-running"]],
        ["tunnel.status", ["stopped", "starting", "up", "failed"]],
        ["hosting.read", ["{"]],
        ["hosting.invite", ["ws://", "wss://"]],
        ["hosting.mode", ["ok"]],
        ["hosting.session", ["ok"]]
    ];
    if (!(_fn in _known)) exitWith {
        diag_log text format ["[EEM] hostingCall: %1 is not a hosting command, not sent", _fn];
        ["none", [], ""]
    };
    // An extension Arma blocked (BattlEye, missing DLL) answers nothing: do not even ask.
    private _xb = [missionNamespace getVariable ["EEM_extState", "unknown"]] call EEM_fnc_extBlocked;
    if ((count _xb) == 2) exitWith {
        ["none", [], ""]
    };
    private _rv = "EEM" callExtension [_fn, _args apply { if (_x isEqualType "") then { _x } else { str _x } }];
    private _raw = "";
    if ((_rv isEqualType []) && {(count _rv) > 0}) then { _raw = _rv select 0; };
    if (!(_raw isEqualType "")) then { _raw = ""; };
    if ((_raw select [0, 6]) == "error:") exitWith {
        private _ep = (_raw select [6]) splitString "|";
        if ((count _ep) == 0) then { _ep = ["unknown"]; };
        // "error:not-owner|game": another game owns it (fn_hostingState says so in its own words).
        if (((_ep select 0) == "not-owner") && {(count _ep) > 1} && {(_ep select 1) == "game"}) then { _ep set [0, "not-owner-game"]; };
        diag_log text format ["[EEM] hostingCall %1 %2 -> %3", _fn, _args, _raw];
        ["error", _ep, _raw]
    };
    private _heads = _known get _fn;
    private _hit = false;
    { if ((_raw select [0, count _x]) == _x) then { _hit = true; }; } forEach _heads;
    // hosting.invite may legitimately list nothing: a "|" alone or "-" is "no address".
    if ((_fn == "hosting.invite") && {_raw in ["|", "-"]}) then { _hit = true; };
    if (!_hit) exitWith {
        // Logged once per command, not at the 1 Hz poll.
        private _seen = uiNamespace getVariable ["EEM_hostingNoneSeen", []];
        if (!(_fn in _seen)) then {
            _seen pushBack _fn;
            uiNamespace setVariable ["EEM_hostingNoneSeen", _seen];
            diag_log text format ["[EEM] hostingCall %1: not available in this build (answer '%2')", _fn, _raw select [0, 60]];
        };
        ["none", [], _raw]
    };
    // Split that KEEPS empty fields: splitString would turn "failed|||not-installed" into two fields
    // and the error code would land in the url's place.
    private _parts = [];
    private _rest = _raw;
    private _at = _rest find "|";
    while { _at >= 0 } do {
        _parts pushBack (_rest select [0, _at]);
        _rest = _rest select [_at + 1];
        _at = _rest find "|";
    };
    _parts pushBack _rest;
    ["ok", _parts, _raw]
