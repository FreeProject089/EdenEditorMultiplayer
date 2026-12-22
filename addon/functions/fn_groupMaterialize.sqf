    // Create a wanted group explicitly (no unit adopted it). Eden keeps no empty group, so this
    // nearly always fails: it is tried once per want. The want then stays, marked (third element
    // true), for the unit link that will adopt it; before the mark every parked link and waypoint
    // tried again on every remote create (1266 failures in one session, 2026-12-18). The wire class (WEST, EAST, GUER, CIV) maps to
    // the Cfg3DEN submode names (West, East, Guer, Civ).
    //   [groupUuid] call EEM_fnc_groupMaterialize  ->  true when the group exists
    params ["_gUuid"];
    private _wants = missionNamespace getVariable ["EEM_groupWants", createHashMap];
    if (!(_gUuid in _wants)) exitWith {
        ["info", "groups", "materialize-skip", ["group", _gUuid, "why", "not wanted (already resolved?)"]] call EEM_fnc_log;
        false
    };
    private _want = _wants get _gUuid;
    if ((_want param [2, false]) isEqualTo true) exitWith {
        ["debug", "groups", "materialize-skip", ["group", _gUuid, "why", "tried once, waits for a unit link"]] call EEM_fnc_log;
        false
    };
    _wants deleteAt _gUuid;
    missionNamespace setVariable ["EEM_groupWants", _wants];
    private _payload = _want select 1;
    private _cls = _payload getOrDefault ["class", "WEST"];
    private _side = "Empty";
    if (_cls isEqualTo "WEST") then { _side = "West"; };
    if (_cls isEqualTo "EAST") then { _side = "East"; };
    if (_cls isEqualTo "GUER") then { _side = "Guer"; };
    if (_cls isEqualTo "CIV") then { _side = "Civ"; };
    private _g = create3DENEntity ["Group", _side, [0, 0, 0]];
    if (!(_g isEqualType grpNull)) exitWith {
        _wants set [_gUuid, [diag_tickTime, _payload, true]];
        ["op.fail", "group-materialize"] call EEM_fnc_diagCount;
        ["warn", "groups", "materialize-failed", ["detail", format ["uuid=%1 side=%2 (create3DENEntity Group returned %3, not a group)", _gUuid, _side, typeName _g]]] call EEM_fnc_log;
        false
    };
    if (isNull _g) exitWith {
        _wants set [_gUuid, [diag_tickTime, _payload, true]];
        ["op.fail", "group-materialize"] call EEM_fnc_diagCount;
        ["warn", "groups", "materialize-failed", ["detail", format ["uuid=%1 side=%2 (null group)", _gUuid, _side]]] call EEM_fnc_log;
        false
    };
    // The two-PC run logged "groupMaterialize ok ... id=scalar" and the uuid never resolved
    // afterwards: every heal and restore created another group (one uuid 13 times), and
    // each one counts against the side's group cap. The id is checked and the group is
    // removed again when it is not a usable Eden entity; the want is kept (not swept again)
    // so a unit's Group link can still adopt its auto group.
    private _gid = get3DENEntityID _g;
    private _idOk = false;
    if (!isNil "_gid") then { if (_gid isEqualType 0) then { if ((finite _gid) && {_gid >= 0}) then { _idOk = true; }; }; };
    if (!_idOk) exitWith {
        delete3DENEntities [_g];
        if (!isNull _g) then { deleteGroup _g; };
        _wants set [_gUuid, [diag_tickTime, _payload, true]];
        missionNamespace setVariable ["EEM_groupWants", _wants];
        ["op.fail", "group-materialize"] call EEM_fnc_diagCount;
        ["warn", "groups", "materialize-failed", ["detail", format ["uuid=%1 side=%2 (no usable Eden id: an empty group is not kept by Eden); removed again, the want waits for a unit link", _gUuid, _side]]] call EEM_fnc_log;
        false
    };
    [_gUuid, _gid] call EEM_fnc_registerEntity;
    if (!([[_gUuid] call EEM_fnc_edenAny] call EEM_fnc_entAlive)) exitWith {
        [_gUuid] call EEM_fnc_forgetEntity;
        delete3DENEntities [_g];
        if (!isNull _g) then { deleteGroup _g; };
        _wants set [_gUuid, [diag_tickTime, _payload, true]];
        missionNamespace setVariable ["EEM_groupWants", _wants];
        ["op.fail", "group-materialize"] call EEM_fnc_diagCount;
        ["warn", "groups", "materialize-failed", ["detail", format ["uuid=%1 side=%2 id=%3 (does not resolve after registering); removed again, the want waits for a unit link", _gUuid, _side, _gid]]] call EEM_fnc_log;
        false
    };
    private _attrs = _payload getOrDefault ["attrs", createHashMap];
    if (_attrs isEqualType createHashMap) then {
        {
            if ((_x select [0, 2]) == "x.") then { [_g, "Group", _x, _y] call EEM_fnc_extWrite; };
            if ((_x select [0, 2]) == "a.") then { [_gUuid, _g, "Group", (_x select [2]), _y] call EEM_fnc_genWrite; };
        } forEach _attrs;
    };
    [_gUuid, "Group"] call EEM_fnc_baselineSet;
    ["info", "groups", "materialized", ["group", _gUuid, "side", _side, "id", get3DENEntityID _g]] call EEM_fnc_log;
    true
