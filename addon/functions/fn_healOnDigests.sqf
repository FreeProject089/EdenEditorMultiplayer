    // Desync auto-heal, step 2: a page of the server's per-entity digests.
    //
    //   [_m] call EEM_fnc_healOnDigests      from sync.digests.page
    //
    // Collects pages until `done`, then compares with this client's own digests
    // (healLocal). Divergent or missing-here ids are fetched; ids here but not on
    // the server are the "extra" list, handled in healFinish.
    params [["_m", createHashMap, [createHashMap]]];
    private _st = missionNamespace getVariable ["EEM_heal", createHashMap];
    private _sid = missionNamespace getVariable ["EEM_sessionId", ""];
    private _rev = _m getOrDefault ["revision", -1];
    private _entries = _m getOrDefault ["entries", []];
    private _done = (_m getOrDefault ["done", true]) isEqualTo true;
    private _off = _m getOrDefault ["offset", 0];
    private _srv = _st getOrDefault ["server", createHashMap];
    private _attrs = ["name", "description"];
    private _want = [];
    private _extra = [];
    private _drop = [];
    private _kept = 0;
    private _local = createHashMap;
    private _mine = missionNamespace getVariable ["EEM_myOps", []];
    private _chunk = [];
    private _rest = [];
    private _next = 0;
    if (!(_st getOrDefault ["busy", false])) exitWith {
        diag_log "[EEM] heal: digests page ignored (no heal running)";
        false
    };
    if (_rev != (_st getOrDefault ["rev", -2])) exitWith {
        diag_log text format ["[EEM] heal: digests page for rev %1 ignored (heal is at %2)", _rev, _st getOrDefault ["rev", -2]];
        false
    };
    if (!(_entries isEqualType [])) then { _entries = []; };
    {
        if (_x isEqualType createHashMap) then {
            _srv set [(_x getOrDefault ["id", ""]), (_x getOrDefault ["d", ""])];
        };
    } forEach _entries;
    _next = _off + (count _entries);
    if (!_done) exitWith {
        ["EEM", "send", [([createHashMapFromArray [["v", 1], ["kind", "sync.digests"], ["sessionId", _sid], ["revision", _rev], ["offset", _next], ["limit", 200], ["attrs", _attrs]]] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
        true
    };
    // Last page. The client must still be AT the revision the digests describe:
    // an op applied in between would make a perfectly good entity look divergent.
    if ((missionNamespace getVariable ["EEM_lastApplied", 0]) != _rev) exitWith {
        diag_log text format ["[EEM] heal: aborted, client moved on (rev %1 -> %2); the next verify retries", _rev, missionNamespace getVariable ["EEM_lastApplied", 0]];
        _st set ["busy", false];
        false
    };
    _local = call EEM_fnc_healLocal;
    {
        if ((_local getOrDefault [_x, ""]) != _y) then { _want pushBack _x; };
    } forEach _srv;
    {
        if (!(_x in _srv)) then { _extra pushBack _x; };
    } forEach (keys _local);
    // Entities this client has an own op on may be creates still in flight: kept.
    {
        private _ex = _x;
        private _own = false;
        {
            if ((_x getOrDefault ["entityId", ""]) == _ex) then { _own = true; };
        } forEach _mine;
        if (_own) then { _kept = _kept + 1; } else { _drop pushBack _ex; };
    } forEach _extra;
    diag_log text format ["[EEM] heal: compared server=%1 local=%2 divergent=%3 extra=%4 keptOwn=%5", count _srv, count _local, count _want, count _drop, _kept];
    _st set ["want", _want];
    _st set ["extra", _drop];
    if ((count _want) == 0) exitWith {
        [] call EEM_fnc_healFinish;
        true
    };
    _chunk = _want select [0, 40];
    _rest = _want select [(count _chunk), (count _want) - (count _chunk)];
    _st set ["queue", _rest];
    ["EEM", "send", [([createHashMapFromArray [["v", 1], ["kind", "sync.entities"], ["sessionId", _sid], ["revision", _rev], ["ids", _chunk]]] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    true
