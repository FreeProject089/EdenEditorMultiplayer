    params ["_name"];
    if (!(_name isEqualType "")) then { _name = ""; };
    if (_name == "") exitWith {
        // No argument: create a branch named after the profile with a suffix
        // (server validates the character class; a collision is reported).
        private _base = toLower (profileName);
        private _safe = "";
        {
            private _c = _x;
            if ((_c in ["abcdefghijklmnopqrstuvwxyz0123456789._-"])) then { _safe = _safe + _c; };
        } forEach (toArray _base);
        if (_safe == "") then { _safe = "branch"; };
        _name = format ["%1-%2", _safe, floor (random 9000) + 1000];
    };
    private _escaped = format ['"%1"', ([_name] call EEM_fnc_jsonEscape)];
    ["branch.create", format [',"name":%1', _escaped]] call EEM_fnc_sendCtrl;
    [(["msg.creatingBranch", _name] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
