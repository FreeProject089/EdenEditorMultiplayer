    // Read one group attribute with the SCRIPT command that mirrors it, never
    // get3DENAttribute: that call throws on an Eden group for attributes it does
    // not have (position, itemClass), which aborts a whole snapshot. The Cfg3DEN
    // expression of each attribute is the matching setter (groupID calls
    // setGroupIdGlobal, ...), so these are the values the Attributes dialog shows.
    // [] = unreadable.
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
