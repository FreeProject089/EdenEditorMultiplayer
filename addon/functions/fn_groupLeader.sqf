    // Make the unit with this uuid the leader of an Eden group, or remember the wish.
    //   [group, unitUuid] call EEM_fnc_groupLeader  ->  true when the leader is that unit now
    // The leader is not an Eden attribute, so it travels as "x.leader" = unit uuid. It
    // usually arrives before the Group link that puts the unit in the group, so the wish is
    // parked in EEM_leaderWants and retried by fn_groupLeaderSweep for up to 60 s.
    // selectLeader on an Eden group has not been checked in the engine; the result is logged.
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
