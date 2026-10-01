    params ["_clients"];
    // The raw list stays available (the panel reads it as-is)...
    missionNamespace setVariable ["EEM_presenceCache", _clients];
    // ...and the draw side gets its precomputed form (K3). A malformed list is
    // ignored rather than allowed to throw inside the network handler.
    if (_clients isEqualType []) then {
        [_clients] call EEM_fnc_presenceBuild;
    } else {
        diag_log "[EEM] onPresenceState: clients is not a list, ignored";
    };
