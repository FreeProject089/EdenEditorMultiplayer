    // The Eden mods loaded in this game and how EEM syncs each one, for the dock and the app.
    //   call EEM_fnc_compatList  ->  [HashMap, ...], also stored in uiNamespace "EEM_compatMods"
    // One row per addon (CfgPatches class) that adds Eden attributes, declares is3DENMod, or is
    // the target of a sheet in use. Keys:
    //   addon, mod (folder from configSourceMod), name, status ("auto" | "sheet" | "bridge" |
    //   "unsupported"), source ("" | "author" | "bridge" | "official"), sheet (class), attributes
    //   (Cfg3DEN attributes it defines), carriesCode, reviewed, allowed (under the session's
    //   policy), role, workshopId, url, bridge (transfer status), others (sheets that lost to the
    //   one used, as [source, class]), problems (sheet problems), id (the sheet's id, the key of
    //   EEM_fnc_compatAddonSet), version, official, enabled (false: switched off by the user, the
    //   sheet fields still describe it), loaded (a sheet for this mod is in the game's config),
    //   targetLoaded (the mod itself is loaded; always true for a row, kept for the app's schema).
    // An official addon whose mod is absent is not loaded at all (skipWhenMissingDependencies),
    // so it has no row here; build/addons-index.json lists every official addon.
    // "unsupported": an Eden mod with neither attributes nor a sheet; what it stores is invisible to EEM.
    private _counts = missionNamespace getVariable ["EEM_compatAttrCount", nil];
    if (isNil "_counts") then {
        _counts = createHashMap;
        private _lists = [];
        {
            private _cats = configFile >> "Cfg3DEN" >> _x >> "AttributeCategories";
            { _lists pushBack (_x >> "Attributes"); } forEach (configProperties [_cats, "isClass _x", true]);
        } forEach ["Object", "Group", "Trigger", "Waypoint", "Logic", "Marker"];
        {
            if ((toLower (configName _x)) != "preferences") then {
                { _lists pushBack (_x >> "Attributes"); } forEach (configProperties [(_x >> "AttributeCategories"), "isClass _x", true]);
            };
        } forEach (configProperties [(configFile >> "Cfg3DEN" >> "Mission"), "isClass _x", true]);
        {
            {
                private _src = configSourceAddonList _x;
                if ((count _src) > 0) then {
                    private _a = _src select ((count _src) - 1);
                    _counts set [_a, (_counts getOrDefault [_a, 0]) + 1];
                };
            } forEach (configProperties [_x, "isClass _x", true]);
        } forEach (_lists select { isClass _x });
        missionNamespace setVariable ["EEM_compatAttrCount", _counts];
    };
    private _sheets = [] call EEM_fnc_compatScan;
    private _bst = ["state"] call EEM_fnc_compatBridge;
    private _addons = createHashMap;
    { _addons set [_x, true]; } forEach (keys _counts);
    {
        if ((getNumber (_x >> "is3DENMod")) == 1) then { _addons set [configName _x, true]; };
    } forEach (configProperties [(configFile >> "CfgPatches"), "isClass _x", true]);
    { _addons set [(_y get "target"), true]; } forEach _sheets;
    private _offRecs = createHashMap;
    { _offRecs set [(toLower (_y get "target")), _y]; _addons set [(_y get "target"), true]; } forEach (missionNamespace getVariable ["EEM_compatSheetsOff", createHashMap]);
    private _rows = [];
    {
        private _a = _x;
        private _mod = configSourceMod (configFile >> "CfgPatches" >> _a);
        private _vanilla = (_mod == "") || {(toLower _mod) in ["a3", "arma 3", "arma3", "curator", "kart", "heli", "mark", "expansion", "jets", "argo", "orange", "tacops", "tank", "enoch", "contact", "aow", "dlcbundle", "dlcbundle2"]};
        if (!_vanilla) then {
            private _mp = modParams [_mod, ["defaultMod"]];
            if ((_mp isEqualType []) && {(count _mp) > 0} && {((_mp select 0) isEqualTo true)}) then { _vanilla = true; };
        };
        if ((!_vanilla) && {_a != "EEM"}) then {
            private _n = _counts getOrDefault [_a, 0];
            private _rec = _sheets getOrDefault [(toLower _a), nil];
            private _row = createHashMapFromArray [
                ["addon", _a], ["mod", _mod], ["name", getText (configFile >> "CfgPatches" >> _a >> "name")], ["attributes", _n],
                ["status", ["unsupported", "auto"] select (_n > 0)], ["source", ""], ["sheet", ""], ["carriesCode", false],
                ["reviewed", false], ["allowed", true], ["role", ""], ["workshopId", ""], ["url", ""], ["bridge", ""], ["others", []], ["problems", []],
                ["id", ""], ["version", ""], ["official", false], ["enabled", true], ["loaded", false],
                ["targetLoaded", isClass (configFile >> "CfgPatches" >> _a)]
            ];
            private _isOn = !isNil "_rec";
            if (isNil "_rec") then { _rec = _offRecs getOrDefault [(toLower _a), nil]; };
            if (!isNil "_rec") then {
                private _isBridge = ((_rec get "bridgeExport") != "");
                _row set ["status", ["sheet", "bridge"] select _isBridge];
                _row set ["source", _rec get "source"];
                _row set ["sheet", _rec get "class"];
                if ((_rec get "name") != "") then { _row set ["name", _rec get "name"]; };
                _row set ["carriesCode", _rec get "carriesCode"];
                _row set ["reviewed", _rec get "reviewed"];
                _row set ["allowed", [_a] call EEM_fnc_compatAllowed];
                _row set ["role", _rec get "role"];
                _row set ["workshopId", _rec get "workshopId"];
                _row set ["url", _rec get "url"];
                _row set ["bridge", _bst getOrDefault [(_rec get "target"), ""]];
                _row set ["others", _rec get "others"];
                _row set ["problems", _rec get "problems"];
                _row set ["id", _rec get "id"];
                _row set ["version", _rec get "version"];
                _row set ["official", (_rec get "source") == "official"];
                _row set ["enabled", _isOn];
                _row set ["loaded", true];
                if (!_isOn) then { _row set ["status", ["unsupported", "auto"] select (_n > 0)]; _row set ["allowed", false]; };
            };
            _rows pushBack _row;
        };
    } forEach (keys _addons);
    uiNamespace setVariable ["EEM_compatMods", _rows];
    uiNamespace setVariable ["EEM_compatModsAt", diag_tickTime];
    _rows
