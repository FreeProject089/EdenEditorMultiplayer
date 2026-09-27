    params ["_name"];
    if (!(_name isEqualType "")) then { _name = ""; };
    if (_name == "") then { _name = missionNamespace getVariable ["EEM_branch", "main"]; };
    private _escaped = format ['"%1"', ([_name] call EEM_fnc_jsonEscape)];
    ["branch.switch", format [',"name":%1', _escaped]] call EEM_fnc_sendCtrl;
    systemChat format ["[EEM] switching to %1 (mission will be rebuilt)...", _name];
