    // Is this a usable Eden entity of ANY shape (object, group, waypoint array,
    // marker string)? isNull throws on an array or a string, so the type is
    // tested first. objNull / grpNull / [] / "" / a number are all "not alive".
    // A nil argument ([_x] where _x is nothing, e.g. a failed create3DENEntity)
    // is "not alive" too: params would leave _e undefined, `param` does not.
    private _e = objNull;
    _e = _this param [0, objNull];
    private _r = false;
    if (_e isEqualType objNull) then { _r = !isNull _e; };
    if (_e isEqualType grpNull) then { _r = !isNull _e; };
    if (_e isEqualType []) then { _r = ((count _e) == 2); };
    if (_e isEqualType "") then { _r = (_e != ""); };
    _r
