    // Object or group for a raw Eden entity or numeric Eden id; objNull otherwise.
    //   [raw] call EEM_fnc_resolveEnt  ->  object | group | objNull
    params ["_raw"];
    private _ent = objNull;
    if (_raw isEqualType objNull) then { _ent = _raw; };
    if (_raw isEqualType grpNull) then { _ent = _raw; };
    if (_raw isEqualType 0) then {
        private _e = get3DENEntity _raw;
        if (!isNil "_e") then {
            if (_e isEqualType objNull) then { _ent = _e; };
            if (_e isEqualType grpNull) then { _ent = _e; };
        };
    };
    _ent
