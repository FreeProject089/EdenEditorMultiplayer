    // Assemble the fields a bug report actually needs, and put them on the
    // clipboard. A user reporting "it desyncs" should not have to open three
    // dialogs to find out what version they are on.
    private _ver = "0.2.0";
    private _cfg = configFile >> "CfgPatches" >> "EEM";
    if (isText _cfg) then { if ((getText (_cfg >> "versionStr")) != "") then { _ver = getText (_cfg >> "versionStr"); }; };

    private _url = missionNamespace getVariable ["EEM_menuUrl", "?"];
    private _sid = missionNamespace getVariable ["EEM_menuSession", "?"];
    private _rev = missionNamespace getVariable ["EEM_lastApplied", 0];
    private _branch = missionNamespace getVariable ["EEM_branch", "main"];
    private _on = missionNamespace getVariable ["EEM_connected", false];
    if !(_on isEqualType false) then { _on = false };

    private _txt = format ["EEM %1 | arma %2 | profile %3 | url %4 | session %5 | branch %6 | rev %7 | server %8 | clientId %9",
        _ver,
        version,
        profileName,
        _url,
        _sid,
        _branch,
        _rev,
        if (_on) then { "connected" } else { "OFFLINE" },
        missionNamespace getVariable ["EEM_clientId", "?"]];

    copyToClipboard _txt;
    diag_log text format ["[EEM] info copied: %1", _txt];
    systemChat "[EEM] version info copied to the clipboard - paste it in the report";
