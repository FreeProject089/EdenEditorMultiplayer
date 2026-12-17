    // Applies a remote waypoint type change (Move, SAD, Hold, Guard, ...).
    //   [uuid, type] call EEM_fnc_applyWpType  ->  bool (true = the waypoint reads back that type)
    // A waypoint is [group, index], so it is resolved with edenAny, not edenOfUuid. The type is
    // the "itemClass" attribute (Cfg3DEN >> Waypoint >> Type, the same native "Type" control as a
    // marker's). The 2026-12-09 run measured that set3DENAttribute ["itemClass", t] leaves a
    // waypoint's type unchanged (AT97b: want=Hold now=Move), as the 0.6.0 run measured for a marker
    // (fn_markerSetClass) and an object. Ladder, every step read back and logged with form=:
    //   1 itemClass write (kept: a later game build may accept it);
    //   2 recreate: a waypoint of the new type is added to the group first and checked, so a
    //     refused class leaves the old waypoint untouched; then the old one is deleted, the uuid
    //     moves to the new Eden id, x./a. attributes and non-Group links are copied, and the
    //     waypoint is put back at its route rank (fn_wpEnsureRank, Eden's "order" attribute).
    // Runs inside the history block of the requesting op (applyDispatch), like wpEnsureRank.
    params ["_uuid", "_type"];
    private _wp = [_uuid] call EEM_fnc_edenAny;
    if (!([_wp] call EEM_fnc_entAlive) || {!(_wp isEqualType [])}) exitWith {
        ["warn", "apply", "waypoint type skipped", ["uuid", _uuid, "why", "waypoint unresolved"]] call EEM_fnc_log;
        false
    };
    if ((!(_type isEqualType "")) || {(_type == "")}) exitWith {
        ["warn", "apply", "waypoint type refused", ["uuid", _uuid, "why", "type is not a non-empty string"]] call EEM_fnc_log;
        false
    };
    private _was = [_wp, "itemClass", ""] call EEM_fnc_attrOr;
    if (_was isEqualTo _type) exitWith {
        ["info", "apply", "waypoint type", ["uuid", _uuid, "type", _type, "form", "none"]] call EEM_fnc_log;
        true
    };
    // Step 1.
    _wp set3DENAttribute ["itemClass", _type];
    private _r1 = [([_uuid] call EEM_fnc_edenAny), "itemClass", ""] call EEM_fnc_attrOr;
    if (_r1 isEqualTo _type) exitWith {
        ["info", "apply", "waypoint type", ["uuid", _uuid, "was", _was, "type", _type, "form", "itemClass", "ok", true]] call EEM_fnc_log;
        true
    };
    // Step 2. The class comes from another machine, so it must exist here; fn_createWaypoint would
    // otherwise fall back to "Move".
    private _known = false;
    {
        if (isClass (_x >> _type)) then { _known = true; };
    } forEach ("true" configClasses (configFile >> "CfgWaypoints"));
    if (!_known) exitWith {
        ["warn", "apply", "waypoint type refused", ["uuid", _uuid, "type", _type, "readBack", _r1, "why", "not a CfgWaypoints class here"]] call EEM_fnc_log;
        false
    };
    _wp = [_uuid] call EEM_fnc_edenAny;
    private _grp = _wp select 0;
    private _oldId = get3DENEntityID _wp;
    private _rank = [_wp] call EEM_fnc_wpRouteIndex;
    private _ps = [_wp, "position", [0, 0, 0]] call EEM_fnc_attrOr;
    private _ext = [_wp, "Waypoint"] call EEM_fnc_extRead;
    private _gen = [_wp, "Waypoint", _was, false] call EEM_fnc_genRead;
    // Non-Group links in both directions: an inbound link is not in the waypoint's own
    // get3DENConnections list.
    private _links = [];
    {
        private _t = _y;
        if (((_t select 0) != "Group") && {(((_t select 1) == _uuid) || {((_t select 2) == _uuid)})}) then { _links pushBack _t; };
    } forEach (call EEM_fnc_connKeys);
    missionNamespace setVariable ["EEM_captureSuspendUntil", diag_tickTime + 1];
    private _w2 = [_grp, _type, _ps] call EEM_fnc_createWaypoint;
    if (!([_w2] call EEM_fnc_entAlive)) exitWith {
        ["error", "apply", "waypoint type failed", ["uuid", _uuid, "was", _was, "type", _type, "form", "recreate", "why", "no waypoint could be added, the old one is kept"]] call EEM_fnc_log;
        false
    };
    private _newId = get3DENEntityID _w2;
    private _c2 = [_w2, "itemClass", ""] call EEM_fnc_attrOr;
    if (!(_c2 isEqualTo _type)) exitWith {
        delete3DENEntities [_w2];
        ["error", "apply", "waypoint type failed", ["uuid", _uuid, "was", _was, "type", _type, "form", "recreate", "readBack", _c2, "why", "new waypoint removed, the old one is kept"]] call EEM_fnc_log;
        false
    };
    private _old = get3DENEntity _oldId;
    if (!isNil "_old") then { delete3DENEntities [_old]; };
    private _base = missionNamespace getVariable ["EEM_baseline", createHashMap];
    _base deleteAt (str _oldId);
    missionNamespace setVariable ["EEM_baseline", _base];
    [_uuid] call EEM_fnc_forgetEntity;
    [_uuid, _newId] call EEM_fnc_registerEntity;
    // Resolved again: the delete closed the gap, so the new waypoint's [group, index] moved.
    private _w3 = [_uuid] call EEM_fnc_edenAny;
    {
        [_w3, "Waypoint", (_x select 0), (_x select 1)] call EEM_fnc_extWrite;
    } forEach _ext;
    {
        [_uuid, ([_uuid] call EEM_fnc_edenAny), "Waypoint", _x, _y] call EEM_fnc_genWrite;
    } forEach _gen;
    {
        private _fe = [(_x select 1)] call EEM_fnc_edenAny;
        private _te = [(_x select 2)] call EEM_fnc_edenAny;
        if (([_fe] call EEM_fnc_entAlive) && {([_te] call EEM_fnc_entAlive)}) then {
            add3DENConnection [(_x select 0), [_fe], _te];
        } else {
            ["warn", "apply", "waypoint link lost", ["conn", (_x select 0), "from", (_x select 1), "to", (_x select 2), "why", "an endpoint is gone"]] call EEM_fnc_log;
        };
    } forEach _links;
    private _ranked = true;
    if (_rank >= 0) then { _ranked = [_uuid, _rank] call EEM_fnc_wpEnsureRank; };
    // Adopt the route so the reorder detector does not report the recreate as a local edit.
    ["sync"] call EEM_fnc_wpOrderOps;
    [_uuid, "Waypoint"] call EEM_fnc_baselineSet;
    private _now = "";
    private _w4 = [_uuid] call EEM_fnc_edenAny;
    if ([_w4] call EEM_fnc_entAlive) then { _now = [_w4, "itemClass", ""] call EEM_fnc_attrOr; };
    private _ok = (_now isEqualTo _type);
    [(["warn", "info"] select _ok), "apply", "waypoint type", ["uuid", _uuid, "was", _was, "type", _type, "form", "recreate", "readBack", _now, "from", _oldId, "to", _newId, "rank", _rank, "rankKept", _ranked, "attrs", (count _ext) + (count _gen), "links", count _links, "ok", _ok]] call EEM_fnc_log;
    _ok
