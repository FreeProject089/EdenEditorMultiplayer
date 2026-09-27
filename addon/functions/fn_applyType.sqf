    params ["_uuid", "_payload"];
    private _ent = [_uuid] call EEM_fnc_edenOfUuid;
    if (isNull _ent) exitWith {};
    private _ot = _payload getOrDefault ["objectType", nil];
    private _lt = _payload getOrDefault ["logicType", nil];
    // BINARY form: [objects] set3DENObjectType classname
    if (!isNil "_ot") then { [_ent] set3DENObjectType _ot; };
    if (!isNil "_lt") then { [_ent] set3DENLogicType _lt; };
