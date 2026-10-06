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
    private _existing = [_uuid] call EEM_fnc_edenOfUuid;
    if (!isNull _existing) exitWith {
        diag_log text format ["[EEM] applyCreate SKIP uuid=%1 (already resolves to a live entity)", _uuid];
    };
    private _kind = _payload getOrDefault ["kind", "Object"];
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
    // Unconditional: the 2026-09-29 redo failure was invisible because a create
    // with kind=Group (wrong category map) left NO line at all after the guard.
    diag_log text format ["[EEM] applyCreate creating uuid=%1 kind=%2 class=%3", _uuid, _kind, _class];
    private _ent = create3DENEntity [_kind, _class, _pos];
    if (isNull _ent) then {
        diag_log text format ["[EEM] applyCreate FAILED kind=%1 class=%2 pos=%3", _kind, _class, _pos];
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
            { [_ent, _x, _y] call EEM_fnc_setAttrSafe; } forEach _attrs;
        };
        private _rot = _payload getOrDefault ["rotation", nil];
        if (!isNil "_rot") then { [_ent, "rotation", _rot] call EEM_fnc_setAttrSafe; };
    };
