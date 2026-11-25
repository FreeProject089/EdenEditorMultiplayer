    // Auto-save interval: the host saves a version on the server every N minutes.
    //   [minutes] call EEM_fnc_autoSaveSet  ->  Boolean (true = stored)
    // minutes is 0 (off), 5, 10 or 30, kept in profileNamespace. Only the host saves,
    // so the server's ring of 10 versions is not flooded by every member (fn_autoSaveTick).
    params [["_min", 0, [0]]];
    if !(_min in [0, 5, 10, 30]) exitWith {
        diag_log text format ["[EEM] autoSaveSet: %1 is not 0, 5, 10 or 30, nothing changed", _min];
        false
    };
    profileNamespace setVariable ["EEM_autoSaveMin", _min];
    saveProfileNamespace;
    missionNamespace setVariable ["EEM_autoSaveAt", diag_tickTime];
    [] call EEM_fnc_autoSaveStart;
    diag_log text format ["[EEM] autoSaveSet: every %1 minute(s) (0 = off)", _min];
    true
