    // Is this value plain data that may travel as a generic ("a.") attribute?
    //   [value] call EEM_fnc_genValid  ->  bool
    // Must match gen_value_ok in server-rs/src/protocol.rs: boolean, finite number below 1e12,
    // string up to 20000 chars, or arrays of those at most 7 deep with at most 6000 values
    // (a big ACE loadout is a few thousand strings) and an estimated JSON size under 90000
    // chars, so the op fits the server's 96 KB limit. Iterative, so hostile depth cannot
    // overflow the script stack.
    params ["_v"];
    if (isNil {_v}) exitWith { false };
    private _ok = true;
    private _nodes = 0;
    private _est = 0;
    private _stack = [[_v, 0]];
    while { _ok && {((count _stack) > 0)} } do {
        private _it = _stack deleteAt ((count _stack) - 1);
        private _val = _it select 0;
        private _d = _it select 1;
        _nodes = _nodes + 1;
        _est = _est + 1;
        if (isNil "_val") then { _ok = false; };
        if ((_nodes > 6000) || {(_d > 7)} || {(_est > 90000)}) then { _ok = false; };
        if (_ok && {(_val isEqualType "")}) then {
            if ((count _val) > 20000) then { _ok = false; };
            _est = _est + (count _val) + 2;
        };
        if (_ok && {(_val isEqualType 0)}) then {
            if (!(finite _val)) then { _ok = false; };
            if ((abs _val) >= 1000000000000) then { _ok = false; };
            _est = _est + 8;
        };
        if (_ok && {(_val isEqualType [])}) then {
            { _stack pushBack [_x, (_d + 1)]; } forEach _val;
        };
        if (_ok && {!(_val isEqualType "")} && {!(_val isEqualType 0)} && {!(_val isEqualType true)} && {!(_val isEqualType [])}) then {
            _ok = false;
        };
    };
    _ok
