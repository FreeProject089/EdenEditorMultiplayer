    // Applies a remote entity.type: object, logic or waypoint type change.
    params ["_uuid", "_payload"];
    // A waypoint is an array, which edenOfUuid cannot resolve.
    private _wt = _payload getOrDefault ["waypointType", nil];
    if (!isNil "_wt") exitWith { [_uuid, _wt] call EEM_fnc_applyWpType; };
    private _ent = [_uuid] call EEM_fnc_edenOfUuid;
    if (isNull _ent) exitWith {
        diag_log text format ["[EEM] applyType SKIP uuid=%1 (entity unresolved)", _uuid];
    };
    private _ot = _payload getOrDefault ["objectType", nil];
    private _lt = _payload getOrDefault ["logicType", nil];
    if (isNil "_ot" && {isNil "_lt"}) exitWith {
        diag_log text format ["[EEM] applyType SKIP uuid=%1 (payload has neither objectType nor logicType)", _uuid];
    };
    // The class comes from another machine, so it must exist here.
    // Swap the type the way the Attributes dialog does (the "ItemClass" attribute);
    // set3DENObjectType alone left the class unchanged, so it is only a fallback.
    if (!isNil "_ot") then {
        if ((_ot isEqualType "") && {(_ot != "")}) then {
            if (isClass (configFile >> "CfgVehicles" >> _ot)) then {
                private _oldId = get3DENEntityID _ent;
                private _pos0 = [_ent, "position", [0, 0, 0]] call EEM_fnc_attrOr;
                _ent set3DENAttribute ["ItemClass", _ot];
                // The swap may replace the entity, so read from what the uuid resolves to now.
                private _cur = [_uuid] call EEM_fnc_edenOfUuid;
                private _now = [];
                if ([_cur] call EEM_fnc_entAlive) then { _now = [_cur, "itemClass", []] call EEM_fnc_attrOr; };
                if (([_cur] call EEM_fnc_entAlive) && {!(_now isEqualTo _ot)}) then {
                    diag_log text format ["[EEM] applyType uuid=%1: ItemClass write left class=%2, falling back to set3DENObjectType", _uuid, _now];
                    [_cur] set3DENObjectType _ot;
                };
                // Eden replaces the object on a type change: the old handle stays
                // non-null but its id becomes -1, so compare ids, not handles.
                private _idNow = -1;
                if ([_cur] call EEM_fnc_entAlive) then { _idNow = get3DENEntityID _cur; };
                private _swapped = (!([_cur] call EEM_fnc_entAlive)) || {!(_idNow isEqualTo _oldId)};
                if (_swapped) then {
                    // Find the new entity (unregistered, wanted class, old position) and
                    // give it the same uuid, so nothing is echoed as a delete + create.
                    private _found = -1;
                    {
                        private _eid = get3DENEntityID _x;
                        if (([_eid] call EEM_fnc_uuidOfEden) == "") then {
                            private _c2 = [_x, "itemClass", ""] call EEM_fnc_attrOr;
                            private _p2 = [_x, "position", []] call EEM_fnc_attrOr;
                            if ((_c2 isEqualTo _ot) && {(_p2 isEqualType [])} && {((count _p2) == 3)} && {((_p2 distance _pos0) < 0.5)}) then { _found = _eid; };
                        };
                    } forEach (all3DENEntities select 0);
                    if (_found >= 0) then {
                        [_uuid] call EEM_fnc_forgetEntity;
                        [_uuid, _found] call EEM_fnc_registerEntity;
                        private _bm = missionNamespace getVariable ["EEM_baseline", createHashMap];
                        _bm deleteAt (str _oldId);
                        missionNamespace setVariable ["EEM_baseline", _bm];
                        diag_log text format ["[EEM] applyType uuid=%1: the swap replaced the entity, edenId %2 -> %3, identity kept", _uuid, _oldId, _found];
                    } else {
                        diag_log text format ["[EEM] applyType uuid=%1: the swap replaced the entity (old id %2) and the new one was not found", _uuid, _oldId];
                    };
                };
            } else {
                diag_log text format ["[EEM] applyType REFUSED uuid=%1 (class %2 not in this installation)", _uuid, _ot];
            };
        };
    };
    if (!isNil "_lt") then {
        if ((_lt isEqualType "") && {(_lt != "")}) then {
            if (isClass (configFile >> "CfgVehicles" >> _lt)) then {
                [_ent] set3DENLogicType _lt;
            } else {
                diag_log text format ["[EEM] applyType REFUSED uuid=%1 (logic class %2 not in this installation)", _uuid, _lt];
            };
        };
    };
