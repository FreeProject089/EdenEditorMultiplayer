    // Desync heal, link step (server feature `linkDigests`, docs/dev/protocol.md "link-heal").
    //   ["hash"] call EEM_fnc_healLinks          ->  [hex8, HashMap key -> [type, from, to]] of this Eden
    //   ["start"] call EEM_fnc_healLinks         ->  true when a link walk was asked (healFinish)
    //   ["page", message] call EEM_fnc_healLinks ->  false when the page was ignored or the walk stopped
    //   ["plan", server rows, local map, baseline, connReady] call EEM_fnc_healLinks
    //                                            ->  [adds, removes, counts] (pure, AT360-AT362)
    // The whole-state digest ends with the connections ("#type|from|to;..."), and the per-entity
    // pages carry none: two PCs that differ by one link failed verify forever while the entity heal
    // said "divergent=0" (two-PC session, 0.7, eight mismatches in a row). Every entity page of a
    // linkDigests server says what its links hash to; when ours differs, the server's links are
    // walked and ours are made to match: add what we lack, remove what it does not list.
    // Same guards as the entity heal: one walk per heal (30 s), never while an apply runs, while an
    // own op is in flight (3 s) or a capture is pending; a link this PC changed and has not sent
    // yet is left alone (EEM_connBaseline), at most 100 adds and 100 removes per walk.
    params [["_mode", "", [""]], ["_a1", createHashMap], ["_a2", createHashMap], ["_a3", createHashMap], ["_a4", false]];
    private _st = missionNamespace getVariable ["EEM_heal", createHashMap];
    if (!(_st isEqualType createHashMap)) then { _st = createHashMap; };
    private _sid = missionNamespace getVariable ["EEM_sessionId", ""];
    private _rev = _st getOrDefault ["rev", -2];
    private _now = diag_tickTime;
    private _why = "";
    private _keys = [];
    private _loc = createHashMap;

    if (_mode == "hash") exitWith {
        // One source with fn_stateDigest: the keys of connHeld, sorted, ";"-joined, DJB2 (fn_djb2hex
        // keeps the hash in two 16-bit limbs, exact in SQF's float32). Compared as hex text only.
        _loc = call EEM_fnc_connHeld;
        _keys = keys _loc;
        _keys sort true;
        [([_keys joinString ";"] call EEM_fnc_djb2hex), _loc]
    };

    // Why a walk or its repair must wait: "" when nothing stands in the way.
    private _blocked = {
        private _w = "";
        if ((missionNamespace getVariable ["EEM_lastApplied", 0]) != (_st getOrDefault ["rev", -2])) then { _w = format ["the client moved on (rev %1 -> %2)", _st getOrDefault ["rev", -2], missionNamespace getVariable ["EEM_lastApplied", 0]]; };
        if ((_w == "") && {call EEM_fnc_applyBusy}) then { _w = "an apply is in progress"; };
        if ((_w == "") && {(missionNamespace getVariable ["EEM_captureTimer", -1]) >= 0}) then { _w = "a local change waits for its capture"; };
        private _tx = missionNamespace getVariable ["EEM_lastOpTx", [-100, "", ""]];
        if ((_w == "") && {_tx isEqualType []} && {(count _tx) > 0} && {((_now - (_tx select 0)) < 3)}) then { _w = "an own op is in flight"; };
        if ((_w == "") && {call EEM_fnc_missionHold}) then { _w = "the mission changed and the player has not answered yet"; };
        _w
    };

    if (_mode == "plan") exitWith {
        // Pure: what a walk would change. _a1 server rows [[type, from, to], ...], _a2 local map from
        // connKeys, _a3 EEM_connBaseline, _a4 EEM_connReady (without it the baseline means nothing).
        // Server rows go through connKey, so a Sync stored from either end compares as one link.
        private _srv = createHashMap;
        private _bad = 0;
        private _adds = [];
        private _rems = [];
        private _pendAdd = 0;
        private _pendRem = 0;
        private _rows = _a1;
        private _base = _a3;
        private _ready = _a4 isEqualTo true;
        if (!(_rows isEqualType [])) then { _rows = []; };
        if (!(_a2 isEqualType createHashMap)) then { _a2 = createHashMap; };
        if (!(_base isEqualType createHashMap)) then { _base = createHashMap; };
        {
            private _ok = (_x isEqualType []) && {(count _x) == 3} && {({(_x isEqualType "") && {_x != ""} && {_x != "undefined"}} count _x) == 3};
            if (_ok) then {
                private _kv = [_x select 0, _x select 1, _x select 2] call EEM_fnc_connKey;
                _srv set [(_kv select 0), [(_kv select 1), (_kv select 2), (_kv select 3)]];
            } else {
                _bad = _bad + 1;
            };
        } forEach _rows;
        {
            // In the baseline and no longer here: removed on this PC, not sent yet. Not put back.
            if (!(_x in _a2)) then {
                if (_ready && {_x in _base}) then { _pendRem = _pendRem + 1; } else { _adds pushBack _y; };
            };
        } forEach _srv;
        {
            // Here and not in the baseline: added on this PC, not sent yet. Not taken away.
            if (!(_x in _srv)) then {
                if (_ready && {!(_x in _base)}) then { _pendAdd = _pendAdd + 1; } else { _rems pushBack _y; };
            };
        } forEach _a2;
        [_adds, _rems, createHashMapFromArray [["server", count _srv], ["local", count _a2], ["malformed", _bad], ["pendingAdd", _pendAdd], ["pendingRemove", _pendRem]]]
    };

    if (_mode == "start") exitWith {
        // From healFinish, once the entity repairs are queued. The entity heal leaves busy false;
        // a walk sets it again and owns the heal until its last page.
        private _srvL = _st getOrDefault ["srvLinks", ""];
        if (!(_srvL isEqualType "")) then { _srvL = ""; };
        if (!("linkDigests" in (missionNamespace getVariable ["EEM_serverFeatures", []]))) exitWith {
            diag_log "[EEM] heal links: not compared, the server does not announce linkDigests";
            false
        };
        if (_srvL == "") exitWith {
            diag_log "[EEM] heal links: not compared, the digest pages carried no links hash";
            false
        };
        if (_sid == "") exitWith {
            diag_log "[EEM] heal links: not compared, not in a session";
            false
        };
        private _lh = (["hash"] call EEM_fnc_healLinks) select 0;
        if (_lh isEqualTo _srvL) exitWith {
            diag_log text format ["[EEM] heal links: the links match the server (%1, %2 on the server)", _lh, _st getOrDefault ["srvLinksTotal", -1]];
            false
        };
        _why = call _blocked;
        if (_why != "") exitWith {
            diag_log text format ["[EEM] heal links: differ (local %1, server %2) but not walked: %3; the next verify retries", _lh, _srvL, _why];
            false
        };
        _st set ["busy", true];
        _st set ["phase", "links"];
        _st set ["linkRows", []];
        _st set ["linksAt", _now];
        missionNamespace setVariable ["EEM_heal", _st];
        diag_log text format ["[EEM] heal links: differ (local %1, server %2, %3 on the server), walking the server's links at rev %4", _lh, _srvL, _st getOrDefault ["srvLinksTotal", -1], _rev];
        ["EEM", "send", [([createHashMapFromArray [["v", 1], ["kind", "sync.digests"], ["sessionId", _sid], ["part", "links"], ["revision", _rev], ["offset", 0], ["limit", 500]]] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
        true
    };

    if (_mode == "page") exitWith {
        private _m = _a1;
        if (!(_m isEqualType createHashMap)) exitWith { diag_log "[EEM] heal links: page ignored (not a map)"; false };
        private _prev = _m getOrDefault ["revision", -1];
        private _entries = _m getOrDefault ["entries", []];
        private _done = (_m getOrDefault ["done", true]) isEqualTo true;
        private _off = _m getOrDefault ["offset", 0];
        private _rows = _st getOrDefault ["linkRows", []];
        if (!((_st getOrDefault ["busy", false]) isEqualTo true) || {!((_st getOrDefault ["phase", ""]) isEqualTo "links")}) exitWith {
            diag_log "[EEM] heal links: page ignored (no link walk running)";
            false
        };
        if (_prev != _rev) exitWith {
            diag_log text format ["[EEM] heal links: page for rev %1 ignored (the walk is at %2)", _prev, _rev];
            false
        };
        if (!(_entries isEqualType [])) then { _entries = []; };
        if (!(_off isEqualType 0)) then { _off = 0; };
        if ((_off != (count _rows))) exitWith {
            diag_log text format ["[EEM] heal links: page at offset %1 while %2 rows are held, walk stopped; the next verify retries", _off, count _rows];
            _st set ["busy", false];
            _st set ["phase", ""];
            false
        };
        _rows append _entries;
        _st set ["linkRows", _rows];
        // 20000 links is far past any mission seen; a server that keeps paging is not followed.
        if ((count _rows) > 20000) exitWith {
            diag_log text format ["[EEM] heal links: more than 20000 links listed, walk stopped (%1 held)", count _rows];
            _st set ["busy", false];
            _st set ["phase", ""];
            _st set ["linkRows", []];
            false
        };
        if (!_done) exitWith {
            ["EEM", "send", [([createHashMapFromArray [["v", 1], ["kind", "sync.digests"], ["sessionId", _sid], ["part", "links"], ["revision", _rev], ["offset", count _rows], ["limit", 500]]] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
            true
        };
        _st set ["busy", false];
        _st set ["phase", ""];
        _st set ["linkRows", []];
        _why = call _blocked;
        if (_why != "") exitWith {
            diag_log text format ["[EEM] heal links: %1 links read, nothing repaired: %2; the next verify retries", count _rows, _why];
            false
        };
        private _h = ["hash"] call EEM_fnc_healLinks;
        private _srvL = _m getOrDefault ["links", ""];
        if ((_h select 0) isEqualTo _srvL) exitWith {
            diag_log text format ["[EEM] heal links: the links match the server now (%1), nothing to repair", _srvL];
            false
        };
        private _plan = ["plan", _rows, (_h select 1), (missionNamespace getVariable ["EEM_connBaseline", createHashMap]), (missionNamespace getVariable ["EEM_connReady", false])] call EEM_fnc_healLinks;
        private _adds = _plan select 0;
        private _rems = _plan select 1;
        private _cnt = _plan select 2;
        private _unres = 0;
        private _derived = 0;
        private _capped = 0;
        private _nAdd = 0;
        private _nRem = 0;
        private _op = createHashMap;
        private _fe = objNull;
        private _te = objNull;
        // A link whose ends are not both here would be parked by applyConnAdd at every heal (and
        // fill EEM_parkedConns with the same link); a vehicle's Group link is never applied
        // (fn_connDerived). Both are counted as skipped, not repaired.
        {
            private _rec = _x;
            private _kind = ["connection.add", "connection.remove"] select (_forEachIndex >= (count _adds));
            _fe = [(_rec select 1)] call EEM_fnc_edenAny;
            _te = [(_rec select 2)] call EEM_fnc_edenAny;
            // A link held only on the server's word, which no longer lists it: forgotten.
            if (_kind == "connection.remove") then {
                private _rk = (_rec call EEM_fnc_connKey) select 0;
                (missionNamespace getVariable ["EEM_connKnown", createHashMap]) deleteAt _rk;
                missionNamespace setVariable ["EEM_parkedConns", (missionNamespace getVariable ["EEM_parkedConns", []]) select { !((([_x getOrDefault ["connection", ""], _x getOrDefault ["from", ""], _x getOrDefault ["to", ""]] call EEM_fnc_connKey) select 0) isEqualTo _rk) }];
            };
            if (!([_fe] call EEM_fnc_entAlive) || {!([_te] call EEM_fnc_entAlive)}) then {
                _unres = _unres + 1;
            } else {
                if ([(_rec select 0), _fe] call EEM_fnc_connDerived) then {
                    _derived = _derived + 1;
                } else {
                    if ((_kind == "connection.add") && {_nAdd >= 100}) then { _capped = _capped + 1; } else {
                        if ((_kind == "connection.remove") && {_nRem >= 100}) then { _capped = _capped + 1; } else {
                            _op = createHashMap;
                            _op set ["type", _kind];
                            _op set ["entityId", "connection"];
                            _op set ["payload", createHashMapFromArray [["connection", _rec select 0], ["from", _rec select 1], ["to", _rec select 2]]];
                            diag_log text format ["[EEM] heal links: %1 %2", ["add", "remove"] select (_kind == "connection.remove"), _rec joinString "|"];
                            [_op] call EEM_fnc_applySingle;
                            if (_kind == "connection.add") then { _nAdd = _nAdd + 1; } else { _nRem = _nRem + 1; };
                        };
                    };
                };
            };
        } forEach (_adds + _rems);
        // applySingle may run its block a frame later: the counts say what was queued, not read back.
        // The next verify tells whether the links now agree.
        diag_log text format ["[EEM] heal links: server %1 local %2 -> queued %3 add(s) %4 removal(s); skipped: unresolved end %5, vehicle group link %6, not sent yet here %7, malformed row %8, past the cap %9", _cnt get "server", _cnt get "local", _nAdd, _nRem, _unres, _derived, (_cnt get "pendingAdd") + (_cnt get "pendingRemove"), _cnt get "malformed", _capped];
        if ((_nAdd + _nRem) == 0) then {
            diag_log "[EEM] heal links: the hashes differ and nothing could be repaired here (see the skipped counts above)";
        };
        _st set ["linksRepaired", _nAdd + _nRem];
        if (is3DEN && {(_nAdd + _nRem) > 0}) then {
            [(["msg.healLinks", _nAdd + _nRem] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
        };
        true
    };

    if (_mode == "refused") exitWith {
        // error {code: "heal-rate-limited"} while a walk waits for its first page.
        if (((_st getOrDefault ["busy", false]) isEqualTo true) && {(_st getOrDefault ["phase", ""]) isEqualTo "links"}) exitWith {
            _st set ["busy", false];
            _st set ["phase", ""];
            _st set ["linkRows", []];
            diag_log "[EEM] heal links: the server refused the walk (heal-rate-limited); the next verify retries";
            true
        };
        diag_log "[EEM] heal links: heal-rate-limited received, no link walk was waiting";
        false
    };

    diag_log text format ["[EEM] heal links: unknown mode %1, nothing done", _mode];
    false
