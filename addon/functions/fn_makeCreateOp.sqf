    // Builds the entity.create op for an entity just found in Eden (fn_captureDiff, autotests).
    //   ["entity.create", record] call EEM_fnc_makeCreateOp  ->  op (HashMap)
    params ["_kind", "_rec"];
    // _rec: [uuid, hash, dump, entity, catIndex?]; dump: [pos, rot, class, name, desc, init, xAttrs?]
    private _uuid = _rec select 0;
    private _dump = _rec select 2;
    private _entity = _rec select 3;
    // The kind comes from the category index; the digest and replay of markers,
    // triggers etc. depend on it.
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
    _op set ["timestamp", floor (diag_tickTime * 1000)];
    private _payload = createHashMap;
    _payload set ["kind", _edenKind];
    _payload set ["class", _dump select 2];
    _payload set ["position", _dump select 0];
    _payload set ["rotation", _dump select 1];
    // The mod defining the class (omitted for vanilla), so a client without it can
    // name the missing content when it parks the create.
    private _cmod = [_edenKind, _dump select 2] call EEM_fnc_classMod;
    if (_cmod != "") then { _payload set ["mod", _cmod]; };
    // [] means absent on both sides of the digest: never send it as a value, or the
    // server folds name=[] while SQF skips it and the digests never match.
    private _attrs = createHashMap;
    // With the code gate closed the server refuses a create carrying init as a whole,
    // and every later edit of that unit would be dropped too. So init is left out.
    private _allowCode = (missionNamespace getVariable ["EEM_allowInit", false]) isEqualTo true;
    {
        private _v = _dump select (_x select 1);
        if (!(_v isEqualTo [])) then {
            if (((_x select 0) != "init") || {_allowCode}) then { _attrs set [_x select 0, _v]; };
        };
    } forEach [["name", 3], ["description", 4], ["init", 5]];
    // Extension attributes (group callsign, trigger area, marker text...) travel as
    // "x." + name; the server folds them but keeps them out of the digest.
    if ((count _dump) >= 7) then {
        {
            _attrs set [("x." + (_x select 0)), (_x select 1)];
        } forEach (_dump select 6);
    };
    // Generic attributes (inventory, loadout, appearance, module settings, layer) as
    // "a." + name, so a paste or duplicate arrives complete. genForCreate bounds the
    // size; the rest follows as attribute ops (fn_genCapture).
    {
        _attrs set [_x, _y];
    } forEach ([_entity, _edenKind, (_dump select 2), _uuid] call EEM_fnc_genForCreate);
    // A waypoint is created inside its group: carry the group uuid so the receiver
    // (applyCreateWaypoint) does not wait for the Group link.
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
        // Its place in the route, for an insert in the middle (fn_wpRouteIndex).
        private _wpi = [_entity] call EEM_fnc_wpRouteIndex;
        if (_wpi >= 0) then { _payload set ["wpIndex", _wpi]; };
    };
    _payload set ["attrs", _attrs];
    _op set ["payload", _payload];
    // A create has no undo preimage.
    _op set ["_pre", []];
    _op
