    // Map of every Eden entity: str edenId -> [uuid, hash, dump, entity, catIndex].
    //   [] call EEM_fnc_snapshotLocal  ->  HashMap      runs on every capture tick
    // Unregistered entities are adopted with a new uuid. Eden only: elsewhere
    // all3DENEntities has no defined shape.
    if (!is3DEN) exitWith {
        diag_log "[EEM] snapshotLocal called outside Eden — returning empty map";
        createHashMap
    };
    private _map = createHashMap;
    private _all = all3DENEntities;
    private _kinds = missionNamespace getVariable ["EEM_kindsList", ["Object", "Group", "Trigger", "Logic", "Waypoint", "Marker", "Layer"]];
    // catIndex lets undo recreate the right kind. Objects keep the category they were
    // listed under (AGENTS.md §4.20); other kinds take their EEM_kindsList index, since
    // their shape identifies them and only categories 0 and 1 were measured.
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
                // The auto group of a unit a remote create just placed is waiting for
                // groupAdopt; announcing it would echo a second group back.
                private _skip = false;
                if ((_uuid == "") && {_k == "Group"}) then {
                    if ([_ent] call EEM_fnc_groupPending) then { _skip = true; };
                };
                if (!_skip) then {
                    // Unregistered (placed before EEM init, or by undo): adopt it.
                    if (_uuid == "") then {
                        _uuid = call EEM_fnc_newUuid;
                        [_uuid, _edenId] call EEM_fnc_registerEntity;
                    };
                    private _h = [_ent, _rci] call EEM_fnc_hashAny;
                    // Eden ids are one space for every kind (get3DENEntity takes a bare id). Should
                    // two kinds ever share one, the second is kept under "id#catIndex" instead of
                    // overwriting the first, and the collision is logged (AT131 measures the spaces).
                    private _mk = str _edenId;
                    if (_mk in _map) then {
                        diag_log text format ["[EEM] snapshotLocal: Eden id %1 COLLISION between catIndex %2 and %3, kept apart", _edenId, ((_map get _mk) select 4), _rci];
                        _mk = format ["%1#%2", _edenId, _rci];
                    };
                    _map set [_mk, [_uuid, _h select 0, _h select 1, _ent, _rci]];
                };
            };
        } forEach (_all select _ci);
    };
    // Connections are left to stateDigest: this runs on every capture tick.
    _map
