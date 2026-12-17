    // The local mouse transform is over: tell the peers to drop the ghosts.
    //   call EEM_fnc_liveEnd  ->  true, false when nothing was streamed
    // Called on mouse release and on history commit.
    if (!(missionNamespace getVariable ["EEM_liveActive", false])) exitWith { false };
    private _last = missionNamespace getVariable ["EEM_liveLast", []];
    [_last, "end"] call EEM_fnc_liveSend;
    missionNamespace setVariable ["EEM_liveActive", false];
    missionNamespace setVariable ["EEM_liveArmed", false];
    missionNamespace setVariable ["EEM_liveList", []];
    missionNamespace setVariable ["EEM_liveLast", []];
    diag_log "[EEM] liveEnd: ghosts released";
    true
