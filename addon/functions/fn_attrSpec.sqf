    // Every Eden attribute an entity can have in this installation, vanilla or modded.
    //   [kind, class] call EEM_fnc_attrSpec  ->  [[property, isCode, typed], ...]
    //   typed: "NUMBER" or "BOOL" when the config fixes the value type (typeName), else "".
    // Read from the config so modded attributes need no EEM code:
    //   Cfg3DEN >> <kind> >> AttributeCategories >> * >> Attributes >> * (the Attributes dialog),
    //   CfgVehicles >> <class> >> Attributes and Arguments (vehicle and module attributes),
    //   plus EEM_attrExtra, names the engine reads natively without a config class.
    // isCode (code editor control, an expression that compiles or runs _value, or a code-like name)
    // puts it under the code gate.
    // Names with their own sync path and the kind's "x." attributes are left out.
    // At most EEM_attrSpecCap rows (300, clamped to 1..500), engine-native names first, cached
    // per kind|class. A create carries at most 100 of them (fn_genForCreate); the rest go as
    // one-key attribute ops. unitLoadout is a pseudo-attribute (see fn_attrOr).
    // docs/dev/sync.md has the details, fn_attrAudit shows what reads back.
    // The engine-native names and module arguments are two-element rows with no typed field,
    // which is why fn_genRead reads it with param and a default.
    params [["_kind", "Object", [""]], ["_class", "", [""]]];
    private _cache = missionNamespace getVariable ["EEM_attrSpecCache", createHashMap];
    missionNamespace setVariable ["EEM_attrSpecCache", _cache];
    private _ck = _kind + "|" + _class;
    private _hit = _cache getOrDefault [_ck, nil];
    if (!isNil "_hit") exitWith { _hit };
    private _skip = ["position", "rotation", "itemclass", "name", "description", "init", "objecttype", "logictype", "layer", "id"];
    // A group's dump has no name or init (fn_hashAny), so they travel as generic attributes.
    if (_kind == "Group") then { _skip = ["position", "rotation", "itemclass", "description", "objecttype", "logictype", "layer", "id"]; };
    // A waypoint's "order" is its route rank, which travels as wpIndex (fn_wpEnsureRank).
    // As a generic attribute it was written back on rebuilt waypoints and undid the reorder.
    if (_kind == "Waypoint") then { _skip pushBack "order"; };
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
    // An attribute whose config expression runs its value as SQF is code whatever its name or
    // control (fn_attrRunsValue).
    private _runsValue = { [getText ((_this select 0) >> "expression")] call EEM_fnc_attrRunsValue };
    private _out = [];
    private _seen = createHashMap;
    private _cap = missionNamespace getVariable ["EEM_attrSpecCap", 300];
    if (!(_cap isEqualType 0)) then { _cap = 300; };
    _cap = (_cap max 1) min 500;
    private _dropped = 0;
    private _droppedNames = [];
    // The engine-native names (unitLoadout, ammoBox, pylons, ...) go first: listed last, a mod
    // that adds many Object attributes (3den Enhanced) could push them past the cap, and loadout
    // edits would then never be read.
    if (_kind in ["Object", "Logic"]) then {
        {
            private _el = toLower _x;
            if (!(_el in _seen)) then { _seen set [_el, true]; _out pushBack [_x, false]; };
        } forEach (missionNamespace getVariable ["EEM_attrExtra", ["ammoBox", "unitLoadout", "VehicleCustomization", "ObjectTexture", "pylons"]]);
    };
    {
        private _c = _x;
        private _prop = getText (_c >> "property");
        if (_prop == "") then { _prop = getText (_c >> "data"); };
        private _isCode = (((toLower (getText (_c >> "control"))) find "code") >= 0) || {[_c] call _runsValue};
        // A code editor control can hold a number (3den Enhanced ENH_objectScaling, Object
        // Scaler PHEN_MP_ObjectScale: EditCodeShort with typeName NUMBER). Only a string carries
        // code (the server's rule too), so a typed number or boolean is plain data; text found in
        // a typed attribute still waits for EEM_allowInit (fn_genRead, fn_genWrite).
        private _typed = toUpper (getText (_c >> "typeName"));
        if (!(_typed in ["NUMBER", "BOOL"])) then { _typed = ""; };
        if (_prop != "") then {
            private _lc = toLower _prop;
            private _nameOk = true;
            {
                private _ch = _x;
                private _alnum = (((_ch >= 48) && {(_ch <= 57)}) || {((_ch >= 65) && {(_ch <= 90)})} || {((_ch >= 97) && {(_ch <= 122)})} || {(_ch == 95)});
                if (!_alnum) then { _nameOk = false; };
            } forEach (toArray _prop);
            if ((count _prop) > 64) then { _nameOk = false; };
            if (_nameOk && {!(_lc in _skip)} && {!(_lc in _extNames)} && {!(_lc in _seen)} && {((count _out) >= _cap)}) then { _dropped = _dropped + 1; if ((count _droppedNames) < 50) then { _droppedNames pushBack _prop; }; };
            if (_nameOk && {!(_lc in _skip)} && {!(_lc in _extNames)} && {!(_lc in _seen)} && {((count _out) < _cap)}) then {
                _seen set [_lc, true];
                if (!_isCode) then { _isCode = [_prop] call EEM_fnc_isCodeKey; };
                if (_typed != "") then { _isCode = false; };
                _out pushBack [_prop, _isCode, _typed];
            };
        };
    } forEach _cfgs;
    // Module arguments: candidates named after the argument class, probed when read.
    private _args = configFile >> "CfgVehicles" >> _class >> "Arguments";
    if ((_class != "") && {(_kind in ["Object", "Logic"])} && {(isClass _args)}) then {
        {
            private _an = configName _x;
            // By what the argument is, not only by its name: a code control, or an expression that
            // runs the value (legacy modules name arguments freely).
            private _argCode = (((toLower (getText (_x >> "control"))) find "code") >= 0) || {[_x] call _runsValue};
            private _cand = [_an, (_class + "_" + _an)];
            {
                private _cn = _x;
                private _cl = toLower _cn;
                if (((count _cn) <= 64) && {!(_cl in _seen)} && {((count _out) < _cap)}) then {
                    _seen set [_cl, true];
                    _out pushBack [_cn, (_argCode || {[_cn] call EEM_fnc_isCodeKey})];
                };
            } forEach _cand;
        } forEach (configProperties [_args, "isClass _x", true]);
    };
    _cache set [_ck, _out];
    // Past the cap: never read for sending. The unsynced detector reads them for this class (fn_unsyncedSeen).
    if ((count _droppedNames) > 0) then {
        private _dn = missionNamespace getVariable ["EEM_attrSpecDropped", createHashMap];
        _dn set [_ck, _droppedNames];
        missionNamespace setVariable ["EEM_attrSpecDropped", _dn];
    };
    diag_log text format ["[EEM] attrSpec %1 %2: %3 attributes", _kind, _class, count _out];
    if (_dropped > 0) then { diag_log text format ["[EEM] attrSpec %1 %2: %3 more attribute(s) past the cap of %4 are not synced (EEM_attrSpecCap)", _kind, _class, _dropped, _cap]; };
    _out
