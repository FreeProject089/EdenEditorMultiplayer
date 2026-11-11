    params ["_kind", "_rec"];
    // _rec: [uuid, hash, dump, entity]; dump: [pos, rot, class, name, desc, init]
    private _uuid = _rec select 0;
    private _dump = _rec select 2;
    private _entity = _rec select 3;
    // Real kind from the snapshot category index (digest + replay fidelity for
    // markers/triggers/etc. depend on it — no more hardcoded "Object").
    private _edenKind = "Object";
    if ((count _rec) >= 5) then { _edenKind = [(_rec select 4)] call EEM_fnc_kindAt; };
    private _op = createHashMap;
    _op set ["operationId", call EEM_fnc_newOpId];
    _op set ["clientId", missionNamespace getVariable ["EEM_clientId", ""]];
    _op set ["sessionId", missionNamespace getVariable ["EEM_sessionId", ""]];
    _op set ["revision", 0];
    _op set ["entityId", _uuid];
    _op set ["baseRevision", missionNamespace getVariable ["EEM_lastApplied", 0]];
    _op set ["type", "entity.create"];
    _op set ["timestamp", floor diag_tickTime * 1000];
    private _payload = createHashMap;
    _payload set ["kind", _edenKind];
    _payload set ["class", _dump select 2];
    _payload set ["position", _dump select 0];
    _payload set ["rotation", _dump select 1];
    // K2: which mod defines the class ('' for vanilla, and then the key is left
    // out). A client without the class parks the create and can say WHICH content
    // is missing instead of only "unknown class".
    private _cmod = [_edenKind, _dump select 2] call EEM_fnc_classMod;
    if (_cmod != "") then { _payload set ["mod", _cmod]; };
    // Digest rule: [] means "absent" on both sides — never send it as a value
    // (server would fold name=[] while SQF skips it → permanent mismatch).
    private _attrs = createHashMap;
    // The init is SQF: while the code gate (EEM_allowInit) is closed the server refuses a create
    // that carries one AS A WHOLE (code-disabled), so the unit would never exist for the others and
    // every later edit of it (loadout, skin) would be dropped. Leave it out; it is not synced then.
    private _allowCode = (missionNamespace getVariable ["EEM_allowInit", false]) isEqualTo true;
    {
        private _v = _dump select (_x select 1);
        if (!(_v isEqualTo [])) then {
            if (((_x select 0) != "init") || {_allowCode}) then { _attrs set [_x select 0, _v]; };
        };
    } forEach [["name", 3], ["description", 4], ["init", 5]];
    // Extension attributes (group callsign, trigger area, marker text, ...) ride as
    // "x." + name. The server folds them but keeps them out of the digest.
    if ((count _dump) >= 7) then {
        {
            _attrs set [("x." + (_x select 0)), (_x select 1)];
        } forEach (_dump select 6);
    };
    // Generic attributes (inventory, loadout, vehicle appearance, module settings, layer):
    // every syncable Eden attribute of the entity, "a." + name, so a paste or a
    // duplicate reaches the others complete. Bounded in genForCreate; what does not fit
    // follows as attribute ops (fn_genCapture).
    {
        _attrs set [_x, _y];
    } forEach ([_entity, _edenKind, (_dump select 2), _uuid] call EEM_fnc_genForCreate);
    // A waypoint is created inside its group: carry the group uuid so a receiver
    // can create it there (applyCreateWaypoint) without waiting for the Group link.
    if (_edenKind == "Waypoint") then {
        private _wcc = get3DENConnections _entity;
        if (!isNil "_wcc") then {
            {
                if ((_x isEqualType []) && {(count _x) >= 2}) then {
                    if (((_x select 0) isEqualTo "Group") && {(([(_x select 1)] call EEM_fnc_resolveAny) select 0) == "Group"}) then {
                        private _wgu = [(get3DENEntityID (_x select 1))] call EEM_fnc_uuidOfEden;
                        if (_wgu != "") then { _payload set ["group", _wgu]; };
                    };
                };
            } forEach _wcc;
        };
        // 0.4.5: where in the route the waypoint sits (an insert in the middle of a route), see fn_wpRouteIndex.
        private _wpi = [_entity] call EEM_fnc_wpRouteIndex;
        if (_wpi >= 0) then { _payload set ["wpIndex", _wpi]; };
    };
    _payload set ["attrs", _attrs];
    _op set ["payload", _payload];
    // Preimage for per-user undo: a create has none (did not exist before).
    _op set ["_pre", []];
    _op
