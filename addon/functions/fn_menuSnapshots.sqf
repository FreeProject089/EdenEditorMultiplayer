    ["EEM", "send", [([createHashMapFromArray [["v", 1], ["kind", "snapshot.list"], ["sessionId", missionNamespace getVariable ["EEM_sessionId", ""]]]] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    systemChat "[EEM] snapshot list requested (see RPT)";
