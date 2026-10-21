    // Put an object into the layer called _name (created when it does not exist yet).
    //
    //   [entity, name] call EEM_fnc_layerApply  ->  bool
    //
    // "" takes it out of any layer. Layers are matched by NAME: the ids differ between
    // two Eden sessions. Only top level layers are addressed (a nested layer path is not
    // synced). UNVERIFIED without an Arma run: all3DENEntities select 6 holding the layer
    // ids, and the add3DENLayer syntax (parent id on the left, -1 = top level).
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
            if ((_id < 0) && {(_x isEqualType 0)}) then {
                private _ln = _x get3DENAttribute "name";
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
