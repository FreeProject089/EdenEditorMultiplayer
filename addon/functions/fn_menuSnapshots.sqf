    ["EEM", "send", [([createHashMapFromArray [["v", 1], ["kind", "snapshot.list"], ["sessionId", missionNamespace getVariable ["EEM_sessionId", ""]]]] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    [(["msg.snapshotListRequested"] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
