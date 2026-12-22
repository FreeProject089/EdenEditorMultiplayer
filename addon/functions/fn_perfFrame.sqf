    // Frame pump cost (docs/dev/diagnostics.md, "Performance"). fn_pump hands over one diag_tickTime
    // per step boundary:
    //   [start, after step 1, ..., after the last step] call EEM_fnc_perfFrame  ->  true
    //   per frame: total time, frames over 4 / 8 / 16 ms, the worst step of the worst frame; per-step
    //   sums only for frames of 1 ms or more (or during a capture), to keep the common frame cheap.
    //   once a minute: "[EEM] perf pump window ..." and "[EEM] perf pump steps ..." lines.
    //   during a capture (fn_perfCapture): one "[EEM] perf capture ..." row per second.
    // SQF numbers are 32-bit floats: diag_tickTime moves in steps of 2^(e-23) s, about 0.24 ms after
    // one hour of uptime and 1 ms after four. The window line says res= (that step, in ms); a step
    // time below it reads as 0.
    if ((count _this) < 2) exitWith { diag_log text format ["[EEM] warn perf frame-bad-stamps n=%1", count _this]; false };
    private _names = ["capture", "mission", "bridge", "poll", "drain", "terrain", "watch", "presence", "live", "follow", "liveSweep", "activity", "groups", "missing", "unsynced", "preview", "launch", "hosting"];
    private _in = diag_tickTime;
    private _t0 = _this select 0;
    private _t1 = _this select ((count _this) - 1);
    private _ms = (_t1 - _t0) * 1000;
    private _w = uiNamespace getVariable ["EEM_perfWin", []];
    private _cap = uiNamespace getVariable ["EEM_perfCap", []];
    private _capOn = (count _cap) > 0;
    private _rows = [];
    private _row = [];
    private _d = 0;
    private _fmax = -1;
    private _fstep = 0;
    private _cnt = createHashMap;
    private _oi = 0;
    private _oo = 0;
    private _res = 0;
    private _txt = "";
    private _hist = [];
    private _sum = createHashMap;
    private _spans = createHashMap;
    private _rate = createHashMap;
    private _gone = [];
    private _ext = [];
    private _q = 0;
    private _ib = 0;
    private _ents = 0;
    private _st = [];
    private _steps = createHashMap;
    private _acc = [];
    if ((count _w) == 0) then {
        _cnt = uiNamespace getVariable ["EEM_diagCounts", createHashMap];
        _w = [_t0, 0, 0, 0, 0, 0, 0, "", 0, [], 0, _cnt getOrDefault ["op.in", 0], _cnt getOrDefault ["op.out", 0]];
    };
    // [start, frames, sumMs, maxMs, over4, over8, over16, worstStep, worstStepMs, stepRows, selfMs, opsIn0, opsOut0]
    _w set [1, (_w select 1) + 1];
    _w set [2, (_w select 2) + _ms];
    if (_ms > 4) then { _w set [4, (_w select 4) + 1]; };
    if (_ms > 8) then { _w set [5, (_w select 5) + 1]; };
    if (_ms > 16) then { _w set [6, (_w select 6) + 1]; };
    if ((_ms >= 1) || _capOn) then {
        _rows = _w select 9;
        if ((count _rows) == 0) then { { _rows pushBack [0, 0, 0]; } forEach _names; };
        for "_i" from 1 to (((count _this) - 1) min (count _names)) do {
            _d = ((_this select _i) - (_this select (_i - 1))) * 1000;
            _row = _rows select (_i - 1);
            _row set [0, (_row select 0) + _d];
            if (_d > (_row select 1)) then { _row set [1, _d]; };
            _row set [2, (_row select 2) + 1];
            if (_d > _fmax) then { _fmax = _d; _fstep = _i - 1; };
        };
    };
    if (_ms > (_w select 3)) then {
        _w set [3, _ms];
        if (_fmax >= 0) then { _w set [7, _names select _fstep]; _w set [8, _fmax]; };
    };
    // Capture rows: [secondStart, frames, sumMs, maxMs, worstStep, endT, rows, opsIn, opsOut, startT]
    if (_capOn) then {
        _cap set [1, (_cap select 1) + 1];
        _cap set [2, (_cap select 2) + _ms];
        if (_ms > (_cap select 3)) then {
            _cap set [3, _ms];
            if (_fmax >= 0) then { _cap set [4, _names select _fstep]; };
        };
        if ((_t1 - (_cap select 0)) >= 1) then {
            _cnt = uiNamespace getVariable ["EEM_diagCounts", createHashMap];
            _oi = _cnt getOrDefault ["op.in", 0];
            _oo = _cnt getOrDefault ["op.out", 0];
            _ib = count (missionNamespace getVariable ["EEM_inbox", []]);
            _q = count (missionNamespace getVariable ["EEM_applyQueue", []]);
            _row = [round (_t1 - (_cap select 9)), _cap select 1, (round (((_cap select 2) / ((_cap select 1) max 1)) * 100)) / 100, (round ((_cap select 3) * 100)) / 100, round diag_fps, round diag_fpsMin, _ib, _q, _oi - (_cap select 7), _oo - (_cap select 8), _cap select 4];
            (_cap select 6) pushBack _row;
            diag_log text format ["[EEM] perf capture t=%1 frames=%2 avgMs=%3 maxMs=%4 fps=%5 fpsMin=%6 inbox=%7 queue=%8 opsIn=%9 opsOut=%10 worst=%11", _row select 0, _row select 1, _row select 2, _row select 3, _row select 4, _row select 5, _row select 6, _row select 7, _row select 8, _row select 9, _row select 10];
            _cap set [0, _t1];
            _cap set [1, 0];
            _cap set [2, 0];
            _cap set [3, 0];
            _cap set [4, ""];
            _cap set [7, _oi];
            _cap set [8, _oo];
        };
        if (_t1 >= (_cap select 5)) then {
            diag_log text format ["[EEM] perf capture done rows=%1", count (_cap select 6)];
            uiNamespace setVariable ["EEM_perfCapLast", _cap select 6];
            uiNamespace setVariable ["EEM_perfCap", []];
        };
    };
    // Minute summary.
    if ((_t1 - (_w select 0)) >= (missionNamespace getVariable ["EEM_perfWindowSec", 60])) then {
        _cnt = uiNamespace getVariable ["EEM_diagCounts", createHashMap];
        _oi = (_cnt getOrDefault ["op.in", 0]) - (_w select 11);
        _oo = (_cnt getOrDefault ["op.out", 0]) - (_w select 12);
        _res = (2 ^ ((floor ((ln (_t1 max 1)) / (ln 2))) - 23)) * 1000;
        _ib = count (missionNamespace getVariable ["EEM_inbox", []]);
        _q = count (missionNamespace getVariable ["EEM_applyQueue", []]);
        _ents = count (missionNamespace getVariable ["EEM_baseline", createHashMap]);
        _sum = createHashMap;
        _st = systemTime;
        _sum set ["at", format ["%1:%2", ((str (100 + (_st select 3))) select [1, 2]), ((str (100 + (_st select 4))) select [1, 2])]];
        _sum set ["t", round _t1];
        _sum set ["dur", round (_t1 - (_w select 0))];
        _sum set ["frames", _w select 1];
        _sum set ["avgMs", (round (((_w select 2) / ((_w select 1) max 1)) * 100)) / 100];
        _sum set ["maxMs", (round ((_w select 3) * 100)) / 100];
        _sum set ["worst", _w select 7];
        _sum set ["worstMs", (round ((_w select 8) * 100)) / 100];
        _sum set ["over4", _w select 4];
        _sum set ["over8", _w select 5];
        _sum set ["over16", _w select 6];
        _sum set ["fps", round diag_fps];
        _sum set ["fpsMin", round diag_fpsMin];
        _sum set ["qIn", _ib];
        _sum set ["qApply", _q];
        _sum set ["entities", _ents];
        _sum set ["opsIn", _oi];
        _sum set ["opsOut", _oo];
        _sum set ["selfMs", (round ((_w select 10) * 100)) / 100];
        _sum set ["res", (round (_res * 1000)) / 1000];
        diag_log text format ["[EEM] perf pump window dur=%1 frames=%2 avgMs=%3 maxMs=%4 worst=%5 worstMs=%6 over4=%7 over8=%8 over16=%9 fps=%10 fpsMin=%11 qIn=%12 qApply=%13 entities=%14 opsIn=%15 opsOut=%16 selfMs=%17 res=%18",
            _sum get "dur", _sum get "frames", _sum get "avgMs", _sum get "maxMs", _sum get "worst", _sum get "worstMs", _sum get "over4", _sum get "over8", _sum get "over16",
            _sum get "fps", _sum get "fpsMin", _sum get "qIn", _sum get "qApply", _sum get "entities", _sum get "opsIn", _sum get "opsOut", _sum get "selfMs", _sum get "res"];
        _rows = _w select 9;
        _txt = "";
        // Session totals per step for the report: [n, sumMs, maxMs].
        _steps = uiNamespace getVariable ["EEM_perfSteps", createHashMap];
        for "_i" from 0 to ((count _rows) - 1) do {
            _row = _rows select _i;
            if ((_row select 2) > 0) then {
                _txt = _txt + format [" %1=%2/%3/%4", _names select _i, (round (((_row select 0) / (_row select 2)) * 100)) / 100, (round ((_row select 1) * 100)) / 100, _row select 2];
                _acc = _steps getOrDefault [_names select _i, [0, 0, 0]];
                _steps set [_names select _i, [(_acc select 0) + (_row select 2), (_acc select 1) + (_row select 0), (_acc select 2) max (_row select 1)]];
            };
        };
        uiNamespace setVariable ["EEM_perfSteps", _steps];
        _sum set ["steps", _txt];
        if (_txt != "") then { diag_log text format ["[EEM] perf pump steps%1", _txt]; };
        // Spans fed by fn_perfNote (capture, apply, restore, snapshot, resync): n/avgMs/maxMs.
        _spans = uiNamespace getVariable ["EEM_perfSpans", createHashMap];
        _txt = "";
        { _txt = _txt + format [" %1=%2/%3/%4", _x, _y select 0, (round (((_y select 1) / ((_y select 0) max 1)) * 10)) / 10, (round ((_y select 2) * 10)) / 10]; } forEach _spans;
        _sum set ["spans", _txt];
        if (_txt != "") then { diag_log text format ["[EEM] perf spans%1", _txt]; };
        uiNamespace setVariable ["EEM_perfSpans", createHashMap];
        // Held-back log lines of keys that fell silent.
        _rate = uiNamespace getVariable ["EEM_logRate", createHashMap];
        _gone = [];
        {
            if ((_t1 - (_y select 0)) >= 60) then {
                if ((_y select 2) > 0) then { diag_log text format ["[EEM] info log repeated key=""%1"" n=%2 window=%3", _x, _y select 2, round (_t1 - (_y select 0))]; };
                _gone pushBack _x;
            };
        } forEach _rate;
        { _rate deleteAt _x; } forEach _gone;
        uiNamespace setVariable ["EEM_logRate", _rate];
        // The extension's counters for the same minute (reset=1: its maxima are per window).
        _ext = "EEM" callExtension ["stats", ["1"]];
        if ((_ext isEqualType []) && {(count _ext) > 0} && {((_ext select 0) select [0, 1]) == "{"}) then { uiNamespace setVariable ["EEM_extStats", _ext select 0]; };
        _hist = uiNamespace getVariable ["EEM_perfHist", []];
        _hist pushBack _sum;
        if ((count _hist) > 30) then { _hist deleteAt 0; };
        uiNamespace setVariable ["EEM_perfHist", _hist];
        _w = [_t1, 0, 0, 0, 0, 0, 0, "", 0, [], 0, _cnt getOrDefault ["op.in", 0], _cnt getOrDefault ["op.out", 0]];
    };
    _w set [10, (_w select 10) + ((diag_tickTime - _in) * 1000)];
    uiNamespace setVariable ["EEM_perfWin", _w];
    true
