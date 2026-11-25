    // Whether this installation knows the class an entity.create names.
    //   [kind, class] call EEM_fnc_classAvailable  ->  true | false
    // A client lacking the class must neither drop the op (silent divergence) nor
    // create it (null entity, baseline wrong for good): it parks it (fn_missingPark).
    // A kind with no class catalogue counts as available, or every trigger would park.
    params [["_kind", "", [""]], ["_class", "", [""]]];
    private _root = [_kind] call EEM_fnc_classRoot;
    if (_root == "") exitWith { true };
    if (_class == "") exitWith { false };
    // Waypoint classes live one level down: CfgWaypoints >> <category> >> <class>,
    // the same walk BIS fn_3DENEntityMenu does.
    if (_kind == "Waypoint") exitWith {
        private _found = isClass (configFile >> _root >> _class);
        {
            if (isClass (_x >> _class)) then { _found = true; };
        } forEach (configProperties [configFile >> _root, "isClass _x"]);
        _found
    };
    isClass (configFile >> _root >> _class)
