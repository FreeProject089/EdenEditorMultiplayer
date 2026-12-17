    // Diagnostics commands for the command line (docs/dev/diagnostics.md, "Commands").
    //   [["perf", "start", "45"]] call EEM_fnc_diagCmd  ->  reply text, in EEM_lang (cmd.diag.*)
    //   perf start [seconds] | perf stop | perf status | log debug on | log debug off | log status
    // "log debug" switches SQF debug lines and the extension's traffic log (debug: one line per frame).
    if ((count _this) < 1) exitWith { diag_log "[EEM] warn diag cmd-needs-words"; (["cmd.diag.usage"] call EEM_fnc_tr) };
    private _w = _this select 0;
    private _a = "";
    private _b = "";
    private _c = "";
    private _n = 0;
    private _s = [];
    if (!(_w isEqualType [])) then { _w = []; };
    if ((count _w) > 0) then { _a = toLower (_w select 0); };
    if ((count _w) > 1) then { _b = toLower (_w select 1); };
    if ((count _w) > 2) then { _c = toLower (_w select 2); };
    if ((_a == "perf") && {_b == "start"}) exitWith {
        _n = 30;
        if (_c != "") then { _n = parseNumber _c; };
        _n = ["start", _n] call EEM_fnc_perfCapture;
        diag_log text format ["[EEM] info diag cmd perf-start sec=%1", _n];
        [(["cmd.diag.perfStart", _n] call EEM_fnc_tr), (["cmd.diag.perfBusy"] call EEM_fnc_tr)] select (_n == 0)
    };
    if ((_a == "perf") && {_b == "stop"}) exitWith {
        _n = ["stop"] call EEM_fnc_perfCapture;
        ["cmd.diag.perfStop", _n] call EEM_fnc_tr
    };
    if ((_a == "perf") && {_b == "status"}) exitWith {
        _s = ["status"] call EEM_fnc_perfCapture;
        ["cmd.diag.perfStatus", _s select 0, _s select 1, _s select 2] call EEM_fnc_tr
    };
    if ((_a == "log") && {_b == "debug"} && {_c in ["on", "off"]}) exitWith {
        uiNamespace setVariable ["EEM_logDebug", _c == "on"];
        "EEM" callExtension ["log.level", [["info", "debug"] select (_c == "on")]];
        diag_log text format ["[EEM] info diag cmd log-debug state=%1", _c];
        ["cmd.diag.logSet", _c] call EEM_fnc_tr
    };
    if ((_a == "log") && {_b == "status"}) exitWith {
        ["cmd.diag.logStatus", ["off", "on"] select ((uiNamespace getVariable ["EEM_logDebug", false]) isEqualTo true), count (uiNamespace getVariable ["EEM_errRing", createHashMap])] call EEM_fnc_tr
    };
    diag_log text format ["[EEM] info diag cmd unknown words=%1", _w];
    ["cmd.diag.usage"] call EEM_fnc_tr
