    params ["_name"];
    if (!(_name isEqualType "")) then { _name = ""; };

    // The old fallback was `_name = current branch`, so the menu entry (which
    // passes no argument) always asked the server to switch to the branch the
    // client was already on. That is a full mission rebuild in exchange for no
    // change at all: the single most expensive useless action in the addon.
    // A target branch is now mandatory.
    if (_name == "") exitWith {
        [(["msg.switchNeedsName"] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
        [(["msg.switchHowtoList"] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
        [(["msg.switchHowto"] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
    };

    if (_name == (missionNamespace getVariable ["EEM_branch", "main"])) exitWith {
        [(["msg.alreadyOnBranch", _name] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
    };

    // Rebuilds the mission, so it takes two presses like the other destructive
    // actions. The arm key is per-branch so that "switch to feature" then
    // "switch to other" do not confirm each other by accident.
    if (!(["branch.switch:" + _name, 8] call EEM_fnc_menuArm)) exitWith {
        [(["msg.switchConfirm", _name] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
    };

    private _escaped = format ['"%1"', ([_name] call EEM_fnc_jsonEscape)];
    ["branch.switch", format [',"name":%1', _escaped]] call EEM_fnc_sendCtrl;
    [(["msg.switching", _name] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
