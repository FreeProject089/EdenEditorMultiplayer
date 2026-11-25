    // Read every syncable attribute of one entity: the capture side of generic sync.
    //   [entity, kind, class] call EEM_fnc_genRead  ->  HashMap  property -> value
    // Only fn_attrSpec properties with plain-data values (fn_genValid); [] means absent
    // and is never sent. Code attributes only while EEM_allowInit is on. "_layer" carries
    // the layer path. Groups also have "x." attributes (fn_extRead); EEM_genGroups = false
    // turns the generic group read off if a mod breaks it.
    params ["_ent", "_kind", ["_class", ""]];
    private _out = createHashMap;
    if ((_kind == "Group") && {!(missionNamespace getVariable ["EEM_genGroups", true])}) exitWith { _out };
    if (!([_ent] call EEM_fnc_entAlive)) exitWith { _out };
    private _allow = missionNamespace getVariable ["EEM_allowInit", false];
    {
        private _prop = _x select 0;
        private _isCode = _x select 1;
        if ((!_isCode) || {_allow}) then {
            private _v = [_ent, _prop, []] call EEM_fnc_attrOr;
            if (!(_v isEqualTo [])) then {
                if ([_v] call EEM_fnc_genValid) then { _out set [_prop, _v]; };
            };
        };
    } forEach ([_kind, _class] call EEM_fnc_attrSpec);
    if (_kind != "Group") then {
        private _lp = [_ent] call EEM_fnc_layerPath;
        if (_lp != "") then { _out set ["_layer", _lp]; };
    };
    _out
