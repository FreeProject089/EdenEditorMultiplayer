    // Send one presence.update (K3).
    //
    //   [uuids, camera, editing] call EEM_fnc_sendPresence
    //       camera  = [[x,y,z] ASL, [dx,dy,dz]]
    //       editing = uuid of the entity under edit, or "" (optional)
    //
    // The frame is built by presenceMsg (fields: camera, selection max 64, editing,
    // name max 32, color '#rrggbb[aa]' per K6). Colour travels with every frame
    // rather than in a separate message, so a change is visible at once.
    params [["_uuids", [], [[]]], ["_cam", [], [[]]], ["_editing", "", [""]]];
    private _msg = [_uuids, _cam, _editing] call EEM_fnc_presenceMsg;
    // Direct transport (the legacy EEM_outbox is dormant - nothing drains it).
    ["EEM", "send", [([_msg] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
