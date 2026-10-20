    // D1: what to do about the terrain when joining. PURE: no UI, no engine reads.
    //
    //   [sessionWorld, haveWorld, detachedChosen] call EEM_fnc_detachPlan
    //       -> "same" | "choose" | "detached"
    //
    //   same      the session says no terrain, or it is the one loaded here (case-insensitive)
    //   choose    another terrain and no decision yet: offer "Switch to <terrain>" and "Stay here"
    //   detached  another terrain and the person chose to stay: join without applying anything
    params ["_want", "_have", "_det"];
    if (!(_want isEqualType "")) exitWith { "same" };
    if (_want == "") exitWith { "same" };
    if ((toLower _want) == (toLower _have)) exitWith { "same" };
    if (_det isEqualTo true) exitWith { "detached" };
    "choose"
