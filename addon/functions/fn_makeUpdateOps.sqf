    // Diff two snapshot records of one entity into transform / attribute / type ops.
    //   [tag, oldRec, newRec] call EEM_fnc_makeUpdateOps  ->  [op, ...]
    params ["_tag", "_old", "_new"];
    private _out = [];
    private _oldDump = (_old select 2);
    private _newDump = (_new select 2);
    private _uuid = (_new select 0);
    private _baseRev = missionNamespace getVariable ["EEM_lastApplied", 0];
    // A position change under 1 mm on every axis is no move (Deformer nudges every nearby object by
    // 1e-5 m on each stroke, and every object by 1e-7 m after a preview, to make Eden redraw them).
    // The record then keeps the position last sent, so small steps add up until one is sent.
    private _po = _oldDump select 0;
    private _pn = _newDump select 0;
    private _moved = _po isNotEqualTo _pn;
    if (_moved && {(_po isEqualType [])} && {(_pn isEqualType [])} && {(count _po) == 3} && {(count _pn) == 3} && {({_x isEqualType 0} count (_po + _pn)) == 6}) then {
        _moved = (((abs ((_pn select 0) - (_po select 0))) max (abs ((_pn select 1) - (_po select 1)))) max (abs ((_pn select 2) - (_po select 2)))) >= 0.001;
        if (!_moved) then { _newDump set [0, +_po]; };
    };
    if (_moved || {(_oldDump select 1) isNotEqualTo (_newDump select 1)}) then {
        private _op = createHashMap;
        _op set ["operationId", call EEM_fnc_newOpId];
        _op set ["clientId", missionNamespace getVariable ["EEM_clientId", ""]];
        _op set ["sessionId", missionNamespace getVariable ["EEM_sessionId", ""]];
        _op set ["revision", 0];
        _op set ["entityId", _uuid];
        _op set ["baseRevision", _baseRev];
        _op set ["type", "entity.transform"];
        _op set ["timestamp", floor (diag_tickTime * 1000)];
        _op set ["payload", createHashMapFromArray [["position", _newDump select 0], ["rotation", _newDump select 1]]];
        // Undo preimage: the pre-edit dump.
        _op set ["_pre", _oldDump];
        _out pushBack _op;
    };
    // A new [] value means "removed", which a set-attribute op cannot express: skipped.
    // init is only sent when EEM_allowInit is on: receivers refuse it otherwise
    // (fn_attrAllowed) and the digests would never match again.
    private _allowInit = missionNamespace getVariable ["EEM_allowInit", false];
    private _keys = ["name", "description", "init"];
    // Unsynced detector: an init edited while code sync is off stays on this PC (fn_unsyncedNote).
    if ((!_allowInit) && {((_oldDump select 5) isNotEqualTo (_newDump select 5))} && {(missionNamespace getVariable ["EEM_unsyncedOn", true]) isEqualTo true}) then {
        [_uuid, "init", "code_off", [(_newDump select 5)] call EEM_fnc_unsyncedFp, [(_oldDump select 5)] call EEM_fnc_unsyncedFp, [(_new param [4, 0])] call EEM_fnc_kindAt, _newDump select 2, ""] call EEM_fnc_unsyncedNote;
    };
    if (_allowInit && {((_oldDump select 5) isNotEqualTo (_newDump select 5))}) then { [_uuid, "init"] call EEM_fnc_unsyncedClear; };
    {
      if ((_x != "init") || {_allowInit}) then {
        private _i = 3 + _forEachIndex;
        if (((_oldDump select _i) isNotEqualTo (_newDump select _i)) && {!(((_newDump select _i) isEqualTo []))}) then {
            private _op = createHashMap;
            _op set ["operationId", call EEM_fnc_newOpId];
            _op set ["clientId", missionNamespace getVariable ["EEM_clientId", ""]];
            _op set ["sessionId", missionNamespace getVariable ["EEM_sessionId", ""]];
            _op set ["revision", 0];
            _op set ["entityId", _uuid];
            _op set ["baseRevision", _baseRev];
            _op set ["type", "entity.attribute"];
            _op set ["timestamp", floor (diag_tickTime * 1000)];
            _op set ["payload", createHashMapFromArray [["key", _x], ["value", _newDump select _i]]];
            _op set ["_pre", _oldDump];
            _out pushBack _op;
        };
      };
    } forEach _keys;
    // Extension attributes (dump element 6): one op per changed key, as "x." + name.
    // A key that disappeared is skipped, like the [] rule above.
    if (((count _oldDump) >= 7) && {((count _newDump) >= 7)}) then {
        private _oe = _oldDump select 6;
        private _ne = _newDump select 6;
        if (_oe isNotEqualTo _ne) then {
            private _om = createHashMapFromArray _oe;
            {
                private _ek = _x select 0;
                private _ev = _x select 1;
                private _eo = _om getOrDefault [_ek, nil];
                private _same = false;
                if (!isNil "_eo") then { _same = (_eo isEqualTo _ev); };
                if (!_same) then {
                    private _op = createHashMap;
                    _op set ["operationId", call EEM_fnc_newOpId];
                    _op set ["clientId", missionNamespace getVariable ["EEM_clientId", ""]];
                    _op set ["sessionId", missionNamespace getVariable ["EEM_sessionId", ""]];
                    _op set ["revision", 0];
                    _op set ["entityId", _uuid];
                    _op set ["baseRevision", _baseRev];
                    _op set ["type", "entity.attribute"];
                    _op set ["timestamp", floor (diag_tickTime * 1000)];
                    _op set ["payload", createHashMapFromArray [["key", ("x." + _ek)], ["value", _ev]]];
                    _op set ["_pre", _oldDump];
                    _out pushBack _op;
                };
            } forEach _ne;
            // Except "crew": its disappearance means the unit left its vehicle, sent
            // as an explicit empty seat (vehicle uuid "").
            private _nm = createHashMapFromArray _ne;
            {
                if (((_x select 0) == "crew") && {!("crew" in _nm)}) then {
                    private _op = createHashMap;
                    _op set ["operationId", call EEM_fnc_newOpId];
                    _op set ["clientId", missionNamespace getVariable ["EEM_clientId", ""]];
                    _op set ["sessionId", missionNamespace getVariable ["EEM_sessionId", ""]];
                    _op set ["revision", 0];
                    _op set ["entityId", _uuid];
                    _op set ["baseRevision", _baseRev];
                    _op set ["type", "entity.attribute"];
                    _op set ["timestamp", floor (diag_tickTime * 1000)];
                    _op set ["payload", createHashMapFromArray [["key", "x.crew"], ["value", ["", "", -1, ""]]]];
                    _op set ["_pre", _oldDump];
                    _out pushBack _op;
                };
            } forEach _oe;
        };
    };
    // Class changed in place (type swap in Attributes): one entity.type op, as
    // logicType for a logic, objectType otherwise. A type is never "removed".
    private _oc = _oldDump select 2;
    private _nc = _newDump select 2;
    private _typeChanged = false;
    // Only objects, logics, triggers and markers: a group class is its side, and waypoints
    // are handled below. A marker's class is its icon (hd_dot, mil_flag...), changed in place
    // by the Attributes dialog Type; it travels as objectType (the server's effClass reads it)
    // and fn_applyType writes it back as itemClass.
    if ((_oc isEqualType "") && {(_nc isEqualType "")} && {(((_new select 3) isEqualType objNull) || {((_new select 3) isEqualType "")})}) then {
        _typeChanged = ((_oc != "") && {(_nc != "")} && {(_oc != _nc)});
    };
    if (_typeChanged) then {
        private _tk = "objectType";
        if ((count _new) >= 5) then {
            if (([(_new select 4)] call EEM_fnc_kindAt) == "Logic") then { _tk = "logicType"; };
        };
        private _op = createHashMap;
        _op set ["operationId", call EEM_fnc_newOpId];
        _op set ["clientId", missionNamespace getVariable ["EEM_clientId", ""]];
        _op set ["sessionId", missionNamespace getVariable ["EEM_sessionId", ""]];
        _op set ["revision", 0];
        _op set ["entityId", _uuid];
        _op set ["baseRevision", _baseRev];
        _op set ["type", "entity.type"];
        _op set ["timestamp", floor (diag_tickTime * 1000)];
        _op set ["payload", createHashMapFromArray [[_tk, _nc]]];
        _op set ["_pre", _oldDump];
        _out pushBack _op;
    };
    // A waypoint's type (Move, SAD, Hold...) is its class: entity.type with waypointType.
    if ((count _new) >= 5) then {
        if (([(_new select 4)] call EEM_fnc_kindAt) == "Waypoint") then {
            if ((_oc isEqualType "") && {(_nc isEqualType "")} && {(_oc != "")} && {(_nc != "")} && {(_oc != _nc)}) then {
                private _wop = createHashMap;
                _wop set ["operationId", call EEM_fnc_newOpId];
                _wop set ["clientId", missionNamespace getVariable ["EEM_clientId", ""]];
                _wop set ["sessionId", missionNamespace getVariable ["EEM_sessionId", ""]];
                _wop set ["revision", 0];
                _wop set ["entityId", _uuid];
                _wop set ["baseRevision", _baseRev];
                _wop set ["type", "entity.type"];
                _wop set ["timestamp", floor (diag_tickTime * 1000)];
                _wop set ["payload", createHashMapFromArray [["waypointType", _nc]]];
                _wop set ["_pre", _oldDump];
                _out pushBack _wop;
            };
        };
    };
    _out
