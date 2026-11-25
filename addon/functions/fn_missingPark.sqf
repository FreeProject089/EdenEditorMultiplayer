    // Park an entity.create whose class this installation does not have.
    //   [uuid, payload] call EEM_fnc_missingPark  ->  true when newly parked
    // Kept as a record rather than dropped, and later ops on the uuid are folded into it
    // (fn_missingApply), so the object appears where the others left it once the class exists.
    // The record is never in Eden nor in the baseline, so captureDiff can never turn it into
    // a local delete.
    params [["_uuid", "", [""]], ["_payload", createHashMap, [createHashMap]]];
    if (_uuid == "") exitWith {
        diag_log "[EEM] missingPark: empty uuid, nothing parked";
        false
    };
    private _map = missionNamespace getVariable ["EEM_missing", createHashMap];
    missionNamespace setVariable ["EEM_missing", _map];
    if (_uuid in _map) exitWith {
        // Keep the record: it holds the ops folded in since.
        diag_log text format ["[EEM] missingPark: %1 already parked, kept as is", _uuid];
        false
    };
    if ((count _map) >= 5000) exitWith {
        diag_log text format ["[EEM] missingPark: 5000 records already parked, %1 NOT parked (it stays on the server only)", _uuid];
        false
    };
    private _kind = _payload getOrDefault ["kind", "Object"];
    if !(_kind isEqualType "") then { _kind = "Object"; };
    private _class = _payload getOrDefault ["class", ""];
    if !(_class isEqualType "") then { _class = ""; };
    private _mod = _payload getOrDefault ["mod", ""];
    if !(_mod isEqualType "") then { _mod = ""; };
    // A missing class has no config to ask, so the sender's mod name is trusted, truncated.
    if ((count _mod) > 64) then { _mod = _mod select [0, 64]; };
    private _attrs = createHashMap;
    private _srcAttrs = _payload getOrDefault ["attrs", createHashMap];
    if (_srcAttrs isEqualType createHashMap) then {
        // Same allowlist as a live attribute op: the record is applied later by
        // set3DENAttribute, so a refused key (init, code...) must not wait there.
        {
            private _pk = _x;
            private _pv = _y;
            private _pok = [_pk, _pv] call EEM_fnc_attrAllowed;
            if (_pok isEqualTo true) then { _attrs set [_pk, _pv]; };
        } forEach _srcAttrs;
    };
    private _rec = createHashMapFromArray [
        ["uuid", _uuid], ["kind", _kind], ["class", _class], ["mod", _mod],
        ["position", _payload getOrDefault ["position", [0, 0, 0]]],
        ["rotation", _payload getOrDefault ["rotation", [0, 0, 0]]],
        ["attrs", _attrs], ["tries", 0]
    ];
    _map set [_uuid, _rec];
    missionNamespace setVariable ["EEM_missingDirty", true];
    diag_log text format ["[EEM] missingPark: parked %1 kind=%2 class=%3 mod=%4 (total parked %5)", _uuid, _kind, _class, _mod, count _map];
    true
