    // Digest of the local state (entities and connections), compared by the server on
    // sync.verify. Must stay canonical with the server's fold: sorted, deduped.
    private _base = missionNamespace getVariable ["EEM_baseline", createHashMap];
    private _uuids = [];
    {
        private _rec = _y;
        if ((_rec isEqualType []) && {(count _rec) >= 1}) then {
            private _u = _rec select 0;
            // Manual dedupe: pushBackUnique threw here in-engine.
            if ((_u isEqualType "") && {_u != ""}) then {
                if (!(_u in _uuids)) then { _uuids pushBack _u; };
            };
        };
    } forEach _base;
    // Parked missing-content entities are in the server's state too; dumpOfUuid answers for them.
    {
        if (!(_x in _uuids)) then { _uuids pushBack _x; };
    } forEach (keys (missionNamespace getVariable ["EEM_missing", createHashMap]));
    // `_array sort true`, never `sort _array` (AGENTS.md §4).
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
                        _ap pushBack ((_x select 0) + "=" + ([_av] call EEM_fnc_digestJson));
                    };
                } forEach [["description", 4], ["name", 3]];
                _ap sort true;
                _lines pushBack (_x + "|" + ([_ci] call EEM_fnc_kindAt) + "|" + _class + "|" + ([_dump select 0] call EEM_fnc_milliStr) + "|" + ([_dump select 1] call EEM_fnc_milliStr) + "|" + (_ap joinString ";"));
            };
        };
    } forEach _uuids;
    private _cl = [];
    // Connections are enumerated here, once per digest, not in snapshotLocal.
    private _seenConn = createHashMap;
    private _connsRaw = call EEM_fnc_connRaw;
    {
        private _fromId = _x select 0;
        private _fromUuid = [_fromId] call EEM_fnc_uuidOfEden;
        {
            // Engine connection entry: [type, toEntity]
            if ((_x isEqualType []) && {(count _x) >= 2}) then {
                // resolveAny: a link target can be a waypoint (array) or a marker (string).
                private _toRa = [_x select 1] call EEM_fnc_resolveAny;
                private _toEnt = _toRa select 1;
                private _toUuid = "";
                if ([_toEnt] call EEM_fnc_entAlive) then { _toUuid = [get3DENEntityID _toEnt] call EEM_fnc_uuidOfEden; };
                if ((_fromUuid != "") && {_toUuid != ""}) then {
                    // Same canonical key as captureConns, deduped: a Sync link listed from
                    // both ends is one link, as in the server's fold.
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
