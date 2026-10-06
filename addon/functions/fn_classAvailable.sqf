    // Does THIS installation know the class an entity.create names?
    //
    //   [kind, class] call EEM_fnc_classAvailable  ->  true | false
    //
    // K2: a client whose config lacks the class must not drop the op (that is a
    // silent divergence from the server) and must not try to create it (the engine
    // answers with a null entity and a log line, and the baseline then disagrees
    // with the server for ever). It PARKS the op instead (fn_missingPark).
    //
    // A kind with no class catalogue is reported available: there is nothing to
    // check, and refusing what cannot be checked would park every trigger.
    params [["_kind", "", [""]], ["_class", "", [""]]];
    private _root = [_kind] call EEM_fnc_classRoot;
    if (_root == "") exitWith { true };
    if (_class == "") exitWith { false };
    // Waypoint classes live one level down: CfgWaypoints >> <category> >> <class>
    // (functions_f config: A3 >> Land, A3 >> Artillery; BIS fn_3DENEntityMenu walks
    // the categories the same way). The engine own classes (Move, ...) are matched
    // by the same walk, and by name directly as a last resort.
    if (_kind == "Waypoint") exitWith {
        private _found = isClass (configFile >> _root >> _class);
        {
            if (isClass (_x >> _class)) then { _found = true; };
        } forEach (configProperties [configFile >> _root, "isClass _x"]);
        _found
    };
    isClass (configFile >> _root >> _class)
