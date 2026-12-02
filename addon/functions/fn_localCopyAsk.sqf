    // First save of "Copy on this PC": Eden's Save As window, prefilled with the session's name.
    //   [name, world] call EEM_fnc_localCopyAsk  ->  true
    // Eden has no scripted "save as <name>": the save is done by the engine when OK is pressed in
    // Display3DENSave (idd 314; name edit idc 102, OK idc 1; read from a3\3den config.bin). The
    // window is shared with Open / Import / Merge, so the Save variant is checked as Bohemia's own
    // display3DENSave.sqf does (the OK text) before the name is written, once. The player presses
    // OK; Cancel is respected (asked again once, 10 min later, by fn_localCopyDecide).
    if ((count _this) < 2) exitWith { diag_log "[EEM] localCopyAsk: called without [name, world]"; false };
    private _name = _this select 0;
    private _world = _this select 1;
    private _s = call EEM_fnc_localCopyState;
    _s set ["asks", (_s getOrDefault ["asks", 0]) + 1];
    _s set ["askAt", diag_tickTime];
    _s set ["dialog", true];
    copyToClipboard _name;
    diag_log text format ["[EEM] missionAutoSave: Save As opened for %1.%2 (ask %3, loaded '%4'; the name is also on the clipboard)", _name, _world, _s get "asks", missionName];
    do3DENAction "MissionSaveAs";
    [(["msg.localCopyPressOk", _name] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
    [_name] spawn {
        params ["_nm"];
        private _st = call EEM_fnc_localCopyState;
        private _d = displayNull;
        private _t0 = diag_tickTime;
        waitUntil {
            uiSleep 0.1;
            _d = uiNamespace getVariable ["display3DENSave_display", displayNull];
            if (isNull _d) then { _d = findDisplay 314; };
            (!isNull _d) || {(diag_tickTime - _t0) > 5}
        };
        if (isNull _d) exitWith {
            _st set ["dialog", false];
            diag_log "[EEM] missionAutoSave: the Save As window did not open within 5 s (do3DENAction MissionSaveAs)";
        };
        private _ok = ctrlText (_d displayCtrl 1);
        private _want = localize "STR_3den_display3den_menubar_missionsave_text";
        if (!(_ok isEqualTo _want)) then {
            diag_log text format ["[EEM] missionAutoSave: window 314 is not the Save variant (OK reads '%1', want '%2'), name not written", _ok, _want];
        } else {
            (_d displayCtrl 102) ctrlSetText _nm;
            diag_log text format ["[EEM] missionAutoSave: Save As prefilled with '%1' (field reads '%2')", _nm, ctrlText (_d displayCtrl 102)];
        };
        waitUntil { uiSleep 0.5; (isNull _d) || {(diag_tickTime - _t0) > 900} };
        _st set ["dialog", false];
        if ((toLower missionName) isEqualTo (toLower _nm)) exitWith {
            diag_log text format ["[EEM] missionAutoSave: saved as %1.%2 through Save As", missionName, worldName];
        };
        diag_log text format ["[EEM] missionAutoSave: Save As closed without saving as %1 (loaded '%2'); not saved on this PC yet", _nm, missionName];
        [(["msg.localCopyDeclined", _nm] call EEM_fnc_tr), 1] call EEM_fnc_menuSay;
    };
    true
