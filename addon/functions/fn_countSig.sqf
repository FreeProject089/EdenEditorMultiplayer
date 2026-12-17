    // The entity counts the capture's count watch compares (fn_captureTick), one per category.
    //   call EEM_fnc_countSig  ->  [objects, groups, triggers, systems, waypoints, markers, layers, comments]
    // all3DENEntities gives -999 instead of an empty list for a category an empty scene lacks
    // (measured in the third 0.6.0 run): counted as -1. Layers and comments are in it since 0.7.0,
    // so a tool that adds or removes one with no history entry still arms the capture (AT358).
    (all3DENEntities select [0, 8]) apply { if (_x isEqualType []) then { count _x } else { -1 } }
