    // Is this a name the server accepts for a branch?   [name] call EEM_fnc_actValidName
    // Same rule as the server's BRANCH_RE: 1-40 characters from [A-Za-z0-9._-],
    // the first one a letter or a digit. Checked here so a bad name is an
    // immediate, explained error in the page instead of a server round trip.
    params [["_name", "", [""]]];
    private _n = count _name;
    private _ok = ((_n >= 1) && {_n <= 40});
    if (_ok) then {
        private _i = 0;
        {
            private _alnum = ((_x >= 48) && {_x <= 57}) || {(_x >= 65) && {_x <= 90}} || {(_x >= 97) && {_x <= 122}};
            private _punct = ((_x == 46) || {_x == 45} || {_x == 95});
            if (!_alnum) then {
                if ((_i == 0) || {!_punct}) then { _ok = false; };
            };
            _i = _i + 1;
        } forEach (toArray _name);
    };
    _ok
