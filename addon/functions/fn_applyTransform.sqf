    params ["_uuid", "_payload"];
    private _ent = [_uuid] call EEM_fnc_edenOfUuid;
    if (isNull _ent) exitWith {};
    private _pos = _payload getOrDefault ["position", nil];
    private _rot = _payload getOrDefault ["rotation", nil];
    if (!isNil "_pos") then { [_ent, "position", _pos] call EEM_fnc_setAttrSafe; };
    if (!isNil "_rot") then { [_ent, "rotation", _rot] call EEM_fnc_setAttrSafe; };
