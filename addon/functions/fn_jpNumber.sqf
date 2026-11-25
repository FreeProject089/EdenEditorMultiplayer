    // JSON parser: read a number at the cursor, nil when there is none.
    private _a = missionNamespace getVariable "EEM_jp";
    private _p = missionNamespace getVariable "EEM_jpPos";
    private _start = _p;
    private _go = true;
    while { _go } do {
        if (_p >= count _a) exitWith { _go = false; };
        private _c = _a select _p;
        if ((_c == 45) || {(_c == 43)} || {(_c == 46)} || {(_c == 101)} || {(_c == 69)} || {(_c >= 48) && {_c <= 57}}) then { _p = _p + 1; } else { _go = false; };
    };
    missionNamespace setVariable ["EEM_jpPos", _p];
    if (_p == _start) exitWith { nil };
    private _txt = "";
    for "_i" from _start to (_p - 1) do { _txt = _txt + toString [_a select _i]; };
    parseNumber _txt
