    // The unsynced record as rows for a list view, newest first, plus standing gaps.
    //   [] call EEM_fnc_unsyncedList            ->  [HashMap, ...]
    //   ["summary"] call EEM_fnc_unsyncedList   ->  "3 code_off=2 rule=1"   (counts only: report bundle)
    // Row keys: key ("scope|prop", for fn_unsyncedClear / fn_unsyncedFocus), scope, side ("local",
    // "remote", "info"), reason, what (entity or "Mission"), prop (attribute label: the config
    // displayName when there is one, else its name), why and todo (translated), action (codeOn,
    // askHost, askHolder, installMod, addonOn, authorDocs, follow, none), mod, addonId (for
    // addonOn), canFocus, count, age (seconds since the last change).
    // Labels and mods are looked up here, not when a row is recorded, and cached per kind|prop.
    private _mode = "";
    if ((_this isEqualType []) && {(count _this) > 0}) then { _mode = _this select 0; };
    private _rec = uiNamespace getVariable ["EEM_unsynced", createHashMap];
    if (_mode isEqualTo "summary") exitWith {
        private _h = createHashMap;
        { _h set [(_y get "reason"), (_h getOrDefault [(_y get "reason"), 0]) + 1]; } forEach _rec;
        private _parts = [str (count _rec)];
        private _ks = keys _h;
        _ks sort true;
        { _parts pushBack format ["%1=%2", _x, _h get _x]; } forEach _ks;
        _parts joinString " "
    };
    private _reasons = call EEM_fnc_unsyncedReasons;
    private _labels = missionNamespace getVariable ["EEM_unsyncedLabels", createHashMap];
    missionNamespace setVariable ["EEM_unsyncedLabels", _labels];
    // [label, mod] of an attribute, from the config class that declares it.
    private _attrInfo = {
        params ["_kind", "_prop"];
        private _ck = _kind + "|" + _prop;
        private _hit = _labels getOrDefault [_ck, nil];
        if (!isNil "_hit") exitWith { _hit };
        private _res = [_prop, ""];
        private _roots = [];
        if (_kind == "Mission") then {
            private _sk = _prop splitString ".";
            if ((count _sk) == 2) then {
                _roots pushBack (configFile >> "Cfg3DEN" >> "Mission" >> (_sk select 0) >> "AttributeCategories");
                _prop = _sk select 1;
            };
        } else {
            _roots pushBack (configFile >> "Cfg3DEN" >> _kind >> "AttributeCategories");
        };
        {
            private _cats = _x;
            {
                {
                    if (((getText (_x >> "property")) == _prop) || {(getText (_x >> "data")) == _prop}) then {
                        private _dn = getText (_x >> "displayName");
                        if (_dn != "") then { _res set [0, _dn]; };
                        private _src = configSourceAddonList _x;
                        if ((count _src) > 0) then { _res set [1, _src select ((count _src) - 1)]; };
                    };
                } forEach (configProperties [(_x >> "Attributes"), "isClass _x", true]);
            } forEach (configProperties [_cats, "isClass _x", true]);
        } forEach (_roots select { isClass _x });
        _labels set [_ck, _res];
        _res
    };
    private _mods = uiNamespace getVariable ["EEM_compatMods", []];
    private _modRow = {
        params ["_addon"];
        private _r = createHashMap;
        { if ((toLower (_x getOrDefault ["addon", ""])) == (toLower _addon)) then { _r = _x; }; } forEach _mods;
        _r
    };
    private _host = (missionNamespace getVariable ["EEM_myRole", ""]) in ["host", "admin"];
    private _rows = [];
    private _now = diag_tickTime;
    {
        private _r = _y;
        private _rid = _r get "reason";
        private _rs = _reasons getOrDefault [_rid, ["", "", "none", "local"]];
        private _scope = _r get "scope";
        private _kind = _r getOrDefault ["kind", ""];
        private _what = "Mission";
        private _canFocus = false;
        private _isSes = (_scope == "session") || {(_scope find "session:") == 0};
        if (_isSes) then { _what = ""; };
        if ((_scope != "mission") && {!_isSes}) then {
            private _ent = [_scope] call EEM_fnc_edenAny;
            _canFocus = [_ent] call EEM_fnc_entAlive;
            private _cls = _r getOrDefault ["class", ""];
            if (!(_cls isEqualType "")) then { _cls = ""; };
            _what = _cls;
            if (_canFocus) then {
                if (_ent isEqualType objNull) then {
                    _cls = typeOf _ent;
                    private _dn = getText (configFile >> "CfgVehicles" >> _cls >> "displayName");
                    if (_dn != "") then { _what = _dn; } else { _what = _cls; };
                };
                private _vn = [_ent, "name", ""] call EEM_fnc_attrOr;
                if ((_vn isEqualType "") && {_vn != ""}) then { _what = format ["%1 (%2)", _vn, _what]; };
            };
            if (_kind == "") then { _kind = [_scope] call EEM_fnc_kindOfUuid; };
        };
        if (_what == "") then { _what = _kind; };
        private _ai = [_kind, (_r get "prop")] call _attrInfo;
        private _mod = _r getOrDefault ["mod", ""];
        private _addon = _ai select 1;
        if ((_mod == "") && {_addon != ""}) then {
            private _mr = [_addon] call _modRow;
            _mod = _mr getOrDefault ["name", ""];
            if (_mod == "") then {
                _mod = configSourceMod (configFile >> "CfgPatches" >> _addon);
                if ((toLower _mod) in ["a3", "arma 3", "arma3", "curator"]) then { _mod = ""; };
            };
        };
        private _act = _rs select 2;
        if ((_act == "codeOn") && {!_host}) then { _act = "askHost"; };
        _rows pushBack createHashMapFromArray [
            ["key", _x], ["scope", _scope], ["side", _rs select 3], ["reason", _rid], ["what", _what], ["kind", _kind],
            ["prop", _ai select 0], ["why", [(_rs select 0)] call EEM_fnc_tr], ["todo", [(_rs select 1)] call EEM_fnc_tr],
            ["action", _act], ["mod", _mod], ["addonId", ""], ["canFocus", _canFocus],
            ["count", _r getOrDefault ["n", 1]], ["age", round (_now - (_r get "last"))], ["last", _r get "last"]
        ];
    } forEach _rec;
    _rows =[_rows, [], { _x get "last" }, "DESCEND"] call BIS_fnc_sortBy;
    // Standing gaps, not changes: parked content of a missing mod, a sheet switched off on this PC,
    // an Eden mod EEM cannot see into. Only from data already computed (fn_missingSummary's map,
    // the dock's mod list); nothing is scanned here.
    private _miss = [(missionNamespace getVariable ["EEM_missing", createHashMap])] call EEM_fnc_missingCount;
    if ((_miss select 0) > 0) then {
        private _rm = _reasons get "missing_content";
        _rows pushBack createHashMapFromArray [
            ["key", "session|missing"], ["scope", "session"], ["side", "info"], ["reason", "missing_content"], ["what", str (_miss select 0)], ["kind", ""],
            ["prop", ""], ["why", [(_rm select 0)] call EEM_fnc_tr], ["todo", [(_rm select 1)] call EEM_fnc_tr], ["action", "installMod"], ["mod", _miss select 1],
            ["addonId", ""], ["canFocus", false], ["count", _miss select 0], ["age", 0], ["last", 0]
        ];
    };
    {
        private _m = _x;
        private _rid = "";
        if (((_m getOrDefault ["status", ""]) == "unsupported") && {(_m getOrDefault ["sheet", ""]) == ""}) then { _rid = "mod_no_addon"; };
        if (((_m getOrDefault ["sheet", ""]) != "") && {!((_m getOrDefault ["enabled", true]) isEqualTo true)}) then { _rid = "addon_off"; };
        if (_rid != "") then {
            private _ri = _reasons get _rid;
            private _act = _ri select 2;
            private _mn = _m getOrDefault ["name", ""];
            if (_mn == "") then { _mn = _m getOrDefault ["addon", ""]; };
            _rows pushBack createHashMapFromArray [
                ["key", "mod|" + (_m getOrDefault ["addon", ""])], ["scope", "mod"], ["side", "info"], ["reason", _rid], ["what", _mn], ["kind", ""],
                ["prop", ""], ["why", [(_ri select 0)] call EEM_fnc_tr], ["todo", [(_ri select 1)] call EEM_fnc_tr], ["action", _act], ["mod", _mn],
                ["addonId", _m getOrDefault ["id", ""]], ["canFocus", false], ["count", 0], ["age", 0], ["last", 0]
            ];
        };
    } forEach _mods;
    _rows
