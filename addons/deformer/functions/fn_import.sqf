    // Bridge import for Deformer (GF_Deformer): apply another member's terrain edits here.
    //   [data] call EEM_addon_deformer_fnc_import  ->  "ok" | "busy" | reason of the refusal
    // Deformer applies the saved string with ["set", "MissionLoad"] call GF_fnc_deformSet, which
    // takes each cell's base height from the terrain as it is at that moment, so the cells of the
    // edits applied so far are first put back to their base heights (GF_gridMap holds
    // [height, base] per cell): the base heights stay those of the real terrain.
    // Deformer runs the string through compile; the sheet's numlist rule is checked again here.
    // "" clears the edits (a session version from before Deformer's first save).
    // While Deformer's toolbar is open the import waits ("busy"): MissionLoad hides the toolbar two
    // seconds later while its key and draw handlers stay on, and an edit in progress would be lost.
    if (!is3DEN) exitWith { diag_log "[EEM] addon deformer import SKIP: not in Eden"; "not in Eden" };
    private _data = _this param [0, ""];
    if (!(_data isEqualType "")) exitWith { diag_log text format ["[EEM] addon deformer import REFUSED: data is %1, not a string", typeName _data]; "not a string" };
    private _why = ["Mission", "GF_deformMission.GF_deformString", _data] call EEM_fnc_compatRule;
    if ((_why != "") && {(_why find "never sent") != 0}) exitWith { diag_log text format ["[EEM] addon deformer import REFUSED: %1", _why]; _why };
    if ((missionNamespace getVariable ["GF_waitingsave", false]) isEqualTo true) exitWith { diag_log "[EEM] addon deformer import WAIT: Deformer has an unsaved edit"; "busy" };
    if ((uiNamespace getVariable ["GF_deformON", false]) isEqualTo true) exitWith { diag_log "[EEM] addon deformer import WAIT: Deformer's toolbar is open (applied when it closes)"; "busy" };
    private _fnc = missionNamespace getVariable ["GF_fnc_deformSet", nil];
    if (isNil "_fnc") exitWith { diag_log "[EEM] addon deformer import SKIP: GF_fnc_deformSet is not defined"; "no function" };
    private _gm = missionNamespace getVariable ["GF_gridMap", nil];
    private _gs = (getTerrainInfo) select 2;
    private _back = [];
    if ((!isNil "_gm") && {_gm isEqualType createHashMap}) then {
        {
            if ((_x isEqualType []) && {(count _x) == 2} && {(_y isEqualType [])} && {(count _y) >= 2} && {((_y select 1) isEqualType 0)}) then {
                _back pushBack [((_x select 0) * _gs), ((_x select 1) * _gs), (_y select 1)];
            };
        } forEach _gm;
    };
    private _i = 0;
    while { _i < (count _back) } do {
        setTerrainHeight [(_back select [_i, 10000]), true];
        _i = _i + 10000;
    };
    // The same write form Deformer uses for this attribute (fn_deformFunc saveDeformations).
    set3DENMissionAttributes [["GF_deformMission", "GF_deformString", _data]];
    private _rb = "GF_deformMission" get3DENMissionAttribute "GF_deformString";
    if (isNil "_rb") then { _rb = ""; };
    if (!(_rb isEqualTo _data)) exitWith {
        diag_log text format ["[EEM] addon deformer import FAILED: GF_deformString did not take (%1 chars sent, %2 read back; an unsaved mission may not keep mission attributes)", count _data, count (str _rb)];
        "attribute did not take"
    };
    private _r = ["GF_Deformer", "GF_fnc_deformSet", ["set", "MissionLoad"], "bridge import"] call EEM_fnc_compatCall;
    if (!((_r select 0) isEqualTo true)) exitWith { diag_log "[EEM] addon deformer import FAILED: GF_fnc_deformSet was not called"; "not called" };
    private _gm2 = missionNamespace getVariable ["GF_gridMap", createHashMap];
    private _cells = 0;
    if (_gm2 isEqualType createHashMap) then { _cells = count _gm2; };
    diag_log text format ["[EEM] addon deformer import ok: %1 chars, %2 cells reset first, %3 cells applied", count _data, count _back, _cells];
    "ok"
