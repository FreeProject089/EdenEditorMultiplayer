    // Every mission attribute that is captured and synced, as [section, attribute].
    //   call EEM_fnc_missionAttrList  ->  [[section, attribute], ...]
    // Read from configFile >> Cfg3DEN >> Mission: each section holds
    // AttributeCategories >> <category> >> Attributes >> <attribute>, named by its `data`
    // (IntelDate, IntelTime...) or its `property` (RespawnTemplates). Both are tried; a name the
    // engine does not know reads nil and fn_missionAttrSnap skips it. The built-in list below is
    // a floor in case the config layout differs. Preferences holds editor settings, not mission
    // data. EEM_* and code names stay out (fn_attrAllowed checks again). Cached, max 700.
    private _cached = missionNamespace getVariable ["EEM_missionAttrCache", []];
    if ((count _cached) > 0) exitWith { _cached };
    private _out = [];
    private _seen = createHashMap;
    private _floor = [
        ["Scenario", "IntelBriefingName"], ["Scenario", "Author"], ["Scenario", "OverviewText"],
        ["Scenario", "OverviewPicture"], ["Scenario", "LoadScreen"], ["Scenario", "Saving"],
        ["Scenario", "ShowMap"], ["Scenario", "ShowCompass"], ["Scenario", "ShowWatch"],
        ["Scenario", "ShowGPS"], ["Scenario", "ShowHUD"], ["Scenario", "ShowUAVFeed"],
        ["Scenario", "EnableDebugConsole"], ["Scenario", "Init"], ["Scenario", "IntelIndepAllegiance"],
        ["Intel", "IntelDate"], ["Intel", "IntelTime"], ["Intel", "IntelTimeOfChanges"],
        ["Intel", "IntelWeatherStart"], ["Intel", "IntelWeatherForecast"], ["Intel", "IntelFogStart"], ["Intel", "IntelFogForecast"],
        ["Intel", "IntelRainIsForced"], ["Intel", "IntelRainStart"], ["Intel", "IntelRainForecast"],
        ["Intel", "IntelLightningIsForced"], ["Intel", "IntelLightningStart"], ["Intel", "IntelLightningForecast"],
        ["Intel", "IntelWavesIsForced"], ["Intel", "IntelWavesStart"], ["Intel", "IntelWavesForecast"],
        ["Intel", "IntelWindIsForced"], ["Intel", "IntelWindStart"], ["Intel", "IntelWindForecast"],
        ["Intel", "IntelWindGustStart"], ["Intel", "IntelWindGustForecast"],
        ["Intel", "IntelWindDirectionStart"], ["Intel", "IntelWindDirectionForecast"],
        ["Multiplayer", "GameType"], ["Multiplayer", "MinPlayers"], ["Multiplayer", "MaxPlayers"],
        ["Multiplayer", "DisabledAI"], ["Multiplayer", "JoinUnassigned"], ["Multiplayer", "Respawn"],
        ["Multiplayer", "RespawnDelay"], ["Multiplayer", "RespawnVehicleDelay"], ["Multiplayer", "EnableTeamSwitch"],
        ["Multiplayer", "AIKills"], ["Multiplayer", "SharedObjectives"], ["Multiplayer", "RespawnTemplates"]
    ];
    {
        private _fk = (_x select 0) + "." + (toLower (_x select 1));
        if (!(_fk in _seen)) then {
            _seen set [_fk, true];
            _out pushBack _x;
        };
    } forEach _floor;
    // Walk every descendant class that names an attribute, with an explicit bounded stack.
    // An attribute class with neither property nor data is stored under its class name.
    // Code-editor attributes are recorded (EEM_missionCodeAttrs, "section.lowerkey"): their names
    // rarely say "code" (3den Enhanced ENH_MissionEventHandlers_EachFrame), and fn_attrAllowed /
    // fn_missionAttrSnap gate them like init.
    private _codeAttrs = createHashMap;
    private _root = configFile >> "Cfg3DEN" >> "Mission";
    if (isClass _root) then {
        {
            private _secCfg = _x;
            private _sec = configName _secCfg;
            if (((toLower _sec) != "preferences") && {((count _sec) <= 64)}) then {
                private _stack = [[_secCfg, 0, false]];
                while { ((count _stack) > 0) && {((count _out) < 700)} } do {
                    private _it = _stack deleteAt ((count _stack) - 1);
                    private _cfg = _it select 0;
                    private _depth = _it select 1;
                    private _names = [getText (_cfg >> "property"), getText (_cfg >> "data")];
                    if ((_it select 2) && {(_names select 0) == ""} && {(_names select 1) == ""}) then { _names pushBack (configName _cfg); };
                    private _ctl = toLower (getText (_cfg >> "control"));
                    private _tyn = toUpper (getText (_cfg >> "typeName"));
                    if (((_ctl find "code") >= 0) && {!(_tyn in ["NUMBER", "BOOL"])}) then {
                        { if (_x != "") then { _codeAttrs set [(_sec + "." + (toLower _x)), true]; }; } forEach _names;
                    };
                    {
                        private _nm = _x;
                        if (((count _nm) > 0) && {((count _nm) <= 64)}) then {
                            private _nameOk = true;
                            {
                                private _ch = _x;
                                private _alnum = (((_ch >= 48) && {(_ch <= 57)}) || {((_ch >= 65) && {(_ch <= 90)})} || {((_ch >= 97) && {(_ch <= 122)})} || {(_ch == 95)});
                                if (!_alnum) then { _nameOk = false; };
                            } forEach (toArray _nm);
                            if (_nameOk) then {
                                private _ck = _sec + "." + (toLower _nm);
                                if (!(_ck in _seen) && {((count _out) < 700)}) then {
                                    _seen set [_ck, true];
                                    _out pushBack [_sec, _nm];
                                };
                            };
                        };
                    } forEach _names;
                    if (_depth < 6) then {
                        private _isList = (configName _cfg) == "Attributes";
                        {
                            _stack pushBack [_x, (_depth + 1), _isList];
                        } forEach (configProperties [_cfg, "isClass _x", true]);
                    };
                };
            };
        } forEach (configProperties [_root, "isClass _x", true]);
    };
    // Mission data a compatibility sheet asks to watch (missionWatch), when the walk missed it.
    [] call EEM_fnc_compatScan;
    {
        private _wk = (_x select 0) + "." + (toLower (_x select 1));
        if ((!(_wk in _seen)) && {((count _out) < 700)}) then { _seen set [_wk, true]; _out pushBack [(_x select 0), (_x select 1)]; };
    } forEach (missionNamespace getVariable ["EEM_compatWatch", []]);
    missionNamespace setVariable ["EEM_missionCodeAttrs", _codeAttrs];
    missionNamespace setVariable ["EEM_missionAttrCache", _out];
    diag_log text format ["[EEM] missionAttrList: %1 mission attributes to read (config walk + built-in floor)", count _out];
    _out
