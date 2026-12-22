    // Autotest cases AT440-AT449 (0.7.1): going back to a version. Who may, what a refusal says, a
    //   mod's state cleared by an older version, groups Eden cannot hold empty, and entities put back
    //   on ground that moved.
    // Called unscheduled from fn_atCoverage (isNil): the pump cannot capture between a change and its
    // check. Fixtures only, nothing is sent; every variable touched and every entity made is put back.
    private _made = [];
    private _uuids = [];
    private _names = ["EEM_myRole", "EEM_sessionId", "EEM_joinCodeSid", "EEM_groupWants", "EEM_connKnown", "EEM_parkedConns", "EEM_connBaseline", "EEM_parkedWps", "EEM_regroundQueue", "EEM_regroundTotals", "EEM_mouseDown", "EEM_captureTimer", "EEM_remoteGroups"];
    private _sv = _names apply { [_x, missionNamespace getVariable [_x, nil]] };
    private _svUn = uiNamespace getVariable ["EEM_unsynced", createHashMap];
    private _svRight = uiNamespace getVariable ["EEM_restoreRight", ["", true]];
    private _ok = false;
    private _r = [];

    // AT440 - a refused restore is not an edit nobody got; a refused edit is, and only a viewer is
    // told about being a viewer.
    uiNamespace setVariable ["EEM_unsynced", createHashMap];
    missionNamespace setVariable ["EEM_myRole", "editor"];
    private _deny = { ["denied", createHashMapFromArray ([["code", "op-denied"]] + _this)] call EEM_fnc_unsyncedRemote };
    private _why = { ((uiNamespace getVariable ["EEM_unsynced", createHashMap]) getOrDefault ["session|edit", createHashMap]) getOrDefault ["reason", ""] };
    [["detail", "restore"], ["permission", "restore"]] call _deny;
    [["detail", "restore"]] call _deny;
    private _n1 = count (uiNamespace getVariable ["EEM_unsynced", createHashMap]);
    [["detail", "role editor lacks edit"], ["permission", "edit"], ["operationId", "at440"]] call _deny;
    private _w1 = [] call _why;
    uiNamespace setVariable ["EEM_unsynced", createHashMap];
    missionNamespace setVariable ["EEM_myRole", "viewer"];
    [["detail", "role viewer lacks edit"]] call _deny;
    private _w2 = [] call _why;
    ["AT440.refusedRestoreIsNoEdit", (_n1 == 0) && {_w1 isEqualTo "edits_off"} && {_w2 isEqualTo "viewer"}, format ["rows after a refused restore=%1, editor=%2, viewer=%3", _n1, _w1, _w2]] call EEM_fnc_atCheck;

    // AT441 - who may restore: the session's setting for an editor, always for the host, never for a
    // viewer; what another session said does not count. A refusal is a sentence, not a code.
    missionNamespace setVariable ["EEM_sessionId", "at441"];
    missionNamespace setVariable ["EEM_joinCodeSid", ""];
    private _set = { ["learn", _this select 0, createHashMapFromArray [["permissions", createHashMapFromArray [["restore", _this select 1]]]]] call EEM_fnc_restoreRight; };
    _r = [];
    missionNamespace setVariable ["EEM_myRole", "editor"];
    ["at441", false] call _set;
    _r pushBack (["can"] call EEM_fnc_restoreRight);
    private _note = ["note"] call EEM_fnc_restoreRight;
    private _sent = ["set", true] call EEM_fnc_restoreRight;
    missionNamespace setVariable ["EEM_myRole", "host"];
    _r pushBack (["can"] call EEM_fnc_restoreRight);
    missionNamespace setVariable ["EEM_myRole", "editor"];
    ["at441", true] call _set;
    _r pushBack (["can"] call EEM_fnc_restoreRight);
    ["at441-other", false] call _set;
    _r pushBack (["can"] call EEM_fnc_restoreRight);
    missionNamespace setVariable ["EEM_myRole", "viewer"];
    ["at441", true] call _set;
    _r pushBack (["can"] call EEM_fnc_restoreRight);
    missionNamespace setVariable ["EEM_myRole", "editor"];
    private _said = ["why", createHashMapFromArray [["code", "op-denied"], ["detail", "restore"]]] call EEM_fnc_restoreRight;
    _ok = (_r isEqualTo [false, true, true, true, false]) && {_note != ""} && {_said isEqualTo _note} && {(_said find "op-denied") < 0} && {!_sent};
    ["AT441.whoMayRestore", _ok, format ["off / host / on / other session / viewer = %1, editor sent the switch=%2, says '%3'", _r, _sent, _said]] call EEM_fnc_atCheck;

    // AT442 - a version without a mod's state: its header and chunks are removed, and the transfer
    // record is back to "nothing held", which is what makes the next tick clear the mod.
    private _sheets = [] call EEM_fnc_compatScan;
    _sheets set ["eem_atdr", createHashMapFromArray [
        ["target", "EEM_ATDR"], ["class", "EEM_ATDR"], ["root", "CfgEEMCompat"], ["source", "bridge"], ["name", "EEM autotest bridge"],
        ["workshopId", ""], ["url", ""], ["role", "content"], ["attributes", []], ["refresh", []], ["neverSend", []], ["rules", []],
        ["missionWatch", []], ["bridgeExport", "EEM_atDrExport"], ["bridgeImport", "EEM_atDrImport"], ["bridgeMax", 1000], ["bridgeInterval", 60],
        ["id", "eem_atdr"], ["version", ""], ["addon", ""], ["enabled", true], ["functions", []], ["carriesCode", true], ["reviewed", true], ["problems", []], ["present", true], ["others", []]
    ]];
    private _pol = missionNamespace getVariable ["EEM_compatCode", "reviewed"];
    private _brAt = missionNamespace getVariable ["EEM_compatBridgeAt", 0];
    missionNamespace setVariable ["EEM_compatCode", "reviewed"];
    missionNamespace setVariable ["EEM_atDrGot", "none"];
    missionNamespace setVariable ["EEM_atDrExport", { "" }];
    missionNamespace setVariable ["EEM_atDrImport", { missionNamespace setVariable ["EEM_atDrGot", _this select 0]; "ok" }];
    ["recv", "eem-atdr|0", "shill"] call EEM_fnc_compatBridge;
    ["recv", "eem-atdr|h", [1, (hashValue "shill"), 1, 5, [(hashValue "shill")]]] call EEM_fnc_compatBridge;
    private _g1 = missionNamespace getVariable ["EEM_atDrGot", ""];
    { [createHashMapFromArray [["section", "EEMCompat"], ["key", _x]]] call EEM_fnc_applyMissionAttr; } forEach ["eem-atdr|0", "eem-atdr|h"];
    private _st = (missionNamespace getVariable ["EEM_compatBridgeSt", createHashMap]) getOrDefault ["EEM_ATDR", createHashMap];
    private _left = [count (_st getOrDefault ["rx", createHashMap]), _st getOrDefault ["hdr", "?"], _st getOrDefault ["adopted", "?"]];
    _sheets deleteAt "eem_atdr";
    (missionNamespace getVariable ["EEM_compatBridgeSt", createHashMap]) deleteAt "EEM_ATDR";
    (missionNamespace getVariable ["EEM_compatBridgeSeen", createHashMap]) deleteAt "at441|eem_atdr";
    { missionNamespace setVariable [_x, nil]; } forEach ["EEM_atDrGot", "EEM_atDrExport", "EEM_atDrImport"];
    missionNamespace setVariable ["EEM_compatCode", _pol];
    missionNamespace setVariable ["EEM_compatBridgeAt", _brAt];
    ["AT442.bridgeStateDropped", (_g1 isEqualTo "hill") && {_left isEqualTo [0, [], false]}, format ["imported '%1', then chunks / header / adopted = %2", _g1, _left]] call EEM_fnc_atCheck;

    // AT443 to AT446 need a unit with its group.
    { missionNamespace setVariable [_x, createHashMap]; } forEach ["EEM_groupWants", "EEM_connKnown"];
    { missionNamespace setVariable [_x, []]; } forEach ["EEM_parkedConns", "EEM_parkedWps", "EEM_regroundQueue"];
    private _p = [440] call EEM_fnc_atPos;
    private _u = create3DENEntity ["Object", "B_Soldier_F", _p];
    if (isNil "_u") then { _u = objNull; };
    private _g = grpNull;
    if (!isNull _u) then { _made pushBack _u; _g = [_u] call EEM_fnc_unitGroup; };
    if (isNull _g) then {
        { [_x, false, "no unit with a group", "this build did not create the test unit"] call EEM_fnc_atCheck; } forEach ["AT443.groupTriedOnce", "AT444.groupTakesNewIdentity", "AT445.linksHeld", "AT446.healedWaypoint"];
    } else {
        missionNamespace setVariable ["EEM_baseline", call EEM_fnc_snapshotLocal];
        private _uu = [get3DENEntityID _u] call EEM_fnc_uuidOfEden;
        private _old = [get3DENEntityID _g] call EEM_fnc_uuidOfEden;
        private _new = "ent_at444_group";
        _uuids append [_new, _old];

        // AT443 - a group nobody is in: asked of Eden once, not at every remote create.
        ["ent_at443_group", createHashMapFromArray [["kind", "Group"], ["class", "WEST"], ["attrs", createHashMap]]] call EEM_fnc_applyCreateGroup;
        private _f0 = (uiNamespace getVariable ["EEM_diagCounts", createHashMap]) getOrDefault ["op.fail.group-materialize", 0];
        private _m1 = ["ent_at443_group"] call EEM_fnc_groupMaterialize;
        ["ent_at443_group"] call EEM_fnc_groupMaterialize;
        private _f1 = (uiNamespace getVariable ["EEM_diagCounts", createHashMap]) getOrDefault ["op.fail.group-materialize", 0];
        private _kept = "ent_at443_group" in (missionNamespace getVariable ["EEM_groupWants", createHashMap]);
        if (_m1) then {
            _made pushBack (["ent_at443_group"] call EEM_fnc_edenAny);
            _uuids pushBack "ent_at443_group";
            ["AT443.groupTriedOnce", false, "the empty group exists", "this Eden keeps an empty group"] call EEM_fnc_atCheck;
        } else {
            ["AT443.groupTriedOnce", ((_f1 - _f0) == 1) && {_kept}, format ["2 calls, %1 attempt(s), still wanted=%2", _f1 - _f0, _kept]] call EEM_fnc_atCheck;
        };
        (missionNamespace getVariable ["EEM_groupWants", createHashMap]) deleteAt "ent_at443_group";

        // AT444 - a restore gives the unit another group: the one it is alone in takes the new
        // identity, and the old one stays counted until its delete comes.
        [_new, createHashMapFromArray [["kind", "Group"], ["class", "WEST"], ["attrs", createHashMap]]] call EEM_fnc_applyCreateGroup;
        [createHashMapFromArray [["connection", "Group"], ["from", _uu], ["to", _new]]] call EEM_fnc_applyConnAdd;
        private _now = [get3DENEntityID ([_u] call EEM_fnc_unitGroup)] call EEM_fnc_uuidOfEden;
        private _w = missionNamespace getVariable ["EEM_groupWants", createHashMap];
        ["AT444.groupTakesNewIdentity", (_now isEqualTo _new) && {_old in _w} && {!(_new in _w)}, format ["group was %1, is %2, wanted now %3", _old, _now, keys _w]] call EEM_fnc_atCheck;

        // AT445 - links the server holds and Eden cannot show count while both ends are held here.
        ["known", ["Group", _uu, _old]] call EEM_fnc_connNote;
        ["known", ["Group", _uu, "ent_at445_nobody"]] call EEM_fnc_connNote;
        private _h = call EEM_fnc_connHeld;
        _r = [("Group|" + _uu + "|" + _old) in _h, ("Group|" + _uu + "|ent_at445_nobody") in _h, ("Group|" + _uu + "|" + _new) in _h];
        ["AT445.linksHeld", _r isEqualTo [true, false, true], format ["wanted group / unknown end / live link = %1", _r]] call EEM_fnc_atCheck;

        // AT446 - the repair creates a missing waypoint in its group.
        [createHashMapFromArray [["entityId", "ent_at446_wp"], ["kind", "Waypoint"], ["class", "Move"], ["position", [(_p select 0) + 20, _p select 1, 0]], ["attrs", createHashMap], ["group", _new], ["wpIndex", 0]]] call EEM_fnc_healApplyEntity;
        _uuids pushBack "ent_at446_wp";
        private _wp = ["ent_at446_wp"] call EEM_fnc_edenAny;
        private _wpOk = [_wp] call EEM_fnc_entAlive;
        if (_wpOk) then { _made pushBack _wp; _wpOk = (_wp select 0) isEqualTo ([_u] call EEM_fnc_unitGroup); };
        private _dq = count (missionNamespace getVariable ["EEM_applyQueue", []]);
        if ((!_wpOk) && {_dq > 0}) then {
            ["AT446.healedWaypoint", false, "the apply is queued", "Eden ran the history block later"] call EEM_fnc_atCheck;
        } else {
            ["AT446.healedWaypoint", _wpOk, format ["waypoint=%1 group=%2", _wp, _g]] call EEM_fnc_atCheck;
        };
    };

    // AT447 - ground changed under two objects: one is put back at its shared position and reads as
    // unchanged for the capture; one that moved meanwhile is left alone.
    private _gs = (getTerrainInfo) select 2;
    private _p7 = [444] call EEM_fnc_atPos;
    private _a = create3DENEntity ["Object", "Land_CncBarrier_F", _p7];
    private _b = create3DENEntity ["Object", "Land_CncBarrier_F", [(_p7 select 0) + 1, (_p7 select 1) + 1, 0]];
    if (isNil "_a") then { _a = objNull; };
    if (isNil "_b") then { _b = objNull; };
    if ((isNull _a) || {isNull _b}) then {
        { [_x, false, "create3DENEntity returned nothing", "this build did not create the test objects"] call EEM_fnc_atCheck; } forEach ["AT447.regroundPutsBack", "AT448.deformerImportKeepsHeights"];
    } else {
        _made append [_a, _b];
        missionNamespace setVariable ["EEM_mouseDown", false];
        missionNamespace setVariable ["EEM_baseline", call EEM_fnc_snapshotLocal];
        private _slices = { for "_i" from 1 to 500 do { if ((count (missionNamespace getVariable ["EEM_regroundQueue", []])) > 0) then { ["slice"] call EEM_fnc_reground; }; }; };
        private _gx = floor ((_p7 select 0) / _gs);
        private _gy = floor ((_p7 select 1) / _gs);
        private _cells = createHashMap;
        for "_i" from 0 to 1 do { for "_j" from 0 to 1 do { _cells set [[_gx + _i, _gy + _j], true]; }; };
        private _key = str (get3DENEntityID _a);
        private _was = +((missionNamespace getVariable ["EEM_baseline", createHashMap]) getOrDefault [_key, ["", "", [[0, 0, 0]]]]);
        private _want = (_was select 2) select 0;
        private _qn = [_cells, _gs] call EEM_fnc_reground;
        _a set3DENAttribute ["position", _want vectorAdd [0, 0, -5]];
        private _pb = [(_p7 select 0) + 9, (_p7 select 1) + 9, 0];
        _b set3DENAttribute ["position", _pb];
        call _slices;
        private _pa = [_a, "position", []] call EEM_fnc_attrOr;
        private _pb2 = [_b, "position", [0, 0, 0]] call EEM_fnc_attrOr;
        private _same = (([_a, 0] call EEM_fnc_hashAny) select 0) isEqualTo (((missionNamespace getVariable ["EEM_baseline", createHashMap]) getOrDefault [_key, ["", "?"]]) select 1);
        _ok = (_qn >= 2) && {(_pa vectorDistance _want) < 0.01} && {(_pb2 distance2D _pb) < 0.1} && {_same};
        ["AT447.regroundPutsBack", _ok, format ["queued=%1, object %2 (shared %3), moved one %4, nothing to send=%5", _qn, _pa, _want, _pb2, _same]] call EEM_fnc_atCheck;

        // AT448 - the real import with Deformer: the ground under an object goes up 3 m, then an empty
        // state puts it back. The object stands on it both times, and has nothing to send.
        private _svStr = "GF_deformMission" get3DENMissionAttribute "GF_deformString";
        private _gm = missionNamespace getVariable ["GF_gridMap", createHashMap];
        if (!(isClass (configFile >> "CfgPatches" >> "GF_Deformer")) || {isNil "EEM_addon_deformer_fnc_import"}) then {
            ["AT448.deformerImportKeepsHeights", false, "GF_Deformer not loaded", "Deformer (2822758266) or its EEM addon is not loaded"] call EEM_fnc_atCheck;
        } else {
            if ((_gm isEqualType createHashMap) && {(count _gm) > 0}) then {
                ["AT448.deformerImportKeepsHeights", false, format ["%1 grid points already deformed", count _gm], "this mission has terrain edits of its own"] call EEM_fnc_atCheck;
            } else {
                private _z0 = getTerrainHeightASL [_gx * _gs, _gy * _gs];
                private _h3 = { ((round ((getTerrainHeightASL [_this select 0, _this select 1]) * 100)) / 100) + 3 };
                private _txt = "x" + (str ([_gx, _gx + 1] apply { [_x, [_gy, [_x * _gs, _gy * _gs] call _h3, [_x * _gs, (_gy + 1) * _gs] call _h3]] }));
                private _i1 = [_txt] call EEM_addon_deformer_fnc_import;
                call _slices;
                private _up = (getTerrainHeightASL [_gx * _gs, _gy * _gs]) - _z0;
                private _z1 = (getPosATL _a) select 2;
                private _zA = ([_a, "position", [0, 0, 99]] call EEM_fnc_attrOr) select 2;
                private _i2 = [""] call EEM_addon_deformer_fnc_import;
                call _slices;
                private _back = (getTerrainHeightASL [_gx * _gs, _gy * _gs]) - _z0;
                private _z2 = (getPosATL _a) select 2;
                private _quiet = (([_a, 0] call EEM_fnc_hashAny) select 0) isEqualTo (((missionNamespace getVariable ["EEM_baseline", createHashMap]) getOrDefault [_key, ["", "?"]]) select 1);
                if (isNil "_svStr") then { _svStr = ""; };
                set3DENMissionAttributes [["GF_deformMission", "GF_deformString", _svStr]];
                private _det = format ["import=%1 ground +%2 m, object at %3 m (attribute %4); cleared=%5 ground %6 m, object at %7 m; nothing to send=%8", _i1, _up, _z1, _zA, _i2, _back, _z2, _quiet];
                if (_i1 isEqualTo "attribute did not take") then {
                    ["AT448.deformerImportKeepsHeights", false, _det, "this unsaved mission does not keep mission attributes (AGENTS.md 4.9)"] call EEM_fnc_atCheck;
                } else {
                    _ok = (_i1 isEqualTo "ok") && {_i2 isEqualTo "ok"} && {(abs (_up - 3)) < 0.1} && {(abs _back) < 0.05} && {(abs _z1) < 0.2} && {(abs _z2) < 0.2} && {(abs (_zA - (_want select 2))) < 0.05} && {_quiet};
                    ["AT448.deformerImportKeepsHeights", _ok, _det] call EEM_fnc_atCheck;
                };

                // AT448b - Deformer's own undo steps after an import, recorded and undone by Deformer
                // itself. Oldest first: one on G, one on F, one on F and N. The import changes N, so the
                // third goes, and the second with it (undoing it would undo F's part of the third).
                if ((isNil "GF_fnc_deformSetSave") || {isNil "GF_fnc_deformFunc"} || {_i1 isEqualTo "attribute did not take"}) then {
                    ["AT448b.deformerUndoKept", false, "not measured", "Deformer's functions or the mission attribute are not usable here"] call EEM_fnc_atCheck;
                } else {
                    private _svH = missionNamespace getVariable ["GF_history", nil];
                    private _svS = missionNamespace getVariable ["GF_gridSize", nil];
                    missionNamespace setVariable ["GF_gridSize", _gs];
                    missionNamespace setVariable ["GF_history", []];
                    if (isNil { missionNamespace getVariable "GF_gridMap" }) then { missionNamespace setVariable ["GF_gridMap", createHashMap]; };
                    private _pt = { [(_gx + _this) * _gs, _gy * _gs] };
                    private _dig = { [_this apply { private _q = _x call _pt; [_q, (getTerrainHeightASL _q) + 2, getTerrainHeightASL _q] }, 1] call GF_fnc_deformSetSave; };
                    private _g0 = getTerrainHeightASL (12 call _pt);
                    [12] call _dig;
                    [8] call _dig;
                    [8, 16] call _dig;
                    private _made3 = count GF_history;
                    private _f1 = getTerrainHeightASL (8 call _pt);
                    private _cellsN = [];
                    { _cellsN pushBack [_x select 0, [_x select 1, (_y select 0) + (if ((_x select 0) == (_gx + 16)) then { 1 } else { 0 })]]; } forEach GF_gridMap;
                    private _i3 = ["x" + (str _cellsN)] call EEM_addon_deformer_fnc_import;
                    call _slices;
                    private _left = (missionNamespace getVariable ["GF_history", []]) apply { (keys _x) apply { (_x select 0) - _gx } };
                    ["doUndo"] call GF_fnc_deformFunc;
                    private _gBack = (getTerrainHeightASL (12 call _pt)) - _g0;
                    private _fKept = (getTerrainHeightASL (8 call _pt)) - _f1;
                    [""] call EEM_addon_deformer_fnc_import;
                    call _slices;
                    set3DENMissionAttributes [["GF_deformMission", "GF_deformString", _svStr]];
                    missionNamespace setVariable ["GF_history", if (isNil "_svH") then { [] } else { _svH }];
                    if (!isNil "_svS") then { missionNamespace setVariable ["GF_gridSize", _svS]; };
                    ["AT448b.deformerUndoKept", (_made3 == 3) && {_i3 isEqualTo "ok"} && {_left isEqualTo [[12]]} && {(abs _gBack) < 0.05} && {(abs _fKept) < 0.05}, format ["%1 steps recorded, import=%2, steps left on %3, after Deformer's undo: its ground %4 m from the start, the other edit %5 m from where it was", _made3, _i3, _left, _gBack, _fKept]] call EEM_fnc_atCheck;
                };
            };
        };
    };

    // Everything back, then a fresh baseline so nothing made here is announced later.
    private _del = _made select { [_x] call EEM_fnc_entAlive };
    if ((count _del) > 0) then { delete3DENEntities _del; };
    { [_x] call EEM_fnc_forgetEntity; } forEach _uuids;
    { missionNamespace setVariable _x; } forEach (_sv select { (count _x) == 2 && {!isNil { _x select 1 }} });
    { if (isNil { _x select 1 }) then { missionNamespace setVariable [_x select 0, nil]; }; } forEach _sv;
    uiNamespace setVariable ["EEM_unsynced", _svUn];
    uiNamespace setVariable ["EEM_restoreRight", _svRight];
    missionNamespace setVariable ["EEM_baseline", call EEM_fnc_snapshotLocal];
    call EEM_fnc_connRebase;
    ["AT449.restored", ((missionNamespace getVariable ["EEM_sessionId", ""]) != "at441") && {(count (missionNamespace getVariable ["EEM_regroundQueue", []])) == 0}, format ["%1 entities removed", count _del]] call EEM_fnc_atCheck;
    true
