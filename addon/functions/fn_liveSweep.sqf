    // Drop ghosts not refreshed for 1.5 s, and those of peers no longer in the session.
    //   [now?, members?] call EEM_fnc_liveSweep  ->  number of ghost sets dropped
    //       now      defaults to diag_tickTime (tests pass a later time)
    //       members  clientIds still present, or nil to skip the membership check
    // Called every frame from the pump, and by presenceBuild with the frame's clientIds.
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
