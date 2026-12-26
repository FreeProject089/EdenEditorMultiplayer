    // A Group link [unit -> groupUuid] arrived for a group that is only wanted here (its
    // create was deferred, see applyCreateGroup). The group the unit is in becomes it: given the
    // sender uuid and attributes, so no second group is created and nothing echoes. That needs a
    // group of its own: a unit still sitting in another synced group (a restore, a regroup whose
    // old link left late) is taken out of it first; alone in it, the group just changes identity.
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
    private _oldU = [_gid] call EEM_fnc_uuidOfEden;
    private _solo = (({!isNull _x} count (units _g)) <= 1) && {(count (waypoints _g)) <= 1};
    private _uUuid = [get3DENEntityID _unit] call EEM_fnc_uuidOfEden;
    if (!_solo) then {
        remove3DENConnection ["Group", [_unit], _g];
        private _g2 = [_unit] call EEM_fnc_unitGroup;
        if ((!isNull _g2) && {!(_g2 isEqualTo _g)}) then { _g = _g2; _solo = true; };
        ["info", "groups", "unit taken out", ["group", _gUuid, "from", _oldU, "ok", _solo]] call EEM_fnc_log;
    };
    if (!_solo) exitWith {
        ["info", "groups", "adopt-wait", ["group", _gUuid, "id", _gid, "why", "the unit did not leave its group"]] call EEM_fnc_log;
        false
    };
    // The link to the group it leaves is gone here by the server's order, not by this player's:
    // out of the baseline, or the capture sends a removal.
    if ((_oldU != "") && {_uUuid != ""}) then {
        (missionNamespace getVariable ["EEM_connBaseline", createHashMap]) deleteAt ("Group|" + _uUuid + "|" + _oldU);
    };
    if ((_oldU != "") && {(get3DENEntityID _g) isEqualTo _gid}) then {
        // Same Eden group, new identity. The old one is empty now, which only the server can hold:
        // kept as a want so the digest still counts it, unless its delete already came.
        private _od = ([_oldU] call EEM_fnc_dumpOfUuid) param [0, []];
        [_oldU] call EEM_fnc_forgetEntity;
        (missionNamespace getVariable ["EEM_baseline", createHashMap]) deleteAt (str _gid);
        private _rdm = missionNamespace getVariable ["EEM_remoteDeleted", createHashMap];
        if (_oldU in _rdm) then { _rdm deleteAt _oldU; } else {
            if ((count _od) >= 3) then { _wants set [_oldU, [diag_tickTime, createHashMapFromArray [["kind", "Group"], ["class", _od select 2], ["position", _od select 0], ["rotation", _od select 1], ["attrs", createHashMap]], true]]; };
        };
    };
    _gid = get3DENEntityID _g;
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
