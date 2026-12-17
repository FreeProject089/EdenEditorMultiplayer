    // Ask the server to switch this client to another branch (rebuilds the mission).
    //   [name] call EEM_fnc_menuBranchSwitch
    params ["_name"];
    if (!(_name isEqualType "")) then { _name = ""; };

    // A target is mandatory: switching to the current branch is a full rebuild for nothing.
    if (_name == "") exitWith {
        [(["msg.switchNeedsName"] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
        [(["msg.switchHowtoList"] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
        [(["msg.switchHowto"] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
    };

    if (_name == (missionNamespace getVariable ["EEM_branch", "main"])) exitWith {
        [(["msg.alreadyOnBranch", _name] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
    };

    // Two presses, like the other destructive actions. The key is per branch so that
    // two switches to different branches do not confirm each other.
    if (!(["branch.switch:" + _name, 8] call EEM_fnc_menuArm)) exitWith {
        [(["msg.switchConfirm", _name] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
    };

    private _escaped = format ['"%1"', ([_name] call EEM_fnc_jsonEscape)];
    ["branch.switch", format [',"name":%1', _escaped]] call EEM_fnc_sendCtrl;
    [(["msg.switching", _name] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
