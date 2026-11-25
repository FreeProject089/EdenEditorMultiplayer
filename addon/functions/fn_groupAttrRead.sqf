    // Read one group attribute with its mirroring script command, never get3DENAttribute:
    // that throws on a group for attributes it lacks and aborts a whole snapshot.
    // Each Cfg3DEN expression calls the matching setter, so these are the dialog's values.
    //   [group, name] call EEM_fnc_groupAttrRead  ->  value | [] when unreadable
    params ["_g", "_n"];
    private _r = [];
    if (isNull _g) exitWith { _r };
    if (_n == "groupID") then { _r = groupId _g; };
    if (_n == "combatMode") then { _r = combatMode _g; };
    if (_n == "behaviour") then {
        private _ld = leader _g;
        if (!isNull _ld) then { _r = behaviour _ld; };
    };
    if (_n == "formation") then { _r = formation _g; };
    if (_n == "speedMode") then { _r = speedMode _g; };
    // The leader travels as the uuid of its unit; [] while it has none or is not registered.
    if (_n == "leader") then {
        private _lu = leader _g;
        if (!isNull _lu) then {
            private _lid = [(get3DENEntityID _lu)] call EEM_fnc_uuidOfEden;
            if (_lid != "") then { _r = _lid; };
        };
    };
    _r
