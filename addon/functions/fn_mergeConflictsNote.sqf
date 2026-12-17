    // Keep what a refused merge reported, for a "keep ours / keep theirs" choice.
    //   [branch.mergeFailed message] call EEM_fnc_mergeConflictsNote  ->  HashMap
    // uiNamespace EEM_mergeConflicts (read only for the UI):
    //   from, into         branch names
    //   total              number of conflicts
    //   byKind             HashMap kind -> count ("Object", "Group", "Waypoint", ..., "mission")
    //   lines              up to 50 one-line descriptions (server text)
    //   items              every conflict (up to 1000) as [key, kind, text]; key is what branch.merge resolve.byId
    //                      takes: the entity id, or "mission:" + the attribute for a mission setting
    // A new verdict drops the per-row choices of the last one (uiNamespace EEM_dockMergeById).
    // Resolve with [from, into, side, kinds] call EEM_fnc_mergeResolve.
    params [["_m", createHashMap, [createHashMap]]];
    private _fc = _m getOrDefault ["conflicts", []];
    if (!(_fc isEqualType [])) then { _fc = []; };
    private _byKind = createHashMap;
    private _lines = [];
    private _items = [];
    {
        if (_x isEqualType createHashMap) then {
            private _k = _x getOrDefault ["ekind", ""];
            if (!(_k isEqualType "")) then { _k = ""; };
            if ((_x getOrDefault ["kind", ""]) isEqualTo "mission") then { _k = "mission"; };
            if (_k == "") then { _k = "Object"; };
            _byKind set [_k, (_byKind getOrDefault [_k, 0]) + 1];
            private _t = _x getOrDefault ["text", ""];
            if (!(_t isEqualType "")) then { _t = ""; };
            if ((count _lines) < 50) then { _lines pushBack _t; };
            private _id = _x getOrDefault ["id", ""];
            if (!(_id isEqualType "")) then { _id = ""; };
            if ((_k == "mission") && {_id != ""}) then { _id = "mission:" + _id; };
            if ((_id != "") && {(count _items) < 1000}) then { _items pushBack [_id, _k, _t]; };
        };
    } forEach _fc;
    private _note = createHashMapFromArray [
        ["from", _m getOrDefault ["from", _m getOrDefault ["branch", ""]]],
        ["into", _m getOrDefault ["into", "main"]],
        ["total", count _fc],
        ["byKind", _byKind],
        ["lines", _lines],
        ["items", _items]
    ];
    uiNamespace setVariable ["EEM_dockMergeById", createHashMap];
    uiNamespace setVariable ["EEM_mergeConflicts", _note];
    diag_log text format ["[EEM] mergeConflictsNote: %1 conflict(s) %2 -> %3 by kind %4", count _fc, _note get "from", _note get "into", _byKind];
    _note
