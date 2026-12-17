    // "Manage in the console": a host pass for the web console, on THIS session (console.pass,
    // 0.7.0, docs/dev/protocol.md "console-pass"). Whoever opens the link can manage the session's
    // members and settings for 12 hours, nothing else on the server.
    //   ["can"] call EEM_fnc_consolePass             ->  true when this member may ask (in a session, host
    //                                                    or admin, the server announces "consolePass")
    //   ["ask", "open"|"copy"] call EEM_fnc_consolePass  ->  true when the request was sent
    //   ["end"] call EEM_fnc_consolePass             ->  true when the revoke was sent (End my pass)
    //   ["answer", msg] call EEM_fnc_consolePass     ->  what was done: "opened" | "copied" | "ended" |
    //                                                    "refused" | "ignored"; "test" pending: the link
    //   ["link", base, path] call EEM_fnc_consolePass  ->  http(s)://host[:port]<path>, "" when refused
    // The token is a credential. It is never stored: it lives in the locals of "answer" just long
    // enough to open or copy the link, and it never reaches a log line (fn_log omits it; the
    // extension command that opens the browser logs the address without it).
    params [["_mode", "", [""]], ["_a1", ""], ["_a2", ""]];
    // A token of the server's exact shape: eemp_ and 64 lowercase hex digits.
    private _tokOk = {
        params ["_t"];
        if (!(_t isEqualType "")) exitWith { false };
        private _hex = toArray (_t select [5]);
        ((count _t) == 69) && {(_t select [0, 5]) isEqualTo "eemp_"} && {(_hex findIf { !(((_x >= 48) && {_x <= 57}) || {(_x >= 97) && {_x <= 102}}) }) < 0}
    };

    if (_mode == "link") exitWith {
        // Only http or https, only the host and port of the server address itself (no user:pass@,
        // no other characters a shell or a browser could read as something else), and only the
        // path the protocol defines for a pass.
        if ((!(_a1 isEqualType "")) || {!(_a2 isEqualType "")}) exitWith { "" };
        private _sch = "";
        private _rest = "";
        if ((toLower (_a1 select [0, 5])) isEqualTo "ws://") then { _sch = "http"; _rest = _a1 select [5]; };
        if ((toLower (_a1 select [0, 6])) isEqualTo "wss://") then { _sch = "https"; _rest = _a1 select [6]; };
        if (_sch == "") exitWith { "" };
        private _cut = _rest find "/";
        if (_cut >= 0) then { _rest = _rest select [0, _cut]; };
        private _hp = _rest splitString ":";
        if (((count _hp) < 1) || {(count _hp) > 2} || {(_rest select [(count _rest) - 1]) isEqualTo ":"}) exitWith { "" };
        private _host = _hp select 0;
        if (((count _host) < 1) || {(count _host) > 253}) exitWith { "" };
        if (((toArray _host) findIf { !(((_x >= 48) && {_x <= 57}) || {(_x >= 65) && {_x <= 90}} || {(_x >= 97) && {_x <= 122}} || {_x in [45, 46]}) }) >= 0) exitWith { "" };
        private _port = "";
        if ((count _hp) == 2) then {
            _port = _hp select 1;
            if (((count _port) < 1) || {(count _port) > 5} || {((toArray _port) findIf { (_x < 48) || {_x > 57} }) >= 0} || {(parseNumber _port) < 1} || {(parseNumber _port) > 65535}) then { _port = "bad"; };
        };
        if (_port == "bad") exitWith { "" };
        if ((_a2 select [0, 13]) isNotEqualTo "/admin/#pass=") exitWith { "" };
        if (!([_a2 select [13]] call _tokOk)) exitWith { "" };
        _sch + "://" + _host + (["", ":" + _port] select (_port != "")) + _a2
    };

    private _sid = call EEM_fnc_actSid;
    private _roleHost = (_sid != "") && {((missionNamespace getVariable ["EEM_joinCodeSid", ""]) isEqualTo _sid) || {(missionNamespace getVariable ["EEM_myRole", ""]) in ["host", "admin"]}};
    private _can = (_sid != "") && {(missionNamespace getVariable ["EEM_connected", false]) isEqualTo true} && {_roleHost} && {["consolePass"] call EEM_fnc_srvFeature};
    if (_mode == "can") exitWith { _can };

    if (_mode in ["ask", "end"]) exitWith {
        private _act = ["end", _a1] select (_mode == "ask");
        if (!(_act in ["open", "copy", "end", "test"])) exitWith { ["warn", "console", "pass not asked", ["why", "unknown action", "action", _act]] call EEM_fnc_log; false };
        if (_sid == "") exitWith { [(["dock.cpass.err.notInSession"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; false };
        if (!_roleHost) exitWith { [(["dock.cpass.err.notHost"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; false };
        if (!(["consolePass"] call EEM_fnc_srvFeature)) exitWith { [(["dock.cpass.noFeature"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; false };
        // The server gives one pass every 5 s per member: asking sooner would only be refused.
        private _last = uiNamespace getVariable ["EEM_cpassAt", -100];
        if ((_mode == "ask") && {(_last isEqualType 0)} && {(diag_tickTime - _last) < 5}) exitWith { [(["dock.cpass.err.rateLimited"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; false };
        private _n = (uiNamespace getVariable ["EEM_cpassSeq", 0]) + 1;
        uiNamespace setVariable ["EEM_cpassSeq", _n];
        private _rq = format ["cpass%1", _n];
        private _m = createHashMapFromArray [["v", 1], ["kind", "console.pass"], ["sessionId", _sid], ["reqId", _rq]];
        if (_mode == "end") then { _m set ["revoke", true]; };
        if (_mode == "ask") then { uiNamespace setVariable ["EEM_cpassAt", diag_tickTime]; };
        // What to do with the answer, and nothing else: the token itself is never kept.
        uiNamespace setVariable ["EEM_cpassPending", [_rq, _act, _sid, diag_tickTime]];
        ["EEM", "send", [([_m] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
        ["info", "console", "pass asked", ["action", _act, "req", _rq]] call EEM_fnc_log;
        [([(["dock.cpass.asking", "dock.cpass.ending"] select (_mode == "end"))] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        true
    };

    if (_mode == "answer") exitWith {
        if (!(_a1 isEqualType createHashMap)) exitWith { "ignored" };
        private _pend = uiNamespace getVariable ["EEM_cpassPending", []];
        private _rq = _a1 getOrDefault ["reqId", ""];
        // Only the answer to this game's own request, within 30 s: an answer nobody here asked for
        // (another tool on the same connection, a replay) opens and copies nothing.
        if (!((_pend isEqualType []) && {(count _pend) == 4} && {(_pend select 0) isEqualTo _rq} && {(diag_tickTime - (_pend select 3)) < 30})) exitWith {
            ["info", "console", "pass answer ignored", ["why", "not asked here", "req", [_rq, ""] select (!(_rq isEqualType ""))]] call EEM_fnc_log;
            "ignored"
        };
        uiNamespace setVariable ["EEM_cpassPending", []];
        private _act = _pend select 1;
        if (!((_a1 getOrDefault ["ok", false]) isEqualTo true)) exitWith {
            private _e = _a1 getOrDefault ["error", ""];
            if (!(_e in ["not-host", "not-in-session", "rate-limited"])) then { _e = ""; };
            ["warn", "console", "pass refused", ["err", _e]] call EEM_fnc_log;
            if (_e == "") then { [(["dock.cpass.err.other"] call EEM_fnc_tr), 2] call EEM_fnc_dockNote; } else { [([["dock.cpass.err.notHost", "dock.cpass.err.notInSession", "dock.cpass.err.rateLimited"] select (["not-host", "not-in-session", "rate-limited"] find _e)] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            "refused"
        };
        if (((_a1 getOrDefault ["revoked", false]) isEqualTo true) && {_act == "end"}) exitWith {
            ["info", "console", "pass ended"] call EEM_fnc_log;
            [(["dock.cpass.ended"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
            "ended"
        };
        // The pass is for the session it names, which must be this one; the link is rebuilt here from
        // the token and the address this game connected to, and must equal what the server sent.
        private _tok = _a1 getOrDefault ["token", ""];
        private _path = _a1 getOrDefault ["path", ""];
        if ((!((_a1 getOrDefault ["sessionId", ""]) isEqualTo (_pend select 2))) || {!((_pend select 2) isEqualTo _sid)}) exitWith {
            ["warn", "console", "pass refused", ["why", "for another session"]] call EEM_fnc_log;
            [(["dock.cpass.err.other"] call EEM_fnc_tr), 2] call EEM_fnc_dockNote;
            "refused"
        };
        if ((!([_tok] call _tokOk)) || {!(_path isEqualTo ("/admin/#pass=" + _tok))}) exitWith {
            ["warn", "console", "pass refused", ["why", "not a pass of the expected shape"]] call EEM_fnc_log;
            [(["dock.cpass.err.other"] call EEM_fnc_tr), 2] call EEM_fnc_dockNote;
            "refused"
        };
        private _conn = uiNamespace getVariable ["EEM_connUrl", ""];
        if (!(_conn isEqualType "")) then { _conn = ""; };
        // A link to send someone else: from a server on this PC (127.0.0.1) the friend needs one of
        // its other addresses, the internet one first, then the LAN one (fn_dockInvite forms).
        private _base = _conn;
        private _loop = ((_conn find "127.0.0.1") >= 0) || {((toLower _conn) find "localhost") >= 0};
        if (_loop) then {
            private _f = ["form", "net"] call EEM_fnc_dockInvite;
            if (_f == "") then { _f = ["form", "lan"] call EEM_fnc_dockInvite; };
            if (_f != "") then { _base = _f; };
        };
        private _link = ["link", _base, _path] call EEM_fnc_consolePass;
        // A share address the link cannot be built from (one someone typed by hand, an IPv6 one):
        // the connection's own address still opens on this PC, and the note says that much.
        if ((_link == "") && {!(_base isEqualTo _conn)}) then {
            _base = _conn;
            _link = ["link", _base, _path] call EEM_fnc_consolePass;
        };
        if (_act == "test") exitWith { _link };
        if (_act == "open") then {
            // The extension builds the address from the connection it holds and opens the browser
            // outside the game's process tree; SQF hands it the token only.
            private _r = "EEM" callExtension ["console.passOpen", [_tok]];
            private _st = "";
            if ((_r isEqualType []) && {(count _r) > 0}) then { _st = _r select 0; };
            if (!(_st isEqualType "")) then { _st = ""; };
            if (_st == "server") exitWith {
                ["info", "console", "pass opened", ["how", "browser"]] call EEM_fnc_log;
                [(["dock.cpass.opened"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
                _act = "opened";
            };
            // An older extension answers with its usage line, a missing one with nothing: the link
            // goes to the clipboard instead, and the note says so.
            ["warn", "console", "pass not opened", ["ext", [_st, "old or missing extension"] select (((count _st) > 24) || {_st == ""}), "then", "copied"]] call EEM_fnc_log;
            _act = "copy";
        };
        if (_act == "copy") then {
            if (_link == "") exitWith {
                ["warn", "console", "pass not copied", ["why", "no usable server address"]] call EEM_fnc_log;
                [(["dock.cpass.noLink"] call EEM_fnc_tr), 2] call EEM_fnc_dockNote;
                _act = "refused";
            };
            copyToClipboard _link;
            ["info", "console", "pass copied", ["from", ["connection", "share address"] select (!(_base isEqualTo _conn))]] call EEM_fnc_log;
            [([(["dock.cpass.copied", "dock.cpass.copiedLocal"] select ((_base isEqualTo _conn) && {_loop}))] call EEM_fnc_tr)] call EEM_fnc_dockNote;
            _act = "copied";
        };
        _act
    };
    ["warn", "console", "pass bad mode", ["mode", _mode]] call EEM_fnc_log;
    false
