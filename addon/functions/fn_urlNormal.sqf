    // Pure: a server address as the game dials it, however it was written.
    //   [url] call EEM_fnc_urlNormal  ->  "ws(s)://host[:port][/prefix]", "" for anything that is not a string
    // Drops what is not part of it: spaces around, EEM's own routes a browser tab or an old launcher
    // left on it (/v1/..., /health, /admin; wss://<tunnel>/v1/health on 2026-12-14: 30 failed
    // connects), a query, a trailing slash, the scheme's own port. http(s):// becomes ws(s)://, and
    // host:port alone gets ws://. Any other path is kept: a server behind a reverse proxy can live
    // under one. The app's twin is url::server_ws (app-native/src/core/url.rs): same rows in AT115.
    params [["_u", ""]];
    if (!(_u isEqualType "")) exitWith { "" };
    _u = trim _u;
    if (_u == "") exitWith { "" };
    private _s = _u find "://";
    private _scheme = "ws";
    if (_s >= 0) then { _scheme = toLower (_u select [0, _s]); };
    if (_scheme == "http") then { _scheme = "ws"; };
    if (_scheme == "https") then { _scheme = "wss"; };
    // Another scheme (ftp://...) is not an address: handed back as it is, fn_urlValid refuses it.
    if (!(_scheme in ["ws", "wss"])) exitWith { _u };
    private _rest = _u;
    if (_s >= 0) then { _rest = _u select [_s + 3]; };
    // A word alone is no address (a wrong paste must not become ws://word).
    if ((_s < 0) && {(_rest find ".") < 0} && {(_rest find ":") < 0} && {(toLower _rest) != "localhost"}) exitWith { _u };
    private _cut = -1;
    { _cut = _rest find _x; if (_cut >= 0) then { _rest = _rest select [0, _cut]; }; } forEach ["#", "?"];
    private _host = _rest;
    private _path = "";
    private _slash = _rest find "/";
    if (_slash >= 0) then {
        _host = _rest select [0, _slash];
        _path = _rest select [_slash];
    };
    _host = toLower _host;
    { _cut = ((toLower _path) + "/") find _x; if (_cut >= 0) then { _path = _path select [0, _cut]; }; } forEach ["/v1/", "/health/", "/admin/"];
    while { ((count _path) > 0) && {(_path select [(count _path) - 1, 1]) == "/"} } do { _path = _path select [0, (count _path) - 1]; };
    // The port the scheme implies says nothing: wss://x:443 and wss://x are one server.
    private _own = [":80", ":443"] select (_scheme == "wss");
    private _n = (count _host) - (count _own);
    if ((_n > 0) && {(_host select [_n]) == _own}) then { _host = _host select [0, _n]; };
    // The game's socket takes IPv4 or a name: every spelling of this PC is 127.0.0.1.
    { if ((_host == _x) || {(_host find (_x + ":")) == 0}) then { _host = "127.0.0.1" + (_host select [count _x]); }; } forEach ["localhost", "[::1]"];
    _scheme + "://" + _host + _path
