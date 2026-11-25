    // Send one live.update frame; throttling is the caller's job.
    //   [items, phase] call EEM_fnc_liveSend
    params [["_items", [], [[]]], ["_phase", "drag", [""]]];
    private _msg = [_items, _phase] call EEM_fnc_liveMsg;
    if ((_msg get "sessionId") == "") exitWith { diag_log "[EEM] liveSend: no session, frame dropped"; false };
    ["EEM", "send", [([_msg] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    true
