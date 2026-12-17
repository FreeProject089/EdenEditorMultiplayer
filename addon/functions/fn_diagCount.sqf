    // Counters for the problem report (docs/dev/diagnostics.md, "Counters"), kept in uiNamespace.
    //   [group, reason(, n)] call EEM_fnc_diagCount  ->  the new count
    // Keys are <group>.<reason>; groups: op (in, out), op.fail (an op not applied, by reason), refuse
    // (server error codes), transport (up, down, stopped), ext.fail and ext.timeout (by extension
    // function), queue.overflow (by queue). tools/report_read.cjs reads these names.
    if ((count _this) < 2) exitWith { diag_log text format ["[EEM] warn diag bad-count-call args=%1", count _this]; 0 };
    private _k = format ["%1.%2", _this select 0, _this select 1];
    private _n = 1;
    private _c = uiNamespace getVariable ["EEM_diagCounts", createHashMap];
    private _v = 0;
    if ((count _this) > 2) then { _n = _this select 2; };
    if (((count _c) >= 300) && {!(_k in _c)}) exitWith { ["warn", "diag", "counter-table-full", ["key", _k]] call EEM_fnc_log; 0 };
    _v = (_c getOrDefault [_k, 0]) + _n;
    _c set [_k, _v];
    uiNamespace setVariable ["EEM_diagCounts", _c];
    _v
