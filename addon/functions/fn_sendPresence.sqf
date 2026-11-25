    // Send one presence.update, built by presenceMsg.
    //   [uuids, camera, editing] call EEM_fnc_sendPresence
    //       camera  = [[x,y,z] ASL, [dx,dy,dz]]
    //       editing = uuid of the entity under edit, or "" (optional)
    // The colour rides on every frame so a change shows at once.
    params [["_uuids", [], [[]]], ["_cam", [], [[]]], ["_editing", "", [""]]];
    private _msg = [_uuids, _cam, _editing] call EEM_fnc_presenceMsg;
    // Sent directly: EEM_outbox is not drained by anything.
    ["EEM", "send", [([_msg] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
