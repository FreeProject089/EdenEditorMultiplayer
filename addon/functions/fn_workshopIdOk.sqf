    // A Steam Workshop item id as the extension accepts it: 1 to 20 digits, not all zeros
    // (getLoadedModsInfo reports "0" for a local mod). Pure (AT140).
    //   [id] call EEM_fnc_workshopIdOk  ->  bool
    // The extension builds the URL itself (url.workshop); this check only avoids asking it in vain.
    if ((count _this) < 1) exitWith { false };
    private _id = _this select 0;
    if (!(_id isEqualType "")) exitWith { false };
    private _n = count _id;
    if ((_n < 1) || {_n > 20}) exitWith { false };
    private _ok = true;
    private _nz = false;
    {
        if ((_x < 48) || {_x > 57}) then { _ok = false; };
        if (_x != 48) then { _nz = true; };
    } forEach (toArray _id);
    (_ok && _nz)
