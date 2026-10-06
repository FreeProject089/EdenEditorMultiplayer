    // What to do when the launch intent names a terrain. PURE: no UI, no engine reads.
    //
    //   [wantWorld, haveWorld, entityCount, tries, installed] call EEM_fnc_intentWorldPlan
    //       -> "proceed" | "switch" | "ask" | "giveup" | "missing"
    //
    //   proceed  no world in the intent, or Eden is already on it (case-insensitive)
    //   missing  the terrain is not installed: switching can never work
    //   giveup   switching was already tried `tries` times (cap 2): stop looping
    //   ask      Eden is on another terrain AND holds entities: never discard silently
    //   switch   Eden is on another terrain and the scenario is empty: safe to replace
    // Order matters: a match wins over everything, so a successful switch ends the loop.
    params ["_want", "_have", "_count", "_tries", "_installed"];
    if (!(_want isEqualType "")) exitWith { "proceed" };
    if (_want == "") exitWith { "proceed" };
    if ((toLower _want) == (toLower _have)) exitWith { "proceed" };
    if (!(_installed isEqualTo true)) exitWith { "missing" };
    if (_tries >= 2) exitWith { "giveup" };
    if (_count > 0) exitWith { "ask" };
    "switch"
