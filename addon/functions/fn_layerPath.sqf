    // The name of the Eden layer an object is in, "" for none (synced as attribute "a._layer").
    //   [entity] call EEM_fnc_layerPath  ->  string
    // Unverified in Arma: that get3DENAttribute accepts a layer id.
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
