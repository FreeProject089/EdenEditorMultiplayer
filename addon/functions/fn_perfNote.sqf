    // Timing lines for the RPT, so "is Eden slow on a big mission?" has an answer
    // measured in the engine instead of guessed.
    //
    //   ["capture", seconds, entities] call EEM_fnc_perfNote;
    //   ["apply",   seconds, ops]      call EEM_fnc_perfNote;
    //
    // Accumulates per kind and prints ONE line every EEM_perfEvery notes (default
    // 20):
    //   [EEM-PERF] capture n=20 avgMs=41.3 maxMs=88.1 items=1012 backlog=0 debounce=0.25
    // "capture" is the whole captureDiff (snapshotLocal + diff + send), items is
    // the baseline size. "apply" is one drainInbox frame, items the ops applied in
    // it, backlog what was left in the inbox. Also stores the last capture time in
    // EEM_perfDiffLast, which captureTick uses to widen its debounce.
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
    private _every = missionNamespace getVariable ["EEM_perfEvery", 20];
    if ((_row select 0) < _every) exitWith {};
    private _n = _row select 0;
    private _avg = (round (((_row select 1) / _n) * 10)) / 10;
    private _max = (round ((_row select 2) * 10)) / 10;
    private _backlog = count (missionNamespace getVariable ["EEM_inbox", []]);
    private _deb = missionNamespace getVariable ["EEM_debounceSec", 0.25];
    diag_log text format ["[EEM-PERF] %1 n=%2 avgMs=%3 maxMs=%4 items=%5 backlog=%6 debounce=%7", _kind, _n, _avg, _max, (_row select 3), _backlog, _deb];
    _st set [_kind, [0, 0, 0, 0]];
    missionNamespace setVariable ["EEM_perf", _st];
