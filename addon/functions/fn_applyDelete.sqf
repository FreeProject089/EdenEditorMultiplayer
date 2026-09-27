    params ["_uuid"];
    private _ent = [_uuid] call EEM_fnc_edenOfUuid;
    if (isNull _ent) exitWith {}; // idempotent
    delete3DENEntities [_ent];
    [_uuid] call EEM_fnc_forgetEntity;
