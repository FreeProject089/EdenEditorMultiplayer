    // Is this group the AUTO group of a unit a remote create just placed? Eden gives
    // every new unit its own group; until the sender group announcement and its
    // "Group" link arrive, that group is not ours to announce (it would be echoed
    // back as a second, different group). applyCreate marks it (groupMark),
    // snapshotLocal skips it, groupAdopt gives it the sender uuid. Marks expire
    // after 10 s.
    //   [group] call EEM_fnc_groupPending  ->  bool
    params ["_g"];
    private _rg = missionNamespace getVariable ["EEM_remoteGroups", createHashMap];
    if ((count _rg) == 0) exitWith { false };
    private _t = _rg getOrDefault [(str (get3DENEntityID _g)), -1000];
    ((diag_tickTime - _t) < 10)
