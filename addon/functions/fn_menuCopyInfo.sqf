    // Assemble the fields a bug report actually needs, and put them on the
    // clipboard. A user reporting "it desyncs" should not have to open three
    // dialogs to find out what version they are on.
    // getText on the leaf. The old `isText` test was applied to the CLASS path, which
    // is never text, so the version silently stayed at its default.
    private _ver = getText (configFile >> "CfgPatches" >> "EEM" >> "versionStr");
    if (_ver == "") then { _ver = "unknown"; };

    private _url = missionNamespace getVariable ["EEM_menuUrl", "?"];
    private _sid = missionNamespace getVariable ["EEM_sessionId", "?"];
    private _rev = missionNamespace getVariable ["EEM_lastApplied", 0];
    private _branch = missionNamespace getVariable ["EEM_branch", "main"];
    private _on = missionNamespace getVariable ["EEM_connected", false];
    if !(_on isEqualType false) then { _on = false };

    private _txt = format ["EEM Addon %1 | arma %2 | profile %3 | url %4 | session %5 | branch %6 | rev %7 | server %8 | clientId %9",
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
    [(["msg.copied"] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
