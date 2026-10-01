    // Park an entity.create whose class this installation does not have (K2).
    //
    //   [uuid, payload] call EEM_fnc_missingPark  ->  true when newly parked
    //
    // The op is NOT dropped: the server has it, so every other client shows the
    // object, and dropping it here would leave this client permanently one entity
    // short with nothing saying so. It is kept as a RECORD, and later
    // transform/attribute/type/delete ops for the same uuid are folded into it
    // (fn_missingApply), so when the class becomes available the object appears
    // where the others left it, not where it was first placed.
    //
    // The record is never registered in Eden, so it is never in the baseline, so
    // captureDiff can never see it "disappear" and emit a delete: that is the
    // K2 rule "never re-emit them as local deletes", and it holds by construction
    // rather than by a check that could be forgotten.
    params [["_uuid", "", [""]], ["_payload", createHashMap, [createHashMap]]];
    if (_uuid == "") exitWith {
        diag_log "[EEM] missingPark: empty uuid, nothing parked";
        false
    };
    private _map = missionNamespace getVariable ["EEM_missing", createHashMap];
    missionNamespace setVariable ["EEM_missing", _map];
    if (_uuid in _map) exitWith {
        // Already parked: keep the record, it holds the ops folded in since.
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
    // A class we do not have has no config to ask; the host's word is all there is.
    if ((count _mod) > 64) then { _mod = _mod select [0, 64]; };
    private _attrs = createHashMap;
    private _srcAttrs = _payload getOrDefault ["attrs", createHashMap];
    if (_srcAttrs isEqualType createHashMap) then {
        // Same allowlist as a live attribute op: a parked record is applied later
        // by set3DENAttribute, so a refused key (init, code...) must not wait there.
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
