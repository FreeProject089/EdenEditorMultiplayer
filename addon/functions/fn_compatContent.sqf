    // Content-role mods this mission uses through attributes only, for fn_requiredMods.
    //   call EEM_fnc_compatContent  ->  [[mod, "Kind.property", workshopId], ...]
    // A content mod (its values change what players get: a scaled object, a deformed terrain)
    // places no class of its own, so the class scan of fn_requiredMods misses it. Its sheet
    // lists the attributes; one is "in use" when an entity holds a value other than the config
    // defaultValue, or when the mission attribute is set and not empty. Editor-role mods are not
    // required: a member without one keeps the values untouched (fn_genWrite holds them).
    if (!is3DEN) exitWith { [] };
    private _out = [];
    private _sheets = [] call EEM_fnc_compatScan;
    private _all = all3DENEntities;
    private _kindIdx = createHashMapFromArray [["Object", 0], ["Group", 1], ["Trigger", 2], ["Waypoint", 3], ["Logic", 4], ["Marker", 5]];
    {
        private _r = _y;
        if ((_r get "role") == "content") then {
            private _mod = configSourceMod (configFile >> "CfgPatches" >> (_r get "target"));
            if (!(_mod isEqualType "") || {_mod == ""}) then { _mod = _r get "target"; };
            private _found = "";
            {
                _x params ["_kind", "_prop"];
                if (_found == "") then {
                    if (_kind == "Mission") then {
                        private _pp = _prop splitString ".";
                        private _mv = (_pp select 0) get3DENMissionAttribute (_pp select 1);
                        if (!isNil "_mv") then {
                            if (!((_mv isEqualTo "") || {_mv isEqualTo []} || {_mv isEqualTo false} || {_mv isEqualTo 0})) then { _found = _kind + "." + _prop; };
                        };
                    } else {
                        private _i = _kindIdx getOrDefault [_kind, -1];
                        if ((_i >= 0) && {(count _all) > _i}) then {
                            private _list = _all select _i;
                            private _def = "";
                            // The attribute class name and its property can differ (Object Scaler: class
                            // PHEN_MP_ObjectScaler, property PHEN_MP_ObjectScale).
                            {
                                {
                                    private _a = _x;
                                    private _pn = getText (_a >> "property");
                                    if (_pn == "") then { _pn = getText (_a >> "data"); };
                                    if (_pn == "") then { _pn = configName _a; };
                                    if (_pn == _prop) then {
                                        _def = getText (_a >> "defaultValue");
                                        if (isNumber (_a >> "defaultValue")) then { _def = str (getNumber (_a >> "defaultValue")); };
                                    };
                                } forEach (configProperties [(_x >> "Attributes"), "isClass _x", true]);
                            } forEach (configProperties [(configFile >> "Cfg3DEN" >> _kind >> "AttributeCategories"), "isClass _x", true]);
                            // defaultValue is an SQF expression in config; only a plain number or
                            // boolean literal is compared, never compiled.
                            private _dn = parseNumber _def;
                            {
                                if (_found == "") then {
                                    private _v = _x get3DENAttribute _prop;
                                    if ((!isNil "_v") && {(count _v) > 0}) then {
                                        private _cur = _v select 0;
                                        private _isDef = ((_cur isEqualType 0) && {_def != ""} && {_cur == _dn})
                                            || {(_cur isEqualType true) && {(toLower _def) in ["false", "0"]} && {!_cur}}
                                            || {(_cur isEqualType true) && {(toLower _def) in ["true", "1"]} && {_cur}}
                                            || {(_cur isEqualType "") && {_cur == ""}};
                                        if (!_isDef) then { _found = _kind + "." + _prop; };
                                    };
                                };
                            } forEach _list;
                        };
                    };
                };
            } forEach (_r get "attributes");
            if (_found != "") then { _out pushBack [_mod, _found, (_r get "workshopId")]; };
        };
    } forEach _sheets;
    _out
