    // What is parked, for the panel (content.missing) and the toast (K2).
    //
    //   [] call EEM_fnc_missingSummary  ->  {total, byMod:[{mod,count,classes}], items:[{uuid,kind,class,mod}]}
    //
    // byMod is sorted by count, largest first, and '' (unknown or vanilla host
    // word) is reported as mod "" so the page can label it. items is capped at 200:
    // a mission with 5000 missing props must not become a 5000-row frame.
    private _map = missionNamespace getVariable ["EEM_missing", createHashMap];
    private _cnt = createHashMap;
    private _cls = createHashMap;
    private _items = [];
    {
        private _rec = _y;
        private _m = _rec getOrDefault ["mod", ""];
        _cnt set [_m, (_cnt getOrDefault [_m, 0]) + 1];
        private _set = _cls getOrDefault [_m, createHashMap];
        _set set [(_rec getOrDefault ["class", ""]), true];
        _cls set [_m, _set];
        if ((count _items) < 200) then {
            _items pushBack (createHashMapFromArray [["uuid", _x], ["kind", _rec getOrDefault ["kind", "Object"]], ["class", _rec getOrDefault ["class", ""]], ["mod", _m]]);
        };
    } forEach _map;
    private _rows = [];
    {
        _rows pushBack [(_cnt get _x), _x];
    } forEach (keys _cnt);
    _rows sort false;
    private _byMod = [];
    {
        private _mn = _x select 1;
        _byMod pushBack (createHashMapFromArray [["mod", _mn], ["count", _x select 0], ["classes", count (_cls get _mn)]]);
    } forEach _rows;
    createHashMapFromArray [["total", count _map], ["byMod", _byMod], ["items", _items]]
