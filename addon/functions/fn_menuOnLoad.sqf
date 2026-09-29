    // THIS IS THE REAL ENTRY POINT for a dialog the user opens.
    //
    // It was a fallback that gave up, on the reasoning that EEM_fnc_menuStatus
    // always runs first. That reasoning is wrong, and every screenshot of the
    // dialog is a consequence of it.
    //
    // fn_menuStatus does run when the ADDON opens the dialog - from the autotest,
    // and from any code that calls createDialog itself. But a user opens it from
    // Tools > Eden Multiplayer, which goes through the config `onLoad` attribute
    // and nothing else. So on a manual open:
    //
    //   * fn_menuOnLoad ran, found findDisplay 313831 null, and gave up
    //   * fn_menuStatus never ran, so nothing was localized
    //   * nothing was wired, so the buttons that look clickable do nothing
    //   * no tab was selected, so all four panels drew on top of each other
    //
    // Every one of those is a report from a screenshot. The "buttons do nothing"
    // bug and the "panels overlap" bug have the same cause, and neither was the
    // wiring - the wiring was fine, it was simply never called.
    //
    // findDisplay IS null inside onLoad: the display is not registered yet while
    // its own onLoad runs. One spawned frame later it is, which is the same
    // deferred lookup fn_menuStatus already uses and why that path always worked.
    //
    // The guard makes this idempotent: a dialog opened by the addon runs
    // fn_menuStatus's own deferred init, and this one sees the work already done
    // and returns, so nothing is initialised twice.
    if (missionNamespace getVariable ["EEM_menuInitialised", false]) exitWith {
        diag_log "[EEM] menuOnLoad: already initialised, nothing to do";
    };
    missionNamespace setVariable ["EEM_menuInitialised", true];

    [] spawn {
        waitUntil { !isNull (findDisplay 313831) };
        [findDisplay 313831] call EEM_fnc_menuLocalize;
        [findDisplay 313831] call EEM_fnc_menuWire;

        // Select a tab, or every panel stays visible. Neither localize nor wire
        // touches visibility, and the config cannot express "hidden" for these
        // controls, so this is the only place that can.
        private _open = missionNamespace getVariable ["EEM_menuTab", -1];
        if (!(_open isEqualType 0) || {_open < 0} || {_open > 3}) then { _open = 0 };
        missionNamespace setVariable ["EEM_menuTab", -1];
        [_open] call EEM_fnc_menuTab;
            diag_log text format ["[EEM] menuOnLoad: dialog initialised, tab %1", _open];
    };
