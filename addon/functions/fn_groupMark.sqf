    // A unit was just created by a remote op: mark its auto group as pending.
    //   [unit] call EEM_fnc_groupMark
    params ["_u"];
    private _g = [_u] call EEM_fnc_unitGroup;
    if (isNull _g) exitWith {
        diag_log "[EEM] groupMark: the new unit has no group yet, nothing to protect";
    };
    private _gid = get3DENEntityID _g;
    if (([_gid] call EEM_fnc_uuidOfEden) != "") exitWith {
        diag_log text format ["[EEM] groupMark: group id=%1 already has an identity", _gid];
    };
    private _rg = missionNamespace getVariable ["EEM_remoteGroups", createHashMap];
    missionNamespace setVariable ["EEM_remoteGroups", _rg];
    _rg set [(str _gid), diag_tickTime];
    diag_log text format ["[EEM] groupMark: auto group id=%1 is pending the group of the sender", _gid];
