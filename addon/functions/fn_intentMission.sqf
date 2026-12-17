    // Open the saved mission the launch intent names (fields mission "Name.World" and
    // missionProfile), in Eden, before the session is requested. Scheduled (fn_intentApply).
    //   [intent] call EEM_fnc_intentMission  ->  plan ("none" | "loaded" | "open" | "otherWorld")
    // The folder is the player's own mission: uiNamespace EEM_intentMissionKey marks it, and
    // fn_localCopyOwned never lets EEM overwrite it (host included).
    // Eden has no scripted "load this folder": its Open dialog is shown and the player picks the
    // mission; this waits up to 120 s for it, then goes on with what is open.
    params [["_i", createHashMap, [createHashMap]]];
    private _m = _i getOrDefault ["mission", ""];
    if (!(_m isEqualType "")) then { _m = ""; };
    if (_m == "") exitWith { "none" };
    uiNamespace setVariable ["EEM_intentMissionKey", toLower _m];
    private _plan = [_m, missionName, worldName] call EEM_fnc_intentMissionPlan;
    diag_log text format ["[EEM] intentMission: %1 (profile '%2', this game's profile '%3'): plan=%4, open now '%5.%6'", _m, _i getOrDefault ["missionProfile", ""], profileName, _plan, missionName, worldName];
    if (_plan != "open") exitWith { _plan };
    // Eden's Open dialog lists the missions of the running profile only (logged above).
    private _tx = ["msg.intentMissionPick", _m] call EEM_fnc_tr;
    systemChat _tx;
    [_tx, 1] call EEM_fnc_menuSay;
    do3DENAction "MissionLoad";
    private _t0 = diag_tickTime;
    waitUntil { uiSleep 0.5; ((([_m, missionName, worldName] call EEM_fnc_intentMissionPlan) isEqualTo "loaded")) || {(diag_tickTime - _t0) > 120} };
    private _after = [_m, missionName, worldName] call EEM_fnc_intentMissionPlan;
    if (_after isEqualTo "loaded") exitWith {
        diag_log text format ["[EEM] intentMission: %1 is open after %2 s", _m, round (diag_tickTime - _t0)];
        "loaded"
    };
    diag_log text format ["[EEM] intentMission: %1 was not opened within 120 s, going on with '%2'", _m, missionName];
    "open"
