    // Applies a remote entity.delete. Idempotent and never silent (AGENTS.md §4.7):
    // an unresolved entity is already gone, and only its stale mapping is dropped.
    //   [uuid] call EEM_fnc_applyDelete
    params ["_uuid"];
    private _ent = [_uuid] call EEM_fnc_edenAny;
    // A wanted group that never materialised has nothing to delete: drop the want.
    private _wants = missionNamespace getVariable ["EEM_groupWants", createHashMap];
    if (_uuid in _wants) then {
        _wants deleteAt _uuid;
        missionNamespace setVariable ["EEM_groupWants", _wants];
        ["info", "apply", "wanted group dropped", ["uuid", _uuid]] call EEM_fnc_log;
    };
    if (!([_ent] call EEM_fnc_entAlive)) exitWith {
        ["info", "apply", "delete skipped", ["uuid", _uuid, "why", "entity unresolved, already gone"]] call EEM_fnc_log;
        [_uuid] call EEM_fnc_forgetEntity;
    };
    private _edenId = get3DENEntityID _ent;
    // Deleting an Eden group deletes its units. A remote group delete whose units are still
    // in it here is a regroup on the author's PC (the units' new links follow), or a
    // delete whose unit deletes follow: either way the units are not this op's to delete.
    // The group goes by itself once empty. (Two-PC run: revs 101/104, 120/125-127 deleted
    // the crews this way, and the capture then sent their deletes to everyone.)
    if ((_ent isEqualType grpNull) && {({!isNull _x} count (units _ent)) > 0}) exitWith {
        ["info", "apply", "group kept", ["uuid", _uuid, "units", count (units _ent), "why", "units still in it"]] call EEM_fnc_log;
        // It keeps its uuid (no echo as a new group); when it empties and Eden drops it,
        // the capture must not send a second delete for it (fn_captureDiff reads this).
        private _rd0 = missionNamespace getVariable ["EEM_remoteDeleted", createHashMap];
        _rd0 set [_uuid, diag_tickTime];
        missionNamespace setVariable ["EEM_remoteDeleted", _rd0];
    };
    delete3DENEntities [_ent];
    [_uuid] call EEM_fnc_forgetEntity;
    // Drop the baseline record too, or the next diff reports this remote deletion
    // as a local one.
    private _base = missionNamespace getVariable ["EEM_baseline", createHashMap];
    missionNamespace setVariable ["EEM_baseline", _base];
    private _bkey = str _edenId;
    if (_bkey in _base) then { _base deleteAt _bkey; };
