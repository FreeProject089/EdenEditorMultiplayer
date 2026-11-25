    // Decide what to do when the launch intent names a terrain. Pure: no UI, no engine reads.
    //   [wantWorld, haveWorld, entityCount, tries, installed] call EEM_fnc_intentWorldPlan
    //       -> "proceed" | "switch" | "ask" | "giveup" | "missing"
    //
    //   proceed  no world in the intent, or Eden is already on it (case-insensitive)
    //   missing  the terrain is not installed, so switching can never work
    //   giveup   switching was already tried twice: stop looping
    //   ask      another terrain with entities in the scenario: never discard silently
    //   switch   another terrain and an empty scenario: safe to replace
    // A match is tested first so that a successful switch ends the loop.
    params ["_want", "_have", "_count", "_tries", "_installed"];
    if (!(_want isEqualType "")) exitWith { "proceed" };
    if (_want == "") exitWith { "proceed" };
    if ((toLower _want) == (toLower _have)) exitWith { "proceed" };
    if (!(_installed isEqualTo true)) exitWith { "missing" };
    if (_tries >= 2) exitWith { "giveup" };
    if (_count > 0) exitWith { "ask" };
    "switch"
