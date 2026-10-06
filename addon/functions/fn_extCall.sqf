    params ["_ext", "_fn", "_args"];
    // Wrapper so missing extension fails soft (offline editing still works).
    // Array-form callExtension on a missing extension yields [] (or ""), so
    // normalize defensively instead of assuming select 0 exists.
    private _res = _ext callExtension [_fn, _args];
    [_res] call EEM_fnc_extState;
    private _r0 = "";
    if (_res isEqualType []) then {
        if ((count _res) > 0) then { _r0 = _res select 0; };
    };
    if (_res isEqualType "") then { _r0 = _res; };
    if ((_r0 isEqualType "") && {_r0 == ""}) then {
        // Extension absent: queue for later (outbox replay on connect)
        missionNamespace setVariable ["EEM_connected", false];
    };
    _res
