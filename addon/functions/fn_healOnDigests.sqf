    // Desync heal, step 2: a page of the server's per-entity digests (sync.digests.page).
    //   [message] call EEM_fnc_healOnDigests  ->  false when the page was ignored or the heal aborted
    // Collects pages until `done`, then compares with healLocal. Divergent or missing ids
    // are fetched; ids only present here become the "extra" list for healFinish. Link pages
    // (part "links") go to fn_healLinks.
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
    private _nc = 0;
    // A page of the link walk (part "links", fn_healLinks) never reaches the entity compare below:
    // its `done` would run healFinish a second time.
    if ((_m getOrDefault ["part", ""]) isEqualTo "links") exitWith { ["page", _m] call EEM_fnc_healLinks };
    if (!(_st getOrDefault ["busy", false])) exitWith {
        diag_log "[EEM] heal: digests page ignored (no heal running)";
        false
    };
    if ((_st getOrDefault ["phase", ""]) isEqualTo "links") exitWith {
        diag_log "[EEM] heal: entity digests page ignored (a link walk is running)";
        false
    };
    if (_rev != (_st getOrDefault ["rev", -2])) exitWith {
        diag_log text format ["[EEM] heal: digests page for rev %1 ignored (heal is at %2)", _rev, _st getOrDefault ["rev", -2]];
        false
    };
    if (!(_entries isEqualType [])) then { _entries = []; };
    // linkDigests servers: what the server's links hash to, for fn_healLinks after the entity repairs.
    if ((_m getOrDefault ["links", ""]) isEqualType "") then { _st set ["srvLinks", _m getOrDefault ["links", ""]]; };
    if ((_m getOrDefault ["linksTotal", -1]) isEqualType 0) then { _st set ["srvLinksTotal", _m getOrDefault ["linksTotal", -1]]; };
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
    // Last page. Abort if an op was applied meanwhile: the digests would no longer match.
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
    // An entity with an own op may be a create still in flight: keep it.
    {
        private _ex = _x;
        private _own = false;
        {
            if ((_x getOrDefault ["entityId", ""]) == _ex) then { _own = true; };
        } forEach _mine;
        if (_own) then { _kept = _kept + 1; } else { _drop pushBack _ex; };
    } forEach _extra;
    diag_log text format ["[EEM] heal: compared server=%1 local=%2 divergent=%3 extra=%4 keptOwn=%5", count _srv, count _local, count _want, count _drop, _kept];
    // Every entity line agrees, yet sync.verify said mismatch: the whole-state digest also folds
    // the connections ("#" part, fn_stateDigest and the server's conn_lines). A linkDigests server
    // lets fn_healLinks compare and repair them after this step; an older one does not, and the
    // RPT says so instead of a silent "0 repaired".
    if (((count _want) == 0) && {(count _drop) == 0} && {(count _srv) == (count _local)}) then {
        _nc = 0;
        { _nc = _nc + (count (_x select 1)); } forEach (call EEM_fnc_connRaw);
        diag_log text format ["[EEM] heal: every entity matches the server; the verify mismatch is in the connections (%1 local link entries, server links hash '%2')", _nc, _st getOrDefault ["srvLinks", ""]];
    };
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
