    // A new random entity uuid, "ent_" + 16 hex digits.
    private _hex = "0123456789abcdef";
    private _s = "ent_";
    for "_i" from 1 to 16 do {
        _s = _s + (_hex select [floor random 16, 1]);
    };
    _s
