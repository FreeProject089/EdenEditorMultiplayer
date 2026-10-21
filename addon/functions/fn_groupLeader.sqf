    // Make the unit with this uuid the leader of an Eden group, or remember the wish.
    //
    //   [group, unitUuid] call EEM_fnc_groupLeader  ->  true when the leader is that unit now
    //
    // The leader of a group is not an Eden attribute (3den.pbo has "SelectLeader" only as an
    // entity-menu action, and the executable attribute table has no leader entry), so it
    // travels as the group attribute "x.leader" = uuid of the leading unit. A leader change
    // usually arrives BEFORE the Group link that puts the unit into the group (entity ops
    // precede link ops in one capture window), so when the unit is not a member yet the
    // wish is parked in EEM_leaderWants and fn_groupLeaderSweep retries it until the unit
    // is in (60 s at most). selectLeader on an Eden group is UNVERIFIED without an Arma run:
    // the result is read back and logged either way.
    params ["_g", "_unitUuid"];
    if (isNull _g) exitWith { false };
    if (!(_unitUuid isEqualType "")) exitWith { false };
    if (_unitUuid == "") exitWith { false };
    private _u = [_unitUuid] call EEM_fnc_edenAny;
    private _inGroup = false;
    if (_u isEqualType objNull) then { if (!isNull _u) then { _inGroup = (_u in (units _g)); }; };
    if (!_inGroup) exitWith {
        private _lw = missionNamespace getVariable ["EEM_leaderWants", createHashMap];
        missionNamespace setVariable ["EEM_leaderWants", _lw];
        if ((count _lw) < 200) then { _lw set [str (get3DENEntityID _g), [_unitUuid, diag_tickTime]]; };
        diag_log text format ["[EEM] groupLeader: unit %1 is not in group id=%2 yet, the leader change is parked", _unitUuid, get3DENEntityID _g];
        false
    };
    if ((leader _g) isEqualTo _u) exitWith { true };
    _g selectLeader _u;
    private _now = leader _g;
    private _ok = (_now isEqualTo _u);
    diag_log text format ["[EEM] groupLeader: selectLeader group id=%1 unit=%2 -> %3", get3DENEntityID _g, _unitUuid, _ok];
    _ok
