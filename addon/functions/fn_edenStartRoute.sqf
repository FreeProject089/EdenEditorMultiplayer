    // Pure: how a pending launch intent opens Eden (no UI, no engine reads, no logging).
    //   [intent] call EEM_fnc_edenStartRoute  ->  "none" | "terrain" | "choose"
    // "terrain"  the intent names a terrain: Editor, that terrain, Continue (fn_intentEdenPick).
    // "choose"   no terrain named ("Open Eden at start", or a session whose terrain is unknown):
    //            Editor, then the game's own terrain selection stays open for the person.
    // "none"     autoEden is off: nothing is opened.
    // A default terrain is never forced: Continue on an unpicked list would open Altis.
    if ((count _this) < 1) exitWith { "none" };
    private _i = _this select 0;
    if (!(_i isEqualType createHashMap)) exitWith { "none" };
    if (!((_i getOrDefault ["autoEden", false]) isEqualTo true)) exitWith { "none" };
    private _w = _i getOrDefault ["world", ""];
    if (!(_w isEqualType "")) exitWith { "choose" };
    if ((trim _w) == "") exitWith { "choose" };
    "terrain"
