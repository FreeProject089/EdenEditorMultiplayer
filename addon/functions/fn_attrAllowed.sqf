    // Allowlist for attributes that arrive from the network; every refusal is logged.
    //   entity attribute:  [key, value]           -> true when the write may proceed
    //   mission attribute: [key, value, section]
    // Remote ops are authored by another player: init and other code attributes run
    // SQF on every machine that previews the mission, and EEM_* mission attributes
    // would rewrite this addon's settings (EEM_url, EEM_autotest). Code is refused
    // unless EEM_allowInit is true; EEM_* names are always refused.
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
        // Any section of Cfg3DEN >> Mission is mission data (a mod can add one), except
        // Preferences, which holds the user's own editor settings.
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
            // The server's rule exactly (server-rs protocol.rs mission_attr_code): a code name
            // (fn_isCodeKey, which leaves Arma's Scenario loading-screen texts alone) holding a
            // non-empty string, or one inside an array. A number or a boolean under such a name is
            // data, and a name that merely contains "script" (description) is not code.
            private _codeVal = {
                params ["_v"];
                if (_v isEqualType "") exitWith { _v != "" };
                if (_v isEqualType []) exitWith { (_v findIf { [_x] call _codeVal }) >= 0 };
                false
            };
            if (([_key, _section] call EEM_fnc_isCodeKey) && {[_val] call _codeVal}) then { _bad = true; };
            // A code-editor attribute whatever its name (fn_missionAttrList records them).
            call EEM_fnc_missionAttrList;
            if ((_val isEqualType "") && {(_section + "." + _lk) in (missionNamespace getVariable ["EEM_missionCodeAttrs", createHashMap])}) then { _bad = true; };
        };
        _res = (_okSec && {_okVal} && {!_bad});
        // Expected refusals: a session that shares scripts sends its code attributes (3den
        // Enhanced has about 70 code-editor mission attributes), and a PC that has not accepted
        // scripts (fn_codeConsent) refuses each one: 53 identical RPT lines in one real session
        // (2026-12-14). So one line per attribute and reason per game, and a count for the report.
        if (!_res) then {
            private _why = "value";
            if (!_okSec) then { _why = "section"; };
            if (_okSec && {_okVal} && {_bad}) then { _why = ["code, this PC has not accepted the session's scripts", "EEM_ name"] select ((_lk find "eem_") == 0); };
            ["attr.refused", "mission"] call EEM_fnc_diagCount;
            private _seenR = uiNamespace getVariable ["EEM_attrRefusedSeen", createHashMap];
            uiNamespace setVariable ["EEM_attrRefusedSeen", _seenR];
            private _rk = _section + "." + _lk + "|" + _why;
            if (!(_rk in _seenR)) then {
                _seenR set [_rk, true];
                diag_log text format ["[EEM] attrAllowed: mission attribute refused section=%1 key=%2 (%3; logged once per game)", _section, _key, _why];
            };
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
    // A text holding "<execute" is a diary link that runs SQF when clicked (a briefing written
    // with 3den Enhanced, for example): code, whatever the attribute's name or control.
    if (_res && {!(_allowInit isEqualTo true)}) then {
        private _ev = "";
        if (_val isEqualType "") then { _ev = _val; };
        if (_val isEqualType []) then { _ev = str _val; };
        if (((toLower _ev) find "<execute") >= 0) then {
            _res = false;
            diag_log text format ["[EEM] attrAllowed: refused key=%1 section=%2 (an <execute> link is code while EEM_allowInit is off)", _key, _section];
        };
    };
    _res
