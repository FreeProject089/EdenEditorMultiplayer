    // Drop ghosts nobody has refreshed for 1.5 s (K7), and the ghosts of peers that
    // are no longer in the session.
    //
    //   [now?, members?] call EEM_fnc_liveSweep      -> number of ghost sets dropped
    //       now      defaults to diag_tickTime (a test passes a later time)
    //       members  clientIds still present, or nil = do not check membership
    //
    // Called from the pump (cheap: returns at once when nothing is shown) and by
    // presenceBuild with the clientIds of the frame.
    params [["_now", diag_tickTime, [0]], ["_members", nil, [[]]]];
    private _g = missionNamespace getVariable ["EEM_ghosts", createHashMap];
    if ((count _g) == 0) exitWith { 0 };
    private _dead = [];
    {
        private _rec = _g get _x;
        if ((_now - (_rec getOrDefault ["seen", 0])) > 1.5) then { _dead pushBack _x; };
        if (!isNil "_members") then {
            if (!(_x in _members)) then { _dead pushBack _x; };
        };
    } forEach (keys _g);
    {
        _g deleteAt _x;
    } forEach _dead;
    count _dead
