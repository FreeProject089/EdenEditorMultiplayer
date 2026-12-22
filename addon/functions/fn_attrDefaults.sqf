    // The config default of each attribute of a kind and class, when that default is a plain value.
    //   [kind, class] call EEM_fnc_attrDefaults  ->  HashMap property -> value (cached per kind|class)
    // Read from the same configs as fn_attrSpec (Cfg3DEN attribute categories, the class's own
    // Attributes). Only a literal is taken: true/false, a number, a quoted string, []. Any other
    // defaultValue is an expression and is left out, never compiled: such an attribute is simply
    // always sent. fn_genForCreate leaves a value equal to its default out of the create and of its
    // tail, since the receiver's Eden gives a new entity of the same class that same default.
    // Why: about 75 one-key attribute ops followed every unit placed with 3den Enhanced loaded
    // (2026-12-14), nearly all of them at their default.
    params [["_kind", "Object", [""]], ["_class", "", [""]]];
    private _cache = missionNamespace getVariable ["EEM_attrDefCache", createHashMap];
    missionNamespace setVariable ["EEM_attrDefCache", _cache];
    private _ck = _kind + "|" + _class;
    private _hit = _cache getOrDefault [_ck, nil];
    if (!isNil "_hit") exitWith { _hit };
    private _out = createHashMap;
    private _cfgs = [];
    private _cats = configFile >> "Cfg3DEN" >> _kind >> "AttributeCategories";
    // Mission attributes: kind "Mission", class = the section ("Intel", "Scenario"...).
    if (_kind == "Mission") then { _cats = configFile >> "Cfg3DEN" >> "Mission" >> _class >> "AttributeCategories"; };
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
    private _prop = "";
    private _dv = "";
    private _lv = "";
    private _typed = "";
    private _val = nil;
    private _q = "";
    private _num = toArray "0123456789.-+e";
    {
        _prop = getText (_x >> "property");
        if (_prop == "") then { _prop = getText (_x >> "data"); };
        _dv = "";
        if (isText (_x >> "defaultValue")) then { _dv = trim (getText (_x >> "defaultValue")); };
        if (isNumber (_x >> "defaultValue")) then { _dv = str (getNumber (_x >> "defaultValue")); };
        _typed = toUpper (getText (_x >> "typeName"));
        _lv = toLower _dv;
        _val = nil;
        if (_lv in ["true", "false"]) then { _val = (_lv == "true"); };
        if ((isNil "_val") && {_dv != ""} && {(({!(_x in _num)} count (toArray _lv)) == 0)} && {(({_x in toArray "0123456789"} count (toArray _lv)) > 0)}) then { _val = parseNumber _dv; };
        if ((isNil "_val") && {(count _dv) >= 2}) then {
            _q = _dv select [0, 1];
            if ((_q in ["'", toString [34]]) && {(_dv select [(count _dv) - 1, 1]) == _q} && {((_dv select [1, (count _dv) - 2]) find _q) < 0}) then { _val = _dv select [1, (count _dv) - 2]; };
        };
        if ((isNil "_val") && {(_lv == "[]")}) then { _val = []; };
        // A typed boolean written as 0 / 1 reads back as a boolean.
        if ((!isNil "_val") && {_typed == "BOOL"} && {_val isEqualType 0}) then { _val = (_val != 0); };
        if ((_prop != "") && {!isNil "_val"} && {!(_prop in _out)}) then { _out set [_prop, _val]; };
    } forEach _cfgs;
    _cache set [_ck, _out];
    _out
