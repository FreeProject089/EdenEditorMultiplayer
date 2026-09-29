    // Push the translations onto the dialog controls.
    //
    // An Arma config cannot call SQF, so a `text = "..."` label is English by
    // construction. The config text is therefore KEPT as the English default and
    // this function overwrites it: if localization fails for any reason the
    // player sees English rather than a blank control, which is the right way
    // round for a failure mode nobody can reproduce on demand.
    private _d = findDisplay 313831;
    if (isNull _d) exitWith {
        diag_log "[EEM] menuLocalize: dialog not found";
    };

    // idc -> key, with an optional third element for a substitution. Only controls
    // that EXIST are listed: the developer-tool buttons (Connect, Disconnect, Sync
    // status, Verify, branch and snapshot actions, Undo, Redo, History) were removed
    // during the dialog redesign, and listing them left 14 ids resolving to null
    // and 14 log lines on every open. tools/i18n.test.mjs checks the rest.
    //
    // The list is
    // data on purpose: a version taking _this as an array would be shorter to
    // write and impossible to check against the config, which is the only thing
    // that knows whether the idc exists.
    private _labels = [
        [12, "dlg.title"], [15, "dlg.subtitle"], [14, "about.offline"],
        [20, "tab.join"], [21, "tab.host"], [22, "tab.about"], [23, "tab.you"],
        [30, "join.title"], [31, "join.pickHint"], [33, "join.empty"],
        [34, "join.code"], [36, "join.password"],
        [79, "join.joinSelected"], [38, "join.joinByCode"],
        [40, "host.title"], [41, "host.privacy"], [42, "host.name"],
        [44, "host.topic"], [46, "host.visibility"], [47, "host.public"],
        [78, "host.private"], [48, "host.maxPlayers"],
        [60, "host.passwordOptional"], [62, "host.create"],
        [50, "about.title"], [100, "about.tagline"],
        [110, "about.addon"], [111, "about.server"], [112, "about.session"],
        [113, "about.branch"], [114, "about.state"],
        [52, "about.docs"], [53, "about.copy"],
        [80, "you.title"], [81, "you.hint"], [82, "you.name"],
        [84, "action.apply"], [88, "you.colour"], [85, "you.presets"],
        // ---- GIT tab ----------------------------------------------------
        // The tab button and every label and action of the fifth tab. A key
        // declared but not referenced here is a dead key and tools/i18n.test.mjs
        // fails on it - and without these the panel would keep the config's
        // English defaults for ever, which is what it looks like when the
        // language is English.
        [24, "tab.git"],
        [129, "git.title"], [130, "git.hint"],
        [131, "git.branches"], [132, "git.snapshots"],
        [136, "git.new"], [137, "git.switch"], [138, "git.merge"], [139, "git.refresh"],
        [140, "git.save"], [141, "git.restore"], [142, "git.verify"], [143, "git.copy"],
        [73, "tools.solo"], [71, "tools.title"],
        [74, "action.close"], [75, "action.reconnect"], [76, "action.refresh"],
        [77, "action.undoRedo"], [96, "ui.title"], [97, "home.title"], [98, "home.hint"], [99, "home.inGame"]

    ];

    private _ver = "0.2.0";
    private _cfg = configFile >> "CfgPatches" >> "EEM";
    if (isText _cfg) then { if ((getText (_cfg >> "versionStr")) != "") then { _ver = getText (_cfg >> "versionStr"); }; };

    // The version label is substituted at runtime, not written into the config:
    // the string lives in one place and CfgPatches is the other.
    _labels pushBack [72, "tools.addon", _ver];

    private _n = 0;
    private _missing = [];
    {
        private _c = _d displayCtrl (_x select 0);
        if (!isNull _c) then {
            private _key = _x select 1;
            private _t = if ((count _x) > 2) then { [_key, _x select 2] call EEM_fnc_tr } else { [_key] call EEM_fnc_tr };
            if (_t == _key) then {
                // tr returns the key when it has no entry, so a label that still
                // reads like a key name is a missing translation, not a
                // coincidence. Counted, because a silent one is snake_case in
                // the middle of the interface.
                _missing pushBack _key;
            } else {
                _c ctrlSetText _t;
                _n = _n + 1;
            };
        } else {
            _missing pushBack (format ["idc %1", _x select 0]);
        };
    } forEach _labels;

    diag_log text format ["[EEM] menuLocalize: %1 label(s) set, %2 unresolved", _n, count _missing];
    if (count _missing > 0) then {
        diag_log text format ["[EEM] menuLocalize: unresolved -> %1", _missing];
    };
