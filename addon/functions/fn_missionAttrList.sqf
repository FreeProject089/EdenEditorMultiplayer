    // Every mission attribute that is captured and synced, as [section, attribute].
    //
    //   call EEM_fnc_missionAttrList  ->  [[section, attribute], ...]
    //
    // GENERIC since 0.4.4. The list used to be 33 names typed by hand (briefing, a few Intel
    // switches, the Multiplayer block): the date, the time, the weather values, the fog and
    // every attribute a mod adds to the Scenario / Intel / Multiplayer dialogs were never
    // sent. It is now read from the game configuration:
    //   configFile >> "Cfg3DEN" >> "Mission" >> <section> >> ... every class that names a
    //   `property` or a `data` (the attribute name get3DENMissionAttribute takes; both are
    //   tried because the two spellings were both seen in the config, a name that does not
    //   exist reads nil and is skipped by fn_missionAttrSnap);
    // plus the built-in list below, kept as a floor so a config layout this code did not foresee
    // still syncs what it did before. MEASURED 2026-11-11 in 3den.pbo config.bin
    // (tools/arma_config_dump.py): Cfg3DEN >> Mission holds the sections Intel (the Environment
    // dialog), Scenario, Multiplayer, GarbageCollection and Preferences, each as
    // AttributeCategories >> <category> >> Attributes >> <attribute>, and the attribute name is
    // its `data` (Intel: IntelDate [y,m,d], IntelTime, IntelWeatherStart, IntelFogStart, ...) or
    // its `property` (Multiplayer: RespawnTemplates). The walk below therefore reaches every one.
    // The "Preferences" section is the user's own editor settings, never mission data.
    // EEM_* and code-bearing names stay out: fn_attrAllowed enforces it again on both sides.
    // Cached: the config does not change during a session. Bounded to 700 attributes.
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
    // The config walk: every section class under Cfg3DEN >> Mission, every descendant class that
    // names an attribute. An explicit stack (no recursion, bounded depth and size).
    private _root = configFile >> "Cfg3DEN" >> "Mission";
    if (isClass _root) then {
        {
            private _secCfg = _x;
            private _sec = configName _secCfg;
            if (((toLower _sec) != "preferences") && {((count _sec) <= 64)}) then {
                private _stack = [[_secCfg, 0]];
                while { ((count _stack) > 0) && {((count _out) < 700)} } do {
                    private _it = _stack deleteAt ((count _stack) - 1);
                    private _cfg = _it select 0;
                    private _depth = _it select 1;
                    private _names = [getText (_cfg >> "property"), getText (_cfg >> "data")];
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
                        {
                            _stack pushBack [_x, (_depth + 1)];
                        } forEach (configProperties [_cfg, "isClass _x", true]);
                    };
                };
            };
        } forEach (configProperties [_root, "isClass _x", true]);
    };
    missionNamespace setVariable ["EEM_missionAttrCache", _out];
    diag_log text format ["[EEM] missionAttrList: %1 mission attributes to read (config walk + built-in floor)", count _out];
    _out
