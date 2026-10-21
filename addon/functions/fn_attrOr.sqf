    // get3DENAttribute that cannot leave the caller with an undefined variable.
    // Measured 2026-10-06: on a trigger (itemClass, size2, ...), a group or a marker
    // the engine aborts the read and the call returns NOTHING, so a caller that did
    // `private _v = [..] call EEM_fnc_getAttr; _v isEqualTo []` died with
    // "Variable undefined". The nil is caught here, once, and logged once per
    // attribute name (a repeat would flood the RPT at capture rate).
    //   [entity, name, default] call EEM_fnc_attrOr  ->  value, or default
    params ["_ent", "_name", "_def"];
    // Eden has NO attribute called unitLoadout: the name is absent from the executable attribute
    // table and from every Cfg3DEN class (3den.pbo, ui_f, functions_f_bootcamp, read 2026-10-21).
    // A unit placed in Eden is a real man whose inventory is live engine state; Eden persists it
    // with save3DENInventory (the Arsenal OK button does exactly that) and its own SQF export
    // reads it with getUnitLoadout (3den.pbo fn_3DENExportSQF). So a man is read from the object,
    // never through get3DENAttribute (which returned nothing or [], depending on the build).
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
