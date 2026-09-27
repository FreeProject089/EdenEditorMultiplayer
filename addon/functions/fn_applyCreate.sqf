    params ["_uuid", "_payload"];
    private _kind = _payload getOrDefault ["kind", "Object"];
    private _class = _payload getOrDefault ["class", "Land_HelipadEmpty_F"];
    private _pos = _payload getOrDefault ["position", [0,0,0]];
    private _ent = create3DENEntity [_kind, _class, _pos];
    if (!isNull _ent) then {
        [_uuid, get3DENEntityID _ent] call EEM_fnc_registerEntity;
        private _attrs = _payload getOrDefault ["attrs", createHashMap];
        { [_ent, _x, _y] call EEM_fnc_setAttrSafe; } forEach _attrs;
        private _rot = _payload getOrDefault ["rotation", nil];
        if (!isNil "_rot") then { [_ent, "rotation", _rot] call EEM_fnc_setAttrSafe; };
    };
