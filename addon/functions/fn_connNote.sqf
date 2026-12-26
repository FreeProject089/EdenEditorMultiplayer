    // Remember a link the server holds and Eden may not show: a vehicle's Group link, which Eden
    // reports only while the vehicle has crew (fn_connDerived). fn_connHeld counts it.
    //   ["known", [type, fromUuid, toUuid]] call EEM_fnc_connNote  ->  its key
    params [["_mode", "", [""]], ["_rec", [], [[]]]];
    if ((_mode != "known") || {(count _rec) < 3}) exitWith { diag_log text format ["[EEM] connNote: mode %1 with %2 value(s), nothing noted", _mode, count _rec]; "" };
    private _kn = missionNamespace getVariable ["EEM_connKnown", createHashMap];
    missionNamespace setVariable ["EEM_connKnown", _kn];
    private _kv = _rec call EEM_fnc_connKey;
    _kn set [_kv select 0, [_kv select 1, _kv select 2, _kv select 3]];
    _kv select 0
