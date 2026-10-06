    // Undo my most recent BATCH: every op one user action produced (a unit, its
    // auto group and the link between them are three ops of one action). One
    // undo.inverse per op, last op first, all tagged with a new batch id so a
    // later undo-of-the-undo treats them as one action too.
    private _myOps = missionNamespace getVariable ["EEM_myOps", []];
    private _taken = [];
    private _bid = "";
    private _stop = false;
    private _cand = createHashMap;
    private _ct = "";
    private _cb = "";
    while { ((count _myOps) > 0) && {!_stop} } do {
        _cand = _myOps deleteAt ((count _myOps) - 1);
        _ct = _cand getOrDefault ["type", ""];
        _cb = _cand getOrDefault ["batch", ""];
        if (_ct != "undo.inverse") then {
            if ((count _taken) == 0) then {
                _taken pushBack _cand;
                _bid = _cb;
                if (_bid == "") then { _stop = true; };
            } else {
                if (_cb == _bid) then {
                    _taken pushBack _cand;
                } else {
                    _myOps pushBack _cand;
                    _stop = true;
                };
            };
        } else {
            // An earlier undo's own entry: skipped while nothing is taken yet,
            // the end of the batch otherwise.
            if ((count _taken) > 0) then {
                _myOps pushBack _cand;
                _stop = true;
            };
        };
    };
    missionNamespace setVariable ["EEM_myOps", _myOps];
    if ((count _taken) == 0) exitWith { systemChat ("[EEM] " + (["msg.nothingToUndo"] call EEM_fnc_tr)); };
    // _taken is newest first = the order the inverses go out in.
    private _pairs = [];
    private _chrono = [];
    {
        private _inner = [_x] call EEM_fnc_invertOp;
        if (isNil "_inner") then {
            diag_log text format ["[EEM] undo: op %1 (%2) cannot be inverted, skipped", (_x get "operationId"), (_x getOrDefault ["type", ""])];
        } else {
            _pairs pushBack [_x, _inner];
            _chrono pushBack _x;
        };
    } forEach _taken;
    if ((count _pairs) == 0) exitWith {
        systemChat ("[EEM] " + (["msg.cannotInvert"] call EEM_fnc_tr));
        reverse _taken;
        { _myOps pushBack _x; } forEach _taken;
        missionNamespace setVariable ["EEM_myOps", _myOps];
    };
    reverse _chrono;
    private _newBatch = call EEM_fnc_newOpId;
    private _preMap = missionNamespace getVariable ["EEM_myPreimages", createHashMap];
    {
        private _o = _x select 0;
        private _in = _x select 1;
        private _inv = createHashMap;
        _inv set ["operationId", call EEM_fnc_newOpId];
        _inv set ["clientId", missionNamespace getVariable ["EEM_clientId", ""]];
        _inv set ["sessionId", missionNamespace getVariable ["EEM_sessionId", ""]];
        _inv set ["revision", 0];
        _inv set ["entityId", _o get "entityId"];
        _inv set ["baseRevision", missionNamespace getVariable ["EEM_lastApplied", 0]];
        _inv set ["type", "undo.inverse"];
        _inv set ["batch", _newBatch];
        _inv set ["timestamp", floor diag_tickTime * 1000];
        _inv set ["payload", createHashMapFromArray [["undoes", _o get "operationId"], ["inverse", _in]]];
        _inv set ["_pre", []];
        [_inv] call EEM_fnc_sendOp;
        // The preimage has served its purpose (the inverse is built); the redo
        // entry carries what a redo needs.
        if ((_o get "operationId") in _preMap) then { _preMap deleteAt (_o get "operationId"); };
        diag_log text format ["[EEM] undo %1 of %2 batch=%3", (_inv get "operationId"), (_o get "operationId"), _newBatch];
    } forEach _pairs;
    // One redo entry per undone batch: the ops in their original order.
    private _redo = missionNamespace getVariable ["EEM_redoStack", []];
    _redo pushBack _chrono;
    if ((count _redo) > 100) then { _redo deleteAt 0; };
    missionNamespace setVariable ["EEM_redoStack", _redo];
    systemChat ("[EEM] " + (["msg.undoSubmitted"] call EEM_fnc_tr));
    diag_log text format ["[EEM] undo batch %1: %2 op(s) inverted", _newBatch, count _pairs];
