    // The one door between the problem-report view (dock page 7) and the report backend. A new
    // backend replaces this file only; the view reads nothing else. Contract: docs/dev/diagnostics.md.
    //   ["caps"] call EEM_fnc_report           -> options this backend honours: ["dumps", "mission", "perf"]
    //   ["plan", opts] call EEM_fnc_report     -> what "create" would put in the zip, before anything is written:
    //                                             [[path, sourceBytes, note, taken], ...]; [] without the extension
    //   ["create", opts] call EEM_fnc_report   -> true when started; opts: HashMap of option -> Boolean
    //   ["state"] call EEM_fnc_report          -> [state, path, message]; state "", "busy", "done", "error"
    //   ["open"] call EEM_fnc_report           -> true when the folder of the last zip was shown
    // perf: a 30 s performance capture runs first (state "busy" meanwhile), so keep editing as usual.
    // Backend: the extension (report.plan / report.put / report.bundle / report.status / report.open),
    // through fn_reportProblem for the build itself.
    if ((count _this) < 1) exitWith { diag_log "[EEM] report: needs [mode]"; false };
    private _m = _this select 0;
    private _o = createHashMap;
    private _res = [];
    private _txt = "";
    private _rows = [];
    if (((count _this) > 1) && {(_this select 1) isEqualType createHashMap}) then { _o = _this select 1; };
    private _d = (_o getOrDefault ["dumps", false]) isEqualTo true;
    private _mi = (_o getOrDefault ["mission", false]) isEqualTo true;
    private _pf = (_o getOrDefault ["perf", false]) isEqualTo true;
    private _opt = format ["dumps=%1;mission=%2;perf=%3;missionDir=%4", [0, 1] select _d, [0, 1] select _mi, [0, 1] select _pf, getMissionPath ""];
    if (_m == "caps") exitWith { ["dumps", "mission", "perf"] };
    if (_m == "state") exitWith { uiNamespace getVariable ["EEM_reportState", ["", "", ""]] };
    if (_m == "open") exitWith {
        "EEM" callExtension ["report.open", []];
        diag_log "[EEM] report: folder shown";
        true
    };
    if (_m == "plan") then {
        _res = "EEM" callExtension ["report.plan", [_opt]];
        if ((_res isEqualType []) && {(count _res) > 0}) then { _txt = _res select 0; };
        if (!(_txt isEqualType "")) then { _txt = ""; };
    };
    if ((_m == "plan") && {(_txt select [0, 1]) != "["}) exitWith { ["warn", "report", "plan-failed", ["answer", _txt]] call EEM_fnc_log; [] };
    if (_m == "plan") exitWith {
        _rows = parseSimpleArray _txt;
        _rows apply { [_x select 0, _x select 1, _x select 2, (_x select 3) isEqualTo 1] }
    };
    private _busy = ((uiNamespace getVariable ["EEM_reportState", [""]]) select 0) == "busy";
    if ((_m == "create") && {_busy}) exitWith { diag_log "[EEM] report: a report is already being created, not started again"; false };
    if (_m == "create") exitWith {
        diag_log text format ["[EEM] info report create dumps=%1 mission=%2 perf=%3", _d, _mi, _pf];
        uiNamespace setVariable ["EEM_reportState", ["busy", "", (["dock.rep.busy"] call EEM_fnc_tr)]];
        if (is3DEN) then { [] call EEM_fnc_dockRefresh; };
        [_d, _pf, _opt] spawn {
            params ["_d", "_pf", "_opt"];
            private _t = diag_tickTime;
            private _parts = [];
            private _s = "";
            private _i = 0;
            private _r = [];
            // A performance capture first: the rows then go into eem/perf.json.
            if (_pf) then {
                ["start", 30] call EEM_fnc_perfCapture;
                waitUntil { uiSleep 1; (((["status"] call EEM_fnc_perfCapture) select 0) isEqualTo false) || {(diag_tickTime - _t) > 70} };
            };
            "EEM" callExtension ["report.reset", []];
            _parts = ["parts"] call EEM_fnc_diagState;
            _parts pushBack ["names", ["names"] call EEM_fnc_diagState];
            _parts pushBack ["secrets", ["secrets"] call EEM_fnc_diagState];
            // In pieces of 8000 characters: one engine argument stays small.
            {
                _s = _x select 1;
                _i = 0;
                while { _i < (count _s) } do {
                    _r = "EEM" callExtension ["report.put", [_x select 0, _s select [_i, 8000]]];
                    if ((_r isEqualType []) && {(count _r) > 0} && {((_r select 0) select [0, 5]) == "error"}) then { ["warn", "report", "put-refused", ["part", _x select 0, "answer", _r select 0]] call EEM_fnc_log; };
                    _i = _i + 8000;
                };
            } forEach _parts;
            [_d, _opt] call EEM_fnc_reportProblem;
        };
        true
    };
    diag_log text format ["[EEM] report: unknown mode %1", _m];
    false
