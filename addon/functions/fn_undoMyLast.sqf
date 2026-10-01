    // Pop the last OWN non-bookkeeping op, submit its inverse.
    private _myOps = missionNamespace getVariable ["EEM_myOps", []];
    private _op = nil;
    while { ((count _myOps) > 0) && {(isNil "_op")} } do {
        private _cand = _myOps deleteAt ((count _myOps) - 1);
        if ((_cand getOrDefault ["type", ""]) != "undo.inverse") then { _op = _cand; };
    };
    missionNamespace setVariable ["EEM_myOps", _myOps];
    if (isNil "_op") exitWith { systemChat ("[EEM] " + (["msg.nothingToUndo"] call EEM_fnc_tr)); };
    private _inner = [_op] call EEM_fnc_invertOp;
    if (isNil "_inner") exitWith {
        systemChat ("[EEM] " + (["msg.cannotInvert"] call EEM_fnc_tr));
        _myOps pushBack _op;
        missionNamespace setVariable ["EEM_myOps", _myOps];
    };
    private _inv = createHashMap;
    _inv set ["operationId", call EEM_fnc_newOpId];
    _inv set ["clientId", missionNamespace getVariable ["EEM_clientId", ""]];
    _inv set ["sessionId", missionNamespace getVariable ["EEM_sessionId", ""]];
    _inv set ["revision", 0];
    _inv set ["entityId", _op get "entityId"];
    _inv set ["baseRevision", missionNamespace getVariable ["EEM_lastApplied", 0]];
    _inv set ["type", "undo.inverse"];
    _inv set ["timestamp", floor diag_tickTime * 1000];
    _inv set ["payload", createHashMapFromArray [["undoes", _op get "operationId"], ["inverse", _inner]]];
    _inv set ["_pre", []];
    [_inv] call EEM_fnc_sendOp;
    // The preimage has served its purpose (the inverse is built); the redo entry
    // carries what a redo needs.
    private _preMap = missionNamespace getVariable ["EEM_myPreimages", createHashMap];
    if ((_op get "operationId") in _preMap) then { _preMap deleteAt (_op get "operationId"); };
    private _redo = missionNamespace getVariable ["EEM_redoStack", []];
    _redo pushBack [_op, _inner];
    if ((count _redo) > 100) then { _redo deleteAt 0; };
    missionNamespace setVariable ["EEM_redoStack", _redo];
    systemChat ("[EEM] " + (["msg.undoSubmitted"] call EEM_fnc_tr));
    diag_log text format ["[EEM] undo %1 of %2", (_inv get "operationId"), (_op get "operationId")];
