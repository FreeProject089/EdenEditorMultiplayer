    // Set the text of the native controls in the user's language, and put the
    // version in the title.
    //
    // The native window is chrome plus a fallback: a title, the Close button and
    // the fallback buttons. Everything else is the HTML panel, which carries its
    // own strings (i18n panel.* keys, embedded by tools/gen_panel.cjs).
    //
    // The title reads "EEM Addon <version>": the label comes from i18n
    // (tools.addon, written by tools/gen_version.cjs from version.json) and the
    // number from the loaded config, so it can never disagree with the PBO that is
    // actually running.
    //
    // The display is passed in (findDisplay is null during onLoad).
    params [["_d", displayNull, [displayNull]]];
    if (isNull _d) then { _d = findDisplay 313831; };
    if (isNull _d) exitWith {
        diag_log "[EEM] menuLocalize: display not found";
    };
    private _labels = [
        [74, "action.close"],
        [96, "ui.title"],
        [95, "panel.fb.copy"],
        [98, "panel.fb.hint"]
    ];
    private _set = 0;
    {
        private _c = _d displayCtrl (_x select 0);
        if (!isNull _c) then {
            private _k = _x select 1;
            private _t = ([_k] call EEM_fnc_tr);
            if (_t isEqualType "") then {
                if (_t != "") then {
                    _c ctrlSetText _t;
                    _set = _set + 1;
                } else {
                    diag_log text format ["[EEM] menuLocalize: no translation for %1", _k];
                };
            };
        };
    } forEach _labels;

    private _ver = getText (configFile >> "CfgPatches" >> "EEM" >> "versionStr");
    private _title = _d displayCtrl 12;
    if (!isNull _title) then {
        private _tt = ["tools.addon", _ver] call EEM_fnc_tr;
        _title ctrlSetText _tt;
        _set = _set + 1;
    };
    diag_log text format ["[EEM] menuLocalize: %1 label(s) set, addon version %2", _set, _ver];
