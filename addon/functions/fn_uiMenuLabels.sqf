    // The EEM entries of Eden's menu strip in EEM_lang:  [display313] call EEM_fnc_uiMenuLabels -> count
    // fn_uiStrings gives each entry by its position among the non-separator entries under EEM; a
    // position becomes a real menu path here by skipping entries with no text (separators).
    // A menu tooltip has no run-time setter: it keeps the game language (stringtable.xml).
    params [["_d", displayNull, [displayNull]]];
    if (isNull _d) exitWith { diag_log "[EEM] uiMenuLabels: no display, menu left as is"; 0 };
    private _m = controlNull;
    // ctrlType 47 is the menu strip.
    {
        if ((isNull _m) && {(ctrlType _x) == 47}) then { _m = _x; };
    } forEach (allControls _d);
    if (isNull _m) exitWith { diag_log "[EEM] uiMenuLabels: no menu strip on display 313, menu left as is"; 0 };
    // The EEM top entry: its text is "EEM" in every language.
    private _top = -1;
    for "_i" from 0 to ((_m menuSize []) - 1) do {
        if ((_top < 0) && {(_m menuText [_i]) == "EEM"}) then { _top = _i; };
    };
    if (_top < 0) exitWith { diag_log "[EEM] uiMenuLabels: no EEM entry in the menu strip, menu left as is"; 0 };
    private _n = 0;
    private _miss = 0;
    private _row = [];
    private _real = [];
    private _ok = true;
    private _want = 0;
    private _seen = 0;
    private _hit = 0;
    {
        _row = _x;
        _real = [_top];
        _ok = true;
        {
            _want = _x;
            _seen = -1;
            _hit = -1;
            if (_ok) then {
                for "_j" from 0 to ((_m menuSize _real) - 1) do {
                    if ((_m menuText (_real + [_j])) != "") then { _seen = _seen + 1; };
                    if ((_seen == _want) && {_hit < 0}) then { _hit = _j; };
                };
                if (_hit < 0) then { _ok = false; } else { _real pushBack _hit; };
            };
        } forEach (_row select 0);
        if (_ok) then {
            // An entry with a shortcut also shows its current keys (fn_keys): config.cpp carries none.
            _m menuSetText [_real, ["menuText", _row select 1] call EEM_fnc_keys];
            _n = _n + 1;
        } else {
            _miss = _miss + 1;
        };
    } forEach (["menu"] call EEM_fnc_uiStrings);
    if (_miss > 0) then { diag_log text format ["[EEM] uiMenuLabels: %1 menu entries set, %2 not found", _n, _miss]; };
    _n
