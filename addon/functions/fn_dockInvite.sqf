    // The invite line a host sends and a friend pastes in "Join by invite".
    //   ["addrs"] call EEM_fnc_dockInvite               -> ["ws://192.168.1.20:8090", ...] addresses to share
    //   ["build", code, sid] call EEM_fnc_dockInvite    -> invite text, "" when there is nothing to join
    //   ["parse", text] call EEM_fnc_dockInvite         -> HashMap {urls:[...], code, sid, invite}
    //   ["share"] call EEM_fnc_dockInvite               -> this server's tunnel or public address, "" none
    //   ["code", sid] call EEM_fnc_dockInvite           -> the join code this PC knows for sid ("" none):
    //                                                      the host's, or the one a member joined with
    //   ["vis", sid] call EEM_fnc_dockInvite            -> "public" | "private" (last settings seen)
    //   ["form", kind] call EEM_fnc_dockInvite          -> one thing to give, "" when there is none:
    //       code   the join code          local  ws://127.0.0.1:port (a second game on this PC)
    //       lan    ws://<LAN address>:port net    the tunnel (wss://) or a public address
    //       ip     host:port of the best address (net, else lan, else local)
    // A loopback server cannot be shared, so it is replaced by this PC's LAN addresses (extension
    // server.addrs). EEM_shareUrl (tunnel / public address), when it is this server's, comes first.
    params [["_mode", "", [""]], ["_a1", ""], ["_a2", ""]];
    if (_mode == "addrs") exitWith {
        private _out = [];
        private _pub = ["share"] call EEM_fnc_dockInvite;
        if (_pub != "") then { _out pushBack _pub; };
        private _url = missionNamespace getVariable ["EEM_menuUrl", ""];
        if (!(_url isEqualType "")) then { _url = ""; };
        private _loop = ((_url find "127.0.0.1") >= 0) || {(_url find "localhost") >= 0};
        if ((_url != "") && {!_loop}) then { _out pushBackUnique _url; };
        if (_loop) then {
            // Cached: the dock refresh runs twice a second.
            private _cache = uiNamespace getVariable ["EEM_dockAddrCache", [-100, "", []]];
            if (((diag_tickTime - (_cache select 0)) > 10) || {!((_cache select 1) isEqualTo _url)}) then {
                private _parts = _url splitString ":";
                private _port = parseNumber (_parts select ((count _parts) - 1));
                if (_port <= 0) then { _port = 8090; };
                private _lan = [];
                private _rv = "EEM" callExtension ["server.addrs", []];
                private _raw = "";
                if ((_rv isEqualType []) && {(count _rv) > 0}) then { _raw = _rv select 0; };
                if ((_raw isEqualType "") && {(_raw find "error") < 0}) then {
                    // pushBackUnique: two adapters can report the same address (two-PC run of 2026-12-14).
                    { _lan pushBackUnique (format ["ws://%1:%2", trim _x, _port]); } forEach (_raw splitString ",");
                };
                if ((count _lan) == 0) then { diag_log text format ["[EEM] dockInvite: no LAN address from server.addrs (%1)", _raw]; };
                _cache = [diag_tickTime, _url, _lan];
                uiNamespace setVariable ["EEM_dockAddrCache", _cache];
            };
            { _out pushBackUnique _x; } forEach (_cache select 2);
        };
        _out
    };
    // The tunnel or public address of the server the game is on, "" when it has none: this PC's
    // tunnel says nothing about a server elsewhere, and "Another server" kept in the hosting block
    // says nothing about this PC's. An invite naming the wrong one joins nobody.
    if (_mode == "share") exitWith {
        private _pub = missionNamespace getVariable ["EEM_shareUrl", ""];
        private _url = missionNamespace getVariable ["EEM_menuUrl", ""];
        private _st = uiNamespace getVariable ["EEM_hosting", createHashMap];
        if (!(_pub isEqualType "")) then { _pub = ""; };
        if (!(_url isEqualType "")) then { _url = ""; };
        if (!(_st isEqualType createHashMap)) then { _st = createHashMap; };
        private _here = (_url == "") || {(_url find "127.0.0.1") >= 0} || {(_url find "localhost") >= 0} || {_url isEqualTo _pub};
        private _lan = _st getOrDefault ["lan", []];
        if (_lan isEqualType []) then { { if ((_x isEqualType "") && {_x != ""} && {(_url find ("://" + _x)) >= 0}) then { _here = true; }; } forEach _lan; };
        private _there = (_pub isEqualTo (_st getOrDefault ["shared", ""])) && {!(_pub isEqualTo (_st getOrDefault ["turl", ""]))} && {!(_url isEqualTo _pub)};
        if (_here && {!_there}) exitWith { _pub };
        ""
    };
    if (_mode == "code") exitWith {
        private _jc = missionNamespace getVariable ["EEM_joinedCode", []];
        if (!(_a1 isEqualType "") || {_a1 == ""}) exitWith { "" };
        if (((missionNamespace getVariable ["EEM_joinCodeSid", ""]) isEqualTo _a1) && {(missionNamespace getVariable ["EEM_joinCode", ""]) isNotEqualTo ""}) exitWith { missionNamespace getVariable ["EEM_joinCode", ""] };
        if ((_jc isEqualType []) && {(count _jc) == 2} && {(_jc select 0) isEqualTo _a1} && {(_jc select 1) isEqualType ""}) exitWith { _jc select 1 };
        ""
    };
    if (_mode == "vis") exitWith {
        private _sv = missionNamespace getVariable ["EEM_sessVis", []];
        private _lb = uiNamespace getVariable ["EEM_codeDefaultLobby", []];
        private _v = "public";
        if ((_lb isEqualType []) && {(count _lb) > 1} && {(_lb select 0) isEqualTo _a1}) then { _v = _lb select 1; };
        if ((_sv isEqualType []) && {(count _sv) == 2} && {((_sv select 0) isEqualTo _a1) || {(_sv select 0) isEqualTo ""}}) then { _v = _sv select 1; };
        if (!(_v isEqualTo "private")) then { _v = "public"; };
        _v
    };
    if (_mode == "form") exitWith {
        private _f = "";
        private _all = ["addrs"] call EEM_fnc_dockInvite;
        private _cur = missionNamespace getVariable ["EEM_menuUrl", ""];
        private _pub = ["share"] call EEM_fnc_dockInvite;
        if (!(_cur isEqualType "")) then { _cur = ""; };
        private _loop = ((_cur find "127.0.0.1") >= 0) || {(_cur find "localhost") >= 0};
        private _hp = "";
        switch (_a1) do {
            case "code": { _f = ["code", call EEM_fnc_actSid] call EEM_fnc_dockInvite; };
            case "local": { if (_loop) then { _f = _cur; }; };
            case "lan": {
                { if ((_f == "") && {(_x select [0, 5]) == "ws://"} && {!(_x isEqualTo _pub)} && {(_x find "127.0.0.1") < 0}) then { _f = _x; }; } forEach _all;
            };
            case "net": {
                if (_pub != "") then { _f = _pub; };
                if ((_f == "") && {(_cur select [0, 6]) == "wss://"}) then { _f = _cur; };
            };
            case "ip": {
                _hp = ["form", "net"] call EEM_fnc_dockInvite;
                if (_hp == "") then { _hp = ["form", "lan"] call EEM_fnc_dockInvite; };
                if (_hp == "") then { _hp = ["form", "local"] call EEM_fnc_dockInvite; };
                // ws://host:port/path -> host:port (wss without a port is 443).
                if (_hp != "") then {
                    _hp = (_hp splitString "/") select 1;
                    if (((_hp find ":") < 0) && {((["form", "net"] call EEM_fnc_dockInvite) select [0, 6]) == "wss://"}) then { _hp = _hp + ":443"; };
                };
                _f = _hp;
            };
            default { diag_log text format ["[EEM] dockInvite: unknown form %1", _a1]; };
        };
        _f
    };
    if (_mode == "build") exitWith {
        private _code = _a1;
        private _sid = _a2;
        if (!(_code isEqualType "")) then { _code = ""; };
        if (!(_sid isEqualType "")) then { _sid = ""; };
        if ((_code == "") && {_sid == ""}) exitWith {
            diag_log "[EEM] dockInvite: build without a code or a session, no invite";
            ""
        };
        // i18n-keep: "code" / "session" are keywords the parser below reads in any language.
        private _what = format ["code %1", _code]; // i18n-keep
        if (_code == "") then { _what = format ["session %1", _sid]; }; // i18n-keep
        private _urls = ["addrs"] call EEM_fnc_dockInvite;
        private _srv = _urls joinString " ";
        if (_srv == "") then { _srv = "?"; };
        ["dock.invite.text", _srv, _what, worldName] call EEM_fnc_tr
    };
    if (_mode == "parse") exitWith {
        private _text = _a1;
        if (!(_text isEqualType "")) then { _text = ""; };
        private _res = createHashMapFromArray [["urls", []], ["code", ""], ["sid", ""], ["invite", ""]];
        private _words = _text splitString (toString [32, 9, 10, 13, 44, 59]);
        private _urls = [];
        private _web = [];
        private _w = "";
        private _lw = "";
        private _next = "";
        private _ch = -1;
        private _good = false;
        for "_i" from 0 to ((count _words) - 1) do {
            _w = _words select _i;
            // A trailing full stop belongs to the sentence, not to the address or the code.
            if (((count _w) > 1) && {(_w select [(count _w) - 1, 1]) == "."}) then { _w = _w select [0, (count _w) - 1]; };
            _lw = toLower _w;
            if (((_lw select [0, 5]) == "ws://") || {(_lw select [0, 6]) == "wss://"}) then { _urls pushBackUnique ([_w] call EEM_fnc_urlNormal); };
            // The same address as a browser writes it, kept only when the line has no ws(s):// one.
            if (((_lw select [0, 7]) == "http://") || {(_lw select [0, 8]) == "https://"}) then { _web pushBackUnique ([_w] call EEM_fnc_urlNormal); };
            // An invite to a session that lets in listed people only (fn_allow): eeml_ and 64 hex
            // digits, found by its shape wherever it stands in the text. The first one counts.
            if (((_res get "invite") == "") && {(_lw select [0, 5]) == "eeml_"} && {["shape", _lw] call EEM_fnc_allow}) then { _res set ["invite", _lw]; };
            _next = "";
            if (_i < ((count _words) - 1)) then { _next = _words select (_i + 1); };
            if (((count _next) > 1) && {(_next select [(count _next) - 1, 1]) == "."}) then { _next = _next select [0, (count _next) - 1]; };
            // First match only, and only a word starting with a letter or digit: the invite's own
            // "EEM panel > Session > Join by invite" must not become a session id.
            _ch = -1;
            if (_next != "") then { _ch = (toArray _next) select 0; };
            _good = ((_ch >= 48) && {_ch <= 57}) || {(_ch >= 65) && {_ch <= 90}} || {(_ch >= 97) && {_ch <= 122}};
            if ((_lw in ["code", "code:"]) && {_good} && {(_res get "code") == ""}) then { _res set ["code", _next]; };
            if ((_lw in ["session", "session:"]) && {_good} && {(_res get "sid") == ""}) then { _res set ["sid", _next]; };
        };
        // Just a code: one word that is not an address.
        if ((count _urls) == 0) then { _urls = _web; };
        if (((count _words) == 1) && {(count _urls) == 0}) then {
            _w = _words select 0;
            if (((_w find "/") < 0) && {(_w find ":") < 0} && {(_res get "invite") == ""}) then { _res set ["code", _w]; };
        };
        _res set ["urls", _urls];
        _res
    };
    diag_log text format ["[EEM] dockInvite: unknown mode %1", _mode];
    ""
