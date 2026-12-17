    // Every selected Eden entity, all kinds.
    //   [] call EEM_fnc_selectedAll  ->  mixed array: objects, groups, waypoint arrays, marker names...
    (get3DENSelected "object") + (get3DENSelected "group") +
    (get3DENSelected "trigger") + (get3DENSelected "waypoint") +
    (get3DENSelected "logic") + (get3DENSelected "marker") +
    (get3DENSelected "comment")
