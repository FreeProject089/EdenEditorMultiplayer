    // Release a lock I hold.
    //
    //   [uuid] call EEM_fnc_lockRelease       that one entity
    //   [] call EEM_fnc_lockRelease           every lock I hold (server: empty id)
    //
    // The old form always sent an empty entityId, which the server used to answer
    // with lock-missing-entity; an empty id now means "all mine".
    params [["_uuid", "", [""]]];
    private _editing = missionNamespace getVariable ["EEM_editingUuid", ""];
    if ((_uuid == "") || {_uuid == _editing}) then {
        missionNamespace setVariable ["EEM_editingUuid", ""];
        missionNamespace setVariable ["EEM_editingAt", -100];
    };
    ["EEM", "send", [([createHashMapFromArray [["v", 1], ["kind", "lock.release"], ["entityId", _uuid]]] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    diag_log text format ["[EEM] lock.release uuid=%1", _uuid];
    true
