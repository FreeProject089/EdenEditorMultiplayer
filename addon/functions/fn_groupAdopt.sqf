    // A Group link [unit -> groupUuid] arrived for a group that is only wanted here (its
    // create was deferred, see applyCreateGroup). If the unit's auto group is still
    // pending, it is the sender's group: give it the sender uuid and attributes, so no
    // second group is created and nothing echoes.
    //   [groupUuid, unit] call EEM_fnc_groupAdopt  ->  true when adopted
    params ["_gUuid", "_unit"];
    private _wants = missionNamespace getVariable ["EEM_groupWants", createHashMap];
    if (!(_gUuid in _wants)) exitWith {
        ["info", "groups", "adopt-skip", ["group", _gUuid, "why", "not wanted"]] call EEM_fnc_log;
        false
    };
    private _g = [_unit] call EEM_fnc_unitGroup;
    if (isNull _g) exitWith {
        ["info", "groups", "adopt-wait", ["group", _gUuid, "why", "unit has no group"]] call EEM_fnc_log;
        false
    };
    private _gid = get3DENEntityID _g;
    if (([_gid] call EEM_fnc_uuidOfEden) != "") exitWith {
        ["info", "groups", "adopt-wait", ["group", _gUuid, "id", _gid, "why", "unit group already has an identity"]] call EEM_fnc_log;
        false
    };
    if (!([_g] call EEM_fnc_groupPending)) exitWith {
        ["info", "groups", "adopt-wait", ["group", _gUuid, "id", _gid, "why", "not a pending auto group"]] call EEM_fnc_log;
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
    ["info", "groups", "adopted", ["group", _gUuid, "id", _gid]] call EEM_fnc_log;
    true
