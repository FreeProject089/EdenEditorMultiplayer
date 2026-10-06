    // Bounded allowlist of mission attributes that are captured and synced, as
    // [section, attribute]. UNVERIFIED names (Attributes > General / Multiplayer
    // as documented): one the engine does not know reads nil and is skipped, so a
    // wrong name costs nothing. EEM_* and code-bearing names stay out (attrAllowed).
    [
        ["Intel", "briefingName"], ["Intel", "overviewText"], ["Intel", "overviewPicture"],
        ["Intel", "resistanceWest"], ["Intel", "year"], ["Intel", "month"], ["Intel", "day"],
        ["Intel", "hour"], ["Intel", "minute"], ["Intel", "startWeather"], ["Intel", "startFog"],
        ["Intel", "startWind"], ["Intel", "startWaves"], ["Intel", "rainForced"], ["Intel", "fogForced"],
        ["Multiplayer", "gameType"], ["Multiplayer", "minPlayers"], ["Multiplayer", "maxPlayers"],
        ["Multiplayer", "respawn"], ["Multiplayer", "respawnDelay"], ["Multiplayer", "disabledAI"],
        ["Multiplayer", "enableDebugConsole"], ["Multiplayer", "joinUnassigned"], ["Multiplayer", "respawnOnStart"]
    ]
