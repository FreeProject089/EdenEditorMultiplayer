    // What accepting an offer would change here, item by item (pure: reads and writes nothing).
    //   [localMap, offered] call EEM_fnc_eprefDiff  ->  [[id, old, new], ...] in the order of fn_eprefItems
    // localMap: fn_eprefRead of this PC. offered: [[id, value], ...] as the other player sent it.
    // Kept only: a known item this PC can read, a value of the item's shape (a grid step above 0 and
    // at most 1000, a toggle 0 or 1, a preference bool or a number from 0 to 100, of the same type as
    // the local one), and different from the local value. Anything else in the offer is dropped and
    // never shown: an offer is someone else's data.
    if ((count _this) < 2) exitWith { diag_log "[EEM] eprefDiff: needs [localMap, offered]"; [] };
    private _loc = _this select 0;
    private _off = _this select 1;
    if (!(_loc isEqualType createHashMap) || {!(_off isEqualType [])}) exitWith { diag_log "[EEM] eprefDiff: wrong argument types, nothing to show"; [] };
    private _want = createHashMap;
    {
        if ((_x isEqualType []) && {(count _x) == 2} && {(_x select 0) isEqualType ""}) then { _want set [(_x select 0), (_x select 1)]; };
    } forEach (_off select [0, 32]);
    private _rows = [];
    private _id = "";
    private _kind = "";
    private _old = nil;
    private _new = nil;
    private _okShape = false;
    {
        _id = _x select 0;
        _kind = _x select 1;
        _old = _loc getOrDefault [_id, nil];
        _new = _want getOrDefault [_id, nil];
        if ((!isNil "_old") && {!isNil "_new"}) then {
            if ((_kind == "toggle") && {_new isEqualType true}) then { _new = [0, 1] select _new; };
            _okShape = false;
            if ((_kind == "grid") && {_new isEqualType 0} && {finite _new} && {_new > 0} && {_new <= 1000}) then { _okShape = true; };
            if ((_kind == "toggle") && {_new in [0, 1]}) then { _okShape = true; };
            if ((_kind == "pref") && {_new isEqualType true}) then { _okShape = true; };
            if ((_kind == "pref") && {_new isEqualType 0} && {finite _new} && {_new >= 0} && {_new <= 100}) then { _okShape = true; };
            if (_okShape && {(typeName _new) isEqualTo (typeName _old)} && {!(_new isEqualTo _old)}) then { _rows pushBack [_id, _old, _new]; };
        };
    } forEach (call EEM_fnc_eprefItems);
    _rows
