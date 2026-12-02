    // Parked entities (objects whose mod is not on this PC) in numbers. Pure (AT139).
    //   [EEM_missing] call EEM_fnc_missingCount  ->  [count, "RHSUSAF, CUP Units", [mod names]]
    // The text names at most 3 distinct mods, then "...". A record without a mod counts as "?".
    if ((count _this) < 1) exitWith { diag_log "[EEM] missingCount: no argument"; [0, "", []] };
    private _miss = _this select 0;
    if (!(_miss isEqualType createHashMap)) exitWith { diag_log "[EEM] missingCount: not a hashmap"; [0, "", []] };
    private _mods = [];
    private _m = "";
    {
        _m = "";
        if (_y isEqualType createHashMap) then { _m = _y getOrDefault ["mod", ""]; };
        if (!(_m isEqualType "") || {_m == ""}) then { _m = "?"; };
        _mods pushBackUnique _m;
    } forEach _miss;
    // Sorted, so the text does not depend on the hashmap order; an unknown mod comes last.
    private _unk = (_mods find "?") >= 0;
    _mods = _mods - ["?"];
    _mods sort true;
    if (_unk) then { _mods pushBack "?"; };
    private _txt = "";
    {
        if (_forEachIndex < 3) then {
            if (_txt != "") then { _txt = _txt + ", "; };
            _txt = _txt + _x;
        };
    } forEach _mods;
    if ((count _mods) > 3) then { _txt = _txt + ", ..."; };
    [(count _miss), _txt, _mods]
