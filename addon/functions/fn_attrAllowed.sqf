    // Allowlist for attributes that arrive from the network.
    //
    // A remote op is server-relayed but authored by another player. The init
    // attribute holds SQF that runs on every machine when the mission is
    // previewed or hosted, so an unrestricted set3DENAttribute is a remote code
    // path. A mission attribute can also rewrite this addon's own settings
    // (EEM_url redirects the client to another server, EEM_autotest arms the
    // test hook). So: entity attributes are limited to a short list, init is
    // refused unless EEM_allowInit is explicitly true, and mission attributes
    // are limited to a few sections with EEM_* and code-bearing names blocked.
    //
    // Returns true when the write may proceed. Every refusal is logged.
    //   entity attribute:  [key, value]
    //   mission attribute: [key, value, section]
    params ["_key", "_val", ["_section", ""]];
    if (!(_key isEqualType "")) exitWith {
        diag_log "[EEM] attrAllowed: refused, attribute name is not a string";
        false
    };
    if (_key == "") exitWith {
        diag_log "[EEM] attrAllowed: refused, empty attribute name";
        false
    };
    private _allowInit = missionNamespace getVariable ["EEM_allowInit", false];
    private _res = false;

    if (_section != "") then {
        private _lk = toLower _key;
        private _okSec = false;
        if (_section in ["Scenario", "Intel", "Multiplayer"]) then { _okSec = true; };
        // 0.4.4: every section of Cfg3DEN >> Mission is mission data (a mod can add one), except
        // Preferences, which is the user's own editor settings and never travels.
        if (!_okSec) then {
            if (((toLower _section) != "preferences") && {((count _section) <= 64)} && {(isClass (configFile >> "Cfg3DEN" >> "Mission" >> _section))}) then { _okSec = true; };
        };
        private _okVal = false;
        if (_val isEqualType "") then { _okVal = true; };
        if (_val isEqualType 0) then { _okVal = true; };
        if (_val isEqualType true) then { _okVal = true; };
        // An array is plain data within the generic bounds (the date and time are arrays).
        if (_val isEqualType []) then { _okVal = [_val] call EEM_fnc_genValid; };
        private _bad = false;
        if ((_lk find "eem_") == 0) then { _bad = true; };
        if (!_allowInit) then {
            if ((_lk find "init") >= 0) then { _bad = true; };
            if ((_lk find "code") >= 0) then { _bad = true; };
            if ((_lk find "expression") >= 0) then { _bad = true; };
            if ((_lk find "script") >= 0) then { _bad = true; };
            // The server gate (isCodeKey, protocol.ts) is word based: it also covers statement(s), condition,
            // onActivation, onLoad ... which the substrings above miss. Same rule on both sides.
            if ([_key] call EEM_fnc_isCodeKey) then { _bad = true; };
        };
        _res = (_okSec && {_okVal} && {!_bad});
        if (!_res) then {
            diag_log text format ["[EEM] attrAllowed: mission attribute refused section=%1 key=%2", _section, _key];
        };
    };

    if (_section == "") then {
        if (_key in ["position", "rotation"]) then {
            if ((_val isEqualType []) && {(count _val) == 3}) then {
                _res = true;
                {
                    if (!(_x isEqualType 0)) then { _res = false; } else { if (!((abs _x) < 1000000)) then { _res = false; }; };
                } forEach _val;
            };
        };
        if (_key in ["name", "description"]) then {
            if (_val isEqualType "") then { _res = ((count _val) <= 20000); };
        };
        if (_key == "init") then {
            if (_val isEqualType "") then {
                _res = ((count _val) <= 20000);
                if ((_val != "") && {!_allowInit}) then { _res = false; };
            };
        };
        if (!_res) then {
            diag_log text format ["[EEM] attrAllowed: refused entity attribute key=%1 (not on the allowlist, wrong shape, or init while EEM_allowInit is off)", _key];
        };
    };
    _res
