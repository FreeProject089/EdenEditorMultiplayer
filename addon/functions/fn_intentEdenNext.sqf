    // Pure step machine for fn_intentEden, kept free of UI so the autotest can drive it.
    //   [step, edenOpen, editorFound, islandOpen, stepAge, attempts] call EEM_fnc_intentEdenNext
    //     -> "done" | "giveup" | "retry" | "pickWorld" | "pressEditor" | <same step>
    // A step stuck for 20 s is retried, at most 3 attempts.
    params ["_step", "_eden", "_editor", "_island", "_age", "_tries"];
    if (_eden isEqualTo true) exitWith { "done" };
    if ((_age > 20) && {_tries >= 3}) exitWith { "giveup" };
    if (_age > 20) exitWith { "retry" };
    if (_island isEqualTo true) exitWith { "pickWorld" };
    if ((_editor isEqualTo true) && {_step == "wait"}) exitWith { "pressEditor" };
    _step
