    // Autotest cases AT112-AT116: launch intent watchdog, main-menu screen, credits (AGENTS.md §4.27).
    // A separate function with locals declared up front, so a refused form only loses these cases
    // (§4.15). Nothing is sent to a server and no intent is left behind.
    private _pend = false;
    private _r = false;
    private _r2 = false;
    private _v = "";
    private _cm = configNull;
    private _ca = configNull;
    _pend = (uiNamespace getVariable ["EEM_intentPending", false]) isEqualTo true;

    // AT112 - with no intent pending, the request is not sent twice.
    if (_pend) then {
        ["AT112.intentRequestIdle", false, "an intent is pending", "a launch intent is pending in this run"] call EEM_fnc_atCheck;
    } else {
        _r = ["autotest"] call EEM_fnc_intentRequest;
        ["AT112.intentRequestIdle", (_r isEqualTo false), format ["returned=%1", _r]] call EEM_fnc_atCheck;
    };

    // AT113 - the frame watchdog does nothing when no intent is pending.
    if (_pend) then {
        ["AT113.launchWatchIdle", false, "an intent is pending", "a launch intent is pending in this run"] call EEM_fnc_atCheck;
    } else {
        _r = [] call EEM_fnc_launchWatch;
        _r2 = (uiNamespace getVariable ["EEM_intentPending", false]) isEqualTo false;
        ["AT113.launchWatchIdle", (_r isEqualTo false) && _r2, format ["returned=%1 stillIdle=%2", _r, _r2]] call EEM_fnc_atCheck;
    };

    // AT114 - the main-menu screen refuses to launch without a valid terrain, and leaves no intent.
    _r = ["solo", "", "", "", "", ""] call EEM_fnc_mainIntent;
    _r2 = ["solo", "EEM_noSuchWorld", "", "", "", ""] call EEM_fnc_mainIntent;
    ["AT114a.mainIntentNoWorld", (_r isEqualTo false), format ["returned=%1", _r]] call EEM_fnc_atCheck;
    ["AT114b.mainIntentMissingWorld", (_r2 isEqualTo false) && {((uiNamespace getVariable ["EEM_intentPending", false]) isEqualTo _pend)}, format ["returned=%1", _r2]] call EEM_fnc_atCheck;

    // AT115 - the main-menu screen and the credits dialog exist with their idds.
    _cm = configFile >> "RscDisplayEEMMain";
    _ca = configFile >> "RscDisplayEEMAbout";
    ["AT115a.mainScreenClass", (isClass _cm) && {(getNumber (_cm >> "idd")) == 313834}, format ["idd=%1", getNumber (_cm >> "idd")]] call EEM_fnc_atCheck;
    ["AT115b.creditsClass", (isClass _ca) && {(getNumber (_ca >> "idd")) == 313833}, format ["idd=%1", getNumber (_ca >> "idd")]] call EEM_fnc_atCheck;

    // AT116 - the credits version line has a source in CfgPatches.
    _v = getText (configFile >> "CfgPatches" >> "EEM" >> "versionStr");
    ["AT116.creditsVersion", (_v != ""), format ["versionStr=%1", _v]] call EEM_fnc_atCheck;
    true
