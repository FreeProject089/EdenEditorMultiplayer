    params ["_uuid", "_payload"];
    // IDEMPOTENT AT EXECUTION TIME. A duplicate create, a redo re-submitting an
    // own create, or a parked own create arriving late must not spawn a second
    // entity: registerEntity overwrites the uuid mapping, which would orphan the
    // first one in Eden while the maps still pointed at it. The check runs here,
    // when the block executes, and not where the op was ordered: at ordering
    // time a queued delete may not have run yet, so "the entity is present"
    // proves nothing. (This is the AT15b/AT15c mechanism: undo.inverse(delete)
    // and the redo create were ordered together, the create was skipped
    // because the entity still resolved, and then the delete ran.)
    private _existing = [_uuid] call EEM_fnc_edenAny;
    if ([_existing] call EEM_fnc_entAlive) exitWith {
        diag_log text format ["[EEM] applyCreate SKIP uuid=%1 (already resolves to a live entity)", _uuid];
        // 0.4.6: the echo of an own waypoint create carries the rank the SERVER decided (it may differ
        // from the one the author guessed when two authors inserted at once): re-place it.
        if ((_payload getOrDefault ["kind", ""]) isEqualTo "Waypoint") then {
            private _wr = _payload getOrDefault ["wpIndex", nil];
            if (!isNil "_wr") then { [_uuid, _wr] call EEM_fnc_wpEnsureRank; };
        };
    };
    private _kind = _payload getOrDefault ["kind", "Object"];
    // A group is not created here: see applyCreateGroup (wanted, then adopted).
    if (_kind isEqualTo "Group") exitWith { [_uuid, _payload] call EEM_fnc_applyCreateGroup; };
    private _class = _payload getOrDefault ["class", "Land_HelipadEmpty_F"];
    private _pos = _payload getOrDefault ["position", [0,0,0]];
    if (!(_kind isEqualType "") || {!(_class isEqualType "")} || {(_class == "")}) exitWith {
        diag_log text format ["[EEM] applyCreate REFUSED uuid=%1 (kind/class are not usable strings)", _uuid];
    };
    if (!(["position", _pos] call EEM_fnc_attrAllowed)) exitWith {
        diag_log text format ["[EEM] applyCreate REFUSED uuid=%1 (bad position %2)", _uuid, _pos];
    };
    // K2: a class this installation does not have is PARKED, not dropped and not
    // created. Parking keeps the object in the record the later ops fold into,
    // and applies it the day the class exists (fn_missingMaterialize). The parked
    // uuid is never registered, so captureDiff cannot mistake its absence for a
    // local delete.
    if (!([_kind, _class] call EEM_fnc_classAvailable)) exitWith {
        diag_log text format ["[EEM] applyCreate PARKED uuid=%1 kind=%2 class=%3 (class not in this installation's config)", _uuid, _kind, _class];
        [_uuid, _payload] call EEM_fnc_missingPark;
    };
    if (_kind isEqualTo "Waypoint") exitWith { [_uuid, _payload] call EEM_fnc_applyCreateWaypoint; };
    // Unconditional: the 2026-09-29 redo failure was invisible because a create
    // with kind=Group (wrong category map) left NO line at all after the guard.
    diag_log text format ["[EEM] applyCreate creating uuid=%1 kind=%2 class=%3", _uuid, _kind, _class];
    private _ent = create3DENEntity [_kind, _class, _pos];
    // Not isNull: a waypoint comes back as an array and a marker as a string.
    if (!([_ent] call EEM_fnc_entAlive)) then {
        diag_log text format ["[EEM] applyCreate FAILED kind=%1 class=%2 pos=%3 (create3DENEntity returned %4)", _kind, _class, _pos, typeName _ent];
    } else {
        private _eid = get3DENEntityID _ent;
        if (missionNamespace getVariable ["EEM_debug", false]) then {
            diag_log text format ["[EEM] applyCreate ok uuid=%1 edenId=%2 idType=%3", _uuid, _eid, typeName _eid];
        };
        [_uuid, _eid] call EEM_fnc_registerEntity;
        // Materialised from a parked record (or created by a snapshot restore): it
        // is a real entity now.
        [_uuid] call EEM_fnc_missingDrop;
        private _attrs = _payload getOrDefault ["attrs", createHashMap];
        if (_attrs isEqualType createHashMap) then {
            {
                private _ak = _x;
                private _av = _y;
                if ((_ak select [0, 2]) == "x.") then {
                    [_ent, _kind, _ak, _av] call EEM_fnc_extWrite;
                } else {
                  if ((_ak select [0, 2]) == "a.") then {
                    [_uuid, _ent, _kind, (_ak select [2]), _av] call EEM_fnc_genWrite;
                  } else {
                    if (_ent isEqualType objNull) then {
                        [_ent, _ak, _av] call EEM_fnc_setAttrSafe;
                    } else {
                        diag_log text format ["[EEM] applyCreate: attribute %1 ignored for kind=%2", _ak, _kind];
                    };
                  };
                };
            } forEach _attrs;
        };
        private _rot = _payload getOrDefault ["rotation", nil];
        if (!isNil "_rot") then { [_ent, "rotation", _rot] call EEM_fnc_setAttrAny; };
        // A unit comes with a group of its own: keep it from being announced as a
        // second group until the sender Group link claims it (groupAdopt).
        if (_ent isEqualType objNull) then { [_ent] call EEM_fnc_groupMark; };
        // 0.4.6: the inverse of a delete (undo) names the group the unit belonged to: link it again.
        private _pg = _payload getOrDefault ["group", ""];
        if ((_ent isEqualType objNull) && {(_pg isEqualType "")} && {(_pg != "")}) then {
            diag_log text format ["[EEM] applyCreate uuid=%1 rejoins group %2 (undo of a delete)", _uuid, _pg];
            [createHashMapFromArray [["connection", "Group"], ["from", _uuid], ["to", _pg]]] call EEM_fnc_applyConnAdd;
        };
    };
