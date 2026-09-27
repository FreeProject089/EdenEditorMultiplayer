    params ["_uuid", "_payload"];
    private _kind = _payload getOrDefault ["kind", "Object"];
    private _class = _payload getOrDefault ["class", "Land_HelipadEmpty_F"];
    private _pos = _payload getOrDefault ["position", [0,0,0]];
    private _ent = create3DENEntity [_kind, _class, _pos];
    if (isNull _ent) then {
        diag_log text format ["[EEM] applyCreate FAILED kind=%1 class=%2 pos=%3", _kind, _class, _pos];
    } else {
        private _eid = get3DENEntityID _ent;
        diag_log text format ["[EEM] applyCreate ok uuid=%1 edenId=%2 idType=%3", _uuid, _eid, typeName _eid];
        [_uuid, _eid] call EEM_fnc_registerEntity;
        private _attrs = _payload getOrDefault ["attrs", createHashMap];
        { [_ent, _x, _y] call EEM_fnc_setAttrSafe; } forEach _attrs;
        private _rot = _payload getOrDefault ["rotation", nil];
        if (!isNil "_rot") then { [_ent, "rotation", _rot] call EEM_fnc_setAttrSafe; };
    };
