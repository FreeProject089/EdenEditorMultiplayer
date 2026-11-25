    // Ask the server to create a branch; without a name, derive one from the profile name.
    params [["_name", "", [""]]];
    private _base = "";
    private _safe = "";
    if (_name == "") then {
        // Keep [a-z0-9._-] only; the server still validates the name and reports a collision.
        _base = toLower (profileName);
        {
            if (((_x >= 48) && {_x <= 57}) || {(_x >= 97) && {_x <= 122}} || {_x == 46} || {_x == 45} || {_x == 95}) then { _safe = _safe + (toString [_x]); };
        } forEach (toArray _base);
        if (_safe == "") then { _safe = "branch"; };
        _name = format ["%1-%2", _safe, floor (random 9000) + 1000];
    };
    private _escaped = format ['"%1"', ([_name] call EEM_fnc_jsonEscape)];
    ["branch.create", format [',"name":%1', _escaped]] call EEM_fnc_sendCtrl;
    [(["msg.creatingBranch", _name] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
