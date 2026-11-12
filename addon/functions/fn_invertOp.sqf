    params ["_op"];
    private _pre = (missionNamespace getVariable ["EEM_myPreimages", createHashMap]) getOrDefault [(_op get "operationId"), []];
    if (isNil "_pre") then { _pre = []; };
    private _type = _op get "type";
    private _uuid = _op get "entityId";
    private _inner = createHashMap;
    private _ok = true;
    switch (_type) do {
        case "entity.create": {
            _inner set ["type", "entity.delete"];
            _inner set ["payload", createHashMap];
        };
        case "entity.delete": {
            // _pre = [dump, catIndex]; dump = [pos, rot, class, name, desc, init]
            if ((_pre isEqualTo []) || {(count _pre) < 2}) then { _ok = false; };
            if (_ok) then {
                private _dump = _pre select 0;
                private _ci = _pre select 1;
                if ((count _dump) < 6) then { _ok = false; } else {
                    private _attrs = createHashMapFromArray [["name", _dump select 3], ["description", _dump select 4], ["init", _dump select 5]];
                    // Extension attributes (dump element 6) go back with the entity.
                    if ((count _dump) >= 7) then {
                        { _attrs set [("x." + (_x select 0)), (_x select 1)]; } forEach (_dump select 6);
                    };
                    // 0.4.6: the generic attributes (inventory, loadout, ...) known at the delete (pre element 2,
                    // [[name, value], ...], bounded like a create op) go back as "a." keys.
                    if ((count _pre) >= 3) then {
                        private _gp = _pre select 2;
                        private _used = 0;
                        if (_gp isEqualType []) then {
                            {
                                if (((count _x) == 2) && {((count _attrs) < 100)}) then {
                                    private _sz = count ([(_x select 1)] call EEM_fnc_valToJson);
                                    if ((_used + _sz) < 8000) then {
                                        _attrs set [("a." + (_x select 0)), (_x select 1)];
                                        _used = _used + _sz;
                                    };
                                };
                            } forEach _gp;
                        };
                    };
                    private _ipl = createHashMapFromArray [
                        ["kind", [_ci] call EEM_fnc_kindAt],
                        ["class", _dump select 2],
                        ["position", _dump select 0],
                        ["rotation", _dump select 1],
                        ["attrs", _attrs]
                    ];
                    // The group it belonged to (pre element 3) and, for a waypoint, its place in the route
                    // (element 4): without the group a waypoint cannot be recreated at all.
                    if ((count _pre) >= 4) then {
                        if (((_pre select 3) isEqualType "") && {((_pre select 3) != "")}) then { _ipl set ["group", (_pre select 3)]; };
                    };
                    if ((count _pre) >= 5) then {
                        if (((_pre select 4) isEqualType 0) && {((_pre select 4) >= 0)}) then { _ipl set ["wpIndex", (_pre select 4)]; };
                    };
                    _inner set ["type", "entity.create"];
                    _inner set ["payload", _ipl];
                };
            };
        };
        case "entity.transform": {
            if ((_pre isEqualTo []) || {(count _pre) < 2}) then { _ok = false; } else {
                _inner set ["type", "entity.transform"];
                _inner set ["payload", createHashMapFromArray [["position", _pre select 0], ["rotation", _pre select 1]]];
            };
        };
        case "entity.attribute": {
            private _key = (_op get "payload") getOrDefault ["key", ""];
            private _di = -1;
            switch (_key) do {
                case "name": { _di = 3; };
                case "description": { _di = 4; };
                case "init": { _di = 5; };
            };
            // A generic attribute ("a." + name) carries its previous value in the
            // preimage as ["a", oldValue] (fn_makeAttrOp). One that had NO previous value
            // (never set, or unreadable) has no preimage and cannot be inverted.
            // MEASURED 2026-10-20: the dock Undo said "cannot be inverted, skipped" for the
            // vehicle appearance edit, because this branch did not exist.
            private _xv = [];
            private _xHas = false;
            if ((_key select [0, 2]) == "a.") then {
                if (((count _pre) == 2) && {((_pre select 0) isEqualTo "a")}) then {
                    _inner set ["type", "entity.attribute"];
                    _inner set ["payload", createHashMapFromArray [["key", _key], ["value", (_pre select 1)]]];
                } else {
                    _ok = false;
                };
            } else {
            // An extension attribute ("x." + name) is restored from the pre-edit
            // ext list (dump element 6); one that had no value cannot be unset.
            if ((_key select [0, 2]) == "x.") then {
                if (((count _pre) >= 7) && {((_pre select 6) isEqualType [])}) then {
                    {
                        if ((_x select 0) == (_key select [2])) then { _xv = _x select 1; _xHas = true; };
                    } forEach (_pre select 6);
                };
                // The unit was not in a vehicle before: the inverse is an empty seat (0.4.6).
                if ((!_xHas) && {(_key == "x.crew")}) then { _xv = ["", "", -1, ""]; _xHas = true; };
                if (_xHas) then {
                    _inner set ["type", "entity.attribute"];
                    _inner set ["payload", createHashMapFromArray [["key", _key], ["value", _xv]]];
                } else {
                    _ok = false;
                };
            } else {
                if ((_pre isEqualTo []) || {_di < 0} || {(count _pre) <= _di}) then { _ok = false; } else {
                    _inner set ["type", "entity.attribute"];
                    _inner set ["payload", createHashMapFromArray [["key", _key], ["value", _pre select _di]]];
                };
            };
            };
        };
        case "entity.type": {
            // 0.4.6: the class before the change is the class of the pre-edit dump (element 2).
            private _tk = "";
            private _pl = _op getOrDefault ["payload", createHashMap];
            if (_pl isEqualType createHashMap) then {
                if ("objectType" in _pl) then { _tk = "objectType"; };
                if ("logicType" in _pl) then { _tk = "logicType"; };
                if ("waypointType" in _pl) then { _tk = "waypointType"; };
            };
            if ((_tk == "") || {!(_pre isEqualType [])} || {((count _pre) < 3)} || {!((_pre select 2) isEqualType "")} || {((_pre select 2) == "")}) then {
                _ok = false;
            } else {
                _inner set ["type", "entity.type"];
                _inner set ["payload", createHashMapFromArray [[_tk, (_pre select 2)]]];
            };
        };
        case "mission.attribute": {
            // 0.4.6: captureMission stores ["m", oldValue] as the preimage of a mission attribute that had one.
            private _mp = _op getOrDefault ["payload", createHashMap];
            if ((_mp isEqualType createHashMap) && {(_pre isEqualType [])} && {((count _pre) == 2)} && {((_pre select 0) isEqualTo "m")}) then {
                _inner set ["type", "mission.attribute"];
                _inner set ["payload", createHashMapFromArray [["section", (_mp getOrDefault ["section", "Scenario"])], ["key", (_mp getOrDefault ["key", ""])], ["value", (_pre select 1)]]];
            } else {
                _ok = false;
            };
        };
        case "connection.add": {
            _inner set ["type", "connection.remove"];
            _inner set ["payload", (_op get "payload")];
        };
        case "connection.remove": {
            _inner set ["type", "connection.add"];
            _inner set ["payload", (_op get "payload")];
        };
        default { _ok = false; };
    };
    if (_ok) then { _inner } else { nil }
