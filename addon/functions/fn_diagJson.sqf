    // JSON text of an SQF value, for the report parts (fn_diagState).
    //   [value(, depth)] call EEM_fnc_diagJson  ->  string     (depth is for its own recursion)
    // String, number, boolean, array, HashMap (keys as text). Anything else (object, nil, code) becomes
    // its str text as a JSON string. Depth is capped at 8.
    if ((count _this) < 1) exitWith { diag_log "[EEM] warn diag json-needs-value"; "null" };
    private _v = _this select 0;
    private _depth = 0;
    private _out = "";
    private _parts = [];
    private _codes = [];
    private _k = "";
    if ((count _this) > 1) then { _depth = _this select 1; };
    if (_depth > 8) exitWith { """<too deep>""" };
    if (isNil "_v") exitWith { "null" };
    if (_v isEqualType true) exitWith { ["false", "true"] select _v };
    if (_v isEqualType 0) exitWith {
        _out = str _v;
        if (((_out find "#") >= 0) || {((toLower _out) find "nan") >= 0} || {((toLower _out) find "inf") >= 0}) then { _out = "null"; };
        _out
    };
    if (_v isEqualType []) exitWith {
        _parts = _v apply { [_x, _depth + 1] call EEM_fnc_diagJson };
        "[" + (_parts joinString ",") + "]"
    };
    if (_v isEqualType createHashMap) exitWith {
        _parts = [];
        {
            _k = _x;
            if (!(_k isEqualType "")) then { _k = str _k; };
            _parts pushBack (([_k, _depth + 1] call EEM_fnc_diagJson) + ":" + ([_y, _depth + 1] call EEM_fnc_diagJson));
        } forEach _v;
        "{" + (_parts joinString ",") + "}"
    };
    if (!(_v isEqualType "")) then { _v = str _v; };
    // A quote and a backslash are escaped, a control character becomes a space.
    _codes = [];
    {
        if (_x == 34) then { _codes pushBack 92; _codes pushBack 34; };
        if (_x == 92) then { _codes pushBack 92; _codes pushBack 92; };
        if (_x < 32) then { _codes pushBack 32; };
        if ((_x >= 32) && {_x != 34} && {_x != 92}) then { _codes pushBack _x; };
    } forEach (toArray _v);
    """" + (toString _codes) + """"
