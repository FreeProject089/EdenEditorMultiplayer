    // The name of the Eden layer an object is in, "" for none.
    //
    //   [entity] call EEM_fnc_layerPath  ->  string
    //
    // Layers travel as the generic attribute "a._layer". get3DENLayer returns the layer
    // id (-1 = none) and the layer own "name" attribute gives its name.
    // UNVERIFIED without an Arma run: that get3DENAttribute accepts a layer id.
    params ["_ent"];
    if (!(_ent isEqualType objNull)) exitWith { "" };
    if (isNull _ent) exitWith { "" };
    private _lid = get3DENLayer _ent;
    if (isNil "_lid") exitWith { "" };
    if (!(_lid isEqualType 0)) exitWith { "" };
    if (_lid < 0) exitWith { "" };
    private _nm = _lid get3DENAttribute "name";
    if (isNil "_nm") exitWith { "" };
    if (!(_nm isEqualType [])) exitWith { "" };
    if ((count _nm) == 0) exitWith { "" };
    private _s = _nm select 0;
    if (!(_s isEqualType "")) exitWith { "" };
    _s
