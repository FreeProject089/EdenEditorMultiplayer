    // Register the close events of the editing tools, once per game session.
    //
    //   call EEM_fnc_hookEvents
    //
    //   * BIS Arsenal / Garage: scripted events arsenalClosed / garageClosed in missionNamespace
    //     (fired by BIS_fnc_arsenal "Exit" and BIS_fnc_garage, read in functions_f_bootcamp).
    //     In Eden the Arsenal OK button applies the loadout to every SELECTED object and calls
    //     save3DENInventory BEFORE the display unloads, so the event sees the final state.
    //   * ACE Arsenal: CBA events ace_arsenal_displayClosed (and Opened, logged), only when CBA is
    //     loaded; registration is retried for 60 s because CBA may initialise after Eden.
    //   * Anything else (3den Enhanced, ALiVE ORBAT, custom dialogs): a watcher that notices the
    //     number of open displays going down and runs the same capture.
    // Every hook only calls EEM_fnc_captureNow. Nothing here can fail without CBA / ACE.
    if (missionNamespace getVariable ["EEM_hooksDone", false]) exitWith {};
    missionNamespace setVariable ["EEM_hooksDone", true];
    missionNamespace setVariable ["EEM_hooks", []];
    [missionNamespace, "arsenalClosed", { ["arsenalClosed"] call EEM_fnc_captureNow; }] call BIS_fnc_addScriptedEventHandler;
    [missionNamespace, "garageClosed", { ["garageClosed"] call EEM_fnc_captureNow; }] call BIS_fnc_addScriptedEventHandler;
    private _hk = missionNamespace getVariable ["EEM_hooks", []];
    _hk append ["arsenalClosed", "garageClosed"];
    missionNamespace setVariable ["EEM_hooks", _hk];
    diag_log "[EEM] hooks: arsenalClosed and garageClosed registered";
    [] spawn {
        private _tries = 0;
        private _done = false;
        while { !_done && {(_tries < 12)} } do {
            private _cba = missionNamespace getVariable ["CBA_fnc_addEventHandler", uiNamespace getVariable ["CBA_fnc_addEventHandler", {}]];
            if (!(isNil "_cba") && {(_cba isEqualType {})} && {!(_cba isEqualTo {})}) then {
                ["ace_arsenal_displayClosed", { ["ace_arsenal_displayClosed"] call EEM_fnc_captureNow; }] call _cba;
                ["ace_arsenal_displayOpened", { diag_log "[EEM] hooks: ACE Arsenal opened"; }] call _cba;
                private _h2 = missionNamespace getVariable ["EEM_hooks", []];
                _h2 pushBack "ace_arsenal_displayClosed";
                missionNamespace setVariable ["EEM_hooks", _h2];
                diag_log "[EEM] hooks: ace_arsenal_displayClosed registered (CBA present)";
                _done = true;
            };
            _tries = _tries + 1;
            if (!_done) then { sleep 5; };
        };
        if (!_done) then { diag_log "[EEM] hooks: CBA not found, ACE Arsenal events not hooked (display watcher still covers it)"; };
    };
    [] spawn {
        private _last = count allDisplays;
        private _t = 0;
        while { missionNamespace getVariable ["EEM_running", false] } do {
            private _n = count allDisplays;
            if ((_n < _last) && {((diag_tickTime - _t) > 0.5)}) then {
                _t = diag_tickTime;
                ["displayClosed"] call EEM_fnc_captureNow;
            };
            _last = _n;
            sleep 0.4;
        };
    };
