    // The extension attributes of one entity as [[name, value], ...] in spec
    // order (stable, so two reads compare with isEqualTo). Unreadable, wrongly
    // shaped and (unless EEM_allowInit) code values are left out.
    //   [entity, kind] call EEM_fnc_extRead
    params ["_ent", "_kind"];
    private _out = [];
    private _spec = [_kind] call EEM_fnc_extSpec;
    if ((count _spec) == 0) exitWith { _out };
    private _allowInit = missionNamespace getVariable ["EEM_allowInit", false];
    {
        private _name = _x select 0;
        private _isCode = _x select 1;
        private _v = [];
        if (_kind == "Group") then {
            _v = [_ent, _name] call EEM_fnc_groupAttrRead;
        } else {
            if ((_kind == "Object") && {(_name == "crew")}) then {
                _v = [_ent] call EEM_fnc_crewRead;
            } else {
                _v = [_ent, _name, []] call EEM_fnc_attrOr;
            };
        };
        if (!(_v isEqualTo [])) then {
            if ([_v, _isCode] call EEM_fnc_extValid) then {
                if ((!_isCode) || {_allowInit}) then { _out pushBack [_name, _v]; };
            };
        };
    } forEach _spec;
    _out
