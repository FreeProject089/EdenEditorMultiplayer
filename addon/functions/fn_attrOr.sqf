    // get3DENAttribute that cannot leave the caller with an undefined variable.
    // Measured 2026-10-06: on a trigger (itemClass, size2, ...), a group or a marker
    // the engine aborts the read and the call returns NOTHING, so a caller that did
    // `private _v = [..] call EEM_fnc_getAttr; _v isEqualTo []` died with
    // "Variable undefined". The nil is caught here, once, and logged once per
    // attribute name (a repeat would flood the RPT at capture rate).
    //   [entity, name, default] call EEM_fnc_attrOr  ->  value, or default
    params ["_ent", "_name", "_def"];
    private _t = [_ent, _name] call EEM_fnc_getAttr;
    // A unit whose unitLoadout attribute reads back nothing (measured 2026-10-20: the
    // read of a freshly placed B_medic_F returned nothing, so an Arsenal edit was never
    // seen) is read from the object itself: getUnitLoadout is the very array the
    // Arsenal stores in that attribute, and set3DENAttribute accepts it back.
    private _fb = [];
    if (isNil "_t" && {(_name == "unitLoadout")} && {(_ent isEqualType objNull)}) then {
        if (!isNull _ent) then { if (_ent isKindOf "CAManBase") then { _fb = getUnitLoadout _ent; }; };
    };
    if (isNil "_t") exitWith {
        if ((count _fb) > 0) exitWith { _fb };
        private _seen = missionNamespace getVariable ["EEM_nilReads", createHashMap];
        if (!(_name in _seen)) then {
            _seen set [_name, true];
            missionNamespace setVariable ["EEM_nilReads", _seen];
            diag_log text format ["[EEM] attrOr: read of %1 returned nothing (entity %2); using the default", _name, _ent];
        };
        _def
    };
    _t
