    // Hooks the close events of editing tools to EEM_fnc_captureNow, once per mission namespace.
    //   call EEM_fnc_hookEvents
    // BIS Arsenal / Garage raise scripted events after save3DENInventory, so the state is final.
    // ACE Arsenal uses CBA events, re-added whenever CBA's event namespace is replaced (below).
    // Any other tool is caught by watching the number of open displays drop.
    if (missionNamespace getVariable ["EEM_hooksDone", false]) then {
        diag_log "[EEM] hooks: Arsenal, garage and display hooks already set in this mission namespace";
    } else {
        missionNamespace setVariable ["EEM_hooksDone", true];
        missionNamespace setVariable ["EEM_hooks", []];
        [missionNamespace, "arsenalClosed", { ["arsenalClosed"] call EEM_fnc_captureNow; }] call BIS_fnc_addScriptedEventHandler;
        [missionNamespace, "garageClosed", { ["garageClosed"] call EEM_fnc_captureNow; }] call BIS_fnc_addScriptedEventHandler;
        private _hk = missionNamespace getVariable ["EEM_hooks", []];
        _hk append ["arsenalClosed", "garageClosed"];
        missionNamespace setVariable ["EEM_hooks", _hk];
        diag_log "[EEM] hooks: arsenalClosed and garageClosed registered";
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
                uiSleep 0.4;
            };
        };
    };
    // CBA keeps event handlers in cba_events_eventNamespace, which its XEH preInit recreates on
    // every mission start (new mission, terrain change, back from a preview). On an Eden start that
    // preInit runs after init3DEN (2026-12-09 RPT: registered 17:48:50, CBA PreInit 17:48:51, AT86
    // fired=0), so a handler added once is lost. It is added again whenever that namespace is not
    // the one it was added to; the check is unscheduled, so two loops cannot both add it.
    // Started outside the once-per-session block above: init3DEN can run again in the same mission
    // namespace after its runtime died (the 2026-12-09 16:35 run, generation 3, registered no hook),
    // and that loop died with it. A loop that beat in the last 6 s is still alive.
    if ((diag_tickTime - (missionNamespace getVariable ["EEM_cbaHookBeat", -100])) > 6) then {
        missionNamespace setVariable ["EEM_cbaHookBeat", diag_tickTime];
        [] spawn {
            private _t0 = diag_tickTime;
            private _said = false;
            private _n = 0;
            while { missionNamespace getVariable ["EEM_running", false] } do {
                isNil {
                    missionNamespace setVariable ["EEM_cbaHookBeat", diag_tickTime];
                    private _ns = missionNamespace getVariable ["cba_events_eventNamespace", locationNull];
                    private _cba = missionNamespace getVariable ["CBA_fnc_addEventHandler", uiNamespace getVariable ["CBA_fnc_addEventHandler", {}]];
                    private _nsOk = false;
                    if (!isNil "_ns") then { if ((_ns isEqualType locationNull) || {(_ns isEqualType objNull)}) then { _nsOk = !isNull _ns; }; };
                    private _fnOk = false;
                    if (!isNil "_cba") then { _fnOk = (_cba isEqualType {}) && {!(_cba isEqualTo {})}; };
                    if (_nsOk && {_fnOk} && {!(_ns isEqualTo (missionNamespace getVariable ["EEM_cbaHookNs", locationNull]))}) then {
                        private _id = ["ace_arsenal_displayClosed", { ["ace_arsenal_displayClosed"] call EEM_fnc_captureNow; }] call _cba;
                        ["ace_arsenal_displayOpened", { diag_log "[EEM] hooks: ACE Arsenal opened"; }] call _cba;
                        if (isNil "_id") then { _id = -1; };
                        if ((_id isEqualType 0) && {(_id >= 0)}) then {
                            _n = _n + 1;
                            missionNamespace setVariable ["EEM_cbaHookNs", _ns];
                            private _h2 = missionNamespace getVariable ["EEM_hooks", []];
                            if (!("ace_arsenal_displayClosed" in _h2)) then { _h2 pushBack "ace_arsenal_displayClosed"; };
                            missionNamespace setVariable ["EEM_hooks", _h2];
                            diag_log text format ["[EEM] hooks: ace_arsenal_displayClosed registered in the CBA event namespace %1 (handler id %2, registration %3)", _ns, _id, _n];
                        } else {
                            if (!_said) then {
                                _said = true;
                                diag_log text format ["[EEM] hooks: CBA_fnc_addEventHandler returned %1 for ace_arsenal_displayClosed, retried every 2 s (display watcher still covers it)", _id];
                            };
                        };
                    };
                    if ((!_said) && {(_n == 0)} && {((diag_tickTime - _t0) > 60)}) then {
                        _said = true;
                        diag_log text format ["[EEM] hooks: no CBA event namespace after 60 s (CBA_fnc_addEventHandler defined=%1), ACE Arsenal events not hooked yet (display watcher still covers it)", _fnOk];
                    };
                };
                uiSleep 2;
            };
        };
    };
