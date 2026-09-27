    if (missionNamespace getVariable ["EEM_connected", false]) exitWith {
        systemChat "[EEM] already connected";
    };
    [
        missionNamespace getVariable ["EEM_menuUrl", "ws://127.0.0.1:8090"],
        missionNamespace getVariable ["EEM_menuSession", "default"],
        missionNamespace getVariable ["EEM_clientId", ""],
        profileName
    ] call EEM_fnc_netConnect;
    systemChat "[EEM] connecting...";
