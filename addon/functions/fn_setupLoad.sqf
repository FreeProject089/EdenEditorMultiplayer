    // onLoad of RscDisplayEEMSetup: the current choices, or the recommended ones on a first start.
    // The display comes as a parameter: findDisplay does not resolve inside onLoad (AGENTS.md §4.11).
    params [["_d", displayNull, [displayNull]]];
    if (isNull _d) exitWith { diag_log "[EEM] setupLoad: no display"; false };
    uiNamespace setVariable ["EEM_suDisplay", _d];
    private _name = profileNamespace getVariable ["EEM_displayName", ""];
    if (!(_name isEqualType "") || {_name == ""}) then { _name = profileName; };
    private _c = createHashMapFromArray [
        ["lang", profileNamespace getVariable ["EEM_langPref", "auto"]],
        ["side", profileNamespace getVariable ["EEM_dockSide", "left"]],
        ["width", profileNamespace getVariable ["EEM_dockWidth", "normal"]],
        ["copy", profileNamespace getVariable ["EEM_localCopyMin", 5]],
        ["codePriv", profileNamespace getVariable ["EEM_codeDefaultPrivate", "on"]],
        ["codePub", profileNamespace getVariable ["EEM_codeDefaultPublic", "off"]]
    ];
    uiNamespace setVariable ["EEM_suChoice", _c];
    (_d displayCtrl 314183) ctrlSetText _name;
    diag_log text format ["[EEM] setupLoad: %1", _c];
    [] call EEM_fnc_setupRefresh;
    true
