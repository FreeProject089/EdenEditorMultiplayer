    // Desync heal: make one local entity match the server's state.
    //   [entityMap] call EEM_fnc_healApplyEntity    ->  true when something was queued
    // entityMap is one sync.entities.page element {entityId, kind, class, position,
    // rotation, attrs, and from 0.7.1 group, wpIndex, mod}. Every change goes through EEM_fnc_applySingle like a remote op,
    // so nothing echoes. Absent here: entity.create. Present: transform, one attribute
    // op per key, and a remove for a name/description the server lacks.
    params [["_e", createHashMap, [createHashMap]]];
    private _uuid = _e getOrDefault ["entityId", ""];
    if (!(_uuid isEqualType "")) then { _uuid = ""; };
    if (_uuid == "") exitWith {
        diag_log "[EEM] heal: entity without an id skipped";
        false
    };
    private _ent = [_uuid] call EEM_fnc_edenAny;
    private _pos = _e getOrDefault ["position", []];
    private _rot = _e getOrDefault ["rotation", []];
    private _attrs = _e getOrDefault ["attrs", createHashMap];
    if (!(_attrs isEqualType createHashMap)) then { _attrs = createHashMap; };
    private _op = createHashMap;
    private _pl = createHashMap;
    private _dc = [];
    private _dump = [];
    if (!([_ent] call EEM_fnc_entAlive)) exitWith {
        _pl = createHashMap;
        _pl set ["kind", _e getOrDefault ["kind", "Object"]];
        _pl set ["class", _e getOrDefault ["class", ""]];
        if (_pos isEqualType []) then { _pl set ["position", _pos]; };
        if ((_rot isEqualType []) && {(count _rot) > 0}) then { _pl set ["rotation", _rot]; };
        _pl set ["attrs", _attrs];
        // Without its group a waypoint cannot be created at all, so it stayed missing for good.
        { if (_x in _e) then { _pl set [_x, _e get _x]; }; } forEach ["group", "wpIndex", "mod"];
        _op = createHashMap;
        _op set ["type", "entity.create"];
        _op set ["entityId", _uuid];
        _op set ["payload", _pl];
        diag_log text format ["[EEM] heal: create %1 class=%2", _uuid, _e getOrDefault ["class", ""]];
        [_op] call EEM_fnc_applySingle;
        true
    };
    _pl = createHashMap;
    if ((_pos isEqualType []) && {(count _pos) > 0}) then { _pl set ["position", _pos]; };
    if ((_rot isEqualType []) && {(count _rot) > 0}) then { _pl set ["rotation", _rot]; };
    if ("wpIndex" in _e) then { _pl set ["wpIndex", _e get "wpIndex"]; };
    if ((count _pl) > 0) then {
        _op = createHashMap;
        _op set ["type", "entity.transform"];
        _op set ["entityId", _uuid];
        _op set ["payload", _pl];
        [_op] call EEM_fnc_applySingle;
    };
    {
        if (_x != "init") then {
            private _ap = createHashMap;
            _ap set ["key", _x];
            _ap set ["value", _y];
            _op = createHashMap;
            _op set ["type", "entity.attribute"];
            _op set ["entityId", _uuid];
            _op set ["payload", _ap];
            [_op] call EEM_fnc_applySingle;
        };
    } forEach _attrs;
    _dc = [_uuid] call EEM_fnc_dumpOfUuid;
    if ((count _dc) >= 2) then {
        _dump = _dc select 0;
        if ((_dump isEqualType []) && {(count _dump) >= 6}) then {
            {
                private _key = _x select 0;
                private _loc = _dump select (_x select 1);
                if ((!(_key in _attrs)) && {!(_loc isEqualTo [])}) then {
                    private _rp = createHashMap;
                    _rp set ["key", _key];
                    _rp set ["remove", true];
                    _op = createHashMap;
                    _op set ["type", "entity.attribute"];
                    _op set ["entityId", _uuid];
                    _op set ["payload", _rp];
                    [_op] call EEM_fnc_applySingle;
                };
            } forEach [["description", 4], ["name", 3]];
        };
    };
    diag_log text format ["[EEM] heal: reapplied %1", _uuid];
    true
