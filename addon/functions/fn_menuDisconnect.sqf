    ["EEM", "disconnect", []] call EEM_fnc_extCall;
    missionNamespace setVariable ["EEM_connected", false];
    systemChat "[EEM] disconnected (local editing continues offline)";
