    // Generic attribute capture: diff the attributes of the entities most likely to
    // have changed against EEM_genBase and return the entity.attribute ops.
    //
    //   call EEM_fnc_genCapture  ->  [op, ...]     (the caller sends them)
    //
    // Reading every attribute of every entity on every tick would cost hundreds of
    // get3DENAttribute calls per entity, so a pass looks at:
    //   1. the SELECTED entities (an Attributes dialog edit is always on a selection);
    //   2. entities never read yet (a join, a mission load): their current values are
    //      ADOPTED as the baseline without being announced, a few at a time within a
    //      time budget, so an existing mission is not flooded onto the server;
    //   3. a rotating slice of the rest (EEM_genSlice per pass), which catches edits made
    //      by script or by a mod and keeps the whole mission re-read within a few passes.
    // A value that differs from genBase becomes one op keyed "a." + property; a property
    // that disappeared is not representable as a set and is skipped (like the "[] means
    // absent" rule of the dump). Entities created locally are recorded by genForCreate and
    // remote applies refresh their key in genWrite, so neither is sent back.
    // Cost per pass is logged by the caller through perfNote("capture"); tuning knobs:
    // EEM_genOn, EEM_genSlice (12), EEM_genBudgetSec (0.02), EEM_genMaxOps (60).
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

    // 2. Never read yet, then 3. a rotating slice. Both are budgeted.
    private _rest = [];
    {
        if (!((_y select 0) in _gb)) then {
            if (!(_x in _seenKeys)) then { _seenKeys set [_x, true]; _rest pushBack _x; };
        };
        if ((count _rest) >= 150) then { break; };
    } forEach _base;
    private _keys = keys _base;
    private _n = count _keys;
    // SWEEP. An Eden history event (OnHistoryChange, OnUndo, OnRedo: an Attributes
    // dialog OK, an Arsenal / garage close, a paste, Ctrl+Z) arms EEM_genSweepLeft with the
    // number of entities. While it is above zero the slice is wide (EEM_genSweepSlice,
    // 40) and the pass re-arms the capture timer, so within a few frames EVERY entity has
    // been re-read, not only the selected ones. Measured 2026-10-20: an undo changes an
    // entity that is no longer selected, and the 12-entity rotating slice needed many
    // passes (each only after another history event) to reach it.
    private _sweepLeft = missionNamespace getVariable ["EEM_genSweepLeft", 0];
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
    private _doneKeys = createHashMap;
    if (_sweepLeft > 0) then { _budget = _budget max 0.05; };
    {
        private _edenKey = _x;
        private _isSel = (_forEachIndex < (count _first));
        if (_isSel || {((diag_tickTime - _t0) < _budget)}) then {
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
                    private _cur = [_ent, _kind, _cls] call EEM_fnc_genRead;
                    private _old = _gb getOrDefault [_uuid, nil];
                    if (!isNil "_old") then {
                        {
                            private _pk = _x;
                            private _pv = _y;
                            private _ov = _old getOrDefault [_pk, nil];
                            private _same = false;
                            if (!isNil "_ov") then { _same = (_ov isEqualTo _pv); };
                            if (!_same) then {
                                // The previous value rides along as the undo preimage; a
                                // property that had none cannot be inverted (fn_invertOp).
                                if (isNil "_ov") then {
                                    _ops pushBack ([_uuid, ("a." + _pk), _pv] call EEM_fnc_makeAttrOp);
                                } else {
                                    _ops pushBack ([_uuid, ("a." + _pk), _pv, _ov] call EEM_fnc_makeAttrOp);
                                };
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
    // The cursor moves only past the slice entries that were really read, so a pass cut
    // short by the budget does not skip the rest of its slice.
    if (_n > 0) then {
        private _skipped = 0;
        { if (!(_x in _doneKeys)) then { _skipped = _skipped + 1; }; } forEach _sliceKeys;
        private _adv = ((_sl min _n) - _skipped) max 0;
        missionNamespace setVariable ["EEM_genCursor", (_cur0 + _adv) mod _n];
        if (_sweepLeft > 0) then {
            _sweepLeft = _sweepLeft - (_adv max 1);
            if (_sweepLeft < 0) then { _sweepLeft = 0; };
            missionNamespace setVariable ["EEM_genSweepLeft", _sweepLeft];
            // More to read: keep the capture trigger armed (consumed by captureTick).
            if (_sweepLeft > 0) then { missionNamespace setVariable ["EEM_captureTimer", diag_tickTime]; };
        };
    };
    // ADOPTION. Entities never read yet are adopted a few per pass (budget above). While some
    // remain, keep the capture trigger armed so adoption finishes within seconds instead of
    // waiting for unrelated history events (an entity edited before its first read would have
    // that edit adopted as baseline and lost). Bounded: 400 passes, reset by the next history
    // event (captureOnHistory), so an entity that can never be read cannot spin forever.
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
        diag_log text format ["[EEM] genCapture: %1 attribute op(s) from %2 entities in %3 ms", count _ops, _visited, round ((diag_tickTime - _t0) * 1000)];
    };
    _ops
