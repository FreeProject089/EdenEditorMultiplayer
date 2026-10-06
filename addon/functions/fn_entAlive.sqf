    // Is this a usable Eden entity of ANY shape (object, group, waypoint array,
    // marker string)? isNull throws on an array or a string, so the type is
    // tested first. objNull / grpNull / [] / "" / a number are all "not alive".
    params ["_e"];
    private _r = false;
    if (_e isEqualType objNull) then { _r = !isNull _e; };
    if (_e isEqualType grpNull) then { _r = !isNull _e; };
    if (_e isEqualType []) then { _r = ((count _e) == 2); };
    if (_e isEqualType "") then { _r = (_e != ""); };
    _r
