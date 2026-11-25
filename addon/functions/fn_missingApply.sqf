    // Fold a later op into the parked record of an entity with no Eden counterpart yet.
    //   [type, uuid, payload] call EEM_fnc_missingApply  ->  true when applied
    // Same allowlist as the live path (attrAllowed): otherwise materialising the record
    // later would smuggle in a value the live path refuses.
    params [["_type", "", [""]], ["_uuid", "", [""]], ["_payload", createHashMap, [createHashMap]]];
    private _map = missionNamespace getVariable ["EEM_missing", createHashMap];
    private _rec = _map getOrDefault [_uuid, nil];
    if (isNil "_rec") exitWith {
        diag_log text format ["[EEM] missingApply: %1 is not parked, %2 ignored", _uuid, _type];
        false
    };
    private _done = true;
    switch (_type) do {
        case "entity.delete": {
            // A remote delete removed it for everybody, so the record goes too.
            [_uuid] call EEM_fnc_missingDrop;
        };
        case "entity.transform": {
            private _pos = _payload getOrDefault ["position", nil];
            private _rot = _payload getOrDefault ["rotation", nil];
            if (!isNil "_pos") then {
                if (["position", _pos] call EEM_fnc_attrAllowed) then { _rec set ["position", _pos]; };
            };
            if (!isNil "_rot") then {
                if (["rotation", _rot] call EEM_fnc_attrAllowed) then { _rec set ["rotation", _rot]; };
            };
        };
        case "entity.attribute": {
            private _key = _payload getOrDefault ["key", nil];
            private _val = _payload getOrDefault ["value", nil];
            private _rem = _payload getOrDefault ["remove", false];
            private _attrs = _rec getOrDefault ["attrs", createHashMap];
            if (isNil "_key") then {
                diag_log text format ["[EEM] missingApply: %1 attribute op without a key, ignored", _uuid];
                _done = false;
            } else {
                if (_rem isEqualTo true) then {
                    if (_key in _attrs) then { _attrs deleteAt _key; };
                } else {
                    if (isNil "_val") then {
                        diag_log text format ["[EEM] missingApply: %1 attribute %2 without a value, ignored", _uuid, _key];
                        _done = false;
                    } else {
                        // "a." / "x." attributes are only stored: the real gates run when the record
                        // is materialised through applyCreate. Bounds are checked here so a parked
                        // record cannot grow without limit.
                        if ((_key select [0, 2]) in ["a.", "x."]) then {
                            private _isCodeK = [_key] call EEM_fnc_isCodeKey;
                            private _okV = [_val] call EEM_fnc_genValid;
                            if (_isCodeK && {!(missionNamespace getVariable ["EEM_allowInit", false])}) then { _okV = false; };
                            if (_okV && {((count _attrs) < 200)}) then {
                                _attrs set [_key, _val];
                            } else {
                                diag_log text format ["[EEM] missingApply: %1 attribute %2 not stored (bounds, or code while EEM_allowInit is off)", _uuid, _key];
                            };
                        } else {
                            if ([_key, _val] call EEM_fnc_attrAllowed) then { _attrs set [_key, _val]; };
                        };
                    };
                };
                _rec set ["attrs", _attrs];
            };
        };
        case "entity.type": {
            // The three forms of fn_applyType. A waypoint's type is its class, as in the server
            // fold; for an object or a logic the class is what create3DENEntity is given.
            private _ot = _payload getOrDefault ["objectType", nil];
            private _lt = _payload getOrDefault ["logicType", nil];
            private _wt = _payload getOrDefault ["waypointType", nil];
            private _rk = _rec getOrDefault ["kind", "Object"];
            private _nc = "";
            if (!isNil "_ot") then {
                // applyType cannot resolve a waypoint for an objectType, and the server fold ignores it too.
                if ((_ot isEqualType "") && {_ot != ""} && {_rk != "Waypoint"}) then { _nc = _ot; };
            };
            if (!isNil "_lt") then {
                if ((_lt isEqualType "") && {_lt != ""} && {_rk == "Logic"}) then { _nc = _lt; };
            };
            if (!isNil "_wt") then {
                if ((_wt isEqualType "") && {_wt != ""} && {_rk == "Waypoint"}) then { _nc = _wt; };
            };
            if (_nc == "") then {
                diag_log text format ["[EEM] missingApply: %1 (%2) type op with no usable objectType / logicType / waypointType, ignored", _uuid, _rk];
                _done = false;
            } else {
                _rec set ["class", _nc];
                diag_log text format ["[EEM] missingApply: %1 type change recorded (class now %2)", _uuid, _nc];
            };
        };
        default {
            diag_log text format ["[EEM] missingApply: %1 op %2 has no meaning for a parked record, ignored", _uuid, _type];
            _done = false;
        };
    };
    if (_done) then { missionNamespace setVariable ["EEM_missingDirty", true]; };
    _done
