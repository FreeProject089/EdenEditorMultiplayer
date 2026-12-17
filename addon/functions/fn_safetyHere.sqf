    // Is a safety copy made on this terrain? The one rule for every caller (restore, the panel
    // list and action, the dock): world names compared without case. Two of them once used
    // toLower and fn_safetyRestore did not, so the panel offered a copy that the restore refused.
    //   [copyWorld] call EEM_fnc_safetyHere  ->  bool (false outside Eden)
    if ((count _this) < 1) exitWith { diag_log "[EEM] safetyHere: no world given, not here"; false };
    if (!is3DEN) exitWith { false };
    ((_this select 0) isEqualType "") && {(toLower (_this select 0)) isEqualTo (toLower worldName)}
