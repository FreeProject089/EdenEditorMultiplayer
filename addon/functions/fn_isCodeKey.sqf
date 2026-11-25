    // Whether an attribute name carries SQF text (covered by the allowInit code gate).
    //   [name] call EEM_fnc_isCodeKey  ->  bool
    // Must match isCodeKey in server/src/protocol.ts. The name is split at underscores
    // and camelCase boundaries and each piece compared as a whole word: "unitInit" is
    // code, "description" (contains "script") is not. A "x." / "a." prefix is ignored.
    params [["_name", "", [""]]];
    private _n = _name;
    if ((_n select [0, 2]) in ["x.", "a."]) then { _n = _n select [2]; };
    if ((toLower _n) in ["onactivation", "ondeactivation"]) exitWith { true };
    private _words = ["init", "condition", "statement", "statements", "script", "scripts", "expression", "code", "onplace", "oncreate", "onload", "ontimer", "oneach"];
    private _hit = false;
    private _tok = [];
    private _prevLow = false;
    {
        private _c = _x;
        private _isUp = ((_c >= 65) && {(_c <= 90)});
        private _isLow = (((_c >= 97) && {(_c <= 122)}) || {((_c >= 48) && {(_c <= 57)})});
        if ((_c == 95) || {(_isUp && {_prevLow})}) then {
            if ((count _tok) > 0) then {
                if ((toLower (toString _tok)) in _words) then { _hit = true; };
            };
            _tok = [];
        };
        if (_c != 95) then { _tok pushBack _c; };
        _prevLow = _isLow;
    } forEach (toArray _n);
    if ((count _tok) > 0) then {
        if ((toLower (toString _tok)) in _words) then { _hit = true; };
    };
    _hit
