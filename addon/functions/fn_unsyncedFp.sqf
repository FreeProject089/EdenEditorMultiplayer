    // Fingerprint of a value for the unsynced detector: equal values give equal fingerprints.
    //   [value] call EEM_fnc_unsyncedFp  ->  string or number
    // hashValue is only given plain data (fn_genValid): a value held back as "too large" may be an
    // array holding objects or nil, and this runs inside the frame pump's capture. Such an array is
    // fingerprinted through its text; any other type by its type name.
    if ((count _this) < 1) exitWith { "none" };
    private _v = _this select 0;
    if (isNil "_v") exitWith { "nil" };
    if ((_v isEqualType "") || {_v isEqualType 0} || {_v isEqualType true}) exitWith { hashValue _v };
    if (_v isEqualType []) exitWith {
        if ([_v] call EEM_fnc_genValid) exitWith { hashValue _v };
        private _s = str _v;
        hashValue _s
    };
    typeName _v
