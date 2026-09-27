    params ["_uuid", "_payload"];
    private _ent = [_uuid] call EEM_fnc_edenOfUuid;
    if (isNull _ent) exitWith {};
    [_ent, _payload get "key", _payload get "value", (_payload getOrDefault ["remove", false])] call EEM_fnc_setAttrSafe;
