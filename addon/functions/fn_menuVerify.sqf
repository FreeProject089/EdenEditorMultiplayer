    // Ask the server to compare its state digest with ours.
    [] call EEM_fnc_sendVerify;
    [(["msg.verifySent"] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
