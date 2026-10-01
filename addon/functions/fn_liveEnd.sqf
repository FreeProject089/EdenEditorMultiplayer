    // The local mouse transform is over (K7): tell the peers to drop the ghosts.
    // Sent on mouse release and on the history commit. Idle when nothing was
    // being streamed, so it is safe to call from any handler.
    if (!(missionNamespace getVariable ["EEM_liveActive", false])) exitWith { false };
    private _last = missionNamespace getVariable ["EEM_liveLast", []];
    [_last, "end"] call EEM_fnc_liveSend;
    missionNamespace setVariable ["EEM_liveActive", false];
    missionNamespace setVariable ["EEM_liveArmed", false];
    missionNamespace setVariable ["EEM_liveList", []];
    missionNamespace setVariable ["EEM_liveLast", []];
    diag_log "[EEM] liveEnd: ghosts released";
    true
