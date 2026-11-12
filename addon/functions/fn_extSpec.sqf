    // Extension attributes: the readable, writable Eden attributes of the kinds
    // that EEM syncs beyond position/rotation/class/name/description/init.
    //
    //   [kind] call EEM_fnc_extSpec  ->  [[attributeName, isCode], ...]
    //
    // Names are the data/property values of Cfg3DEN (3den.pbo config.bin, read
    // with tools/arma_config_dump.py on 2026-10-06): Group, Trigger, Waypoint,
    // Marker. They travel as entity attributes under the key "x." + name, are
    // bounded and typed (fn_extValid), and are NOT part of the convergence digest.
    // isCode = the value is SQF (statements, conditions): synced only when
    // EEM_allowInit is on, exactly like init (fn_attrAllowed).
    params ["_kind"];
    private _r = [];
    // 0.4.6: the seat of a unit in a vehicle (fn_crewRead): a virtual attribute, like the group leader.
    if (_kind == "Object") then {
        _r = [["crew", false]];
    };
    if (_kind == "Group") then {
        _r = [["groupID", false], ["combatMode", false], ["behaviour", false], ["formation", false], ["speedMode", false], ["leader", false]];
    };
    if (_kind == "Trigger") then {
        _r = [["text", false], ["size2", false], ["IsRectangle", false], ["TriggerType", false], ["ActivationBy", false], ["activationByOwner", false], ["activationType", false], ["repeatable", false], ["triggerInterval", false], ["interuptable", false], ["timeout", false], ["condition", true], ["onActivation", true], ["onDeactivation", true]];
    };
    if (_kind == "Waypoint") then {
        _r = [["name", false], ["description", false], ["completionRadius", false], ["combatMode", false], ["behaviour", false], ["formation", false], ["speedMode", false], ["timeout", false], ["show2D", false], ["show3D", false], ["condition", true], ["onActivation", true], ["script", true]];
    };
    if (_kind == "Marker") then {
        _r = [["markerName", false], ["text", false], ["size2", false], ["markerType", false], ["brush", false], ["baseColor", false], ["alpha", false]];
    };
    _r
