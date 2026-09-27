    params ["_entity", "_attr"];
    private _v = _entity get3DENAttribute _attr;
    if (isNil "_v") exitWith { [] };
    if (_v isEqualType [] && {count _v == 1}) then { _v select 0 } else { _v }
