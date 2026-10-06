    // The Eden group of a unit: its "Group" connection first (measured in AT9:
    // get3DENConnections lists ["Group", <group>]), `group` as a fallback.
    //   [unit] call EEM_fnc_unitGroup  ->  group, or grpNull
    params ["_u"];
    private _g = grpNull;
    if (!(_u isEqualType objNull)) exitWith { _g };
    if (isNull _u) exitWith { _g };
    private _cc = get3DENConnections _u;
    if (!isNil "_cc") then {
        {
            if ((_x isEqualType []) && {(count _x) >= 2}) then {
                if (((_x select 0) isEqualTo "Group") && {((_x select 1) isEqualType grpNull)}) then { _g = _x select 1; };
            };
        } forEach _cc;
    };
    if (isNull _g) then {
        private _g2 = group _u;
        if (!isNull _g2) then { _g = _g2; };
    };
    _g
