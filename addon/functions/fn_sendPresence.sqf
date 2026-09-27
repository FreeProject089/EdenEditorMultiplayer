    params ["_uuids", "_cam"];
    private _msg = createHashMapFromArray [
        ["v", 1], ["kind", "presence.update"],
        ["selection", _uuids],
        ["camera", _cam],
        ["editing", missionNamespace getVariable ["EEM_editingUuid", ""]]
    ];
    // Direct transport (the legacy EEM_outbox is dormant — nothing drains it).
    ["EEM", "send", [([_msg] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
