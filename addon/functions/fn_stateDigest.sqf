    private _base = missionNamespace getVariable ["EEM_baseline", createHashMap];
    private _uuids = [];
    {
        private _rec = _y;
        if ((_rec isEqualType []) && {(count _rec) >= 1}) then {
            private _u = _rec select 0;
            // Manual dedupe (no pushBackUnique: it threw here in-engine with
            // no diagnostic beyond the statement — ENGINE-VERIFIED 2026-09-27).
            if ((_u isEqualType "") && {_u != ""}) then {
                if (!(_u in _uuids)) then { _uuids pushBack _u; };
            };
        };
    } forEach _base;
    // Parked missing-content entities (K2) are part of the state the server folds,
    // so they are part of the digest; dumpOfUuid answers for them.
    {
        if (!(_x in _uuids)) then { _uuids pushBack _x; };
    } forEach (keys (missionNamespace getVariable ["EEM_missing", createHashMap]));
    // ENGINE-VERIFIED 2026-09-27: `sort _uuids;` is Command Script, not SQF,
    // and made this whole function fail to compile (so the digest — and with
    // it sync.verify — was dead). The SQF form applies sort TO the array.
    _uuids sort true;
    private _lines = [];
    {
        private _dc = [_x] call EEM_fnc_dumpOfUuid;
        if ((count _dc) >= 2) then {
            private _dump = _dc select 0;
            private _ci = _dc select 1;
            if (((_dump isEqualType []) && {(count _dump) >= 6})) then {
                private _class = _dump select 2;
                if (!(_class isEqualType "")) then { _class = ""; };
                private _ap = [];
                {
                    private _av = _dump select (_x select 1);
                    if (!(_av isEqualTo [])) then {
                        _ap pushBack ((_x select 0) + "=" + ([_av] call EEM_fnc_valToJson));
                    };
                } forEach [["description", 4], ["name", 3]];
                _ap sort true;
                _lines pushBack (_x + "|" + ([_ci] call EEM_fnc_kindAt) + "|" + _class + "|" + ([_dump select 0] call EEM_fnc_milliStr) + "|" + ([_dump select 1] call EEM_fnc_milliStr) + "|" + (_ap joinString ";"));
            };
        };
    } forEach _uuids;
    private _cl = [];
    // Connections are enumerated HERE, once per digest (every 25 revs), instead
    // of on every snapshotLocal call (every capture tick and once per applied op)
    // where the result was thrown away 24 times out of 25.
    private _connsRaw = [];
    private _seenConn = createHashMap;
    private _allEnts = all3DENEntities;
    {
        {
            private _cent = [_x] call EEM_fnc_resolveEnt;
            if ((_cent isEqualType objNull) && {!isNull _cent}) then {
                private _cc = get3DENConnections _cent;
                if (!isNil "_cc") then { _connsRaw pushBack [get3DENEntityID _cent, _cc]; };
            };
        } forEach _x;
    } forEach _allEnts;
    {
        private _fromId = _x select 0;
        private _fromUuid = [_fromId] call EEM_fnc_uuidOfEden;
        {
            // Engine connection entry: [type, toEntity]
            if ((_x isEqualType []) && {(count _x) >= 2}) then {
                private _toEnt = [_x select 1] call EEM_fnc_resolveEnt;
                private _toUuid = "";
                if (!isNull _toEnt) then { _toUuid = [get3DENEntityID _toEnt] call EEM_fnc_uuidOfEden; };
                if ((_fromUuid != "") && {_toUuid != ""}) then {
                    // Same canonical key as captureConns (Sync endpoints sorted) and
                    // deduped: a Sync link listed from both ends is ONE link, like the
                    // server's fold, or every verify reports a desync.
                    private _kv = [(_x select 0), _fromUuid, _toUuid] call EEM_fnc_connKey;
                    if (!((_kv select 0) in _seenConn)) then {
                        _seenConn set [(_kv select 0), true];
                        _cl pushBack (_kv select 0);
                    };
                };
            };
        } forEach (_x select 1);
    } forEach _connsRaw;
    _cl sort true;
    ([(_lines joinString ";") + "#" + (_cl joinString ";")] call EEM_fnc_djb2hex)
