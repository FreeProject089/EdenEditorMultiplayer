    // One compact record of the current scene, for a local backup.
    //
    //   [] call EEM_fnc_backupCapture  ->  [[class, position, rotation, name], ...]
    //
    // Objects only (all3DENEntities index 0, AGENTS 4.20), at most 1500 of them:
    // the record lives in the profile, so it is bounded on purpose. backupNow
    // stores the real object count next to the captured count, so a cut is visible.
    private _out = [];
    private _all = [];
    private _objs = [];
    if (!is3DEN) exitWith { _out };
    _all = all3DENEntities;
    _objs = _all select 0;
    {
        if ((count _out) < 1500) then {
            private _c = typeOf _x;
            if ((_c isEqualType "") && {_c != ""}) then {
                private _p = [_x, "position"] call EEM_fnc_getAttr;
                private _r = [_x, "rotation"] call EEM_fnc_getAttr;
                private _n = [_x, "name"] call EEM_fnc_getAttr;
                if !(_n isEqualType "") then { _n = ""; };
                _out pushBack [_c, _p, _r, _n];
            };
        };
    } forEach _objs;
    _out
