    // Changes a marker's class (its icon: hd_dot, mil_flag...) and reads it back.
    //   [marker, class] call EEM_fnc_markerSetClass  ->  [marker now ("" on failure), form, oldId, newId]
    // Cfg3DEN >> Marker >> AttributeCategories >> Type >> Attributes >> Type is data = "itemClass"
    // with control "Type": a native tree with no attributeSave script (3den.pbo config dump).
    // The 0.6.0 run (2026-12-02 10:28) measured that set3DENAttribute ["itemClass", c] on a marker
    // leaves the class unchanged (applyType read back mil_dot, AT158b), as ItemClass did for an
    // object (AT52 form=set3DENObjectType). set3DENObjectType takes objects only: a marker is a
    // string, the command would throw, so it is not tried.
    // Ladder, every step read back and logged with form=:
    //   1 itemClass write (kept: a later game build may accept it);
    //   2 delete, then create the new class at the same place, give it the old name (markerName is
    //     unique, so the delete comes first) and every other Marker attribute of Cfg3DEN (text,
    //     size2, rotation, markerType, brush, baseColor, alpha), then put it back in its layer.
    // The caller re-links the uuid when newId != oldId (fn_applyType, fn_atSyncGaps).
    params [["_mk", ""], ["_cls", ""]];
    if (!(_mk isEqualType "") || {(_mk == "")}) exitWith {
        diag_log text format ["[EEM] markerSetClass REFUSED: %1 is not a marker", _mk];
        ["", "bad-marker", -1, -1]
    };
    if (!(_cls isEqualType "") || {(_cls == "")}) exitWith {
        diag_log text format ["[EEM] markerSetClass REFUSED marker=%1: no class", _mk];
        ["", "bad-class", -1, -1]
    };
    private _oldId = get3DENEntityID _mk;
    private _was = [_mk, "itemClass", ""] call EEM_fnc_attrOr;
    if (_was isEqualTo _cls) exitWith {
        diag_log text format ["[EEM] markerSetClass marker=%1 already %2 form=none", _mk, _cls];
        [_mk, "none", _oldId, _oldId]
    };
    _mk set3DENAttribute ["itemClass", _cls];
    private _r1 = [_mk, "itemClass", ""] call EEM_fnc_attrOr;
    if (_r1 isEqualTo _cls) exitWith {
        diag_log text format ["[EEM] markerSetClass marker=%1 %2 -> %3 form=itemClass id=%4", _mk, _was, _cls, _oldId];
        [_mk, "itemClass", _oldId, _oldId]
    };
    // Step 2: recreate. Every value is read before the delete.
    private _keys = ["text", "size2", "rotation", "markerType", "brush", "baseColor", "alpha"];
    private _vals = [];
    private _v = 0;
    {
        _v = [_mk, _x, nil] call EEM_fnc_attrOr;
        if (!isNil "_v") then { _vals pushBack [_x, _v]; };
    } forEach _keys;
    private _pos = [_mk, "position", [0, 0, 0]] call EEM_fnc_attrOr;
    if (!(_pos isEqualType [])) then { _pos = [0, 0, 0]; };
    if ((count _pos) == 2) then { _pos = [(_pos select 0), (_pos select 1), 0]; };
    private _name = [_mk, "markerName", _mk] call EEM_fnc_attrOr;
    if (!(_name isEqualType "") || {(_name == "")}) then { _name = _mk; };
    private _lay = get3DENLayer _mk;
    if (isNil "_lay") then { _lay = -1; };
    if (!(_lay isEqualType 0)) then { _lay = -1; };
    delete3DENEntities [_mk];
    private _nm = create3DENEntity ["Marker", _cls, _pos];
    if (isNil "_nm") then { _nm = ""; };
    if (!(_nm isEqualType "") || {(_nm == "")}) exitWith {
        diag_log text format ["[EEM] markerSetClass FAILED marker=%1: create3DENEntity Marker %2 returned nothing after the delete", _mk, _cls];
        ["", "recreate-failed", _oldId, -1]
    };
    private _newId = get3DENEntityID _nm;
    // The marker string is its name: after the rename only the id still finds it.
    _nm set3DENAttribute ["markerName", _name];
    private _now = get3DENEntity _newId;
    if (isNil "_now") then { _now = _nm; };
    if (!(_now isEqualType "")) then { _now = _nm; };
    { _now set3DENAttribute [(_x select 0), (_x select 1)]; } forEach _vals;
    if (_lay >= 0) then { _now set3DENLayer _lay; };
    private _r2 = [_now, "itemClass", ""] call EEM_fnc_attrOr;
    private _n2 = [_now, "markerName", ""] call EEM_fnc_attrOr;
    diag_log text format ["[EEM] markerSetClass marker=%1 %2 -> %3 form=recreate read back=%4 name=%5 id %6 -> %7 attrs=%8 layer=%9", _mk, _was, _cls, _r2, _n2, _oldId, _newId, count _vals, _lay];
    if (!(_r2 isEqualTo _cls)) exitWith { ["", "recreate-readback", _oldId, _newId] };
    [_now, "recreate", _oldId, _newId]
