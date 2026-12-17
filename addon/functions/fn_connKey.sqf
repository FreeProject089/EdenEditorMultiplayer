    // Canonical identity of one connection.
    //   [type, fromUuid, toUuid] call EEM_fnc_connKey  ->  [key, type, fromUuid, toUuid]
    // Sync is symmetric in Eden, so its endpoints are sorted; otherwise a link seen
    // from both ends would read as two links and echo. Other types keep their direction.
    params ["_type", "_from", "_to"];
    private _f = _from;
    private _t = _to;
    if (_type == "Sync") then {
        private _pair = [_from, _to];
        _pair sort true;
        _f = _pair select 0;
        _t = _pair select 1;
    };
    private _key = _type + "|" + _f + "|" + _t;
    [_key, _type, _f, _t]
