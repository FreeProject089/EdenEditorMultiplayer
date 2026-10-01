    missionNamespace setVariable ["EEM_editingUuid", ""];
    missionNamespace setVariable ["EEM_editingAt", -100];
    ["EEM", "send", [([createHashMapFromArray [["v", 1], ["kind", "lock.release"], ["entityId", ""]]] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
