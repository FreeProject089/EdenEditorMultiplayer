    // Pure: the server addresses a Connect tries, in order. No UI, no engine reads.
    //   [primary, localServerUrl] call EEM_fnc_dockUrlCandidates  ->  ["ws://...", ...]
    // primary         the effective address (fn_serverUrl: intent, saved address, mission, default)
    // localServerUrl  the server this game started (extension server.status), "" when none
    // A remote address is tried alone: a wrong guess there would join someone else's server.
    // A loopback address can be stale (the EEM app hosts on 8091, the game's own server on the
    // first free port from 8090), so the server this game runs and both local defaults follow it.
    if ((count _this) < 2) exitWith { diag_log "[EEM] dockUrlCandidates: needs [primary, localServerUrl]"; [] };
    private _p = _this select 0;
    private _l = _this select 1;
    if (!(_p isEqualType "")) then { _p = ""; };
    if (!(_l isEqualType "")) then { _l = ""; };
    private _out = [];
    if (_p != "") then { _out pushBack _p; };
    private _lp = toLower _p;
    private _loop = (_p == "") || {(_lp find "://127.0.0.1") >= 0} || {(_lp find "://localhost") >= 0};
    if (_loop) then {
        if (_l != "") then { _out pushBackUnique _l; };
        _out pushBackUnique "ws://127.0.0.1:8090";
        _out pushBackUnique "ws://127.0.0.1:8091";
    };
    _out
