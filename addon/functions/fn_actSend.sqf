    // Send one control frame of a K5 action, stamped with this client's ids.
    //
    //   [kind, extra] call EEM_fnc_actSend      extra = HashMap of the kind's fields
    //
    // sessionId and clientId are added here so no action can forget them, and the
    // frame goes through msgToJson, which escapes every string: a branch name or a
    // label typed in the page never becomes part of the JSON text unescaped.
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
