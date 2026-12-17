    // Stores the choices of the first-start setup and applies them.
    //   [choices, storeOnly] call EEM_fnc_setupApply  ->  true when stored
    // choices: HashMap lang, name, side, width, copy, codePriv ("on"/"off"), codePub ("on"/"off").
    // storeOnly (the autotest): writes profileNamespace only, applies nothing and sends nothing.
    // EEM_setupVersion records which questions were answered (fn_setupNeeded).
    if ((count _this) < 2) exitWith { diag_log "[EEM] setupApply: needs [choices, storeOnly]"; false };
    private _c = _this select 0;
    private _only = (_this select 1) isEqualTo true;
    if (!(_c isEqualType createHashMap)) exitWith { diag_log "[EEM] setupApply: choices is not a HashMap"; false };
    private _lang = _c getOrDefault ["lang", "auto"];
    private _name = _c getOrDefault ["name", ""];
    private _side = _c getOrDefault ["side", "left"];
    private _width = _c getOrDefault ["width", "normal"];
    private _copy = _c getOrDefault ["copy", 5];
    private _cp = _c getOrDefault ["codePriv", "on"];
    private _cb = _c getOrDefault ["codePub", "off"];
    if (!(_name isEqualType "") || {(trim _name) == ""} || {(count _name) > 32}) exitWith {
        diag_log text format ["[EEM] setupApply: name %1 refused", _name];
        if (!_only) then { [(["dock.su.badName"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
        false
    };
    if (!(_side in ["left", "right"])) then { _side = "left"; };
    if (!(_width in ["compact", "normal", "wide"])) then { _width = "normal"; };
    if (!(_copy in [0, 2, 5, 10])) then { _copy = 5; };
    if (!(_cp in ["on", "off"])) then { _cp = "on"; };
    if (!(_cb in ["on", "off"])) then { _cb = "off"; };
    profileNamespace setVariable ["EEM_dockSide", _side];
    profileNamespace setVariable ["EEM_dockWidth", _width];
    profileNamespace setVariable ["EEM_codeDefaultPrivate", _cp];
    profileNamespace setVariable ["EEM_codeDefaultPublic", _cb];
    profileNamespace setVariable ["EEM_setupVersion", 1];
    if (_only) exitWith {
        profileNamespace setVariable ["EEM_langPref", _lang];
        profileNamespace setVariable ["EEM_displayName", trim _name];
        profileNamespace setVariable ["EEM_localCopyMin", _copy];
        diag_log text format ["[EEM] setupApply: stored only %1", _c];
        true
    };
    [_lang] call EEM_fnc_langSet;
    [_copy] call EEM_fnc_localCopySet;
    [createHashMapFromArray [["name", trim _name]]] call EEM_fnc_actIdentitySet;
    missionNamespace setVariable ["EEM_dockSide", _side];
    saveProfileNamespace;
    if (is3DEN) then { [] call EEM_fnc_dockLayout; };
    diag_log text format ["[EEM] setupApply: stored and applied %1", _c];
    true
