    // Explicit + loud: wipes the local mission and rebuilds from the latest
    // server snapshot. Never automatic.
    systemChat "[EEM] RESTORE requested — local mission will be replaced";
    diag_log "[EEM] restore requested by user";
    ["EEM", "send", [([createHashMapFromArray [["v", 1], ["kind", "snapshot.restore"], ["sessionId", missionNamespace getVariable ["EEM_sessionId", ""]]]] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
