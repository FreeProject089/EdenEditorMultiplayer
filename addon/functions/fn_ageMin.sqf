    // An age in whole minutes for the dock's "... min ago" lines, or -1 when it cannot be told.
    //   [ageSeconds] call EEM_fnc_ageMin  ->  number >= 0, or -1
    // -1 for anything that is not a finite number and for an age above 30 days: what a time of 0,
    // a time in seconds read as milliseconds or a clock from another PC turns into. The caller then
    // shows nothing rather than a huge count (the "20000 days ago" seen elsewhere on 2026-12-15).
    // A small negative age (the other PC's clock a few seconds ahead) reads as 0.
    params [["_s", -1]];
    if (!(_s isEqualType 0)) exitWith { -1 };
    if (!(finite _s)) exitWith { -1 };
    if (_s < -600) exitWith { -1 };
    if (_s > (30 * 86400)) exitWith { -1 };
    floor ((_s max 0) / 60)
