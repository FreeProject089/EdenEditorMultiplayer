    // The one-time licence notice: EEM is free software under the GNU GPL v3.
    //   ["needed", seen, current, busy] call EEM_fnc_licenceNotice  ->  bool (pure: the autotest feeds it)
    //   ["maybe", where]                call EEM_fnc_licenceNotice  ->  bool (opened now)
    //   ["load", display]               call EEM_fnc_licenceNotice  ->  true  (onLoad of RscDisplayEEMNotice)
    //   ["seen"]                        call EEM_fnc_licenceNotice  ->  true  (onUnload: OK, Enter, Escape)
    // Stored as profileNamespace EEM_licenceSeen = the licence id it was shown for ("GPL-3.0"), so it
    // comes back only if the licence changes; the profile survives a preview and a restart. Never over
    // the autotest (it must not stand between AT12 and its answer), a launch intent, a join, or the
    // first-start setup: the setup goes first, and its Continue asks again (fn_setupAct).
    if ((count _this) < 1) exitWith { diag_log "[EEM] licenceNotice: needs [mode]"; false };
    private _mode = _this select 0;
    private _cur = "GPL-3.0";
    private _seen = "";
    private _busy = false;
    private _at = nil;
    private _b = false;
    if (_mode == "needed") exitWith {
        if ((count _this) < 4) exitWith { diag_log "[EEM] licenceNotice: needed takes [seen, current, busy]"; false };
        _seen = _this select 1;
        if (!(_seen isEqualType "")) then { _seen = ""; };
        if ((_this select 3) isEqualTo true) exitWith { false };
        _seen != (_this select 2)
    };
    if (_mode == "seen") exitWith {
        profileNamespace setVariable ["EEM_licenceSeen", _cur];
        saveProfileNamespace;
        diag_log text format ["[EEM] licenceNotice: read, stored %1", _cur];
        true
    };
    if (_mode == "load") exitWith { diag_log "[EEM] licenceNotice: shown"; true };
    if (_mode == "maybe") exitWith {
        if (is3DEN) then { _at = "Scenario" get3DENMissionAttribute "EEM_autotest"; };
        _busy = ((uiNamespace getVariable ["EEM_intentPending", false]) isEqualTo true)
            || {(uiNamespace getVariable ["EEM_intentEdenRunning", false]) isEqualTo true}
            || {(missionNamespace getVariable ["EEM_joined", false]) isEqualTo true}
            || {(missionNamespace getVariable ["EEM_sessionId", ""]) != ""}
            || {!isNil {missionNamespace getVariable "EEM_atStep"}}
            || {(!isNil "_at") && {_at in [1, true]}}
            || {(uiNamespace getVariable ["EEM_autotestRan", false]) isEqualTo true}
            || {[(profileNamespace getVariable ["EEM_setupVersion", 0]), false] call EEM_fnc_setupNeeded}
            || {!isNull (findDisplay 313835)}
            || {!isNull (findDisplay 313837)};
        _seen = profileNamespace getVariable ["EEM_licenceSeen", ""];
        if (!(["needed", _seen, _cur, _busy] call EEM_fnc_licenceNotice)) exitWith {
            diag_log text format ["[EEM] licenceNotice(%1): not shown (seen '%2', busy %3)", _this param [1, ""], _seen, _busy];
            false
        };
        _b = createDialog "RscDisplayEEMNotice";
        diag_log text format ["[EEM] licenceNotice(%1): first time for %2, opened=%3", _this param [1, ""], _cur, _b];
        _b
    };
    diag_log text format ["[EEM] licenceNotice: unknown mode %1", _mode];
    false
