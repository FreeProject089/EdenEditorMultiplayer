    // onLoad of RscDisplayEEMAddons (Eden panel Settings > Mod support > Addons, or the main-menu window).
    //   [display] call EEM_fnc_addonsLoad  ->  bool
    // The display is handed over by onLoad itself (findDisplay does not know it yet, AGENTS.md 4.11).
    // Kept in uiNamespace: the window can be open in Eden, and a preview replaces missionNamespace.
    // Opening the window reads the folder at once, so what it shows is never older than the window.
    params [["_d", displayNull, [displayNull]]];
    if (isNull _d) exitWith { diag_log "[EEM] addonsLoad: no display"; false };
    uiNamespace setVariable ["EEM_addonsDisplay", _d];
    uiNamespace setVariable ["EEM_addonsPending", ""];
    uiNamespace setVariable ["EEM_addonsRows", []];
    (_d displayCtrl 314314) ctrlSetText "";
    (_d displayCtrl 314316) ctrlSetText "";
    (_d displayCtrl 314317) ctrlEnable false;
    (_d displayCtrl 314318) ctrlEnable false;
    diag_log "[EEM] addonsLoad: Addons window opened, reading the folder";
    ["check"] call EEM_fnc_addonsAct;
    true
