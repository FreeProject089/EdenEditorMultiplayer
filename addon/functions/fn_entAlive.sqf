    // Is this a usable Eden entity of any shape (object, group, waypoint array,
    // marker string)? isNull throws on arrays and strings, so the type is tested first.
    //   [entity] call EEM_fnc_entAlive  ->  bool
    // `param` rather than `params` so a nil argument (a failed create) reads as not alive.
    private _e = objNull;
    _e = _this param [0, objNull];
    private _r = false;
    if (_e isEqualType objNull) then { _r = !isNull _e; };
    if (_e isEqualType grpNull) then { _r = !isNull _e; };
    if (_e isEqualType []) then { _r = ((count _e) == 2); };
    if (_e isEqualType "") then { _r = (_e != ""); };
    _r
