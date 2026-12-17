    // Undo this client's most recent batch: every op one user action produced (a unit, its
    // auto group and their link are three ops of one action). One undo.inverse per op,
    // newest first, all under a new batch id so they also form one action.
    //   [] call EEM_fnc_undoMyLast
    // A "tail" op (preimage ["tail", uuid], fn_genCapture) is the rest of a create that did not
    // fit in the create op and was sent in a later pass. It belongs to its create, not to the
    // batch it went out in: it neither starts nor ends a batch here, and goes with the delete
    // of its create. Without this a batch made only of tails could never be undone and every
    // undo stopped on it.
    private _myOps = missionNamespace getVariable ["EEM_myOps", []];
    private _pm0 = missionNamespace getVariable ["EEM_myPreimages", createHashMap];
    private _taken = [];
    private _riders = [];
    private _bid = "";
    private _stop = false;
    private _cand = createHashMap;
    private _ct = "";
    private _cb = "";
    private _cp = [];
    while { ((count _myOps) > 0) && {!_stop} } do {
        _cand = _myOps deleteAt ((count _myOps) - 1);
        _ct = _cand getOrDefault ["type", ""];
        _cb = _cand getOrDefault ["batch", ""];
        _cp = _pm0 getOrDefault [(_cand getOrDefault ["operationId", ""]), []];
        if ((_cp isEqualType []) && {(count _cp) == 2} && {((_cp select 0) isEqualTo "tail")}) then {
            _riders pushBack _cand;
        } else {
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
            // An earlier undo's entry: skipped before the batch starts, ends it after.
            if ((count _taken) > 0) then {
                _myOps pushBack _cand;
                _stop = true;
            };
        };
        };
    };
    private _created = createHashMap;
    {
        if ((_x getOrDefault ["type", ""]) isEqualTo "entity.create") then { _created set [(_x getOrDefault ["entityId", ""]), true]; };
    } forEach _taken;
    // Tails whose create is in this batch go with it (chronological order); the others go back.
    reverse _riders;
    private _withMe = [];
    private _back = [];
    {
        if ((_x getOrDefault ["entityId", ""]) in _created) then { _withMe pushBack _x; } else { _back pushBack _x; };
    } forEach _riders;
    { _myOps pushBack _x; } forEach _back;
    if ((count _back) > 0) then { diag_log text format ["[EEM] undo: %1 tail op(s) of an earlier create set aside, their create is not in this batch", count _back]; };
    missionNamespace setVariable ["EEM_myOps", _myOps];
    if ((count _taken) == 0) exitWith {
        diag_log text format ["[EEM] undo: nothing to undo (%1 tail op(s) waiting for their create)", count _riders];
        systemChat ("[EEM] " + (["msg.nothingToUndo"] call EEM_fnc_tr));
    };
    // _taken is newest first = the order the inverses go out in.
    private _pairs = [];
    private _chrono = [];
    // An attribute op on an entity created in the same batch has no old value: it is what did
    // not fit in the create op (fn_genForCreate, 100 keys). The delete that undoes the create
    // removes it; it goes into the redo entry so a redo restores the entity complete.
    private _nSub = 0;
    {
        private _inner = [_x] call EEM_fnc_invertOp;
        if (isNil "_inner") then {
            if (((_x getOrDefault ["type", ""]) isEqualTo "entity.attribute") && {((_x getOrDefault ["entityId", ""]) in _created)}) then {
                _chrono pushBack _x;
                _nSub = _nSub + 1;
                diag_log text format ["[EEM] undo: op %1 (entity.attribute %2) goes with the delete of its entity %3, kept for redo", (_x get "operationId"), ((_x getOrDefault ["payload", createHashMap]) getOrDefault ["key", ""]), (_x getOrDefault ["entityId", ""])];
            } else {
                diag_log text format ["[EEM] undo: op %1 (%2) cannot be inverted, skipped", (_x get "operationId"), (_x getOrDefault ["type", ""])];
            };
        } else {
            _pairs pushBack [_x, _inner];
            _chrono pushBack _x;
        };
    } forEach _taken;
    if ((count _pairs) == 0) exitWith {
        diag_log text format ["[EEM] undo: batch %1 has no op that can be inverted (%2 op(s)), put back", _bid, count _taken];
        systemChat ("[EEM] " + (["msg.cannotInvert"] call EEM_fnc_tr));
        reverse _taken;
        { _myOps pushBack _x; } forEach _taken;
        { _myOps pushBack _x; } forEach _withMe;
        missionNamespace setVariable ["EEM_myOps", _myOps];
    };
    reverse _chrono;
    {
        _chrono pushBack _x;
        _nSub = _nSub + 1;
        diag_log text format ["[EEM] undo: tail op %1 (entity.attribute %2) goes with the delete of its entity %3, kept for redo", (_x get "operationId"), ((_x getOrDefault ["payload", createHashMap]) getOrDefault ["key", ""]), (_x getOrDefault ["entityId", ""])];
        if ((_x get "operationId") in _pm0) then { _pm0 deleteAt (_x get "operationId"); };
    } forEach _withMe;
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
        _inv set ["timestamp", floor (diag_tickTime * 1000)];
        _inv set ["payload", createHashMapFromArray [["undoes", _o get "operationId"], ["inverse", _in]]];
        _inv set ["_pre", []];
        [_inv] call EEM_fnc_sendOp;
        // The inverse is built, so the preimage can go; the redo entry carries what a redo needs.
        if ((_o get "operationId") in _preMap) then { _preMap deleteAt (_o get "operationId"); };
        diag_log text format ["[EEM] undo %1 of %2 batch=%3", (_inv get "operationId"), (_o get "operationId"), _newBatch];
    } forEach _pairs;
    // One redo entry per undone batch: the ops in their original order.
    private _redo = missionNamespace getVariable ["EEM_redoStack", []];
    _redo pushBack _chrono;
    if ((count _redo) > 100) then { _redo deleteAt 0; };
    missionNamespace setVariable ["EEM_redoStack", _redo];
    systemChat ("[EEM] " + (["msg.undoSubmitted"] call EEM_fnc_tr));
    diag_log text format ["[EEM] undo batch %1: %2 op(s) inverted, %3 removed with their entity", _newBatch, count _pairs, _nSub];
