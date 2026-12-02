    // The invite line a host sends and a friend pastes in "Join by invite".
    //   ["addrs"] call EEM_fnc_dockInvite               -> ["ws://192.168.1.20:8090", ...] addresses to share
    //   ["build", code, sid] call EEM_fnc_dockInvite    -> invite text, "" when there is nothing to join
    //   ["parse", text] call EEM_fnc_dockInvite         -> HashMap {urls:[...], code, sid}
    // A loopback server cannot be shared, so it is replaced by this PC's LAN addresses (extension
    // server.addrs). EEM_shareUrl, when someone sets it (tunnel / public address), comes first.
    params [["_mode", "", [""]], ["_a1", ""], ["_a2", ""]];
    if (_mode == "addrs") exitWith {
        private _out = [];
        private _pub = missionNamespace getVariable ["EEM_shareUrl", ""];
        if ((_pub isEqualType "") && {_pub != ""}) then { _out pushBack _pub; };
        private _url = missionNamespace getVariable ["EEM_menuUrl", ""];
        if (!(_url isEqualType "")) then { _url = ""; };
        private _loop = ((_url find "127.0.0.1") >= 0) || {(_url find "localhost") >= 0};
        if ((_url != "") && {!_loop}) then { _out pushBack _url; };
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
                    { _lan pushBack (format ["ws://%1:%2", _x, _port]); } forEach (_raw splitString ",");
                };
                if ((count _lan) == 0) then { diag_log text format ["[EEM] dockInvite: no LAN address from server.addrs (%1)", _raw]; };
                _cache = [diag_tickTime, _url, _lan];
                uiNamespace setVariable ["EEM_dockAddrCache", _cache];
            };
            _out append (_cache select 2);
        };
        _out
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
        private _res = createHashMapFromArray [["urls", []], ["code", ""], ["sid", ""]];
        private _words = _text splitString (toString [32, 9, 10, 13, 44, 59]);
        private _urls = [];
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
            if (((_lw select [0, 5]) == "ws://") || {(_lw select [0, 6]) == "wss://"}) then { _urls pushBackUnique _w; };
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
        if (((count _words) == 1) && {(count _urls) == 0}) then {
            _w = _words select 0;
            if (((_w find "/") < 0) && {(_w find ":") < 0}) then { _res set ["code", _w]; };
        };
        _res set ["urls", _urls];
        _res
    };
    diag_log text format ["[EEM] dockInvite: unknown mode %1", _mode];
    ""
