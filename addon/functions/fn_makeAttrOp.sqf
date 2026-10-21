    // One entity.attribute op for a single attribute key (wire name, with its prefix).
    //
    //   [uuid, key, value] call EEM_fnc_makeAttrOp  ->  op HashMap (revision 0)
    //
    //   [uuid, key, value, oldValue] call EEM_fnc_makeAttrOp   (oldValue optional)
    //
    // Undo preimage: ["a", oldValue] when the previous value is known (fn_invertOp turns
    // it back into the inverse), [] when there was none.
    params ["_uuid", "_key", "_value"];
    private _hasOld = ((count _this) > 3);
    private _old = [];
    if (_hasOld) then { _old = _this select 3; };
    private _op = createHashMap;
    _op set ["operationId", call EEM_fnc_newOpId];
    _op set ["clientId", missionNamespace getVariable ["EEM_clientId", ""]];
    _op set ["sessionId", missionNamespace getVariable ["EEM_sessionId", ""]];
    _op set ["revision", 0];
    _op set ["entityId", _uuid];
    _op set ["baseRevision", missionNamespace getVariable ["EEM_lastApplied", 0]];
    _op set ["type", "entity.attribute"];
    _op set ["timestamp", floor diag_tickTime * 1000];
    _op set ["payload", createHashMapFromArray [["key", _key], ["value", _value]]];
    _op set ["_pre", []];
    if (_hasOld) then { _op set ["_pre", ["a", _old]]; };
    _op
