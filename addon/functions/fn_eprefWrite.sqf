    // Write one editor preference on this PC and read it back (AGENTS.md 4.21: done means read back).
    //   [id, value] call EEM_fnc_eprefWrite  ->  true when the value reads back as written
    // A grid step goes through set3DENGrid (Eden then fires onGridChange, which repaints the
    // toolbar combo through bis_fnc_3DENGrid). A toggle is flipped with do3DENAction only when its
    // state differs: the action is a toggle, firing it on an equal state would undo the choice.
    // Every failure leaves a log line (4.7).
    if ((count _this) < 2) exitWith { diag_log "[EEM] eprefWrite: refused, needs [id, value]"; false };
    private _id = _this select 0;
    private _val = _this select 1;
    if (!is3DEN) exitWith { diag_log text format ["[EEM] eprefWrite %1: refused, not in Eden", _id]; false };
    private _ix = (call EEM_fnc_eprefItems) findIf { (_x select 0) isEqualTo _id };
    if (_ix < 0) exitWith { diag_log text format ["[EEM] eprefWrite: refused, unknown item %1", _id]; false };
    private _it = (call EEM_fnc_eprefItems) select _ix;
    private _kind = _it select 1;
    private _arg = _it select 2;
    private _now = nil;
    if (_kind == "grid") then {
        if ((_val isEqualType 0) && {(finite _val)} && {(_val > 0)}) then {
            // Eden's onGridChange runs bis_fnc_3DENGrid "OnGridChange" with force on, which turns that
            // grid on when it was off (3den.pbo). A step change must not switch the grid: its switch is
            // read before and put back after. AT355 logs whether the force happened here.
            private _tg = ["MoveGridToggle", "RotateGridToggle", "ScaleGridToggle"] select ((["translation", "rotation", "scaling"] find _arg) max 0);
            private _before = get3DENActionState _tg;
            set3DENGrid [_arg, _val];
            private _after = get3DENActionState _tg;
            if ((_before isEqualType 0) && {(_after isEqualType 0)} && {(_before >= 0)} && {((_before > 0) != (_after > 0))}) then {
                do3DENAction _tg;
                diag_log text format ["[EEM] eprefWrite %1: Eden switched %2 on with the step, switched back", _id, _tg];
            };
        };
    };
    if (_kind == "toggle") then {
        _now = get3DENActionState _arg;
        if (isNil "_now") then { _now = -1; };
        if ((_val isEqualType 0) && {(_now isEqualType 0)} && {(_now >= 0)} && {((_now > 0) != (_val > 0))}) then { do3DENAction _arg; };
    };
    if (_kind == "pref") then {
        if ((_val isEqualType true) || {(_val isEqualType 0) && {(finite _val)}}) then { "Preferences" set3DENMissionAttribute [_arg, _val]; };
    };
    private _back = (call EEM_fnc_eprefRead) getOrDefault [_id, nil];
    private _ok = false;
    if (!isNil "_back") then {
        _ok = _back isEqualTo _val;
        // A grid step can come back as the nearest float: equal within a thousandth is the same step.
        if ((!_ok) && {(_back isEqualType 0)} && {(_val isEqualType 0)}) then { _ok = (abs (_back - _val)) < 0.001; };
    };
    if (!_ok) then { diag_log text format ["[EEM] eprefWrite %1: wrote %2, reads back %3", _id, _val, (if (isNil "_back") then { "nothing" } else { _back })]; };
    _ok
