    missionNamespace setVariable ["EEM_editingUuid", ""];
    ["EEM", "send", [([createHashMapFromArray [["v", 1], ["kind", "lock.release"], ["entityId", ""]]] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
