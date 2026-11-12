    params ["_tag", "_old", "_new"];
    // Compare dump arrays field-by-field; emit transform vs attribute ops.
    private _out = [];
    private _oldDump = (_old select 2);
    private _newDump = (_new select 2);
    private _uuid = (_new select 0);
    private _baseRev = missionNamespace getVariable ["EEM_lastApplied", 0];
    if ((_oldDump select 0) isNotEqualTo (_newDump select 0) || {(_oldDump select 1) isNotEqualTo (_newDump select 1)}) then {
        private _op = createHashMap;
        _op set ["operationId", call EEM_fnc_newOpId];
        _op set ["clientId", missionNamespace getVariable ["EEM_clientId", ""]];
        _op set ["sessionId", missionNamespace getVariable ["EEM_sessionId", ""]];
        _op set ["revision", 0];
        _op set ["entityId", _uuid];
        _op set ["baseRevision", _baseRev];
        _op set ["type", "entity.transform"];
        _op set ["timestamp", floor diag_tickTime * 1000];
        _op set ["payload", createHashMapFromArray [["position", _newDump select 0], ["rotation", _newDump select 1]]];
        // Preimage for per-user undo: the pre-edit dump (pos/rot at 0/1).
        _op set ["_pre", _oldDump];
        _out pushBack _op;
    };
    // name/description/init as attribute ops (first differing key; rest next window).
    // A new [] value means "removed" — not representable as set-attribute: skip.
    // init is only sent when the session allows it: receivers refuse a
    // non-empty init unless EEM_allowInit is on (fn_attrAllowed), so sending it
    // would only produce a permanent digest mismatch on their side.
    private _allowInit = missionNamespace getVariable ["EEM_allowInit", false];
    private _keys = ["name", "description", "init"];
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
            _op set ["timestamp", floor diag_tickTime * 1000];
            _op set ["payload", createHashMapFromArray [["key", _x], ["value", _newDump select _i]]];
            _op set ["_pre", _oldDump];
            _out pushBack _op;
        };
      };
    } forEach _keys;
    // Extension attributes (dump element 6): one entity.attribute op per changed
    // key, named "x." + attribute. A key that disappeared is not representable
    // as a set and is skipped, like the [] rule above.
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
                    _op set ["timestamp", floor diag_tickTime * 1000];
                    _op set ["payload", createHashMapFromArray [["key", ("x." + _ek)], ["value", _ev]]];
                    _op set ["_pre", _oldDump];
                    _out pushBack _op;
                };
            } forEach _ne;
            // 0.4.6: "crew" is the one extension attribute whose disappearance means something: the unit left
            // its vehicle. It is sent as an explicit empty seat (a vehicle uuid of "").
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
                    _op set ["timestamp", floor diag_tickTime * 1000];
                    _op set ["payload", createHashMapFromArray [["key", "x.crew"], ["value", ["", "", -1, ""]]]];
                    _op set ["_pre", _oldDump];
                    _out pushBack _op;
                };
            } forEach _oe;
        };
    };
    // Class changed in place (Attributes > type swap, ItemClass): one
    // entity.type op. Logic entities carry it as logicType, everything else as
    // objectType. Both classes must be non-empty strings (no type is "removed").
    private _oc = _oldDump select 2;
    private _nc = _newDump select 2;
    private _typeChanged = false;
    // Only an object (or logic/trigger) can change type in place: a group class is
    // its side, a waypoint or marker class is not swapped by a type change.
    if ((_oc isEqualType "") && {(_nc isEqualType "")} && {((_new select 3) isEqualType objNull)}) then {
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
        _op set ["timestamp", floor diag_tickTime * 1000];
        _op set ["payload", createHashMapFromArray [[_tk, _nc]]];
        _op set ["_pre", _oldDump];
        _out pushBack _op;
    };
    // Waypoint type (Move, SAD, Hold, ...): its class. The block above only handles objects, so a
    // type change of a waypoint was never sent (0.4.4). entity.type carries it as waypointType.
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
                _wop set ["timestamp", floor diag_tickTime * 1000];
                _wop set ["payload", createHashMapFromArray [["waypointType", _nc]]];
                _wop set ["_pre", _oldDump];
                _out pushBack _wop;
            };
        };
    };
    _out
