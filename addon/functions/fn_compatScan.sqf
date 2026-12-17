    // Reads every compatibility sheet once and builds the lookup tables the sync paths use.
    //   [force?] call EEM_fnc_compatScan  ->  HashMap target(lower) -> sheet record
    // Roots: configFile >> "CfgEEMCompatOfficial" (filled by EEM's official addon PBOs,
    // eem_addon_<id>.pbo, shipped in EEM's own mod folder) and configFile >> "CfgEEMCompat"
    // (a mod's own sheet, or a separate bridge mod). A sheet the user switched off
    // (EEM_fnc_compatAddonSet, profileNamespace "EEM_compatOff") takes no part; the next one wins.
    // A sheet whose target addon is not loaded is ignored. One sheet wins per target:
    // author > bridge > official. Function names are checked here and again at call time;
    // nothing in a sheet is ever compiled.
    // Record: HashMap with keys target, class, root, source (author|bridge|official), name,
    // workshopId, url, role, attributes, refresh, neverSend, rules, missionWatch, bridgeExport,
    // bridgeImport, bridgeMax, bridgeInterval, functions, carriesCode, reviewed, problems,
    // others (losing sheets as [source, class]), id, version, addon (the CfgPatches class that
    // defines the sheet), enabled. Switched-off sheets: missionNamespace "EEM_compatSheetsOff".
    // Not "params" with a type: callers that use "call" without arguments pass their own _this
    // (SQF), and a typed params logs a type error for it. Only [true] forces a rescan.
    private _force = false;
    if (_this isEqualType []) then { _force = ((_this param [0, false]) isEqualTo true); };
    private _done = missionNamespace getVariable ["EEM_compatSheets", nil];
    if ((!isNil "_done") && {!_force}) exitWith { _done };
    private _byTarget = createHashMap;
    private _rank = createHashMapFromArray [["author", 3], ["bridge", 2], ["official", 1]];
    private _reviewed = call EEM_fnc_compatReviewed;
    private _off = profileNamespace getVariable ["EEM_compatOff", []];
    if (!(_off isEqualType [])) then { _off = []; };
    _off = (_off select { _x isEqualType "" }) apply { toLower _x };
    private _offMap = createHashMap;
    private _eemMod = configSourceMod (configFile >> "CfgPatches" >> "EEM");
    private _idOk = {
        params [["_s", "", [""]], ["_max", 64, [0]], ["_digitFirst", false, [false]]];
        private _ok = ((count _s) > 0) && {((count _s) <= _max)};
        if (_ok) then {
            {
                if (!((_x >= 48 && {_x <= 57}) || {(_x >= 65 && {_x <= 90})} || {(_x >= 97 && {_x <= 122})} || {_x == 95})) then { _ok = false; };
            } forEach (toArray _s);
            // A CfgPatches class may start with a digit (3den Enhanced is "3denEnhanced"); a function may not.
            if (_ok && {!_digitFirst} && {((toArray _s) select 0) >= 48} && {((toArray _s) select 0) <= 57}) then { _ok = false; };
        };
        _ok
    };
    private _propOk = {
        params ["_k", "_p"];
        private _r = false;
        if ((_k isEqualType "") && {_k in ["Object", "Group", "Trigger", "Waypoint", "Logic", "Marker", "Mission"]} && {_p isEqualType ""}) then {
            if (_k == "Mission") then {
                private _parts = _p splitString ".";
                _r = ((count _parts) == 2) && {[(_parts select 0)] call _idOk} && {[(_parts select 1)] call _idOk};
            } else {
                _r = [_p] call _idOk;
            };
        };
        _r
    };
    // Whether this game's config defines an Eden attribute (property, data, or class name when
    // both are empty), so a sheet written for another version of the mod is reported, not silent.
    private _attrIn = {
        params ["_cats", "_name"];
        private _hit = false;
        {
            {
                private _pn = getText (_x >> "property");
                private _dn = getText (_x >> "data");
                if ((_pn == _name) || {_dn == _name} || {(_pn == "") && {_dn == ""} && {(configName _x) == _name}}) then { _hit = true; };
            } forEach (configProperties [(_x >> "Attributes"), "isClass _x", true]);
        } forEach (configProperties [_cats, "isClass _x", true]);
        _hit
    };
    {
        private _root = _x;
        private _rootName = configName _root;
        {
            private _cls = _x;
            private _cn = configName _cls;
            private _problems = [];
            private _target = getText (_cls >> "target");
            if (_target == "") then { _target = _cn; };
            private _addons = configSourceAddonList _cls;
            private _source = "bridge";
            if (_rootName == "CfgEEMCompatOfficial") then {
                // Official only when one addon of EEM's own mod folder, named EEM_addon_*, defines it:
                // another mod shipping a PBO of that name is not EEM's.
                private _one = ((count _addons) == 1) && {((toLower (_addons select 0)) find "eem_addon_") == 0};
                if (_one && {(configSourceMod (configFile >> "CfgPatches" >> (_addons select 0))) == _eemMod}) then {
                    _source = "official";
                } else {
                    _problems pushBack format ["official sheet defined by %1, not by an EEM addon of EEM's mod folder", _addons];
                };
            } else {
                private _definer = "";
                if ((count _addons) > 0) then { _definer = _addons select 0; };
                private _tMod = configSourceMod (configFile >> "CfgPatches" >> _target);
                private _dMod = configSourceMod (configFile >> "CfgPatches" >> _definer);
                if ((_definer == _target) || {(_tMod != "") && {(_tMod == _dMod)}}) then { _source = "author"; };
                if ((count _addons) > 1) then { _source = "bridge"; _problems pushBack format ["class changed by several addons %1", _addons]; };
            };
            private _present = isClass (configFile >> "CfgPatches" >> _target);
            if (!([_target, 64, true] call _idOk)) then { _problems pushBack "target is not an identifier"; _present = false; };
            private _role = toLower (getText (_cls >> "role"));
            if (!(_role in ["editor", "content"])) then { _problems pushBack format ["role '%1' is neither editor nor content, editor used", _role]; _role = "editor"; };
            private _sid = toLower (getText (_cls >> "id"));
            if (!([_sid, 40, true] call _idOk)) then { if (_sid != "") then { _problems pushBack "id is not an identifier, the class name is used"; }; _sid = toLower _cn; };
            private _ver = getText (_cls >> "version");
            if ((count _ver) > 32) then { _ver = _ver select [0, 32]; };
            private _wid = getText (_cls >> "workshopId");
            if (!([_wid] call EEM_fnc_workshopIdOk)) then { if (_wid != "") then { _problems pushBack "workshopId is not a number"; }; _wid = ""; };
            private _url = getText (_cls >> "url");
            if (!(((_url find "https://") == 0) || {((_url find "http://") == 0)}) || {(count _url) > 200}) then { _url = ""; };
            private _fns = [];
            private _attrs = [];
            {
                if ((_x isEqualType []) && {(count _x) == 2} && {_x call _propOk}) then { _attrs pushBack [(_x select 0), (_x select 1)]; } else { _problems pushBack format ["attributes entry %1 ignored", _x]; };
            } forEach ((getArray (_cls >> "attributes")) select [0, 64]);
            private _never = [];
            {
                if ((_x isEqualType []) && {(count _x) == 2} && {_x call _propOk}) then { _never pushBack (toLower ((_x select 0) + "|" + (_x select 1))); } else { _problems pushBack format ["neverSend entry %1 ignored", _x]; };
            } forEach ((getArray (_cls >> "neverSend")) select [0, 64]);
            private _rules = [];
            {
                private _okR = (_x isEqualType []) && {(count _x) >= 3} && {[(_x select 0), (_x select 1)] call _propOk} && {((_x select 2) isEqualType "")} && {((_x select 2) in ["number", "bool", "string", "numlist", "idlist", "code"])};
                if (_okR) then {
                    private _pre = "";
                    if (((count _x) > 3) && {((_x select 3) isEqualType "")} && {(count (_x select 3)) <= 8}) then { _pre = _x select 3; };
                    _rules pushBack [(toLower ((_x select 0) + "|" + (_x select 1))), (_x select 2), _pre];
                } else { _problems pushBack format ["rules entry %1 ignored", _x]; };
            } forEach ((getArray (_cls >> "rules")) select [0, 64]);
            private _refresh = [];
            {
                private _okF = (_x isEqualType []) && {(count _x) == 4} && {[(_x select 0), (_x select 1)] call _propOk} && {((_x select 2) isEqualType "")} && {((_x select 3) isEqualType [])} && {(count (_x select 3)) <= 8};
                if (_okF) then {
                    private _fn = _x select 2;
                    private _toks = [];
                    {
                        private _t = _x;
                        private _tOk = (_t isEqualType 0) || {(_t isEqualType true)} || {(_t isEqualType "") && {(_t in ["entity", "value", "property", "true", "false"]) || {((_t find "attr:") == 0) && {[(_t select [5])] call _idOk}}}};
                        if (_tOk) then { _toks pushBack _t; } else { _okF = false; };
                    } forEach (_x select 3);
                    if (!([_fn, 80] call _idOk)) then { _okF = false; };
                    if (_okF) then {
                        _refresh pushBack [(toLower ((_x select 0) + "|" + (_x select 1))), _fn, _toks, (_x select 1)];
                        _fns pushBackUnique _fn;
                    } else { _problems pushBack format ["refresh entry %1 refused (function name or argument token)", _x]; };
                } else { _problems pushBack format ["refresh entry %1 ignored", _x]; };
            } forEach ((getArray (_cls >> "refresh")) select [0, 64]);
            private _watch = [];
            {
                if ((_x isEqualType []) && {(count _x) == 2} && {[(_x select 0)] call _idOk} && {[(_x select 1)] call _idOk} && {((toLower (_x select 0)) != "preferences")}) then { _watch pushBack [(_x select 0), (_x select 1)]; } else { _problems pushBack format ["missionWatch entry %1 ignored", _x]; };
            } forEach ((getArray (_cls >> "missionWatch")) select [0, 64]);
            private _bx = getText (_cls >> "bridgeExport");
            private _bi = getText (_cls >> "bridgeImport");
            if ((_bx != "") && {!([_bx, 80] call _idOk)}) then { _problems pushBack "bridgeExport is not a function name"; _bx = ""; };
            if ((_bi != "") && {!([_bi, 80] call _idOk)}) then { _problems pushBack "bridgeImport is not a function name"; _bi = ""; };
            if (((_bx == "") || {_bi == ""}) && {(_bx != "") || {_bi != ""}}) then { _problems pushBack "a bridge needs both bridgeExport and bridgeImport"; _bx = ""; _bi = ""; };
            if (_bx != "") then { _fns pushBackUnique _bx; _fns pushBackUnique _bi; };
            private _bmax = getNumber (_cls >> "bridgeMaxChars");
            if (_bmax <= 0) then { _bmax = 400000; };
            _bmax = (_bmax max 1000) min 1000000;
            private _bint = getNumber (_cls >> "bridgeInterval");
            if (_bint <= 0) then { _bint = 5; };
            _bint = (_bint max 2) min 60;
            private _bkey = ((getNumber (_cls >> "bridgeKeyed")) == 1) && {_bx != ""};
            if (_present) then {
                private _named = [];
                {
                    if ((_x isEqualType []) && {(count _x) >= 2} && {[(_x select 0), (_x select 1)] call _propOk}) then { _named pushBackUnique [(_x select 0), (_x select 1)]; };
                } forEach ((getArray (_cls >> "attributes")) + (getArray (_cls >> "neverSend")) + (getArray (_cls >> "rules")) + (getArray (_cls >> "refresh")));
                {
                    private _nk = _x select 0;
                    private _np = _x select 1;
                    private _def = false;
                    if (_nk == "Mission") then {
                        private _sp = _np splitString ".";
                        _def = ({((_x select 0) == (_sp select 0)) && {((_x select 1) == (_sp select 1))}} count _watch) > 0;
                        if (!_def) then { _def = [(configFile >> "Cfg3DEN" >> "Mission" >> (_sp select 0) >> "AttributeCategories"), (_sp select 1)] call _attrIn; };
                    } else {
                        _def = [(configFile >> "Cfg3DEN" >> _nk >> "AttributeCategories"), _np] call _attrIn;
                        // A module argument (CfgVehicles >> <module> >> Arguments >> <arg>) is an Eden
                        // attribute named "<module>_<arg>": try every "_" as the split point.
                        if ((!_def) && {_nk in ["Object", "Logic"]}) then {
                            private _ca = toArray _np;
                            for "_s" from 1 to ((count _ca) - 2) do {
                                if ((!_def) && {(_ca select _s) == 95}) then {
                                    if (isClass (configFile >> "CfgVehicles" >> (_np select [0, _s]) >> "Arguments" >> (_np select [_s + 1]))) then { _def = true; };
                                };
                            };
                        };
                    };
                    if (!_def) then { _problems pushBack format ["%1 %2 is not an Eden attribute of this game (renamed by an update of the mod, or removed by another mod): its entries do nothing", _nk, _np]; };
                } forEach _named;
            };
            private _revList = _reviewed getOrDefault [(toLower _target), []];
            private _isRev = (({!((toLower _x) in _revList)} count _fns) == 0);
            private _rec = createHashMapFromArray [
                ["target", _target], ["class", _cn], ["root", _rootName], ["source", _source],
                ["name", getText (_cls >> "name")], ["workshopId", _wid], ["url", _url], ["role", _role],
                ["attributes", _attrs], ["refresh", _refresh], ["neverSend", _never], ["rules", _rules],
                ["missionWatch", _watch], ["bridgeExport", _bx], ["bridgeImport", _bi], ["bridgeMax", _bmax],
                ["bridgeInterval", _bint], ["bridgeKeyed", _bkey], ["functions", _fns], ["carriesCode", ((count _fns) > 0)],
                ["reviewed", _isRev], ["problems", _problems], ["present", _present], ["others", []],
                ["id", _sid], ["version", _ver], ["addon", (_addons param [0, ""])], ["enabled", !(_sid in _off)]
            ];
            if ((count _problems) > 0) then { diag_log text format ["[EEM] compat sheet %1 (%2, %3): %4", _cn, _rootName, _source, _problems]; };
            if (_present && {_sid in _off}) then {
                _present = false;
                _offMap set [_sid, _rec];
                diag_log text format ["[EEM] compat sheet %1 (%2) switched off by the user", _cn, _sid];
            };
            if (_present) then {
                private _tk = toLower _target;
                private _cur = _byTarget getOrDefault [_tk, nil];
                if (isNil "_cur") then { _byTarget set [_tk, _rec]; } else {
                    private _pair = [_cn, (_cur get "class")];
                    _pair sort true;
                    private _win = ((_rank get _source) > (_rank get (_cur get "source"))) || {((_rank get _source) == (_rank get (_cur get "source"))) && {((_pair select 0) == _cn)}};
                    if (_win) then {
                        (_rec get "others") append (_cur get "others");
                        (_rec get "others") pushBack [(_cur get "source"), (_cur get "class")];
                        _byTarget set [_tk, _rec];
                    } else {
                        (_cur get "others") pushBack [_source, _cn];
                    };
                };
            } else {
                if (!(_sid in _off)) then { diag_log text format ["[EEM] compat sheet %1 ignored: addon %2 is not loaded", _cn, _target]; };
            };
        } forEach (configProperties [_root, "isClass _x", true]);
    } forEach [(configFile >> "CfgEEMCompat"), (configFile >> "CfgEEMCompatOfficial")];
    // Lookup tables for the hot paths.
    private _refMap = createHashMap;
    private _neverMap = createHashMap;
    private _ruleMap = createHashMap;
    private _watch = [];
    // Object properties with a refresh, as the sheet writes them: re-run after a remote move or
    // rotation (fn_applyTransform, fn_applyCreate), since a position or rotation write can drop
    // what the mod set on the object (a scale). Empty: those paths cost one lookup.
    private _objRef = [];
    {
        private _t = _x;
        private _r = _y;
        { private _l = _refMap getOrDefault [(_x select 0), []]; _l pushBack [_t, (_x select 1), (_x select 2)]; _refMap set [(_x select 0), _l]; } forEach (_r get "refresh");
        { if (((_x select 0) find "object|") == 0) then { _objRef pushBackUnique (_x select 3); }; } forEach (_r get "refresh");
        { _neverMap set [_x, _t]; } forEach (_r get "neverSend");
        { _ruleMap set [(_x select 0), [(_x select 1), (_x select 2), _t]]; } forEach (_r get "rules");
        _watch append (_r get "missionWatch");
        diag_log text format ["[EEM] compat sheet used for %1: %2 (%3) code=%4 reviewed=%5 refresh=%6 neverSend=%7 rules=%8 bridge=%9", _r get "target", _r get "class", _r get "source", _r get "carriesCode", _r get "reviewed", count (_r get "refresh"), count (_r get "neverSend"), count (_r get "rules"), ((_r get "bridgeExport") != "")];
    } forEach _byTarget;
    missionNamespace setVariable ["EEM_compatRefreshMap", _refMap];
    missionNamespace setVariable ["EEM_compatObjRefresh", _objRef];
    missionNamespace setVariable ["EEM_compatNeverMap", _neverMap];
    missionNamespace setVariable ["EEM_compatRuleMap", _ruleMap];
    missionNamespace setVariable ["EEM_compatWatch", _watch];
    missionNamespace setVariable ["EEM_compatSheets", _byTarget];
    missionNamespace setVariable ["EEM_compatSheetsOff", _offMap];
    diag_log text format ["[EEM] compatScan: %1 sheet(s) in use for loaded addons", count _byTarget];
    _byTarget
