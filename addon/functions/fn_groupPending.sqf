    // Is this group the auto group of a unit a remote create just placed? Eden gives every
    // new unit its own group; announcing it would echo a second group back. groupMark sets
    // the mark, snapshotLocal skips it, groupAdopt gives it the sender uuid. Marks last 10 s, and
    // as long as received ops still wait: in a big restore the unit's Group link can come later.
    //   [group] call EEM_fnc_groupPending  ->  bool
    params ["_g"];
    private _rg = missionNamespace getVariable ["EEM_remoteGroups", createHashMap];
    if ((count _rg) == 0) exitWith { false };
    private _t = _rg getOrDefault [(str (get3DENEntityID _g)), -1000];
    if (_t < 0) exitWith { false };
    ((diag_tickTime - _t) < 10) || {(count (missionNamespace getVariable ["EEM_inbox", []])) > 0}
