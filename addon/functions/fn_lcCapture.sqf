    // Eden layers and editor comments as synced entities (kind "Layer" / "Comment").
    //   ["capture"] call EEM_fnc_lcCapture   ->  [op, ...]   (captureDiff, unscheduled, once per window)
    //   ["read"] call EEM_fnc_lcCapture      ->  HashMap key -> [kind, edenId, fields]   (live, no write)
    //   ["rebase"] call EEM_fnc_lcCapture    ->  count   (baseline = what is there now, nothing sent)
    //   ["fields", kind, id] call ...        ->  fields HashMap of one layer / comment
    // Keys: "L<id>" for a layer, "C<id>" for a comment. They live in their own baseline
    // (EEM_lcBase: key -> [uuid, fields]) and their own identity map (EEM_lcU2K: uuid -> key),
    // never in EEM_baseline: the convergence digest leaves both kinds out on the server and here
    // (server-rs/src/snapshots.rs, canonical_state), so an older client that refuses their
    // class-less create does not heal forever.
    // Fields (Cfg3DEN >> Layer / Comment >> AttributeCategories, config dump of 3den.pbo):
    //   Layer   Name, Transformation, Visibility    -> name, x.transformation, x.visibility
    //   Comment Name, Description, position         -> name, description, position
    // all3DENEntities: layers at index 6, comments at index 7 (an empty scene gives the scalar
    // -999 there, measured in the third 0.6.0 run). Nested layers: only top-level parentage is
    // known (a layer's parent is not read: no command for it was measured).
    params [["_mode", "capture", [""]], ["_kind", "", [""]], ["_eid", -1, [0]]];
    private _rd = {
        params ["_id", "_a", "_def"];
        private _v = _id get3DENAttribute _a;
        if (isNil "_v") exitWith { _def };
        if ((_v isEqualType []) && {(count _v) > 0}) exitWith { _v select 0 };
        _def
    };
    private _fieldsOf = {
        params ["_k", "_id"];
        private _f = createHashMap;
        if (_k == "Layer") then {
            _f set ["name", [_id, "Name", ""] call _rd];
            _f set ["x.transformation", ([_id, "Transformation", false] call _rd) isEqualTo true];
            _f set ["x.visibility", ([_id, "Visibility", false] call _rd) isEqualTo true];
        } else {
            _f set ["name", [_id, "Name", ""] call _rd];
            _f set ["description", [_id, "Description", ""] call _rd];
            private _p = [_id, "position", [0, 0, 0]] call _rd;
            if (!(_p isEqualType [])) then { _p = [0, 0, 0]; };
            if ((count _p) == 2) then { _p = [_p select 0, _p select 1, 0]; };
            if ((count _p) != 3) then { _p = [0, 0, 0]; };
            _f set ["position", _p apply { (round (_x * 1000)) / 1000 }];
        };
        if (!((_f get "name") isEqualType "")) then { _f set ["name", ""]; };
        if (("description" in _f) && {!((_f get "description") isEqualType "")}) then { _f set ["description", ""]; };
        _f
    };
    private _readAll = {
        private _out = createHashMap;
        if (!is3DEN) exitWith { _out };
        private _all = all3DENEntities;
        {
            private _ix = _x select 0;
            private _k = _x select 1;
            private _pf = _x select 2;
            if ((count _all) > _ix) then {
                private _list = _all select _ix;
                if (_list isEqualType []) then {
                    {
                        // A layer a restore just removed is gone at the end of the frame:
                        // never adopted, captured or put into (fn_layerGone).
                        if ((_x isEqualType 0) && {_x >= 0} && {!((_k == "Layer") && {[_x] call EEM_fnc_layerGone})}) then {
                            _out set [_pf + (str _x), [_k, _x, ([_k, _x] call _fieldsOf)]];
                        };
                    } forEach _list;
                };
            };
        } forEach [[6, "Layer", "L"], [7, "Comment", "C"]];
        _out
    };
    private _mkOp = {
        params ["_type", "_uuid", "_pl", ["_pv", []]];
        private _op = createHashMap;
        _op set ["operationId", call EEM_fnc_newOpId];
        _op set ["clientId", missionNamespace getVariable ["EEM_clientId", ""]];
        _op set ["sessionId", missionNamespace getVariable ["EEM_sessionId", ""]];
        _op set ["revision", 0];
        _op set ["entityId", _uuid];
        _op set ["baseRevision", missionNamespace getVariable ["EEM_lastApplied", 0]];
        _op set ["type", _type];
        _op set ["timestamp", floor (diag_tickTime * 1000)];
        _op set ["payload", _pl];
        // Undo preimage in fn_invertOp's shapes: a transform keeps [oldPos, rot]; an attribute keeps
        // a dump [pos, rot, class, name, description, init, [[ext name, value], ...]]. A create
        // inverts to a delete with none; a delete has none (its undo is refused, docs/dev/sync.md).
        _op set ["_pre", _pv];
        _op
    };

    if (_mode == "fields") exitWith { [_kind, _eid] call _fieldsOf };
    if (_mode == "read") exitWith { call _readAll };

    if (_mode == "rebase") exitWith {
        private _live = call _readAll;
        private _base = missionNamespace getVariable ["EEM_lcBase", createHashMap];
        private _u2k = missionNamespace getVariable ["EEM_lcU2K", createHashMap];
        // EEM_lcMinted: uuids minted here, never announced to the server. fn_lcApply may hand such a
        // layer over to a remote create of the same name instead of making a duplicate.
        private _mintOld = missionNamespace getVariable ["EEM_lcMinted", createHashMap];
        private _mint = createHashMap;
        private _nb = createHashMap;
        {
            private _old = _base getOrDefault [_x, []];
            private _u = "";
            if ((count _old) > 0) then { _u = _old select 0; } else { _u = call EEM_fnc_newUuid; _mint set [_u, true]; };
            if (_u in _mintOld) then { _mint set [_u, true]; };
            _nb set [_x, [_u, (_y select 2)]];
            _u2k set [_u, _x];
        } forEach _live;
        { if (!((_y) in _nb)) then { _u2k deleteAt _x; }; } forEach (+_u2k);
        missionNamespace setVariable ["EEM_lcBase", _nb];
        missionNamespace setVariable ["EEM_lcU2K", _u2k];
        missionNamespace setVariable ["EEM_lcMinted", _mint];
        diag_log text format ["[EEM] lcCapture: baseline rebuilt, %1 layer(s) / comment(s)", count _nb];
        count _nb
    };

    if (_mode != "capture") exitWith {
        diag_log text format ["[EEM] lcCapture: unknown mode %1", _mode];
        []
    };
    private _ops = [];
    private _live = call _readAll;
    private _base = missionNamespace getVariable ["EEM_lcBase", createHashMap];
    private _u2k = missionNamespace getVariable ["EEM_lcU2K", createHashMap];
    // Created or changed.
    {
        private _key = _x;
        private _k = _y select 0;
        private _f = _y select 2;
        private _old = _base getOrDefault [_key, []];
        if ((count _old) == 0) then {
            private _u = call EEM_fnc_newUuid;
            private _pl = createHashMap;
            _pl set ["kind", _k];
            _pl set ["class", ""];
            _pl set ["position", _f getOrDefault ["position", [0, 0, 0]]];
            _pl set ["rotation", [0, 0, 0]];
            private _at = createHashMap;
            { if (_x != "position") then { _at set [_x, _y]; }; } forEach _f;
            _pl set ["attrs", _at];
            _ops pushBack (["entity.create", _u, _pl] call _mkOp);
            _base set [_key, [_u, _f]];
            _u2k set [_u, _key];
            diag_log text format ["[EEM] lcCapture: %1 %2 created locally (%3) -> uuid %4", _k, _y select 1, _f getOrDefault ["name", ""], _u];
        } else {
            private _u = _old select 0;
            private _of = _old select 1;
            // A layer / comment the server never heard of (minted by a rebase) is announced at its
            // first change by a create carrying its OLD fields (peers holding the same layer adopt it
            // by that name), then the change follows as ordinary ops with their preimages. The
            // announce stays off the undo stack (_noUndo): undoing it would delete a layer that
            // existed before the session.
            private _mint = missionNamespace getVariable ["EEM_lcMinted", createHashMap];
            if ((_u in _mint) && {!(_of isEqualTo _f)}) then {
                _mint deleteAt _u;
                private _pm = createHashMapFromArray [["kind", _k], ["class", ""], ["position", _of getOrDefault ["position", [0, 0, 0]]], ["rotation", [0, 0, 0]]];
                private _am = createHashMap;
                { if (_x != "position") then { _am set [_x, _y]; }; } forEach _of;
                _pm set ["attrs", _am];
                private _ann = ["entity.create", _u, _pm] call _mkOp;
                _ann set ["_noUndo", true];
                _ops pushBack _ann;
                diag_log text format ["[EEM] lcCapture: %1 %2 announced at its first change -> uuid %3", _k, _key, _u];
            };
            {
                private _was = _of getOrDefault [_x, nil];
                if (isNil "_was" || {!(_was isEqualTo _y)}) then {
                    if (_x == "position") then {
                        _ops pushBack (["entity.transform", _u, createHashMapFromArray [["position", _y], ["rotation", [0, 0, 0]]], [(_of getOrDefault ["position", _y]), [0, 0, 0]]] call _mkOp);
                    } else {
                        _ops pushBack (["entity.attribute", _u, createHashMapFromArray [["key", _x], ["value", _y]], [(_of getOrDefault ["position", [0, 0, 0]]), [0, 0, 0], "", (_of getOrDefault ["name", ""]), (_of getOrDefault ["description", ""]), "", [["visibility", _of getOrDefault ["x.visibility", true]], ["transformation", _of getOrDefault ["x.transformation", true]]]]] call _mkOp);
                    };
                    diag_log text format ["[EEM] lcCapture: %1 %2 %3 changed -> %4", _k, _old select 0, _x, _y];
                };
            } forEach _f;
            _base set [_key, [_u, _f]];
        };
    } forEach _live;
    // Deleted.
    {
        if (!(_x in _live)) then {
            private _u = _y select 0;
            private _mintD = missionNamespace getVariable ["EEM_lcMinted", createHashMap];
            // A delete has no preimage fn_invertOp accepts: off the undo stack (_noUndo), so Undo
            // skips past it instead of stalling on it.
            if (_u in _mintD) then { _mintD deleteAt _u; } else {
                private _del = ["entity.delete", _u, createHashMap] call _mkOp;
                _del set ["_noUndo", true];
                _ops pushBack _del;
            };
            _u2k deleteAt _u;
            diag_log text format ["[EEM] lcCapture: %1 deleted locally -> uuid %2", _x, _u];
        };
    } forEach (+_base);
    { if (!(_x in _live)) then { _base deleteAt _x; }; } forEach (keys _base);
    missionNamespace setVariable ["EEM_lcBase", _base];
    missionNamespace setVariable ["EEM_lcU2K", _u2k];
    _ops
