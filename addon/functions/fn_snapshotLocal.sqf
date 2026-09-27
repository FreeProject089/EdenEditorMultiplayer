    // Eden-only: outside Eden all3DENEntities has no defined shape.
    if (!is3DEN) exitWith {
        diag_log "[EEM] snapshotLocal called outside Eden — returning empty map";
        createHashMap
    };
    private _map = createHashMap;
    private _all = all3DENEntities;
    // Indexed loop: the category index rides along in the rec so undo can
    // recreate the right kind (rec = [uuid, hash, dump, entity, catIndex]).
    for "_ci" from 0 to ((count _all) - 1) do {
        {
            private _ent = [_x] call EEM_fnc_resolveEnt;
            // M1 snapshots OBJECTS only. Eden groups (datatype Group) do not
            // support get3DENAttribute the same way — the call THROWS (there
            // is no try/catch in SQF), aborting the whole snapshot.
            // Group sync (membership as connections) is Phase 11 scope.
            if ((_ent isEqualType objNull) && {!isNull _ent}) then {
                private _edenId = get3DENEntityID _ent;
                private _uuid = [_edenId] call EEM_fnc_uuidOfEden;
                // Unregistered local entity (placed before EEM init or by undo):
                // adopt it with a fresh uuid so it can be announced.
                if (_uuid == "") then {
                    _uuid = call EEM_fnc_newUuid;
                    [_uuid, _edenId] call EEM_fnc_registerEntity;
                    missionNamespace setVariable ["EEM_adopted_" + _uuid, true];
                };
                private _h = [_ent] call EEM_fnc_hashEntity;
                _map set [str _edenId, [_uuid, _h select 0, _h select 1, _ent, _ci]];
            };
        } forEach (_all select _ci);
    };
    // Also enumerate connections once per snapshot (cheap enough at debounce rate)
    private _conns = [];
    {
        {
            private _ent = [_x] call EEM_fnc_resolveEnt;
            if ((_ent isEqualType objNull) && {!isNull _ent}) then {
                private _c = get3DENConnections _ent;
                if (!isNil "_c") then { _conns pushBack [get3DENEntityID _ent, _c]; };
            };
        } forEach _x;
    } forEach _all;
    missionNamespace setVariable ["EEM_lastConns", _conns];
    _map
