    // Put an object into the top-level layer called _name, creating it if needed; "" removes it from any layer.
    //   [entity, name] call EEM_fnc_layerApply  ->  bool
    // Layers are matched by name because ids differ between Eden sessions.
    // Unverified in Arma: layer ids at all3DENEntities select 6, and add3DENLayer taking the parent id (-1 = top level) on the left.
    params ["_ent", "_name"];
    if (!(_name isEqualType "")) exitWith { false };
    if (!(_ent isEqualType objNull)) exitWith { false };
    if (isNull _ent) exitWith { false };
    if ((count _name) > 120) exitWith { false };
    if (_name == "") exitWith {
        _ent set3DENLayer (-1);
        true
    };
    private _id = -1;
    private _all = all3DENEntities;
    if ((count _all) > 6) then {
        {
            if ((_id < 0) && {(_x isEqualType 0)} && {!([_x] call EEM_fnc_layerGone)}) then {
                private _ln = _x get3DENAttribute "Name";
                if (!isNil "_ln") then {
                    if ((_ln isEqualType []) && {((count _ln) > 0)}) then {
                        if ((_ln select 0) isEqualTo _name) then { _id = _x; };
                    };
                };
            };
        } forEach (_all select 6);
    };
    if (_id < 0) then { _id = (-1) add3DENLayer _name; };
    if (!(_id isEqualType 0)) exitWith { false };
    if (_id < 0) exitWith { false };
    _ent set3DENLayer _id;
    true
