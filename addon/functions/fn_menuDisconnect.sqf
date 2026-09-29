    ["EEM", "disconnect", []] call EEM_fnc_extCall;
    missionNamespace setVariable ["EEM_connected", false];
    systemChat ("[EEM] " + (["msg.disconnected"] call EEM_fnc_tr));
