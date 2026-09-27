    private _d = findDisplay 313831;
    if (isNull _d) exitWith { diag_log "[EEM] menuAbout: dialog not found" };
    // idc 50 is the heading. There is no longer a single idc 51 body: the tab
    // is 14 RscText controls, because per-line colour needs one control per
    // line-group and structured-text markup is not accepted by the engine.
    private _body = _d displayCtrl 50;
    if (isNull _body) exitWith { diag_log "[EEM] menuAbout: no heading control" };

    // Version from CfgPatches, not typed here: this tab is where a wrong
    // version gets reported, so it must not carry a second copy.
    private _ver = "0.2.0";
    private _cfg = configFile >> "CfgPatches" >> "EEM";
    if (isText _cfg) then { if ((getText (_cfg >> "versionStr")) != "") then { _ver = getText (_cfg >> "versionStr"); }; };

    private _url = missionNamespace getVariable ["EEM_menuUrl", "ws://127.0.0.1:8090"];
    private _sid = missionNamespace getVariable ["EEM_menuSession", "default"];
    private _branch = missionNamespace getVariable ["EEM_branch", "main"];
    private _rev = missionNamespace getVariable ["EEM_lastApplied", 0];
    private _on = missionNamespace getVariable ["EEM_connected", false];
    if !(_on isEqualType false) then { _on = false };

    // RscStructuredText and its markup are both abandoned here.
    //
    // ENGINE-VERIFIED 2026-09-27: `<size=1.15>` and `<color='0.5,0.5,0.5'>` are
    // REJECTED by the engine's XML parser, one error per tag:
    //
    //   XML parsing error: empty attribute name in tag 'size', code: <size=1.15>...
    //   XML parsing error: empty attribute name in tag 'color', code: <color='...'>
    //
    // The wiki form is not what this engine accepts. And there is no runtime
    // newline: `EEM_lbcdontload` is a preprocessor directive, so naming it in a
    // string does nothing at all, and ctrlSetStructuredText does not interpret
    // control sequences. So the tab is built from plain RscText controls, one
    // line-group each, with colour coming from colorText[]. Markup was the
    // wrong tool twice: the first report showed this tab rendering its own
    // source, the RPT then showed the parse errors.
    private _lab = [0.639, 0.749, 0.208, 1];
    private _dim = [0.545, 0.584, 0.608, 1];
    private _set = {
        params ["_idc", "_text"];
        private _c = _d displayCtrl _idc;
        if (!isNull _c) then { _c ctrlSetText _text; };
    };

    [_body, "ABOUT EEM"] call _set;
    [100, "Real-time collaborative Eden Editor for Arma 3."] call _set;
    [101, "The server is authoritative. Clients propose changes, the server orders them, and every change lands at a revision. Nothing is applied on trust."] call _set;
    [102, "Public 3DEN API only. No reverse engineering, no memory hooks, no DLL injection."] call _set;
    [103, "EEM is not affiliated with Bohemia Interactive. Arma 3 is a trademark of Bohemia Interactive."] call _set;

    // Label / value as two controls each, so a label can be accent and a value
    // dim without any inline markup.
    private _labels = ["ADDON", "SERVER", "SESSION", "BRANCH", "STATE"];
    private _values = [
        "v" + _ver,
        _url,
        _sid,
        _branch + "   (rev " + str _rev + ")",
        (if (_on) then { "ONLINE" } else { "OFFLINE" })
    ];
    for "_i" from 0 to 4 do {
        private _lc = _d displayCtrl (110 + _i);
        if (!isNull _lc) then {
            _lc ctrlSetText (_labels select _i);
            // A disconnected session is worth a different colour: the STATE line
            // is the first thing anyone checks when a change did not arrive.
            if (((_labels select _i) == "STATE") && {!_on}) then {
                _lc ctrlSetTextColor [0.878, 0.416, 0.29, 1];
            } else {
                _lc ctrlSetTextColor _lab;
            };
        };
        private _vc = _d displayCtrl (120 + _i);
        if (!isNull _vc) then { _vc ctrlSetText (_values select _i); _vc ctrlSetTextColor _dim; };
    };

    diag_log text format ["[EEM] menuAbout: about tab filled, %1 controls", 6 + 10];
