    // Pure: a server address cleaned of what is not part of it.
    //   [url] call EEM_fnc_urlNormal  ->  url (trimmed), "" for anything that is not a string
    // Drops the paths of EEM's own HTTP routes (/v1/..., /health, /admin...) that an old launcher
    // stored with the address (wss://<tunnel>/v1/health on 2026-12-14: 30 failed connects), and a
    // trailing slash. Any other path is kept: a server behind a reverse proxy can live under one.
    params [["_u", ""]];
    if (!(_u isEqualType "")) exitWith { "" };
    _u = trim _u;
    private _s = _u find "://";
    if (_s < 0) exitWith { _u };
    private _rest = _u select [_s + 3];
    private _slash = _rest find "/";
    if (_slash < 0) exitWith { _u };
    private _base = (_u select [0, _s + 3]) + (_rest select [0, _slash]);
    private _path = toLower (_rest select [_slash]);
    private _cut = (_path in ["/", "/health", "/admin", "/admin/"]) || {(_path select [0, 4]) == "/v1/"} || {_path == "/v1"} || {(_path select [0, 7]) == "/admin/"};
    if (_cut) exitWith { _base };
    if ((_path select [(count _path) - 1, 1]) == "/") exitWith { _u select [0, (count _u) - 1] };
    _u
