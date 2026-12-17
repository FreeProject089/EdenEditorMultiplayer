    // Autotest cases AT280-AT289: the log path, the counters, the frame pump measure, the capture,
    // the report parts (docs/dev/diagnostics.md).
    // Called unscheduled from fn_atCoverage (isNil): the frame pump must not add a frame to the
    // window between a synthetic frame and its check. Every uiNamespace value touched is put back.
    private _keys = ["EEM_logCounts", "EEM_logRate", "EEM_errRing", "EEM_diagCounts", "EEM_logDebug", "EEM_perfWin", "EEM_perfCap", "EEM_perfCapLast", "EEM_perfHist", "EEM_perfSteps", "EEM_perfSpans"];
    private _saved = _keys apply { [uiNamespace getVariable _x] };
    private _svBurst = missionNamespace getVariable ["EEM_logBurst", 5];
    private _svWin = missionNamespace getVariable ["EEM_perfWindowSec", 60];
    private _ring = createHashMap;
    private _row = [];
    private _r = false;
    private _outs = [];
    private _w = [];
    private _t = 0;
    private _h = [];
    private _s = [];
    private _n = 0;
    private _parts = [];
    private _txt = "";
    private _plan = [];
    private _ext = [];
    { uiNamespace setVariable [_x, nil]; } forEach _keys;
    missionNamespace setVariable ["EEM_logBurst", 5];

    // AT280 - one line: level, component, message, key=value; a value with a space is quoted, a
    // private key is never written; the error ring keeps the context and the count.
    _r = ["error", "attest", "probe one", ["k", "a b", "password", "hunter2", "n", 3]] call EEM_fnc_log;
    _ring = uiNamespace getVariable ["EEM_errRing", createHashMap];
    _row = _ring getOrDefault ["attest/probe one", []];
    _txt = "";
    if ((count _row) > 6) then { _txt = _row select 6; };
    ["AT280.logLine", _r && {(_txt find "k=""a b""") >= 0} && {(_txt find "password=<omitted>") >= 0} && {(_txt find "hunter2") < 0} && {((uiNamespace getVariable ["EEM_logCounts", createHashMap]) getOrDefault ["error", 0]) == 1}, format ["written=%1 ctx=%2", _r, _txt]] call EEM_fnc_atCheck;

    // AT281 - the 6th to 8th line of a key within a minute stay out of the RPT, but the ring counts all 8.
    _outs = [];
    for "_i" from 1 to 8 do { _outs pushBack (["warn", "attest", "burst", ["i", _i]] call EEM_fnc_log); };
    _row = (uiNamespace getVariable ["EEM_errRing", createHashMap]) getOrDefault ["attest/burst", []];
    _w = (uiNamespace getVariable ["EEM_logRate", createHashMap]) getOrDefault ["attest/burst", [0, 0, 0]];
    ["AT281.rateLimit", ((_outs select { _x }) isEqualTo [true, true, true, true, true]) && {(_outs select 7) isEqualTo false} && {((_row param [5, 0]) == 8)} && {(_w select 2) == 3}, format ["written=%1 ringCount=%2 held=%3", _outs, _row param [5, 0], _w select 2]] call EEM_fnc_atCheck;

    // AT282 - debug lines only when switched on (the command line switch).
    _r = ["debug", "attest", "dbg"] call EEM_fnc_log;
    _n = (uiNamespace getVariable ["EEM_logCounts", createHashMap]) getOrDefault ["debug", 0];
    _txt = [["log", "debug", "on"]] call EEM_fnc_diagCmd;
    _outs = [_r, _n, ["debug", "attest", "dbg"] call EEM_fnc_log];
    [["log", "debug", "off"]] call EEM_fnc_diagCmd;
    ["AT282.debugGate", (_outs isEqualTo [false, 0, true]) && {!((uiNamespace getVariable ["EEM_logDebug", false]) isEqualTo true)}, format ["off/count/on=%1 reply=%2", _outs, _txt]] call EEM_fnc_atCheck;

    // AT283 - the ring holds 40 keys; the oldest goes first.
    for "_i" from 1 to 45 do { ["error", "attest", format ["key %1", _i]] call EEM_fnc_log; };
    _ring = uiNamespace getVariable ["EEM_errRing", createHashMap];
    ["AT283.ringCap", ((count _ring) == 40) && {"attest/key 45" in _ring} && {!("attest/probe one" in _ring)}, format ["keys=%1", count _ring]] call EEM_fnc_atCheck;

    // AT284 - counters by group and reason.
    ["refuse", "attest-code"] call EEM_fnc_diagCount;
    _n = ["refuse", "attest-code", 2] call EEM_fnc_diagCount;
    ["AT284.counters", (_n == 3) && {((uiNamespace getVariable ["EEM_diagCounts", createHashMap]) getOrDefault ["refuse.attest-code", 0]) == 3}, format ["n=%1", _n]] call EEM_fnc_atCheck;

    // AT285 - a synthetic 18 ms frame whose second step took 16 ms: counted over 4/8/16, that step
    // named worst; a forced window end writes the summary row.
    missionNamespace setVariable ["EEM_perfWindowSec", 1e6];
    uiNamespace setVariable ["EEM_perfWin", nil];
    _t = diag_tickTime;
    [_t, _t + 0.002, _t + 0.018] call EEM_fnc_perfFrame;
    // A copy: the next frame changes the window array in place.
    _w = +(uiNamespace getVariable ["EEM_perfWin", []]);
    missionNamespace setVariable ["EEM_perfWindowSec", 0];
    [_t + 0.02, _t + 0.0201] call EEM_fnc_perfFrame;
    _h = uiNamespace getVariable ["EEM_perfHist", []];
    _row = [];
    if ((count _h) > 0) then { _row = [(_h select 0) getOrDefault ["over16", -1], (_h select 0) getOrDefault ["worst", ""], (_h select 0) getOrDefault ["frames", -1]]; };
    ["AT285.frameMeasure", ((_w param [1, 0]) == 1) && {(_w param [6, 0]) == 1} && {(_w param [7, ""]) == "mission"} && {_row isEqualTo [1, "mission", 2]}, format ["window=%1 summary=%2", _w select [0, 9], _row]] call EEM_fnc_atCheck;
    missionNamespace setVariable ["EEM_perfWindowSec", 1e6];

    // AT286 - a capture: one row per second of frames, then it stops by itself. The ops columns
    // count only the ops of that second: 700 in and 300 out before the start, 2 in and 1 out
    // during the first second (the start once read "ops.in", a counter nobody writes, so the
    // first row carried the whole session's 702).
    ["op", "in", 700] call EEM_fnc_diagCount;
    ["op", "out", 300] call EEM_fnc_diagCount;
    _n = ["start", 5] call EEM_fnc_perfCapture;
    _s = ["status"] call EEM_fnc_perfCapture;
    ["op", "in", 2] call EEM_fnc_diagCount;
    ["op", "out", 1] call EEM_fnc_diagCount;
    _t = diag_tickTime;
    [_t + 1.2, _t + 1.21] call EEM_fnc_perfFrame;
    [_t + 6, _t + 6.001] call EEM_fnc_perfFrame;
    _h = ["status"] call EEM_fnc_perfCapture;
    _row = (uiNamespace getVariable ["EEM_perfCapLast", []]) param [0, []];
    ["AT286.capture", (_n == 5) && {(_s select 0) isEqualTo true} && {(_h select 0) isEqualTo false} && {(_h select 2) >= 2} && {(_row param [8, -1]) == 2} && {(_row param [9, -1]) == 1}, format ["start=%1 during=%2 after=%3 first row=%4", _n, _s, _h, _row]] call EEM_fnc_atCheck;

    // AT287 - JSON text: a quote and a backslash escaped, numbers and booleans bare.
    _txt = [createHashMapFromArray [["a", ["x""y\z", 1, true]]]] call EEM_fnc_diagJson;
    ["AT287.json", _txt isEqualTo (toString [123, 34, 97, 34, 58, 91, 34, 120, 92, 34, 121, 92, 92, 122, 34, 44, 49, 44, 116, 114, 117, 101, 93, 125]), _txt] call EEM_fnc_atCheck;

    // AT288 - the report parts: the seven names, each JSON text, no session id in the state.
    _parts = ["parts"] call EEM_fnc_diagState;
    _txt = "";
    { if (((_x select 1) select [0, 1]) in ["{", "["]) then { _txt = _txt + (_x select 0) + " "; }; } forEach _parts;
    ["AT288.reportParts", (_txt == "state errors counters perf unsynced mods extension ") && {(((_parts select 0) select 1) find "sessionId") < 0}, _txt] call EEM_fnc_atCheck;

    // AT289 - the plan through the extension: rows of [path, bytes, note, taken]; nothing written.
    _ext = "EEM" callExtension ["report.dir", []];
    if (!((_ext isEqualType []) && {(count _ext) > 0} && {((_ext select 0) find "EEM") >= 0})) then {
        ["AT289.reportPlan", false, "report.dir did not answer", "the EEM extension is not loaded"] call EEM_fnc_atCheck;
    } else {
        _plan = ["plan", createHashMap] call EEM_fnc_report;
        ["AT289.reportPlan", ((count _plan) > 0) && {(_plan findIf { (count _x) != 4 }) < 0} && {(["caps"] call EEM_fnc_report) isEqualTo ["dumps", "mission", "perf"]}, format ["rows=%1 first=%2", count _plan, _plan param [0, []]]] call EEM_fnc_atCheck;
    };

    { uiNamespace setVariable [_x, (_saved select _forEachIndex) select 0]; } forEach _keys;
    missionNamespace setVariable ["EEM_logBurst", _svBurst];
    missionNamespace setVariable ["EEM_perfWindowSec", _svWin];
    if ((uiNamespace getVariable ["EEM_logDebug", false]) isEqualTo true) then { "EEM" callExtension ["log.level", ["debug"]]; };
    true
