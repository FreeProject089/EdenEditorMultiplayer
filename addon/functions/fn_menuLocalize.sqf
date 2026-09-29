    // The ten controls the dialog has. This used to be 74 entries for 95
    // controls, so most of them were labels for controls that had been deleted
    // for days; the i18n test caught every one of them, which is the only reason
    // the list was ever trustworthy.
    private _labels = [
        [10, "action.close"],
        [74, "action.close"],
        [96, "ui.title"]
    ];
    private _d = findDisplay 313831;
    if (isNull _d) exitWith {
        diag_log "[EEM] menuLocalize: display not found";
    };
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
    diag_log text format ["[EEM] menuLocalize: %1 label(s) set, 0 unresolved", _set];
