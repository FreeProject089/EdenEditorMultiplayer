    // Generic attribute capture: diff the attributes of the entities most likely to
    // have changed against EEM_genBase and return the entity.attribute ops.
    //   call EEM_fnc_genCapture  ->  [op, ...]     (the caller sends them)
    // Reading everything every tick is too expensive, so a pass looks at:
    //   1. the selected entities (an Attributes dialog edit is always on a selection), outside
    //      the budget and without the unsynced detector (its extra reads of code attributes cost
    //      about 1.2 ms an entity with 3den Enhanced); during a sweep they are read again with it,
    //      first and inside the budget;
    //   2. entities never read yet: their values are adopted as baseline without being
    //      sent, a few per pass, so an existing mission is not flooded onto the server;
    //   3. a rotating slice of the rest, to catch edits made by scripts or mods.
    // A changed value becomes one op keyed "a." + property; a property that disappeared
    // cannot be expressed as a set and is skipped. genForCreate and genWrite keep local
    // creates and remote applies from being sent back.
    // Knobs: EEM_genOn, EEM_genSlice (12), EEM_genBudgetSec (0.02), EEM_genSweepBudgetSec (0.05), EEM_genMaxOps (60).
    private _ops = [];
    if (!is3DEN) exitWith { _ops };
    if (!(missionNamespace getVariable ["EEM_genOn", true])) exitWith { _ops };
    private _gb = missionNamespace getVariable ["EEM_genBase", createHashMap];
    missionNamespace setVariable ["EEM_genBase", _gb];
    private _base = missionNamespace getVariable ["EEM_baseline", createHashMap];
    private _maxOps = missionNamespace getVariable ["EEM_genMaxOps", 60];
    private _budget = missionNamespace getVariable ["EEM_genBudgetSec", 0.02];
    private _slice = missionNamespace getVariable ["EEM_genSlice", 12];
    private _t0 = diag_tickTime;

    // 1. Selected entities, in selection order.
    private _first = [];
    private _seenKeys = createHashMap;
    {
        private _sel = get3DENSelected _x;
        if (!isNil "_sel") then {
            {
                private _k = str (get3DENEntityID _x);
                if ((_k in _base) && {!(_k in _seenKeys)}) then {
                    _seenKeys set [_k, true];
                    _first pushBack _k;
                };
            } forEach _sel;
        };
    } forEach ["Object", "Trigger", "Logic", "Waypoint", "Marker", "Group"];

    // 2. Never read yet, then 3. the rotating slice. Both are budgeted.
    private _rest = [];
    {
        if (!((_y select 0) in _gb)) then {
            if (!(_x in _seenKeys)) then { _seenKeys set [_x, true]; _rest pushBack _x; };
        };
        if ((count _rest) >= 150) then { break; };
    } forEach _base;
    private _keys = keys _base;
    private _n = count _keys;
    // Sweep: an Eden history event (attribute dialog OK, Arsenal close, paste, undo) sets
    // EEM_genSweepLeft to the entity count. While it is above zero the slice is wide and
    // the pass re-arms itself, so every entity is re-read within a few frames; an undo
    // often changes an entity that is no longer selected.
    private _sweepLeft = missionNamespace getVariable ["EEM_genSweepLeft", 0];
    if (_sweepLeft > 0) then { _rest = (+_first) + _rest; };
    private _sl = _slice;
    if (_sweepLeft > 0) then { _sl = (missionNamespace getVariable ["EEM_genSweepSlice", 40]) max _slice; };
    private _sliceKeys = [];
    private _cur0 = missionNamespace getVariable ["EEM_genCursor", 0];
    if (_n > 0) then {
        for "_i" from 0 to ((_sl min _n) - 1) do {
            private _k2 = _keys select ((_cur0 + _i) mod _n);
            if (!(_k2 in _seenKeys)) then { _seenKeys set [_k2, true]; _rest pushBack _k2; _sliceKeys pushBack _k2; };
        };
    };

    private _visited = 0;
    private _noOld = [];
    private _nTail = 0;
    private _leftOut = missionNamespace getVariable ["EEM_genLeftOut", createHashMap];
    private _ao = createHashMap;
    private _lo = createHashMap;
    private _doneKeys = createHashMap;
    // A sweep reads at least one entity of its slice a pass, whatever the budget: a large selection
    // can use all of it, and the sweep then counted down without having read the others.
    private _must = "";
    if (_sweepLeft > 0) then {
        _budget = _budget max (missionNamespace getVariable ["EEM_genSweepBudgetSec", 0.05]);
        for "_i" from 0 to ((_sl min _n) - 1) do {
            private _k3 = _keys select ((_cur0 + _i) mod _n);
            if (!(_k3 in _first)) exitWith { _must = _k3; };
        };
    };
    {
        private _edenKey = _x;
        private _isSel = (_forEachIndex < (count _first));
        if (_isSel || {_edenKey isEqualTo _must} || {((diag_tickTime - _t0) < _budget)}) then {
            _doneKeys set [_edenKey, true];
            private _rec = _base getOrDefault [_edenKey, nil];
            if (!isNil "_rec") then {
                private _uuid = _rec select 0;
                private _ent = [_uuid] call EEM_fnc_edenAny;
                if ([_ent] call EEM_fnc_entAlive) then {
                    private _kind = [(_rec select 4)] call EEM_fnc_kindAt;
                    private _dump = _rec select 2;
                    private _cls = _dump select 2;
                    if (!(_cls isEqualType "")) then { _cls = ""; };
                    private _cur = [_ent, _kind, _cls, (!_isSel)] call EEM_fnc_genRead;
                    private _old = _gb getOrDefault [_uuid, nil];
                    // Feed the unsynced detector what genRead held back (EEM_genDrops). A nil _old is a
                    // first read, adopted as baseline. The selection read is skipped: it collected no drops.
                    if (!_isSel) then {
                        if (isNil "_old") then { [_uuid, _kind, _cls, (missionNamespace getVariable ["EEM_genDrops", createHashMap]), _cur, nil, false, _ent] call EEM_fnc_unsyncedSeen; } else { [_uuid, _kind, _cls, (missionNamespace getVariable ["EEM_genDrops", createHashMap]), _cur, _old, false, _ent] call EEM_fnc_unsyncedSeen; };
                    };
                    if (!isNil "_old") then {
                        {
                            private _pk = _x;
                            private _pv = _y;
                            private _ov = _old getOrDefault [_pk, nil];
                            private _same = false;
                            if (!isNil "_ov") then { _same = (_ov isEqualTo _pv); };
                            if (!_same) then {
                                // The previous value rides along as the undo preimage
                                // (fn_invertOp); without one the op cannot be inverted.
                                if (isNil "_ov") then {
                                    _ao = [_uuid, ("a." + _pk), _pv] call EEM_fnc_makeAttrOp;
                                    _noOld pushBack _pk;
                                    // Left out of this entity's create op (fn_genForCreate): a tail of
                                    // that create, for fn_undoMyLast. The preimage is never sent.
                                    _lo = _leftOut getOrDefault [_uuid, createHashMap];
                                    if (_pk in _lo) then {
                                        _ao set ["_pre", ["tail", _uuid]];
                                        _lo deleteAt _pk;
                                        _nTail = _nTail + 1;
                                        if ((count _lo) == 0) then { _leftOut deleteAt _uuid; };
                                    };
                                    _ops pushBack _ao;
                                } else {
                                    _ops pushBack ([_uuid, ("a." + _pk), _pv, _ov] call EEM_fnc_makeAttrOp);
                                };
                                if (missionNamespace getVariable ["EEM_compatDiag", false]) then { diag_log text format ["[EEM] compatDiag SEEN+SENT kind=%1 key=a.%2 uuid=%3 size=%4", _kind, _pk, _uuid, count (str _pv)]; };
                            };
                        } forEach _cur;
                    };
                    _gb set [_uuid, _cur];
                    _visited = _visited + 1;
                };
            };
        };
        if ((count _ops) >= _maxOps) then { break; };
    } forEach (_first + _rest);
    // The cursor stops at the first entity of the slice that was not read. It once moved by how many
    // were not left over: a selected entity further down the slice counted too, so the cursor went
    // past one nobody had read, and an Eden undo on it was never sent (AT82, runs of 2026-12-22).
    if (_n > 0) then {
        private _adv = _sl min _n;
        for "_i" from 0 to (_adv - 1) do {
            if (!((_keys select ((_cur0 + _i) mod _n)) in _doneKeys)) exitWith { _adv = _i; };
        };
        missionNamespace setVariable ["EEM_genCursor", (_cur0 + _adv) mod _n];
        if (_sweepLeft > 0) then {
            _sweepLeft = _sweepLeft - (_adv max 1);
            if (_sweepLeft < 0) then { _sweepLeft = 0; };
            missionNamespace setVariable ["EEM_genSweepLeft", _sweepLeft];
            // More to read: keep the capture trigger armed.
            if (_sweepLeft > 0) then { missionNamespace setVariable ["EEM_captureTimer", diag_tickTime]; };
        };
    };
    // Adoption: while unread entities remain, keep the trigger armed so adoption finishes
    // in seconds (an edit made before the first read would be adopted and lost). Capped at
    // 400 passes, reset by the next history event, so an unreadable entity cannot spin forever.
    private _more = false;
    {
        if ((!_more) && {!((_y select 0) in _gb)}) then { _more = true; };
    } forEach _base;
    private _tries = missionNamespace getVariable ["EEM_genAdoptTries", 0];
    if (_more) then {
        if (_tries < 400) then {
            missionNamespace setVariable ["EEM_genAdoptTries", _tries + 1];
            missionNamespace setVariable ["EEM_captureTimer", diag_tickTime];
        };
    } else {
        missionNamespace setVariable ["EEM_genAdoptTries", 0];
    };
    if ((count _ops) > 0) then {
        diag_log text format ["[EEM] genCapture: %1 attribute op(s) from %2 entities in %3 ms, with no old value: %4 (create tails: %5)", count _ops, _visited, round ((diag_tickTime - _t0) * 1000), _noOld, _nTail];
    };
    _ops
