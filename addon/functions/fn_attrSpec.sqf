    // Every Eden attribute an entity can have in THIS installation, vanilla or modded.
    //
    //   [kind, class] call EEM_fnc_attrSpec  ->  [[property, isCode], ...]
    //
    // Read from the config, never hardcoded, so a mod that adds attributes to Eden is
    // covered without a line of EEM code:
    //   * configFile >> "Cfg3DEN" >> <kind> >> "AttributeCategories" >> * >> "Attributes" >> *
    //     (every category, inherited ones included: this is where the Attributes dialog
    //     of Object, Trigger, Logic, Waypoint and Marker comes from, and where a mod
    //     registers an extra category);
    //   * configFile >> "CfgVehicles" >> <class> >> "Attributes" (the entity own: the
    //     module and vehicle attributes) and its "Arguments" (module arguments, probed by
    //     name; a name that reads back empty is simply left out of the capture);
    //   * a short list of well known property names (EEM_attrExtra) that are read even if
    //     no config class names them, because the engine reads them natively.
    // `property` is the name get3DENAttribute / set3DENAttribute take. isCode is true
    // when the control is a code editor or the name is code-like (fn_isCodeKey): those
    // are subject to the code gate (EEM_allowInit).
    //
    // Names handled by their own path are left out: position, rotation, itemClass, name,
    // description, init, objectType, logicType, layer, and the "x." extension attributes of
    // the kind (fn_extSpec). A Group keeps name and init (its dump has none). Bounded to 200.
    // Cached per kind|class.
    //
    // Engine facts (read from the game files 2026-10-21, see docs/SYNC.md):
    //   * unitLoadout is NOT an Eden attribute: it is listed here as a pseudo-attribute and is
    //     read with getUnitLoadout, written with setUnitLoadout + save3DENInventory
    //     (fn_attrOr, fn_genWrite);
    //   * ammoBox and VehicleCustomization ARE (Cfg3DEN >> Object >> AttributeCategories >>
    //     Inventory / System); ObjectTexture is hardcoded in the executable attribute table;
    //   * ObjectTextureCustom<N> / ObjectMaterialCustom<N> are per class: they come from
    //     CfgVehicles >> <class> >> Attributes, read just below.
    // UNVERIFIED without an Arma run: the exact property names of a given Eden version;
    // EEM_fnc_attrAudit logs them (and what each one reads) for the selected entity.
    params [["_kind", "Object", [""]], ["_class", "", [""]]];
    private _cache = missionNamespace getVariable ["EEM_attrSpecCache", createHashMap];
    missionNamespace setVariable ["EEM_attrSpecCache", _cache];
    private _ck = _kind + "|" + _class;
    private _hit = _cache getOrDefault [_ck, nil];
    if (!isNil "_hit") exitWith { _hit };
    private _skip = ["position", "rotation", "itemclass", "name", "description", "init", "objecttype", "logictype", "layer", "id"];
    // A group has no name / init in its dump (fn_hashAny keeps them empty for every kind but an
    // object), so its variable name and its init text travel as generic attributes.
    if (_kind == "Group") then { _skip = ["position", "rotation", "itemclass", "description", "objecttype", "logictype", "layer", "id"]; };
    private _extNames = [];
    {
        _extNames pushBack (toLower (_x select 0));
    } forEach ([_kind] call EEM_fnc_extSpec);
    private _cfgs = [];
    private _cats = configFile >> "Cfg3DEN" >> _kind >> "AttributeCategories";
    if (isClass _cats) then {
        {
            private _al = _x >> "Attributes";
            if (isClass _al) then { _cfgs append (configProperties [_al, "isClass _x", true]); };
        } forEach (configProperties [_cats, "isClass _x", true]);
    };
    private _own = configFile >> "CfgVehicles" >> _class >> "Attributes";
    if ((_class != "") && {(_kind in ["Object", "Logic", "Trigger"])} && {(isClass _own)}) then {
        _cfgs append (configProperties [_own, "isClass _x", true]);
    };
    private _out = [];
    private _seen = createHashMap;
    {
        private _c = _x;
        private _prop = getText (_c >> "property");
        if (_prop == "") then { _prop = getText (_c >> "data"); };
        private _isCode = (((toLower (getText (_c >> "control"))) find "code") >= 0);
        if (_prop != "") then {
            private _lc = toLower _prop;
            private _nameOk = true;
            {
                private _ch = _x;
                private _alnum = (((_ch >= 48) && {(_ch <= 57)}) || {((_ch >= 65) && {(_ch <= 90)})} || {((_ch >= 97) && {(_ch <= 122)})} || {(_ch == 95)});
                if (!_alnum) then { _nameOk = false; };
            } forEach (toArray _prop);
            if ((count _prop) > 64) then { _nameOk = false; };
            if (_nameOk && {!(_lc in _skip)} && {!(_lc in _extNames)} && {!(_lc in _seen)} && {((count _out) < 200)}) then {
                _seen set [_lc, true];
                if (!_isCode) then { _isCode = [_prop] call EEM_fnc_isCodeKey; };
                _out pushBack [_prop, _isCode];
            };
        };
    } forEach _cfgs;
    // Module arguments: candidates named after the argument class, probed when read.
    private _args = configFile >> "CfgVehicles" >> _class >> "Arguments";
    if ((_class != "") && {(_kind in ["Object", "Logic"])} && {(isClass _args)}) then {
        {
            private _an = configName _x;
            private _cand = [_an, (_class + "_" + _an)];
            {
                private _cn = _x;
                private _cl = toLower _cn;
                if (((count _cn) <= 64) && {!(_cl in _seen)} && {((count _out) < 200)}) then {
                    _seen set [_cl, true];
                    _out pushBack [_cn, ([_cn] call EEM_fnc_isCodeKey)];
                };
            } forEach _cand;
        } forEach (configProperties [_args, "isClass _x", true]);
    };
    if (_kind in ["Object", "Logic"]) then {
        {
            private _en = _x;
            private _el = toLower _en;
            if (!(_el in _seen) && {((count _out) < 200)}) then {
                _seen set [_el, true];
                _out pushBack [_en, false];
            };
        } forEach (missionNamespace getVariable ["EEM_attrExtra", ["ammoBox", "unitLoadout", "VehicleCustomization", "ObjectTexture", "pylons"]]);
    };
    _cache set [_ck, _out];
    diag_log text format ["[EEM] attrSpec %1 %2: %3 attributes", _kind, _class, count _out];
    _out
