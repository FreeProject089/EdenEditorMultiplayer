    // What to do with the launch intent's saved mission once Eden is open (no engine call here).
    //   [mission "Name.World", loadedName, loadedWorld] call EEM_fnc_intentMissionPlan
    //     ->  "none"        the intent names no mission
    //         "loaded"      that mission is the one open in Eden
    //         "otherWorld"  Eden is on another terrain (the world plan handles that first)
    //         "open"        Eden is on the terrain, another scenario is open: ask for the mission
    // Names compare without case, as Windows folder names do.
    params [["_m", "", [""]], ["_ln", "", [""]], ["_lw", "", [""]]];
    if (_m == "") exitWith { "none" };
    private _dot = -1;
    { if (_x == 46) then { _dot = _forEachIndex; }; } forEach (toArray _m);
    if (_dot <= 0) exitWith { diag_log text format ["[EEM] intentMissionPlan: %1 has no terrain suffix, ignored", _m]; "none" };
    private _wantN = toLower (_m select [0, _dot]);
    private _wantW = toLower (_m select [_dot + 1]);
    if (!(_wantW isEqualTo (toLower _lw))) exitWith { "otherWorld" };
    if (_wantN isEqualTo (toLower _ln)) exitWith { "loaded" };
    "open"
