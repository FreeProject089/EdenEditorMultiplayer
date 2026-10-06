    // Eden-only: outside Eden all3DENEntities has no defined shape.
    if (!is3DEN) exitWith {
        diag_log "[EEM] snapshotLocal called outside Eden — returning empty map";
        createHashMap
    };
    private _map = createHashMap;
    private _all = all3DENEntities;
    private _kinds = missionNamespace getVariable ["EEM_kindsList", ["Object", "Group", "Trigger", "Logic", "Waypoint", "Marker", "Layer"]];
    // Indexed loop: the category index rides along in the rec so undo can
    // recreate the right kind (rec = [uuid, hash, dump, entity, catIndex]).
    // Objects keep the category they were listed under (measured: 0 = objects,
    // 1 = groups); a group, waypoint or marker takes the index of its kind in
    // EEM_kindsList, because its SHAPE (grpNull, [group, index], string) is what
    // identifies it, not a category order that was only measured for 0 and 1.
    // Layers, comments and stale ids resolve to kind "" and are skipped.
    for "_ci" from 0 to ((count _all) - 1) do {
        {
            private _ra = [_x] call EEM_fnc_resolveAny;
            private _k = _ra select 0;
            private _ent = _ra select 1;
            private _rci = _ci;
            if (_k != "Object") then { _rci = _kinds find _k; };
            if ((_k != "") && {_rci >= 0}) then {
                private _edenId = get3DENEntityID _ent;
                private _uuid = [_edenId] call EEM_fnc_uuidOfEden;
                // The auto group of a unit a REMOTE create just placed belongs to
                // the sender group, which has not been linked yet (groupAdopt).
                // Announcing it now would echo a second group back.
                private _skip = false;
                if ((_uuid == "") && {_k == "Group"}) then {
                    if ([_ent] call EEM_fnc_groupPending) then { _skip = true; };
                };
                if (!_skip) then {
                    // Unregistered local entity (placed before EEM init or by undo):
                    // adopt it with a fresh uuid so it can be announced.
                    if (_uuid == "") then {
                        _uuid = call EEM_fnc_newUuid;
                        [_uuid, _edenId] call EEM_fnc_registerEntity;
                    };
                    private _h = [_ent, _rci] call EEM_fnc_hashAny;
                    _map set [str _edenId, [_uuid, _h select 0, _h select 1, _ent, _rci]];
                };
            };
        } forEach (_all select _ci);
    };
    // Connections are NOT enumerated here any more: only stateDigest needs them
    // (every 25 revs), and this runs on every capture tick.
    _map
