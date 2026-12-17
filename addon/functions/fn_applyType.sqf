    // Applies a remote entity.type: object, logic, marker or waypoint type change.
    //   [uuid, payload] call EEM_fnc_applyType
    params ["_uuid", "_payload"];
    // A waypoint is an array, which edenOfUuid cannot resolve.
    private _wt = _payload getOrDefault ["waypointType", nil];
    if (!isNil "_wt") exitWith { [_uuid, _wt] call EEM_fnc_applyWpType; };
    // A marker is a string, which edenOfUuid cannot resolve either: its class (the icon)
    // comes as objectType and is written as itemClass, then read back.
    private _mk = [_uuid] call EEM_fnc_edenAny;
    if ((_mk isEqualType "") && {(_mk != "")}) exitWith {
        private _mc = _payload getOrDefault ["objectType", ""];
        if (!(_mc isEqualType "") || {(_mc == "")}) exitWith {
            ["warn", "apply", "type skipped", ["uuid", _uuid, "kind", "Marker", "why", "no objectType string"]] call EEM_fnc_log;
            false
        };
        if (!(isClass (configFile >> "CfgMarkers" >> _mc)) && {!((toUpper _mc) in ["RECTANGLE", "ELLIPSE", "POLYLINE"])}) exitWith {
            ["warn", "apply", "type refused", ["uuid", _uuid, "kind", "Marker", "cls", _mc, "why", "not in CfgMarkers here"]] call EEM_fnc_log;
            false
        };
        // fn_markerSetClass: itemClass write, else delete + recreate under the same name (the
        // 0.6.0 run measured that the itemClass write alone is refused). A new Eden id keeps the
        // uuid, and the old baseline key is dropped so the capture sees no delete + create.
        private _res = [_mk, _mc] call EEM_fnc_markerSetClass;
        private _mk2 = _res select 0;
        private _mid0 = _res select 2;
        private _mid1 = _res select 3;
        if ((_mid1 isEqualType 0) && {(_mid1 >= 0)} && {!(_mid1 isEqualTo _mid0)}) then {
            [_uuid] call EEM_fnc_forgetEntity;
            [_uuid, _mid1] call EEM_fnc_registerEntity;
            private _bmk = missionNamespace getVariable ["EEM_baseline", createHashMap];
            _bmk deleteAt (str _mid0);
            missionNamespace setVariable ["EEM_baseline", _bmk];
            ["info", "apply", "marker recreated", ["uuid", _uuid, "from", _mid0, "to", _mid1]] call EEM_fnc_log;
        };
        private _mnow = "";
        if ([_mk2] call EEM_fnc_entAlive) then { _mnow = [_mk2, "itemClass", ""] call EEM_fnc_attrOr; };
        [(["warn", "info"] select (_mnow isEqualTo _mc)), "apply", "marker type", ["uuid", _uuid, "cls", _mc, "readBack", _mnow, "form", _res select 1, "ok", (_mnow isEqualTo _mc)]] call EEM_fnc_log;
        (_mnow isEqualTo _mc)
    };
    private _ent = [_uuid] call EEM_fnc_edenOfUuid;
    if (isNull _ent) exitWith {
        ["warn", "apply", "type skipped", ["uuid", _uuid, "why", "entity unresolved"]] call EEM_fnc_log;
    };
    private _ot = _payload getOrDefault ["objectType", nil];
    private _lt = _payload getOrDefault ["logicType", nil];
    if (isNil "_ot" && {isNil "_lt"}) exitWith {
        ["warn", "apply", "type skipped", ["uuid", _uuid, "why", "payload has neither objectType nor logicType"]] call EEM_fnc_log;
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
                    ["info", "apply", "type fallback", ["uuid", _uuid, "readBack", _now, "then", "set3DENObjectType"]] call EEM_fnc_log;
                    [_cur] set3DENObjectType _ot;
                };
                // Eden replaces the object on a type change: the old handle stays
                // non-null but its id becomes -1, so compare ids, not handles. isNull will
                // tell you everything is fine. It is not.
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
                        ["info", "apply", "type swap relinked", ["uuid", _uuid, "from", _oldId, "to", _found]] call EEM_fnc_log;
                    } else {
                        ["error", "apply", "type swap lost", ["uuid", _uuid, "from", _oldId, "why", "the new entity was not found"]] call EEM_fnc_log;
                    };
                };
            } else {
                ["warn", "apply", "type refused", ["uuid", _uuid, "cls", _ot, "why", "class not in this installation"]] call EEM_fnc_log;
            };
        };
    };
    if (!isNil "_lt") then {
        if ((_lt isEqualType "") && {(_lt != "")}) then {
            if (isClass (configFile >> "CfgVehicles" >> _lt)) then {
                [_ent] set3DENLogicType _lt;
            } else {
                ["warn", "apply", "type refused", ["uuid", _uuid, "cls", _lt, "why", "logic class not in this installation"]] call EEM_fnc_log;
            };
        };
    };
