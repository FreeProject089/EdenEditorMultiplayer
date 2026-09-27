    params ["_name", "_strategy"];
    if (!(_name isEqualType "")) then { _name = ""; };
    if (_name == "") then { _name = ""; };
    if (!(_strategy isEqualType "")) then { _strategy = "ours"; };
    private _body = format [',"name":"%1"', _name];
    if (_strategy != "") then { _body = _body + format [',"strategy":"%1"', _strategy]; };
    ["branch.merge", _body] call EEM_fnc_sendCtrl;
    if (_name == "") then {
        // ENGINE-VERIFIED 2026-09-27: SQF has NO backslash escape. A quote
        // inside a string is doubled ("" ), otherwise the string terminates
        // early and the tail is parsed as code. Keep messages quote-free.
        systemChat "[EEM] merge needs a branch name and optional strategy: call EEM_fnc_menuBranchMerge with (name) and (ours|theirs|fail)";
    } else {
        systemChat format ["[EEM] merging %1 (strategy %2)...", _name, _strategy];
    };
