    // Refresh for Deformer's GF_deformObjects ("id-id-"), the terrain objects it converted to Eden
    // objects. They are hidden on the converting PC only; the copies arrive as ordinary entities,
    // so the listed terrain objects are hidden here as well, and the ones dropped from the list shown.
    //   [value] call EEM_addon_deformer_fnc_objects  ->  bool
    // The list already applied is kept in uiNamespace with the world name: an Eden preview replaces
    // the mission namespace (AGENTS.md 4.26), and a list kept there would be lost, so objects
    // dropped from the list after a preview would stay hidden.
    // Ids are sorted and each search starts at the last object found, as Deformer's own
    // GF_fnc_deformConvert does (position nearestObject id).
    if ((count _this) < 1) exitWith { diag_log "[EEM] addon deformer objects SKIP (called without a value)"; false };
    private _val = _this select 0;
    if (!(_val isEqualType "")) exitWith { diag_log "[EEM] addon deformer objects SKIP (the list is not a string)"; false };
    if ((({!(_x in (toArray "0123456789-"))} count (toArray _val))) > 0) exitWith { diag_log "[EEM] addon deformer objects REFUSED (the list holds other characters than digits and -)"; false };
    private _rec = uiNamespace getVariable ["EEM_addonDeformerHidden", []];
    private _was = [];
    if ((_rec isEqualType []) && {(count _rec) == 2} && {((_rec select 0) isEqualTo worldName)} && {((_rec select 1) isEqualType [])}) then { _was = _rec select 1; };
    private _now = ((_val splitString "-") apply { parseNumber _x }) select { _x > 0 };
    private _add = _now - _was;
    private _del = _was - _now;
    _add sort true;
    _del sort true;
    private _last = [worldSize / 2, worldSize / 2];
    private _hid = 0;
    private _shown = 0;
    {
        private _o = _last nearestObject _x;
        if (!isNull _o) then { _o hideObjectGlobal true; _last = getPos _o; _hid = _hid + 1; };
    } forEach _add;
    _last = [worldSize / 2, worldSize / 2];
    {
        private _o2 = _last nearestObject _x;
        if (!isNull _o2) then { _o2 hideObjectGlobal false; _last = getPos _o2; _shown = _shown + 1; };
    } forEach _del;
    uiNamespace setVariable ["EEM_addonDeformerHidden", [worldName, _now]];
    diag_log text format ["[EEM] addon deformer objects: %1 of %2 terrain object(s) hidden, %3 of %4 shown again", _hid, count _add, _shown, count _del];
    true
