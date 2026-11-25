    // Detect local waypoint reorders: each moved waypoint becomes an entity.transform op
    // carrying only { wpIndex }, its dense route rank.
    //   []         call EEM_fnc_wpOrderOps  ->  [op, ...]   (captureDiff sends them)
    //   ["sync"]   call EEM_fnc_wpOrderOps  ->  []          adopt the current order, emit nothing
    // Compares uuid sequences per group with the last pass (EEM_wpOrderStore), ignoring
    // deleted and new waypoints (a create carries its own wpIndex), so an insert or delete
    // emits nothing. A remote route rebuild calls the "sync" form.
    // Unmeasured in the engine: whether Eden can reorder a route and the index follows it.
    params [["_mode", "ops"]];
    private _out = [];
    if (!is3DEN) exitWith { _out };
    private _cur = createHashMap;
    {
        private _w = _x;
        if ((_w isEqualType []) && {((count _w) == 2)}) then {
            private _gu = [(get3DENEntityID (_w select 0))] call EEM_fnc_uuidOfEden;
            private _wu = [(get3DENEntityID _w)] call EEM_fnc_uuidOfEden;
            private _ix = _w select 1;
            if (!(_ix isEqualType 0)) then { _ix = 0; };
            if ((_gu != "") && {(_wu != "")}) then {
                private _lst = _cur getOrDefault [_gu, []];
                _lst pushBack [_ix, _wu];
                _cur set [_gu, _lst];
            };
        };
    } forEach (all3DENEntities select 4);
    private _store = missionNamespace getVariable ["EEM_wpOrderStore", createHashMap];
    private _next = createHashMap;
    private _max = missionNamespace getVariable ["EEM_maxOpsPerWindow", 200];
    {
        private _gu2 = _x;
        private _rows = _y;
        _rows sort true;
        private _ids = [];
        {
            _ids pushBack (_x select 1);
        } forEach _rows;
        _next set [_gu2, _ids];
        private _old = _store getOrDefault [_gu2, []];
        if ((_mode == "ops") && {((count _old) > 1)} && {((count _ids) > 1)}) then {
            private _oldKept = _old select { _x in _ids };
            private _newKept = _ids select { _x in _old };
            if (_oldKept isNotEqualTo _newKept) then {
                {
                    if (((_oldKept select _forEachIndex) != _x) && {((count _out) < _max)}) then {
                        private _op = createHashMap;
                        _op set ["operationId", call EEM_fnc_newOpId];
                        _op set ["clientId", missionNamespace getVariable ["EEM_clientId", ""]];
                        _op set ["sessionId", missionNamespace getVariable ["EEM_sessionId", ""]];
                        _op set ["revision", 0];
                        _op set ["entityId", _x];
                        _op set ["baseRevision", missionNamespace getVariable ["EEM_lastApplied", 0]];
                        _op set ["type", "entity.transform"];
                        _op set ["timestamp", floor (diag_tickTime * 1000)];
                        _op set ["payload", createHashMapFromArray [["wpIndex", (_ids find _x)]]];
                        _op set ["_pre", []];
                        _out pushBack _op;
                    };
                } forEach _newKept;
                diag_log text format ["[EEM] wpOrderOps: group %1 reordered locally, %2 waypoint(s) moved (was %3, now %4)", _gu2, count _out, _oldKept, _newKept];
            };
        };
    } forEach _cur;
    missionNamespace setVariable ["EEM_wpOrderStore", _next];
    _out
