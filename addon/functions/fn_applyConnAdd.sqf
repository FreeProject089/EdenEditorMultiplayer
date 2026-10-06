    params ["_payload"];
    private _ctype = _payload get "connection";
    private _fromU = _payload get "from";
    private _toU = _payload get "to";
    private _from = [_fromU] call EEM_fnc_edenAny;
    private _to = [_toU] call EEM_fnc_edenAny;
    private _adopted = false;
    // A Group link whose group is only WANTED here (applyCreateGroup): the unit
    // auto group is the sender group (groupAdopt), or the group is created now
    // (groupMaterialize). Waypoints join a group by the same link, but their group
    // is never an auto group, so they only get the second path.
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
        // Park until endpoints arrive
        // (replayed by fn_replayParked after every remote create; bounded)
        private _parked = missionNamespace getVariable ["EEM_parkedConns", []];
        if ((count _parked) < 200) then { _parked pushBack _payload; };
        missionNamespace setVariable ["EEM_parkedConns", _parked];
    };
    // An adopted auto group already holds the unit: the link exists, adding it
    // again is not needed.
    // A waypoint created in its group (binary create) already holds the link.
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
    // Account for the link in the connection baseline so captureConns does not
    // echo it back (same key shape as connKeys).
    if (missionNamespace getVariable ["EEM_connReady", false]) then {
        private _kv = [_ctype, _fromU, _toU] call EEM_fnc_connKey;
        private _cb = missionNamespace getVariable ["EEM_connBaseline", createHashMap];
        _cb set [(_kv select 0), [(_kv select 1), (_kv select 2), (_kv select 3)]];
        missionNamespace setVariable ["EEM_connBaseline", _cb];
    };
