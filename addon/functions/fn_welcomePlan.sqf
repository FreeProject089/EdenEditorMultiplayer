    // Decide what to do with the first-launch Welcome display. Pure: no UI, no logging.
    //   [intentPending, autoEden, welcomeUp, age, tries, sinceAct] call EEM_fnc_welcomePlan
    //     -> "none" | "wait" | "close" | "giveup"
    // RscDisplayWelcome (idd 999999, Continue is idc 1) covers the main menu on a new profile and
    // blocks -editor. It is only touched when a launch intent with autoEden is pending.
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
