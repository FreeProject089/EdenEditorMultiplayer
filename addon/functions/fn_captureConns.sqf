    // Diff the live connections against EEM_connBaseline and return the
    // connection.add / connection.remove ops (the caller sends them).
    //
    // First call after a (re)baseline adopts what exists and emits nothing: the
    // links that were there before the session are not edits. A link whose
    // endpoint is gone is not a removal (deleting an entity drops its links; the
    // entity.delete already carries that). Remote applies write their own key
    // into the baseline (applyConnAdd/Remove), so they are never echoed.
    private _out = [];
    if (!is3DEN) exitWith { _out };
    if (!(missionNamespace getVariable ["EEM_connReady", false])) exitWith {
        missionNamespace setVariable ["EEM_connBaseline", call EEM_fnc_connKeys];
        missionNamespace setVariable ["EEM_connReady", true];
        diag_log "[EEM] captureConns: baseline adopted, nothing emitted";
        _out
    };
    private _base = missionNamespace getVariable ["EEM_connBaseline", createHashMap];
    private _now = call EEM_fnc_connKeys;
    private _max = missionNamespace getVariable ["EEM_maxConnOpsPerWindow", 100];
    private _gone = [];
    {
        private _k = _x;
        if (!(_k in _base)) then {
            _out pushBack (["connection.add", _y] call EEM_fnc_makeConnOp);
            _base set [_k, _y];
        };
        if (count _out >= _max) then { break; };
    } forEach _now;
    {
        private _k = _x;
        if (!(_k in _now)) then {
            private _rec = _y;
            private _fe = [(_rec select 1)] call EEM_fnc_edenAny;
            private _te = [(_rec select 2)] call EEM_fnc_edenAny;
            if ((count _out) < _max) then {
                if (([_fe] call EEM_fnc_entAlive) && {([_te] call EEM_fnc_entAlive)}) then {
                    _out pushBack (["connection.remove", _rec] call EEM_fnc_makeConnOp);
                };
                _gone pushBack _k;
            };
        };
    } forEach _base;
    { _base deleteAt _x; } forEach _gone;
    missionNamespace setVariable ["EEM_connBaseline", _base];
    if ((count _out) > 0) then {
        diag_log text format ["[EEM] captureConns: %1 link ops", count _out];
    };
    _out
