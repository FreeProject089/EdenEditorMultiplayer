    // Applies a remote entity.create: a group goes to fn_applyCreateGroup, a waypoint to
    // fn_applyCreateWaypoint, a class this PC lacks is parked (fn_missingPark).
    //   [uuid, payload] call EEM_fnc_applyCreate      from fn_applyDispatch and fn_restoreSnapshot
    params ["_uuid", "_payload"];
    // Idempotent at execution time: a duplicate or replayed create must not spawn a
    // second entity (registerEntity would orphan the first). Checked here, not when
    // the op was queued, because a queued delete may not have run yet then.
    private _existing = [_uuid] call EEM_fnc_edenAny;
    if ([_existing] call EEM_fnc_entAlive) exitWith {
        ["info", "apply", "create skipped", ["uuid", _uuid, "why", "already resolves to a live entity"]] call EEM_fnc_log;
        // The echo of an own waypoint create carries the server's rank, which may differ
        // from the local guess when two authors insert at once.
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
        ["op.fail", "bad-class"] call EEM_fnc_diagCount;
        ["error", "apply", "create refused", ["uuid", _uuid, "why", "kind/class are not usable strings"]] call EEM_fnc_log;
    };
    if (!(["position", _pos] call EEM_fnc_attrAllowed)) exitWith {
        ["op.fail", "bad-position"] call EEM_fnc_diagCount;
        ["error", "apply", "create refused", ["uuid", _uuid, "why", "bad position", "pos", _pos]] call EEM_fnc_log;
    };
    // A class this installation lacks is parked: later ops fold into the record and
    // it is created once the class exists (fn_missingMaterialize). The parked uuid is
    // never registered, so captureDiff cannot read its absence as a local delete.
    if (!([_kind, _class] call EEM_fnc_classAvailable)) exitWith {
        ["op.fail", "missing-class"] call EEM_fnc_diagCount;
        ["warn", "apply", "create parked", ["uuid", _uuid, "kind", _kind, "class", _class, "why", "class not in this installation"]] call EEM_fnc_log;
        [_uuid, _payload] call EEM_fnc_missingPark;
    };
    if (_kind isEqualTo "Waypoint") exitWith { [_uuid, _payload] call EEM_fnc_applyCreateWaypoint; };
    // Always logged: a create that silently did nothing was once untraceable. Raw diag_log on
    // purpose: fn_log's rate limit would drop the sixth create of a paste.
    diag_log text format ["[EEM] applyCreate creating uuid=%1 kind=%2 class=%3", _uuid, _kind, _class];
    // A vehicle is created empty (4th argument isEmpty, as BI's fn_diagPreview does): Eden
    // otherwise seats a crew of its own, which this client would then announce as new units
    // while the sender's crew arrives as its own creates (the 0.6.0 run: an MRAP made by
    // create3DENEntity came with a driver and a group, edenIds 57 and 59).
    private _isVeh = (_kind isEqualTo "Object") && {(_class isKindOf "AllVehicles")} && {!(_class isKindOf "CAManBase")};
    private _ent = objNull;
    if (_isVeh) then { _ent = create3DENEntity [_kind, _class, _pos, true]; };
    if (!_isVeh) then { _ent = create3DENEntity [_kind, _class, _pos]; };
    // Should this build refuse the 4th argument, the 3-argument form is used and the crew
    // cleanup below does the rest.
    if (isNil "_ent") then { _ent = objNull; };
    if (_isVeh && {!([_ent] call EEM_fnc_entAlive)}) then {
        ["warn", "apply", "empty vehicle create failed", ["uuid", _uuid, "then", "retried without isEmpty"]] call EEM_fnc_log;
        _ent = create3DENEntity [_kind, _class, _pos];
        if (isNil "_ent") then { _ent = objNull; };
    };
    // Whatever crew still came with it is not the sender's: removed before any capture sees it.
    if (_isVeh && {([_ent] call EEM_fnc_entAlive)}) then {
        private _auto = [];
        private _autoG = [];
        {
            private _cm = _x select 0;
            if ((!isNull _cm) && {(([(get3DENEntityID _cm)] call EEM_fnc_uuidOfEden) == "")}) then {
                _auto pushBack _cm;
                private _cg = group _cm;
                if ((!isNull _cg) && {!(_cg in _autoG)}) then { _autoG pushBack _cg; };
            };
        } forEach (fullCrew [_ent, "", false]);
        if ((count _auto) > 0) then {
            delete3DENEntities _auto;
            private _gLeft = _autoG select { (!isNull _x) && {((count (units _x)) == 0)} && {(([(get3DENEntityID _x)] call EEM_fnc_uuidOfEden) == "")} };
            if ((count _gLeft) > 0) then { delete3DENEntities _gLeft; };
            ["info", "apply", "auto crew deleted", ["uuid", _uuid, "units", count _auto, "groups", count _gLeft]] call EEM_fnc_log;
        };
    };
    // Not isNull: a waypoint comes back as an array and a marker as a string.
    if (!([_ent] call EEM_fnc_entAlive)) then {
        ["op.fail", "create-failed"] call EEM_fnc_diagCount;
        ["error", "apply", "create failed", ["kind", _kind, "class", _class, "pos", _pos, "got", typeName _ent]] call EEM_fnc_log;
    } else {
        private _eid = get3DENEntityID _ent;
        if (missionNamespace getVariable ["EEM_debug", false]) then {
            diag_log text format ["[EEM] applyCreate ok uuid=%1 edenId=%2 idType=%3", _uuid, _eid, typeName _eid];
        };
        [_uuid, _eid] call EEM_fnc_registerEntity;
        // No longer a missing-content record, if it was one.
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
                        ["warn", "apply", "create attribute ignored", ["attr", _ak, "kind", _kind]] call EEM_fnc_log;
                    };
                  };
                };
            } forEach _attrs;
        };
        private _rot = _payload getOrDefault ["rotation", nil];
        if (!isNil "_rot") then { [_ent, "rotation", _rot] call EEM_fnc_setAttrAny; };
        // The rotation is written after the attributes: the sheets' Object refreshes run again
        // (one lookup when no sheet has one), as after a remote transform.
        if (!isNil "_rot") then { ["entity", _uuid, _ent] call EEM_fnc_compatRefresh; };
        // A unit comes with a group of its own: keep it from being sent as a new group
        // until the sender's Group link claims it (groupAdopt).
        if (_ent isEqualType objNull) then { [_ent] call EEM_fnc_groupMark; };
        // The undo of a delete names the unit's former group: link it again.
        private _pg = _payload getOrDefault ["group", ""];
        if ((_ent isEqualType objNull) && {(_pg isEqualType "")} && {(_pg != "")}) then {
            ["info", "apply", "rejoins group", ["uuid", _uuid, "group", _pg, "why", "undo of a delete"]] call EEM_fnc_log;
            [createHashMapFromArray [["connection", "Group"], ["from", _uuid], ["to", _pg]]] call EEM_fnc_applyConnAdd;
        };
    };
