    // Diff the live connections against EEM_connBaseline and return the
    // connection.add / connection.remove ops (the caller sends them).
    //   call EEM_fnc_captureConns  ->  [op, ...]
    // The first call after a (re)baseline only adopts what exists. A link whose
    // endpoint is gone is not a removal: the entity.delete already covers it.
    // Remote applies update the baseline themselves, so they are not echoed.
    private _out = [];
    if (!is3DEN) exitWith { _out };
    if (!(missionNamespace getVariable ["EEM_connReady", false])) exitWith {
        missionNamespace setVariable ["EEM_connBaseline", call EEM_fnc_connKeys];
        missionNamespace setVariable ["EEM_connReady", true];
        ["info", "capture", "link baseline adopted", []] call EEM_fnc_log;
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
                // A vehicle's Group link follows its crew (fn_connDerived): never sent as a
                // removal, or the author's Eden ungroups the crew.
                if ([(_rec select 0), _fe] call EEM_fnc_connDerived) then {
                    // Not sent, so the server still holds it: the digest has to as well.
                    ["known", _rec] call EEM_fnc_connNote;
                    ["info", "capture", "vehicle group link not sent", ["from", (_rec select 1), "to", (_rec select 2), "why", "it follows the crew"]] call EEM_fnc_log;
                } else {
                    if (([_fe] call EEM_fnc_entAlive) && {([_te] call EEM_fnc_entAlive)}) then {
                        _out pushBack (["connection.remove", _rec] call EEM_fnc_makeConnOp);
                    };
                };
                _gone pushBack _k;
            };
        };
    } forEach _base;
    { _base deleteAt _x; } forEach _gone;
    missionNamespace setVariable ["EEM_connBaseline", _base];
    if ((count _out) > 0) then {
        ["info", "capture", "link ops", ["ops", count _out]] call EEM_fnc_log;
    };
    _out
