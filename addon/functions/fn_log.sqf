    // The one SQF log path (docs/dev/diagnostics.md, "Log lines").
    //   [level, component, message, [key, value, key, value, ...]] call EEM_fnc_log  ->  true when the RPT line was written
    // level: error, warn, info, debug, perf. RPT line: [EEM] <level> <component> <message> key=value ...
    // A value with a space is quoted; the values of private keys (password, token, code, ticket,
    // name, secret, invite, idToken, pass, link) and any value holding a server key (eemp_, eemid_,
    // eema_, eemi_, eeml_, #pass=) are written as <omitted>.
    // At most EEM_logBurst (5) lines per minute per component + message; the others are counted and
    // summed up as "[EEM] info log repeated key=<component>/<message> n=<count>". An error or a warning
    // always reaches the counters and the error ring (uiNamespace EEM_errRing, kept across a preview),
    // even when its RPT line is held back.
    // Debug lines need EEM_logDebug (["log", "debug", "on"] call EEM_fnc_diagCmd). Test it at the call
    // site as well on a hot path, so the arguments are not built for nothing.
    if ((count _this) < 3) exitWith { diag_log text format ["[EEM] warn log bad-call args=%1", count _this]; false };
    private _lvl = _this select 0;
    private _comp = _this select 1;
    private _msg = _this select 2;
    private _kv = [];
    private _now = diag_tickTime;
    private _key = "";
    private _line = "";
    private _ctx = "";
    private _k = "";
    private _v = "";
    private _i = 0;
    private _cnt = createHashMap;
    private _rate = createHashMap;
    private _r = [];
    private _out = true;
    private _ring = createHashMap;
    private _e = [];
    private _st = [];
    private _hms = "";
    private _oldK = "";
    private _oldT = 0;
    private _seq = 0;
    if ((count _this) > 3) then { _kv = _this select 3; };
    if (!(_kv isEqualType [])) then { _kv = []; };
    if ((_lvl isEqualTo "debug") && {!((uiNamespace getVariable ["EEM_logDebug", false]) isEqualTo true)}) exitWith { false };
    _key = format ["%1/%2", _comp, _msg];
    _cnt = uiNamespace getVariable ["EEM_logCounts", createHashMap];
    _cnt set [_lvl, (_cnt getOrDefault [_lvl, 0]) + 1];
    uiNamespace setVariable ["EEM_logCounts", _cnt];
    // key=value pairs; a quote or a line break inside a value would break the line for its readers.
    while { (_i + 1) < (count _kv) } do {
        _k = _kv select _i;
        _v = _kv select (_i + 1);
        if (!(_k isEqualType "")) then { _k = str _k; };
        if (!(_v isEqualType "")) then { _v = str _v; };
        if ((toLower _k) in ["password", "token", "code", "ticket", "name", "secret", "invite", "idtoken", "pass", "link"]) then { _v = "<omitted>"; };
        // The server's keys (console pass eemp_, identity eemid_, account eema_, invite eemi_, list
        // invite eeml_) and a
        // console link carrying one are omitted whatever key they were filed under: a key name is
        // one typo away from leaking, the value's own shape is not.
        if (((toLower _v) find "eemp_") >= 0 || {((toLower _v) find "eemid_") >= 0} || {((toLower _v) find "eema_") >= 0} || {((toLower _v) find "eemi_") >= 0} || {((toLower _v) find "eeml_") >= 0} || {(_v find "#pass=") >= 0}) then { _v = "<omitted>"; };
        if ((count _v) > 200) then { _v = (_v select [0, 200]) + "..."; };
        _v = toString ((toArray _v) apply { [_x, 39] select (_x == 34) });
        _v = toString ((toArray _v) apply { [_x, 32] select (_x < 32) });
        if ((_v == "") || {(_v find " ") >= 0}) then { _v = format ["""%1""", _v]; };
        _ctx = _ctx + format [" %1=%2", _k, _v];
        _i = _i + 2;
    };
    _line = format ["[EEM] %1 %2 %3%4", _lvl, _comp, _msg, _ctx];
    // Rate limit: window of 60 s per key; the summary of a closed window comes with the key's next
    // line, or from the minute summary of fn_perfFrame when the key falls silent.
    _rate = uiNamespace getVariable ["EEM_logRate", createHashMap];
    _r = _rate getOrDefault [_key, [_now, 0, 0]];
    if ((_now - (_r select 0)) >= 60) then {
        if ((_r select 2) > 0) then { diag_log text format ["[EEM] info log repeated key=""%1"" n=%2 window=%3", _key, _r select 2, round (_now - (_r select 0))]; };
        _r = [_now, 0, 0];
    };
    _r set [1, (_r select 1) + 1];
    _out = (_r select 1) <= (missionNamespace getVariable ["EEM_logBurst", 5]);
    if (!_out) then { _r set [2, (_r select 2) + 1]; };
    _rate set [_key, _r];
    if ((count _rate) > 400) then { _rate = createHashMap; diag_log "[EEM] warn log rate-table-reset keys=400"; };
    uiNamespace setVariable ["EEM_logRate", _rate];
    // Error ring: one row per key (count, first and last time, last context), 40 keys at most.
    if (_lvl in ["error", "warn"]) then {
        _ring = uiNamespace getVariable ["EEM_errRing", createHashMap];
        _st = systemTime;
        _hms = format ["%1:%2:%3", ((str (100 + (_st select 3))) select [1, 2]), ((str (100 + (_st select 4))) select [1, 2]), ((str (100 + (_st select 5))) select [1, 2])];
        _e = _ring getOrDefault [_key, []];
        // [7] is a sequence number, not a time: several lines in one frame share their diag_tickTime.
        _seq = (uiNamespace getVariable ["EEM_logSeq", 0]) + 1;
        uiNamespace setVariable ["EEM_logSeq", _seq];
        if ((count _e) == 0) then { _e = [_lvl, _comp, _msg, _hms, _hms, 0, "", _seq]; };
        _e set [4, _hms];
        _e set [5, (_e select 5) + 1];
        _e set [6, _ctx];
        _e set [7, _seq];
        _ring set [_key, _e];
        if ((count _ring) > 40) then {
            _oldK = "";
            _oldT = _seq + 1;
            { if (((_y select 7) < _oldT) && {_x != _key}) then { _oldT = _y select 7; _oldK = _x; }; } forEach _ring;
            _ring deleteAt _oldK;
        };
        uiNamespace setVariable ["EEM_errRing", _ring];
    };
    if (_out) then {
        diag_log text _line;
        // The autotest reads back the exact lines that reached the RPT (AT387: no secret in them).
        // Off unless a case sets the array; 50 lines at most, so a forgotten tap costs nothing.
        private _tap = uiNamespace getVariable ["EEM_logTap", 0];
        if ((_tap isEqualType []) && {(count _tap) < 50}) then { _tap pushBack _line; };
    };
    _out
