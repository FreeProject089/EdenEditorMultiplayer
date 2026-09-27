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
                } forEach [["description", 4], ["init", 5], ["name", 3]];
                _ap sort true;
                _lines pushBack (_x + "|" + ([_ci] call EEM_fnc_kindAt) + "|" + _class + "|" + ([_dump select 0] call EEM_fnc_milliStr) + "|" + ([_dump select 1] call EEM_fnc_milliStr) + "|" + (_ap joinString ";"));
            };
        };
    } forEach _uuids;
    private _cl = [];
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
                    _cl pushBack ((_x select 0) + "|" + _fromUuid + "|" + _toUuid);
                };
            };
        } forEach (_x select 1);
    } forEach (missionNamespace getVariable ["EEM_lastConns", []]);
    _cl sort true;
    ([(_lines joinString ";") + "#" + (_cl joinString ";")] call EEM_fnc_djb2hex)
