    // get3DENAttribute that never leaves the caller with an undefined variable.
    //   [entity, name, default] call EEM_fnc_attrOr  ->  value, or default
    // On some triggers, groups and markers the engine aborts the read and returns
    // nothing. The nil becomes the default, logged once per attribute name.
    params ["_ent", "_name", "_def"];
    // Eden has no "unitLoadout" attribute: a unit's inventory is live engine state
    // (saved with save3DENInventory, exported with getUnitLoadout), so it is read
    // from the object, never through get3DENAttribute.
    if ((_name == "unitLoadout") && {(_ent isEqualType objNull)}) exitWith {
        private _ld = [];
        if (!isNull _ent) then { if (_ent isKindOf "CAManBase") then { _ld = getUnitLoadout _ent; }; };
        if ((count _ld) == 0) exitWith { _def };
        _ld
    };
    private _t = [_ent, _name] call EEM_fnc_getAttr;
    if (isNil "_t") exitWith {
        private _seen = missionNamespace getVariable ["EEM_nilReads", createHashMap];
        if (!(_name in _seen)) then {
            _seen set [_name, true];
            missionNamespace setVariable ["EEM_nilReads", _seen];
            diag_log text format ["[EEM] attrOr: read of %1 returned nothing (entity %2); using the default", _name, _ent];
        };
        _def
    };
    _t
