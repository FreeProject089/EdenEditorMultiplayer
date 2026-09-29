    params ["_name"];
    if (!(_name isEqualType "")) then { _name = ""; };

    // The old fallback was `_name = current branch`, so the menu entry (which
    // passes no argument) always asked the server to switch to the branch the
    // client was already on. That is a full mission rebuild in exchange for no
    // change at all: the single most expensive useless action in the addon.
    // A target branch is now mandatory.
    if (_name == "") exitWith {
        systemChat ("[EEM] " + (["msg.switchNeedsName"] call EEM_fnc_tr));
        systemChat ("[EEM] " + (["msg.switchHowtoList"] call EEM_fnc_tr));
        systemChat ("[EEM]   " + (["msg.switchHowto"] call EEM_fnc_tr));
    };

    if (_name == (missionNamespace getVariable ["EEM_branch", "main"])) exitWith {
        systemChat (["msg.alreadyOnBranch", _name] call EEM_fnc_tr);
    };

    // Rebuilds the mission, so it takes two presses like the other destructive
    // actions. The arm key is per-branch so that "switch to feature" then
    // "switch to other" do not confirm each other by accident.
    if (!(["branch.switch:" + _name, 8] call EEM_fnc_menuArm)) exitWith {
        systemChat (["msg.switchConfirm", _name] call EEM_fnc_tr);
    };

    private _escaped = format ['"%1"', ([_name] call EEM_fnc_jsonEscape)];
    ["branch.switch", format [',"name":%1', _escaped]] call EEM_fnc_sendCtrl;
    systemChat (["msg.switching", _name] call EEM_fnc_tr);
