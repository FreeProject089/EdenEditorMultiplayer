    // Pure decision for the first-launch Welcome display (no UI, no logging: testable in the autotest).
    //   [intentPending, autoEden, welcomeUp, age, tries, sinceAct] call EEM_fnc_welcomePlan
    //     -> "none" | "wait" | "close" | "giveup"
    // FACT (docs/3DEN_API_AUDIT.md, "First launch"): RscDisplayWelcome (idd 999999) is opened by
    // RscDisplayMain.sqf on top of the main menu on a new profile; its Continue button is idc 1.
    // It is only ever touched when a launch intent with autoEden is pending: without one, "none".
    //   age      seconds since the Welcome display was first seen
    //   tries    how many times we already tried to close it
    //   sinceAct seconds since the last try
    params ["_pending", "_auto", "_up", "_age", "_tries", "_since"];
    if (!(_pending isEqualTo true)) exitWith { "none" };
    if (_auto isEqualTo false) exitWith { "none" };
    if (!(_up isEqualTo true)) exitWith { "none" };
    if ((_tries >= 3) && {_since > 5}) exitWith { "giveup" };
    if (_tries >= 3) exitWith { "wait" };
    if (_age < 2) exitWith { "wait" };
    if (_tries == 0) exitWith { "close" };
    if (_since > 5) exitWith { "close" };
    "wait"
