    // Attribute write for any entity shape.
    //   [entity, key, value] call EEM_fnc_setAttrAny
    // setAttrSafe starts with isNull, which throws on a waypoint array or a marker string.
    // A marker's and a trigger's rotation is a scalar (fn_hashEntity): the z of the wire's
    // 3-vector. A group has no position.
    params ["_ent", "_key", "_val"];
    if (!([_ent] call EEM_fnc_entAlive)) exitWith {
        diag_log text format ["[EEM] setAttrAny SKIP key=%1 (entity not live)", _key];
    };
    private _scalarRot = false;
    if ((_ent isEqualType objNull) && {_key == "rotation"}) then {
        private _curR = [_ent, "rotation", []] call EEM_fnc_attrOr;
        if (_curR isEqualType 0) then { _scalarRot = true; };
    };
    if (_scalarRot && {!(["rotation", _val] call EEM_fnc_attrAllowed)}) exitWith {
        diag_log text format ["[EEM] setAttrAny REFUSED rotation %1 for %2 by the allowlist", _val, typeOf _ent];
    };
    if (_scalarRot) exitWith { _ent set3DENAttribute ["rotation", (_val select 2)]; };
    if (_ent isEqualType objNull) exitWith { [_ent, _key, _val, false] call EEM_fnc_setAttrSafe; };
    if (_ent isEqualType grpNull) exitWith {
        diag_log text format ["[EEM] setAttrAny SKIP key=%1 (a group has no such attribute)", _key];
    };
    if (!([_key, _val] call EEM_fnc_attrAllowed)) exitWith {
        diag_log text format ["[EEM] setAttrAny REFUSED key=%1 by the allowlist", _key];
    };
    if ((_key == "rotation") && {(_ent isEqualType [])}) exitWith {
        diag_log "[EEM] setAttrAny SKIP rotation (a waypoint has none)";
    };
    if ((_key == "rotation") && {(_ent isEqualType "")}) exitWith {
        _ent set3DENAttribute ["rotation", (_val select 2)];
    };
    _ent set3DENAttribute [_key, _val];
