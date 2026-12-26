    // Applies a remote connection.add. Links whose endpoints are not here yet are
    // parked and replayed after the next remote create (fn_replayParked).
    //   [payload] call EEM_fnc_applyConnAdd      payload = {connection, from, to}
    params ["_payload"];
    private _ctype = _payload get "connection";
    private _fromU = _payload get "from";
    private _toU = _payload get "to";
    private _from = [_fromU] call EEM_fnc_edenAny;
    private _to = [_toU] call EEM_fnc_edenAny;
    private _adopted = false;
    // A vehicle's Group link (fn_connDerived) is never applied: the vehicle arrives empty
    // and its crew's own links place the crew. Applying it adopted or created the group
    // from the vehicle, which has none, so the group never resolved and its crew links,
    // waypoints and attributes were parked for good (two-PC run: rev 136, group ent_dc95...).
    // It is kept in the link baseline so the capture never sends it back as a removal.
    if ([_ctype, _from] call EEM_fnc_connDerived) exitWith {
        ["known", [_ctype, _fromU, _toU]] call EEM_fnc_connNote;
        if (missionNamespace getVariable ["EEM_connReady", false]) then {
            private _kv0 = [_ctype, _fromU, _toU] call EEM_fnc_connKey;
            private _cb0 = missionNamespace getVariable ["EEM_connBaseline", createHashMap];
            _cb0 set [(_kv0 select 0), [(_kv0 select 1), (_kv0 select 2), (_kv0 select 3)]];
            missionNamespace setVariable ["EEM_connBaseline", _cb0];
        };
        ["info", "apply", "vehicle group link recorded", ["from", _fromU, "to", _toU, "why", "the crew's links place the crew"]] call EEM_fnc_log;
    };
    // A Group link to a group that is only wanted (applyCreateGroup): adopt the
    // unit's auto group (groupAdopt), or create the group now (groupMaterialize).
    // A waypoint's group is never an auto group, so waypoints only take the second path.
    if ((_ctype == "Group") && {!([_to] call EEM_fnc_entAlive)} && {([_from] call EEM_fnc_entAlive)}) then {
        if (_from isEqualType objNull) then {
            _adopted = [_toU, _from] call EEM_fnc_groupAdopt;
        };
        if (!_adopted) then {
            if ([_toU] call EEM_fnc_groupMaterialize) then { missionNamespace setVariable ["EEM_captureSuspendUntil", diag_tickTime + 0.25]; };
        };
        _to = [_toU] call EEM_fnc_edenAny;
    };
    if (!([_from] call EEM_fnc_entAlive) || {!([_to] call EEM_fnc_entAlive)}) exitWith {
        private _parked = missionNamespace getVariable ["EEM_parkedConns", []];
        // Each link once: a repeated one (heal, resync) filled the list and pushed others out.
        private _same = _parked findIf { (_x isEqualType createHashMap) && {(_x getOrDefault ["connection", ""]) isEqualTo _ctype} && {(_x getOrDefault ["from", ""]) isEqualTo _fromU} && {(_x getOrDefault ["to", ""]) isEqualTo _toU} };
        if (_same < 0) then {
            if ((count _parked) < 200) then { _parked pushBack _payload; } else { ["warn", "apply", "link dropped", ["from", _fromU, "to", _toU, "why", "200 links already parked"]] call EEM_fnc_log; };
        };
        missionNamespace setVariable ["EEM_parkedConns", _parked];
    };
    // An adopted auto group, or a waypoint created inside its group, already has the link.
    private _have = false;
    if (_ctype == "Group") then {
        private _hc = get3DENConnections _from;
        if (!isNil "_hc") then {
            {
                if ((_x isEqualType []) && {(count _x) >= 2}) then {
                    if (((_x select 0) isEqualTo "Group") && {((_x select 1) isEqualTo _to)}) then { _have = true; };
                };
            } forEach _hc;
        };
    };
    if (_have) then { _adopted = true; };
    if (!_adopted) then {
        add3DENConnection [_ctype, [_from], _to];
    };
    // Record the link in the connection baseline so captureConns does not echo it.
    if (missionNamespace getVariable ["EEM_connReady", false]) then {
        private _kv = [_ctype, _fromU, _toU] call EEM_fnc_connKey;
        private _cb = missionNamespace getVariable ["EEM_connBaseline", createHashMap];
        _cb set [(_kv select 0), [(_kv select 1), (_kv select 2), (_kv select 3)]];
        missionNamespace setVariable ["EEM_connBaseline", _cb];
    };
