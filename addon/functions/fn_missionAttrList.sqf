    // Bounded allowlist of mission attributes that are captured and synced, as
    // [section, attribute]. The names are the `data` values of Cfg3DEN >> Mission
    // >> Intel / Scenario / Multiplayer (3den.pbo config.bin, read with
    // tools/arma_config_dump.py on 2026-10-06). The first version of this list used
    // names that were guessed (Intel/briefingName, ...); the real section of the
    // briefing name is Scenario/IntelBriefingName, the weather lives in Intel.
    // An attribute the engine does not know reads nil and is skipped, so a wrong
    // name still costs nothing. EEM_* and code-bearing names (Init, OnLoadMission,
    // Briefing scripts) stay out; fn_attrAllowed enforces it again on both sides.
    [
        ["Scenario", "IntelBriefingName"], ["Scenario", "Author"], ["Scenario", "OverviewText"],
        ["Scenario", "OverviewPicture"], ["Scenario", "LoadScreen"], ["Scenario", "Saving"],
        ["Scenario", "ShowMap"], ["Scenario", "ShowCompass"], ["Scenario", "ShowWatch"],
        ["Scenario", "ShowGPS"], ["Scenario", "ShowHUD"], ["Scenario", "ShowUAVFeed"],
        ["Scenario", "EnableDebugConsole"], ["Scenario", "Init"], ["Scenario", "IntelIndepAllegiance"],
        ["Intel", "IntelWeatherStart"], ["Intel", "IntelFogStart"], ["Intel", "IntelRainIsForced"],
        ["Intel", "IntelLightningIsForced"], ["Intel", "IntelWavesIsForced"], ["Intel", "IntelWindIsForced"],
        ["Intel", "IntelTimeOfChanges"],
        ["Multiplayer", "GameType"], ["Multiplayer", "MinPlayers"], ["Multiplayer", "MaxPlayers"],
        ["Multiplayer", "DisabledAI"], ["Multiplayer", "JoinUnassigned"], ["Multiplayer", "Respawn"],
        ["Multiplayer", "RespawnDelay"], ["Multiplayer", "RespawnVehicleDelay"], ["Multiplayer", "EnableTeamSwitch"],
        ["Multiplayer", "AIKills"], ["Multiplayer", "SharedObjectives"]
    ]
