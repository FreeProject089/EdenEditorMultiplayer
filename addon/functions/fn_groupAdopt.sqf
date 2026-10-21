    // A Group link [unit -> groupUuid] arrived and the group is only WANTED here (its
    // entity.create was deferred, see applyCreateGroup). If the unit auto group is
    // still pending (created by the remote create that preceded), that group IS the
    // sender group: give it the sender uuid, apply the sender group attributes,
    // refresh its baseline. No second group is created, no echo is produced.
    //   [groupUuid, unit] call EEM_fnc_groupAdopt  ->  true when adopted
    params ["_gUuid", "_unit"];
    private _wants = missionNamespace getVariable ["EEM_groupWants", createHashMap];
    if (!(_gUuid in _wants)) exitWith {
        diag_log text format ["[EEM] groupAdopt: %1 is not a wanted group", _gUuid];
        false
    };
    private _g = [_unit] call EEM_fnc_unitGroup;
    if (isNull _g) exitWith {
        diag_log text format ["[EEM] groupAdopt: unit has no group, %1 stays wanted", _gUuid];
        false
    };
    private _gid = get3DENEntityID _g;
    if (([_gid] call EEM_fnc_uuidOfEden) != "") exitWith {
        diag_log text format ["[EEM] groupAdopt: unit group id=%1 already has an identity, %2 stays wanted", _gid, _gUuid];
        false
    };
    if (!([_g] call EEM_fnc_groupPending)) exitWith {
        diag_log text format ["[EEM] groupAdopt: unit group id=%1 is not a pending auto group, %2 stays wanted", _gid, _gUuid];
        false
    };
    private _want = _wants get _gUuid;
    _wants deleteAt _gUuid;
    missionNamespace setVariable ["EEM_groupWants", _wants];
    private _rg = missionNamespace getVariable ["EEM_remoteGroups", createHashMap];
    _rg deleteAt (str _gid);
    missionNamespace setVariable ["EEM_remoteGroups", _rg];
    [_gUuid, _gid] call EEM_fnc_registerEntity;
    private _attrs = (_want select 1) getOrDefault ["attrs", createHashMap];
    if (_attrs isEqualType createHashMap) then {
        {
            if ((_x select [0, 2]) == "x.") then { [_g, "Group", _x, _y] call EEM_fnc_extWrite; };
            if ((_x select [0, 2]) == "a.") then { [_gUuid, _g, "Group", (_x select [2]), _y] call EEM_fnc_genWrite; };
        } forEach _attrs;
    };
    [_gUuid, "Group"] call EEM_fnc_baselineSet;
    diag_log text format ["[EEM] groupAdopt: auto group id=%1 is now %2", _gid, _gUuid];
    true
