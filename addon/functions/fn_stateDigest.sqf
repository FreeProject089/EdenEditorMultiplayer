    // Digest of the local state (entities and connections), compared by the server on
    // sync.verify. Must stay canonical with the server's fold: sorted, deduped.
    //   [] call EEM_fnc_stateDigest  ->  hex string (djb2)
    private _base = missionNamespace getVariable ["EEM_baseline", createHashMap];
    // Deduped through a HashMap: `in` on an array made this quadratic, a stall of seconds on a
    // large mission at every verify (pushBackUnique threw here in-engine).
    private _seenU = createHashMap;
    {
        private _rec = _y;
        if ((_rec isEqualType []) && {(count _rec) >= 1}) then {
            private _u = _rec select 0;
            if ((_u isEqualType "") && {_u != ""}) then { _seenU set [_u, true]; };
        };
    } forEach _base;
    // Parked missing-content entities are in the server's state too; dumpOfUuid answers for them.
    {
        if ((_x isEqualType "") && {_x != ""}) then { _seenU set [_x, true]; };
    } forEach (keys (missionNamespace getVariable ["EEM_missing", createHashMap]));
    // So are groups no unit has joined yet: Eden keeps no empty group (fn_groupMaterialize).
    { _seenU set [_x, true]; } forEach (keys (missionNamespace getVariable ["EEM_groupWants", createHashMap]));
    private _uuids = keys _seenU;
    // `_array sort true`, never `sort _array` (AGENTS.md §4.1). The prefix form compiles and
    // leaves the array as it was. The digest then stops being canonical, can disagree with the
    // server's, and the network gets blamed for it.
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
    // Connections: the same key set and order as the link heal (fn_healLinks "hash"), from connHeld
    // (one canonical key per link, a Sync seen from both ends counted once, as in the server's fold).
    // Enumerated here once per digest, not in snapshotLocal.
    private _cl = keys (call EEM_fnc_connHeld);
    _cl sort true;
    ([(_lines joinString ";") + "#" + (_cl joinString ";")] call EEM_fnc_djb2hex)
