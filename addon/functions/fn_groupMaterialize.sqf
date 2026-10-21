    // Create a wanted group explicitly (no unit adopted it). UNVERIFIED in the
    // engine: whether create3DENEntity accepts "Group" is measured by AT60, and a
    // null result is logged as FAILED and the want is dropped (never retried in a
    // loop). The side comes from the wire class (WEST, EAST, GUER, CIV) and is
    // passed under the Cfg3DEN submode names (West, East, Guer, Civ).
    //   [groupUuid] call EEM_fnc_groupMaterialize  ->  true when the group exists
    params ["_gUuid"];
    private _wants = missionNamespace getVariable ["EEM_groupWants", createHashMap];
    if (!(_gUuid in _wants)) exitWith {
        diag_log text format ["[EEM] groupMaterialize: %1 is not wanted (already resolved?)", _gUuid];
        false
    };
    private _want = _wants get _gUuid;
    _wants deleteAt _gUuid;
    missionNamespace setVariable ["EEM_groupWants", _wants];
    private _payload = _want select 1;
    private _cls = _payload getOrDefault ["class", "WEST"];
    private _side = "Empty";
    if (_cls isEqualTo "WEST") then { _side = "West"; };
    if (_cls isEqualTo "EAST") then { _side = "East"; };
    if (_cls isEqualTo "GUER") then { _side = "Guer"; };
    if (_cls isEqualTo "CIV") then { _side = "Civ"; };
    private _g = create3DENEntity ["Group", _side, [0, 0, 0]];
    if (!(_g isEqualType grpNull)) exitWith {
        diag_log text format ["[EEM] groupMaterialize FAILED uuid=%1 side=%2 (create3DENEntity Group returned %3, not a group)", _gUuid, _side, typeName _g];
        false
    };
    if (isNull _g) exitWith {
        diag_log text format ["[EEM] groupMaterialize FAILED uuid=%1 side=%2 (null group)", _gUuid, _side];
        false
    };
    [_gUuid, (get3DENEntityID _g)] call EEM_fnc_registerEntity;
    private _attrs = _payload getOrDefault ["attrs", createHashMap];
    if (_attrs isEqualType createHashMap) then {
        {
            if ((_x select [0, 2]) == "x.") then { [_g, "Group", _x, _y] call EEM_fnc_extWrite; };
            if ((_x select [0, 2]) == "a.") then { [_gUuid, _g, "Group", (_x select [2]), _y] call EEM_fnc_genWrite; };
        } forEach _attrs;
    };
    [_gUuid, "Group"] call EEM_fnc_baselineSet;
    diag_log text format ["[EEM] groupMaterialize ok uuid=%1 side=%2 id=%3", _gUuid, _side, get3DENEntityID _g];
    true
