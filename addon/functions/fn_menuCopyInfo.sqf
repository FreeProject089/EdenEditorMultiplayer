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
    // An OFFLINE caused by the extension not loading (BattlEye, or the DLL absent
    // from @EEM) is not a server problem: the report must say so, and say what to do.
    private _off = "OFFLINE";
    private _es = missionNamespace getVariable ["EEM_extState", "unknown"];
    private _m1 = "";
    private _m2 = "";
    if ((_es isEqualTo "blocked") || {_es isEqualTo "missing"}) then {
        _m1 = ["panel.msg.extBlocked"] call EEM_fnc_tr;
        _m2 = ["panel.msg.extHow"] call EEM_fnc_tr;
        _off = format ["OFFLINE (%1: %2)", _m1, _m2];
    };

    private _txt = format ["EEM Addon %1 | arma %2 | profile %3 | url %4 | session %5 | branch %6 | rev %7 | server %8 | clientId %9",
        _ver,
        version,
        profileName,
        _url,
        _sid,
        _branch,
        _rev,
        if (_on) then { "connected" } else { _off },
        missionNamespace getVariable ["EEM_clientId", "?"]];

    copyToClipboard _txt;
    diag_log text format ["[EEM] info copied: %1", _txt];
    [(["msg.copied"] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
