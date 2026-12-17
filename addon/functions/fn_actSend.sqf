    // Send one control frame of a panel action, stamped with this client's ids.
    //   [kind, extra] call EEM_fnc_actSend  ->  true      extra = HashMap of the kind's fields
    // msgToJson escapes every string, so text typed in the page never reaches the
    // JSON unescaped.
    params [["_kind", "", [""]], ["_extra", createHashMap, [createHashMap]]];
    private _m = createHashMapFromArray [
        ["v", 1], ["kind", _kind],
        ["sessionId", call EEM_fnc_actSid],
        ["clientId", missionNamespace getVariable ["EEM_clientId", ""]]
    ];
    { _m set [_x, _y]; } forEach _extra;
    _m set ["reqId", (call EEM_fnc_actReqId)];
    ["EEM", "send", [([_m] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    diag_log text format ["[EEM] act sent %1", _kind];
    true
