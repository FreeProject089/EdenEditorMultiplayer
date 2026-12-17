    // callExtension wrapper that fails soft when the extension is missing, so offline
    // editing still works. A missing extension yields [] or "", never assume select 0.
    //   [ext, function, args] call EEM_fnc_extCall  ->  raw result
    params ["_ext", "_fn", "_args"];
    // Autotest only (fn_autotest sets EEM_atDrySendAt): a "send" is recorded below and answered
    // "ok" without reaching the extension, for at most 10 minutes after the autotest started.
    private _dryAt = missionNamespace getVariable ["EEM_atDrySendAt", -1];
    private _dry = (_fn == "send") && {(_dryAt isEqualType 0)} && {(_dryAt >= 0)} && {((diag_tickTime - _dryAt) < 600)};
    private _res = ["ok", 0, 0];
    if (!_dry) then { _res = _ext callExtension [_fn, _args]; };
    // The last frames sent, kept so the autotest can prove an action really sent something.
    private _sent0 = "";
    if ((_args isEqualType []) && {(count _args) > 0}) then { _sent0 = _args select 0; };
    private _ring = missionNamespace getVariable ["EEM_sentRing", []];
    if ((_fn == "send") && {_sent0 isEqualType ""}) then {
        missionNamespace setVariable ["EEM_lastSent", _sent0];
        _ring pushBack _sent0;
        if ((count _ring) > 24) then { _ring deleteAt 0; };
        missionNamespace setVariable ["EEM_sentRing", _ring];
    };
    [_res] call EEM_fnc_extState;
    if (_fn == "send") then {
        private _sr0 = "";
        if (_res isEqualType []) then { if ((count _res) > 0) then { _sr0 = _res select 0; }; };
        if (!(_sr0 isEqualTo "ok")) then { ["warn", "ext", "send not accepted", ["res", _res]] call EEM_fnc_log; ["ext.fail", "send"] call EEM_fnc_diagCount; };
    };
    private _r0 = "";
    if (_res isEqualType []) then {
        if ((count _res) > 0) then { _r0 = _res select 0; };
    };
    if (_res isEqualType "") then { _r0 = _res; };
    if ((_r0 isEqualType "") && {_r0 == ""}) then {
        // Nothing answered at all: the DLL is not there, so we are not connected either.
        ["ext.fail", _fn] call EEM_fnc_diagCount;
        missionNamespace setVariable ["EEM_connected", false];
    };
    _res
