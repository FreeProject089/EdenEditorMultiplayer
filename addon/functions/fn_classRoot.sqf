    // The config section that defines the classes of an Eden entity KIND, or ""
    // for a kind that has no class catalogue to check (Group, Trigger, Layer,
    // Comment: nothing there can be "missing content").
    //
    //   ["Object"] call EEM_fnc_classRoot  ->  "CfgVehicles"
    params [["_kind", "", [""]]];
    private _root = "";
    if ((_kind == "Object") || {_kind == "Logic"}) then { _root = "CfgVehicles"; };
    if (_kind == "Marker") then { _root = "CfgMarkers"; };
    if (_kind == "Waypoint") then { _root = "CfgWaypoints"; };
    _root
