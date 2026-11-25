    // The config section that defines the classes of an Eden entity kind, or "" for
    // a kind with no class catalogue (Group, Trigger, Layer, Comment).
    //   ["Object"] call EEM_fnc_classRoot  ->  "CfgVehicles"
    params [["_kind", "", [""]]];
    private _root = "";
    if ((_kind == "Object") || {_kind == "Logic"}) then { _root = "CfgVehicles"; };
    if (_kind == "Marker") then { _root = "CfgMarkers"; };
    if (_kind == "Waypoint") then { _root = "CfgWaypoints"; };
    _root
