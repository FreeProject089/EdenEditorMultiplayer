    // position / rotation write for ANY entity shape. setAttrSafe starts with
    // isNull, which throws on a waypoint array or a marker string, so those two come
    // here. A marker rotation is a scalar (its direction): the wire carries the
    // usual 3-vector and the z component is the direction. A group has no position.
    //   [entity, key, value] call EEM_fnc_setAttrAny
    params ["_ent", "_key", "_val"];
    if (!([_ent] call EEM_fnc_entAlive)) exitWith {
        diag_log text format ["[EEM] setAttrAny SKIP key=%1 (entity not live)", _key];
    };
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
