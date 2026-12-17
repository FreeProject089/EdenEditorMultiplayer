    // The editor preferences "Share my editor preferences" may carry: only what a script can both
    // read and write in Eden, nothing of the mission and nothing of the game's own settings.
    //   call EEM_fnc_eprefItems  ->  [[id, kind, arg, labelKey], ...]
    // kind "grid": get3DENGrid arg / set3DENGrid [arg, value] (the forms bis_fnc_3DENGrid uses in
    // 3den.pbo, Functions\fn_3DENGrid.sqf). kind "toggle": get3DENActionState arg (0 or 1, below 0
    // while Eden has not set it up yet), written by do3DENAction arg only when it differs, the way
    // bis_fnc_3DENToolbar reads the same buttons. kind "pref": the Preferences section of
    // Cfg3DEN >> Mission (camera speeds, auto grouping), read and written with
    // get/set3DENMissionAttribute ["Preferences", ...].
    // Left out on purpose: Autosave, Autoload and SaveBinarized (they decide how this PC saves),
    // RecompileFunctions (a developer switch), EnableEnvironment, StartMap and StartRandom (how
    // Eden opens, not how one edits), CustomMissionFolders (paths on this PC). Audio, video,
    // controls, difficulty and CBA client settings are personal and never travel (sync.md).
    // AT355 measures every item below: read, write a different value, read back, put it back. An
    // item that reads but does not write fails that case and leaves this list.
    [
        ["gridT", "grid", "translation", "eprefs.item.gridT"],
        ["gridR", "grid", "rotation", "eprefs.item.gridR"],
        ["gridS", "grid", "scaling", "eprefs.item.gridS"],
        ["gridTOn", "toggle", "MoveGridToggle", "eprefs.item.gridTOn"],
        ["gridROn", "toggle", "RotateGridToggle", "eprefs.item.gridROn"],
        ["gridSOn", "toggle", "ScaleGridToggle", "eprefs.item.gridSOn"],
        ["vertical", "toggle", "VerticalToggle", "eprefs.item.vertical"],
        ["surfSnap", "toggle", "SurfaceSnapToggle", "eprefs.item.surfSnap"],
        ["camSpeed", "pref", "CameraSpeedMod", "eprefs.item.camSpeed"],
        ["camFast", "pref", "CameraSpeedFastMod", "eprefs.item.camFast"],
        ["camZoom", "pref", "CameraZoomSpeedMod", "eprefs.item.camZoom"],
        ["camATL", "pref", "CameraATL", "eprefs.item.camATL"],
        ["camAdapt", "pref", "CameraAdaptiveSpeed", "eprefs.item.camAdapt"],
        ["autoGroup", "pref", "AutoGrouping", "eprefs.item.autoGroup"],
        ["compLayer", "pref", "PlaceCompositionInLayer", "eprefs.item.compLayer"]
    ]
