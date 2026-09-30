    // Build (do not send) one presence.update frame (K3).
    //
    //   [uuids, camera, editing] call EEM_fnc_presenceMsg  ->  HashMap
    //       camera  = [[x,y,z] ASL, [dx,dy,dz]]
    //       editing = uuid of the entity under edit, or "" (optional)
    //
    // Split from sendPresence so the SHAPE can be tested without a socket. Every
    // field is kept small and well-formed here (selection <= 64 strings, name <= 32
    // printable characters, colour '#rrggbb[aa]'); the server sanitises them again.
    params [["_uuids", [], [[]]], ["_cam", [], [[]]], ["_editing", "", [""]]];
    private _color = [missionNamespace getVariable ["EEM_myColor", []]] call EEM_fnc_colorToHex;
    private _sel = _uuids select { _x isEqualType "" };
    if ((count _sel) > 64) then { _sel = _sel select [0, 64]; };
    private _name = "";
    {
        if ((_x >= 32) && {_x != 127}) then { _name = _name + (toString [_x]); };
    } forEach (toArray (call EEM_fnc_myName));
    if ((count _name) > 32) then { _name = _name select [0, 32]; };
    createHashMapFromArray [
        ["v", 1], ["kind", "presence.update"],
        ["selection", _sel],
        ["camera", _cam],
        ["color", _color],
        ["name", _name],
        ["editing", _editing]
    ]
