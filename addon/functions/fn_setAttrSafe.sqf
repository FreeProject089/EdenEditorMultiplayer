    params ["_ent", "_key", "_val"];
    // BINARY form: entity set3DENAttribute [class, value].
    // try/catch is unavailable in SQF; guard defensively. [] is EEM's
    // "absent" sentinel (EEM_fnc_getAttr) — never write it as a value.
    if (isNil "_key" || {isNil "_val"} || {_val isEqualTo []} || {isNull _ent}) exitWith {};
    _ent set3DENAttribute [_key, _val];
