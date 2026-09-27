    params ["_name"];
    if (!(_name isEqualType "")) then { _name = ""; };

    // The old fallback was `_name = current branch`, so the menu entry (which
    // passes no argument) always asked the server to switch to the branch the
    // client was already on. That is a full mission rebuild in exchange for no
    // change at all: the single most expensive useless action in the addon.
    // A target branch is now mandatory.
    if (_name == "") exitWith {
        systemChat "[EEM] switch needs a branch name, otherwise it would rebuild the mission into the branch you are already on";
        systemChat "[EEM] list them with [] call EEM_fnc_menuBranches, then from the console:";
        systemChat "[EEM]   [] call EEM_fnc_menuBranchSwitch with (name)";
    };

    if (_name == (missionNamespace getVariable ["EEM_branch", "main"])) exitWith {
        systemChat format ["[EEM] already on %1: nothing to switch, mission left untouched", _name];
    };

    // Rebuilds the mission, so it takes two presses like the other destructive
    // actions. The arm key is per-branch so that "switch to feature" then
    // "switch to other" do not confirm each other by accident.
    if (!(["branch.switch:" + _name, 8] call EEM_fnc_menuArm)) exitWith {
        systemChat format ["[EEM] switch to %1 REBUILDS the mission. Press it again within 8s to confirm", _name];
    };

    private _escaped = format ['"%1"', ([_name] call EEM_fnc_jsonEscape)];
    ["branch.switch", format [',"name":%1', _escaped]] call EEM_fnc_sendCtrl;
    systemChat format ["[EEM] switching to %1 (mission will be rebuilt)...", _name];
