    if (missionNamespace getVariable ["EEM_connected", false]) exitWith {
        [(["msg.alreadyConnected"] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
    };
    [
        missionNamespace getVariable ["EEM_menuUrl", "ws://127.0.0.1:8090"],
        missionNamespace getVariable ["EEM_menuSession", "default"],
        missionNamespace getVariable ["EEM_clientId", ""],
        call EEM_fnc_myName
    ] call EEM_fnc_netConnect;
    [(["msg.connecting"] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
