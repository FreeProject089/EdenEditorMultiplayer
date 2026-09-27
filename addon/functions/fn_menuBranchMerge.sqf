    params ["_name", "_strategy"];
    if (!(_name isEqualType "")) then { _name = ""; };
    if (_name == "") then { _name = ""; };
    if (!(_strategy isEqualType "")) then { _strategy = "ours"; };
    private _body = format [',"name":"%1"', _name];
    if (_strategy != "") then { _body = _body + format [',"strategy":"%1"', _strategy]; };
    ["branch.merge", _body] call EEM_fnc_sendCtrl;
    if (_name == "") then {
        systemChat "[EEM] merge needs a branch name: [] call EEM_fnc_menuBranchMerge; \"name\";";
    } else {
        systemChat format ["[EEM] merging %1 (strategy %2)...", _name, _strategy];
    };
