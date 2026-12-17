    // Timing lines for the RPT, to measure capture and apply cost on large missions.
    //   ["capture", seconds, entities] call EEM_fnc_perfNote;
    //   ["apply",   seconds, ops]      call EEM_fnc_perfNote;
    //   ["restore", seconds, 0] call EEM_fnc_perfNote;   (fn_restoreSnapshot, the whole rebuild)
    //   ["state",   seconds, 0] call EEM_fnc_perfNote;   (fn_dispatchMsg, queuing a join, resync or restore state)
    // Accumulates per kind and logs one line every EEM_perfEvery notes (default 20):
    //   [EEM-PERF] capture n=20 avgMs=41.3 maxMs=88.1 items=1012 backlog=0 debounce=0.25
    // "capture" is one whole captureDiff, items the baseline size; "apply" is one drainInbox
    // frame, items the ops applied. EEM_perfDiffLast feeds captureTick's adaptive debounce.
    params [["_kind", "", [""]], ["_sec", 0, [0]], ["_items", 0, [0]]];
    if (_kind == "") exitWith {
        diag_log "[EEM] perfNote: empty kind, ignored";
    };
    private _st = missionNamespace getVariable ["EEM_perf", createHashMap];
    private _row = _st getOrDefault [_kind, [0, 0, 0, 0]];
    private _ms = _sec * 1000;
    _row set [0, (_row select 0) + 1];
    _row set [1, (_row select 1) + _ms];
    if (_ms > (_row select 2)) then { _row set [2, _ms]; };
    _row set [3, _items];
    _st set [_kind, _row];
    missionNamespace setVariable ["EEM_perf", _st];
    if (_kind == "capture") then { missionNamespace setVariable ["EEM_perfDiffLast", _sec]; };
    // Per-minute spans for fn_perfFrame's summary ("[EEM] perf spans kind=n/avgMs/maxMs"): [n, sumMs, maxMs].
    private _sp = uiNamespace getVariable ["EEM_perfSpans", createHashMap];
    private _spr = _sp getOrDefault [_kind, [0, 0, 0]];
    _spr set [0, (_spr select 0) + 1];
    _spr set [1, (_spr select 1) + _ms];
    if (_ms > (_spr select 2)) then { _spr set [2, _ms]; };
    _sp set [_kind, _spr];
    uiNamespace setVariable ["EEM_perfSpans", _sp];
    private _every = missionNamespace getVariable ["EEM_perfEvery", 20];
    if ((_row select 0) < _every) exitWith { true };
    private _n = _row select 0;
    private _avg = (round (((_row select 1) / _n) * 10)) / 10;
    private _max = (round ((_row select 2) * 10)) / 10;
    private _backlog = count (missionNamespace getVariable ["EEM_inbox", []]);
    private _deb = missionNamespace getVariable ["EEM_debounceSec", 0.25];
    diag_log text format ["[EEM-PERF] %1 n=%2 avgMs=%3 maxMs=%4 items=%5 backlog=%6 debounce=%7", _kind, _n, _avg, _max, (_row select 3), _backlog, _deb];
    _st set [_kind, [0, 0, 0, 0]];
    missionNamespace setVariable ["EEM_perf", _st];
