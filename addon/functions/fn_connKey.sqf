    // Canonical identity of one connection: [key, type, fromUuid, toUuid].
    // Sync is symmetric in Eden (the order the user linked in is not state), so
    // its endpoints are sorted: otherwise a link seen from both ends, or applied
    // remotely in the other order, would read as two different links and echo.
    // Every other type keeps its direction (Group, TriggerOwner, ...).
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
