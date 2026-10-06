    // Desync auto-heal: make ONE local entity match the server's authoritative state.
    //
    //   [entityMap] call EEM_fnc_healApplyEntity    ->  true when something was queued
    //
    // entityMap is one element of sync.entities.page: {entityId, kind, class,
    // position, rotation, attrs}. Everything goes through EEM_fnc_applySingle, the
    // same path a remote op takes: one history block per op, capture suspended, the
    // baseline refreshed where the mutation runs. So nothing is echoed to the
    // server, and idempotent create/delete rules still hold.
    //   * absent here          -> entity.create (a parked missing-content class is
    //                             parked again, exactly like a remote create)
    //   * present, diverged    -> entity.transform + entity.attribute per key, and
    //                             a remove for name/description the server lacks.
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
    // name / description the server does not have but this client does: remove them.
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
