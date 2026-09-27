    params ["_uuid"];
    missionNamespace setVariable ["EEM_editingUuid", _uuid];
    ["EEM", "send", [([createHashMapFromArray [["v", 1], ["kind", "lock.request"], ["entityId", _uuid]]] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
