    // The per-row choice of the Merge conflicts card, and applying it.
    //   [id, side] call EEM_fnc_dockMergeKinds   one conflict (an items key of fn_mergeConflictsNote)
    //                                            keeps side: "theirs" (the copy being merged) or "ours"
    //   [-1] call EEM_fnc_dockMergeKinds         merge the refused pair again with those choices
    // uiNamespace "EEM_dockMergeById": key -> side. A row nobody set keeps the copy ("theirs"), and so
    // does every conflict past the 50 the list shows (byKind), so the second merge cannot stop again.
    if ((count _this) < 1) exitWith { diag_log "[EEM] dockMergeKinds: needs [id, side] or [-1]"; false };
    private _ids = uiNamespace getVariable ["EEM_dockMergeById", createHashMap];
    if (!(_ids isEqualType createHashMap)) then { _ids = createHashMap; };
    private _i = _this select 0;
    private _side = "";
    if ((count _this) >= 2) then { _side = _this select 1; };
    if ((_i isEqualType "") && {!(_side in ["theirs", "ours"])}) exitWith { diag_log text format ["[EEM] dockMergeKinds: side %1 is not theirs or ours", _side]; false };
    if ((_i isEqualType "") && {_i == ""}) exitWith { diag_log "[EEM] dockMergeKinds: no conflict selected"; false };
    if (_i isEqualType "") exitWith {
        _ids set [_i, _side];
        uiNamespace setVariable ["EEM_dockMergeById", _ids];
        diag_log text format ["[EEM] dockMergeKinds: %1 keeps %2", _i, _side];
        true
    };
    private _pend = missionNamespace getVariable ["EEM_dockPending", []];
    if ((count _pend) != 2) exitWith { [(["merge.none"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; false };
    private _note = uiNamespace getVariable ["EEM_mergeConflicts", createHashMap];
    if (!(_note isEqualType createHashMap)) then { _note = createHashMap; };
    private _items = _note getOrDefault ["items", []];
    if (!(_items isEqualType [])) then { _items = []; };
    private _byId = createHashMap;
    {
        if ((_x isEqualType []) && {(count _x) >= 1}) then { _byId set [_x select 0, _ids getOrDefault [_x select 0, "theirs"]]; };
    } forEach _items;
    private _byKind = _note getOrDefault ["byKind", createHashMap];
    if (!(_byKind isEqualType createHashMap)) then { _byKind = createHashMap; };
    private _kinds = (keys _byKind) + ["Object", "Group", "Waypoint", "Trigger", "Marker", "Logic", "Layer", "Comment", "mission"];
    private _bk = createHashMap;
    { _bk set [_x, "theirs"]; } forEach _kinds;
    private _a = createHashMapFromArray [["from", _pend select 0], ["into", _pend select 1], ["strategy", "fail"], ["resolve", createHashMapFromArray [["byId", _byId], ["byKind", _bk]]]];
    diag_log text format ["[EEM] dockMergeKinds: merging %1 into %2 again, %3 row(s), %4 keep the target", _pend select 0, _pend select 1, count _byId, count ((values _byId) select { _x == "ours" })];
    missionNamespace setVariable ["EEM_dockPending", []];
    missionNamespace setVariable ["EEM_dockMergeMine", false];
    [ "branch.merge", _a, (["merge.running", _pend select 0, _pend select 1, "fail"] call EEM_fnc_tr) ] call EEM_fnc_dockCall;
    true
