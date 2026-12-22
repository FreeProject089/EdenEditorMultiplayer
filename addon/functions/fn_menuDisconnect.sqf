    // Close the server connection from the menu.
    ["drop", "disconnected"] call EEM_fnc_seatProof;
    ["EEM", "disconnect", []] call EEM_fnc_extCall;
    missionNamespace setVariable ["EEM_connected", false];
    [(["msg.disconnected"] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
