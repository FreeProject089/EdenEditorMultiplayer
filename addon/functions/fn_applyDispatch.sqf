    // Pop the next queued operation and apply it.
    // fn_applySingle pushes [_type, _uuid, _payload] and opens a collect3DENHistory
    // block that calls this. The block may run deferred, after the next op has
    // overwritten any local, so it reads the front of a FIFO: history blocks run in
    // the order they were opened, so the n-th block drains the n-th entry.
    // The touched entity is then re-read into the baseline (fn_baselineSet), here
    // where the change really ran, so captureDiff does not re-emit it.
    private _q = missionNamespace getVariable ["EEM_applyQueue", []];
    if ((count _q) == 0) exitWith {
        ["warn", "apply", "queue empty", ["why", "a history block ran with nothing pushed"]] call EEM_fnc_log;
    };
    private _item = _q select 0;
    _q deleteAt 0;
    missionNamespace setVariable ["EEM_applyQueue", _q];
    private _type = _item select 0;
    ["op", "in"] call EEM_fnc_diagCount;
    private _uuid = _item select 1;
    private _payload = _item select 2;
    if (missionNamespace getVariable ["EEM_debug", false]) then {
        private _seqPop = (missionNamespace getVariable ["EEM_applySeqPop", 0]) + 1;
        missionNamespace setVariable ["EEM_applySeqPop", _seqPop];
        diag_log text format ["[EEM-DBG] applyDispatch pop seq=%1 type=%2 uuid=%3 left=%4", _seqPop, _type, _uuid, count _q];
    };
    // An op for a parked (missing-content) entity is folded into the parked record,
    // so the object materialises in its current state. A create still goes through
    // applyCreate, which re-parks or materialises if the class is now available.
    private _isParked = false;
    if (_type != "entity.create") then { _isParked = [_uuid] call EEM_fnc_missingHas; };
    if (_isParked) exitWith {
        [_type, _uuid, _payload] call EEM_fnc_missingApply;
        missionNamespace setVariable ["EEM_captureSuspendUntil", diag_tickTime + 0.25];
        true
    };
    // The same for a waypoint whose create waits for its group (EEM_parkedWps): an edit made
    // meanwhile was skipped as "entity unresolved" and lost (x./a. attributes are not in the
    // digest, so no heal brought them back). It is folded into the parked create instead.
    private _pwl = missionNamespace getVariable ["EEM_parkedWps", []];
    private _pwi = -1;
    if ((_type != "entity.create") && {((count _pwl) > 0)}) then {
        { if (((_x select 0) isEqualTo _uuid) && {((_x select 1) isEqualType createHashMap)}) then { _pwi = _forEachIndex; }; } forEach _pwl;
    };
    if (_pwi >= 0) exitWith {
        private _ppl = (_pwl select _pwi) select 1;
        if (_type == "entity.delete") then { _pwl deleteAt _pwi; };
        if (_type == "entity.transform") then {
            { if (_x in _payload) then { _ppl set [_x, (_payload get _x)]; }; } forEach ["position", "wpIndex"];
        };
        if (_type == "entity.type") then {
            private _pwt = _payload getOrDefault ["waypointType", ""];
            if ((_pwt isEqualType "") && {(_pwt != "")}) then { _ppl set ["class", _pwt]; };
        };
        if (_type == "entity.attribute") then {
            private _pk = _payload getOrDefault ["key", ""];
            private _pat = _ppl getOrDefault ["attrs", createHashMap];
            if (!(_pat isEqualType createHashMap)) then { _pat = createHashMap; };
            if ((_pk isEqualType "") && {(_pk != "")} && {((_payload getOrDefault ["remove", false]) isEqualTo true)}) then { _pat deleteAt _pk; };
            if ((_pk isEqualType "") && {(_pk != "")} && {!((_payload getOrDefault ["remove", false]) isEqualTo true)} && {("value" in _payload)}) then { _pat set [_pk, (_payload get "value")]; };
            _ppl set ["attrs", _pat];
        };
        missionNamespace setVariable ["EEM_parkedWps", _pwl];
        ["info", "apply", "folded into parked waypoint", ["type", _type, "uuid", _uuid]] call EEM_fnc_log;
        true
    };
    // Layers and editor comments have their own model (fn_lcCapture / fn_lcApply).
    if ((_type in ["entity.create", "entity.delete", "entity.transform", "entity.attribute"]) && {_payload isEqualType createHashMap} && {_uuid isEqualType ""}) then {
        if (([_type, _uuid, _payload] call EEM_fnc_lcApply) isEqualTo true) then { _type = "lc.done"; };
    };
    if (_type == "lc.done") exitWith {
        missionNamespace setVariable ["EEM_captureSuspendUntil", diag_tickTime + 0.25];
        true
    };
    switch (_type) do {
        case "entity.create": {
            [_uuid, _payload] call EEM_fnc_applyCreate;
            private _kind = _payload getOrDefault ["kind", "Object"];
            [_uuid, _kind] call EEM_fnc_baselineSet;
            call EEM_fnc_replayParked;
        };
        case "entity.delete": { [_uuid] call EEM_fnc_applyDelete; };
        case "entity.transform": {
            [_uuid, _payload] call EEM_fnc_applyTransform;
            [_uuid] call EEM_fnc_baselineSet;
        };
        case "entity.attribute": {
            [_uuid, _payload] call EEM_fnc_applyAttribute;
            [_uuid] call EEM_fnc_baselineSet;
        };
        case "entity.type": {
            [_uuid, _payload] call EEM_fnc_applyType;
            [_uuid] call EEM_fnc_baselineSet;
        };
        case "connection.add": { [_payload] call EEM_fnc_applyConnAdd; };
        case "connection.remove": { [_payload] call EEM_fnc_applyConnRemove; };
        case "mission.attribute": { [_payload] call EEM_fnc_applyMissionAttr; };
        default { ["op.fail", "unknown-type"] call EEM_fnc_diagCount; ["error", "apply", "unknown type", ["type", _type]] call EEM_fnc_log; };
    };
    // The capture stands down for 0.25 s so the edit just applied is not read back and sent
    // out as this client's own.
    missionNamespace setVariable ["EEM_captureSuspendUntil", diag_tickTime + 0.25];
