    // Fold a later op into the parked record of an entity that has no Eden
    // counterpart yet (K2).
    //
    //   [type, uuid, payload] call EEM_fnc_missingApply  ->  true when applied
    //
    // Called from applyDispatch, at execution time, for every non-create op whose
    // uuid is parked. Same allowlist as the live path (attrAllowed): a parked
    // record must not hold a value the live path would have refused, or
    // materialising it later would smuggle that value in.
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
            // A REMOTE delete: someone removed it for everybody, so the record goes too.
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
                        // 0.4.4: generic ("a.") and extension ("x.") attributes are kept in the record
                        // too (they were refused here, so a parked entity materialised without them).
                        // They are only STORED: the real gates (spec, bounds, code gate) run when the
                        // record is materialised through applyCreate (genWrite / extWrite), and the
                        // plain bounds are checked here so a parked record cannot grow without limit.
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
            private _ot = _payload getOrDefault ["objectType", nil];
            if (!isNil "_ot") then {
                if ((_ot isEqualType "") && {_ot != ""}) then { _rec set ["class", _ot]; };
            };
            diag_log text format ["[EEM] missingApply: %1 type change recorded (class now %2)", _uuid, _rec getOrDefault ["class", ""]];
        };
        default {
            diag_log text format ["[EEM] missingApply: %1 op %2 has no meaning for a parked record, ignored", _uuid, _type];
            _done = false;
        };
    };
    if (_done) then { missionNamespace setVariable ["EEM_missingDirty", true]; };
    _done
