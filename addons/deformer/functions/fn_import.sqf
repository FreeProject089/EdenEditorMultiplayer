    // Bridge import for Deformer (GF_Deformer): apply another member's terrain edits here.
    //   [data] call EEM_addon_deformer_fnc_import  ->  "ok" | "busy" | reason of the refusal
    // data is Deformer's saved string: "x" + [[x, [y, height, height, ...], ...], ...] in grid points
    // (its compressMap), or the older [[[x, y], [height, base]], ...]. "" or "[]" clears the edits (a
    // session version from before Deformer's first save).
    // The heights are set here, not through Deformer's own load (["set", "MissionLoad"]): that one is
    // made for a mission just opened. It pins every object at its old world height while the ground
    // moves, so after a restore objects ended under the hill or in the air, and the next capture sent
    // those positions to everyone (session of 2026-12-18). Only grid points that differ are touched, and
    // EEM_fnc_reground then puts what stands on them back at its shared position.
    // GF_gridMap keeps Deformer's shape, [x, y] -> [height, height of the real terrain], so its tools,
    // its save and its own reset go on from the imported state.
    // While Deformer's toolbar is open, an edit is unsaved or an object is being dragged, it waits.
    if (!is3DEN) exitWith { diag_log "[EEM] addon deformer import SKIP: not in Eden"; "not in Eden" };
    private _data = _this param [0, ""];
    if (!(_data isEqualType "")) exitWith { diag_log text format ["[EEM] addon deformer import REFUSED: data is %1, not a string", typeName _data]; "not a string" };
    private _why = ["Mission", "GF_deformMission.GF_deformString", _data] call EEM_fnc_compatRule;
    if ((_why != "") && {(_why find "never sent") != 0}) exitWith { diag_log text format ["[EEM] addon deformer import REFUSED: %1", _why]; _why };
    if ((missionNamespace getVariable ["GF_waitingsave", false]) isEqualTo true) exitWith { diag_log "[EEM] addon deformer import WAIT: Deformer has an unsaved edit"; "busy" };
    if ((uiNamespace getVariable ["GF_deformON", false]) isEqualTo true) exitWith { diag_log "[EEM] addon deformer import WAIT: Deformer's toolbar is open (applied when it closes)"; "busy" };
    if ((missionNamespace getVariable ["EEM_liveActive", false]) isEqualTo true) exitWith { diag_log "[EEM] addon deformer import WAIT: an object is being dragged"; "busy" };
    private _t0 = diag_tickTime;
    private _info = getTerrainInfo;
    private _gs = _info select 2;
    // Deformer leaves the two outer grid lines alone.
    private _max = (_info select 3) - 1;
    private _new = createHashMap;
    private _bad = 0;
    private _cell = {
        params ["_cx", "_cy", "_ch"];
        if ((_cx isEqualType 0) && {_cy isEqualType 0} && {_ch isEqualType 0} && {_cx > 1} && {_cy > 1} && {_cx < _max} && {_cy < _max}) then { _new set [[_cx, _cy], _ch]; } else { _bad = _bad + 1; };
    };
    private _arr = [];
    if ((_data select [0, 1]) == "x") then { _arr = parseSimpleArray (_data select [1]); };
    if ((_data select [0, 1]) == "[") then { _arr = parseSimpleArray _data; };
    {
        private _row = _x;
        if ((_row isEqualType []) && {(count _row) >= 2}) then {
            if ((_row select 0) isEqualType []) then {
                if ((_row select 1) isEqualType []) then { [(_row select 0) param [0, ""], (_row select 0) param [1, ""], (_row select 1) param [0, ""]] call _cell; } else { _bad = _bad + 1; };
            } else {
                {
                    private _seg = _x;
                    for "_i" from 1 to ((count _seg) - 1) do { [_row select 0, (_seg select 0) + _i - 1, _seg select _i] call _cell; };
                } forEach ((_row select [1, (count _row) - 1]) select { (_x isEqualType []) && {(count _x) >= 2} && {(_x select 0) isEqualType 0} });
            };
        } else { _bad = _bad + 1; };
    } forEach _arr;
    // The attribute first: if it does not take, the ground is not touched and the save stays true to it.
    // The same write form Deformer uses (fn_deformFunc saveDeformations).
    set3DENMissionAttributes [["GF_deformMission", "GF_deformString", _data]];
    private _rb = "GF_deformMission" get3DENMissionAttribute "GF_deformString";
    if (isNil "_rb") then { _rb = ""; };
    if (!(_rb isEqualType "")) then { _rb = ""; };
    if (!(_rb isEqualTo _data)) exitWith {
        diag_log text format ["[EEM] addon deformer import FAILED: GF_deformString did not take (%1 chars sent, %2 read back; an unsaved mission may not keep mission attributes)", count _data, count _rb];
        "attribute did not take"
    };
    private _old = missionNamespace getVariable ["GF_gridMap", createHashMap];
    if (!(_old isEqualType createHashMap)) then { _old = createHashMap; };
    private _map = createHashMap;
    private _set = [];
    private _touched = createHashMap;
    {
        private _was = _old getOrDefault [_x, []];
        private _wx = (_x select 0) * _gs;
        private _wy = (_x select 1) * _gs;
        private _now = getTerrainHeightASL [_wx, _wy];
        private _base = _was param [1, _now];
        _map set [_x, [_y, _base]];
        if ((abs (_now - _y)) > 0.001) then { _set pushBack [_wx, _wy, _y]; _touched set [_x, true]; };
    } forEach _new;
    {
        if (!(_x in _new) && {(_y isEqualType [])} && {(count _y) >= 2}) then {
            _set pushBack [(_x select 0) * _gs, (_x select 1) * _gs, _y select 1];
            _touched set [_x, true];
        };
    } forEach _old;
    // Before the ground moves, while positions still read true. An EEM older than 0.7.1 has no such step.
    if (((count _set) > 0) && {!isNil "EEM_fnc_reground"}) then { [_touched, _gs] call EEM_fnc_reground; };
    for "_i" from 0 to ((count _set) - 1) step 10000 do { setTerrainHeight [_set select [_i, 10000], true]; };
    missionNamespace setVariable ["GF_gridMap", _map];
    // Deformer's undo steps ([x, y] -> [position, height before, real height], newest first) put
    // heights back as they were. A step stays only when this import changed none of its points, and
    // when no newer step that goes has one of them: undoing it would then undo that newer edit too.
    if ((count _set) > 0) then {
        private _hist = missionNamespace getVariable ["GF_history", []];
        if (!(_hist isEqualType [])) then { _hist = []; };
        private _gone = +_touched;
        private _keep = [];
        // A step of another shape (a later Deformer): it and every older one go.
        private _known = true;
        {
            private _step = _x;
            if (!(_step isEqualType createHashMap)) then { _known = false; };
            if (_known && {(count _step) > 0}) then {
                private _cells = keys _step;
                if ((_cells findIf { _x in _gone }) < 0) then { _keep pushBack _step; } else { { _gone set [_x, true]; } forEach _cells; };
            };
        } forEach _hist;
        missionNamespace setVariable ["GF_history", _keep];
        if ((count _hist) > 0) then { diag_log text format ["[EEM] addon deformer import: %1 of %2 undo steps kept, known shape=%3", count _keep, count _hist, _known]; };
    };
    diag_log text format ["[EEM] addon deformer import ok: %1 chars, %2 grid points, %3 changed, %4 ignored, %5 ms", count _data, count _map, count _set, _bad, round ((diag_tickTime - _t0) * 1000)];
    "ok"
