    // After a remote write: call what the sheets name for this attribute so the mod updates
    // its own view in Eden (a scale, a marker, terrain).
    //   [kind, property, entity, value] call EEM_fnc_compatRefresh  ->  number of calls made
    // Argument tokens of a refresh entry: "entity", "value", "property", "attr:<Name>" (the
    // current value of another attribute of the same entity, nil when absent), "true",
    // "false", or a literal number.
    //   ["entity", uuid, entity] call EEM_fnc_compatRefresh  ->  number of calls made
    // The second form re-runs every Object refresh of the sheets with the entity's current values,
    // after a remote position or rotation write (which can drop a scale the mod set). It writes
    // no attribute itself; what a refresh function writes is folded into genBase, so the next
    // capture does not send it back.
    if (((count _this) == 3) && {((_this select 0) isEqualTo "entity")}) exitWith {
        private _props = missionNamespace getVariable ["EEM_compatObjRefresh", []];
        if ((count _props) == 0) exitWith { 0 };
        private _uid = _this select 1;
        private _e = _this select 2;
        if (!(_e isEqualType objNull)) exitWith { 0 };
        if (isNull _e) exitWith { diag_log text format ["[EEM] compatRefresh SKIP entity uuid=%1 (object is null)", _uid]; 0 };
        private _m = 0;
        private _gb = (missionNamespace getVariable ["EEM_genBase", createHashMap]) getOrDefault [_uid, nil];
        {
            private _p = _x;
            private _v = [_e, _p, []] call EEM_fnc_attrOr;
            if (!(_v isEqualTo [])) then {
                _m = _m + (["Object", _p, _e, _v] call EEM_fnc_compatRefresh);
                if (!isNil "_gb") then {
                    private _now = [_e, _p, []] call EEM_fnc_attrOr;
                    if (!(_now isEqualTo [])) then { _gb set [_p, _now]; };
                };
            };
        } forEach _props;
        _m
    };
    if ((count _this) < 4) exitWith { diag_log "[EEM] compatRefresh SKIP (needs [kind, property, entity, value])"; 0 };
    private _kind = _this select 0;
    private _prop = _this select 1;
    private _ent = _this select 2;
    private _val = _this select 3;
    private _map = missionNamespace getVariable ["EEM_compatRefreshMap", nil];
    if (isNil "_map") then { [] call EEM_fnc_compatScan; _map = missionNamespace getVariable ["EEM_compatRefreshMap", createHashMap]; };
    private _list = _map getOrDefault [(toLower (format ["%1|%2", _kind, _prop])), []];
    if ((count _list) == 0) exitWith { 0 };
    private _n = 0;
    {
        private _target = _x select 0;
        private _fn = _x select 1;
        private _args = [];
        {
            private _t = _x;
            if (_t isEqualType "") then {
                if (_t == "entity") then { _args pushBack _ent; };
                if (_t == "value") then { _args pushBack _val; };
                if (_t == "property") then { _args pushBack _prop; };
                if (_t == "true") then { _args pushBack true; };
                if (_t == "false") then { _args pushBack false; };
                if ((_t find "attr:") == 0) then {
                    private _av = [];
                    if ([_ent] call EEM_fnc_entAlive) then { _av = [_ent, (_t select [5]), []] call EEM_fnc_attrOr; };
                    if (_av isEqualTo []) then { _args pushBack nil; } else { _args pushBack _av; };
                };
            } else {
                _args pushBack _t;
            };
        } forEach (_x select 2);
        private _r = [_target, _fn, _args, format ["refresh %1 %2", _kind, _prop]] call EEM_fnc_compatCall;
        if ((_r select 0) isEqualTo true) then { _n = _n + 1; };
    } forEach _list;
    if (missionNamespace getVariable ["EEM_compatDiag", false]) then { diag_log text format ["[EEM] compatDiag REFRESHED kind=%1 key=%2 calls=%3", _kind, _prop, _n]; };
    _n
