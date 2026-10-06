    params ["_ext", "_fn", "_args"];
    // Wrapper so missing extension fails soft (offline editing still works).
    // Array-form callExtension on a missing extension yields [] (or ""), so
    // normalize defensively instead of assuming select 0 exists.
    private _res = _ext callExtension [_fn, _args];
    // Test hook and evidence: the last frames handed to the extension. AT65 reads them to
    // prove that an action really produced a send (a join by id once vanished with no trace).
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
        if (!(_sr0 isEqualTo "ok")) then { diag_log text format ["[EEM] extCall send was NOT accepted by the extension: %1", _res]; };
    };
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
