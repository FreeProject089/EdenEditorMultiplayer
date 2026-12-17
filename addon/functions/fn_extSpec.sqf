    // Extension attributes: the Eden attributes synced beyond position, rotation, class,
    // name, description and init.
    //   [kind] call EEM_fnc_extSpec  ->  [[attributeName, isCode], ...]
    // Names are Cfg3DEN property names (tools/arma_config_dump.py). They travel as "x." + name,
    // are checked by fn_extValid and are not part of the convergence digest.
    // isCode values are SQF and sync only when EEM_allowInit is on, like init.
    params ["_kind"];
    private _r = [];
    // The seat of a unit in a vehicle (fn_crewRead): a virtual attribute, like the group leader.
    if (_kind == "Object") then {
        _r = [["crew", false]];
    };
    if (_kind == "Group") then {
        _r = [["groupID", false], ["combatMode", false], ["behaviour", false], ["formation", false], ["speedMode", false], ["leader", false]];
    };
    if (_kind == "Trigger") then {
        _r = [["text", false], ["size2", false], ["size3", false], ["IsRectangle", false], ["TriggerType", false], ["ActivationBy", false], ["activationByOwner", false], ["activationType", false], ["repeatable", false], ["triggerInterval", false], ["interuptable", false], ["timeout", false], ["condition", true], ["onActivation", true], ["onDeactivation", true]];
    };
    if (_kind == "Waypoint") then {
        _r = [["name", false], ["description", false], ["completionRadius", false], ["combatMode", false], ["behaviour", false], ["formation", false], ["speedMode", false], ["timeout", false], ["show2D", false], ["show3D", false], ["condition", true], ["onActivation", true], ["script", true]];
    };
    if (_kind == "Marker") then {
        _r = [["markerName", false], ["text", false], ["size2", false], ["markerType", false], ["brush", false], ["baseColor", false], ["alpha", false]];
    };
    _r
