    // Performance capture: one row per second from the frame pump (fn_perfFrame) for a while.
    //   ["start", seconds] call EEM_fnc_perfCapture  ->  seconds actually used (5 to 60, default 30), 0 if already running
    //   ["stop"] call EEM_fnc_perfCapture            ->  rows kept
    //   ["status"] call EEM_fnc_perfCapture          ->  [running, seconds left, rows so far]
    // Rows go to the RPT ("[EEM] perf capture t=..."), and to uiNamespace EEM_perfCapLast for the report.
    if ((count _this) < 1) exitWith { diag_log "[EEM] warn perf capture-needs-mode"; 0 };
    private _m = _this select 0;
    private _cap = uiNamespace getVariable ["EEM_perfCap", []];
    private _sec = 30;
    private _now = diag_tickTime;
    private _cnt = createHashMap;
    if ((_m == "status") && {(count _cap) == 0}) exitWith { [false, 0, count (uiNamespace getVariable ["EEM_perfCapLast", []])] };
    if (_m == "status") exitWith { [true, round (((_cap select 5) - _now) max 0), count (_cap select 6)] };
    if ((_m == "stop") && {(count _cap) == 0}) exitWith { diag_log "[EEM] info perf capture-stop nothing-running"; 0 };
    if (_m == "stop") exitWith {
        uiNamespace setVariable ["EEM_perfCapLast", _cap select 6];
        uiNamespace setVariable ["EEM_perfCap", []];
        diag_log text format ["[EEM] perf capture stopped rows=%1", count (_cap select 6)];
        count (_cap select 6)
    };
    if (_m != "start") exitWith { diag_log text format ["[EEM] warn perf capture-unknown-mode mode=%1", _m]; 0 };
    if ((count _cap) > 0) exitWith { diag_log "[EEM] info perf capture-start already-running"; 0 };
    if (((count _this) > 1) && {(_this select 1) isEqualType 0}) then { _sec = _this select 1; };
    _sec = round ((_sec max 5) min 60);
    _cnt = uiNamespace getVariable ["EEM_diagCounts", createHashMap];
    // [secondStart, frames, sumMs, maxMs, worstStep, endT, rows, opsIn, opsOut, startT]
    uiNamespace setVariable ["EEM_perfCap", [_now, 0, 0, 0, "", _now + _sec, [], _cnt getOrDefault ["op.in", 0], _cnt getOrDefault ["op.out", 0], _now]];
    diag_log text format ["[EEM] perf capture start sec=%1", _sec];
    _sec
